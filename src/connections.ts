import { randomBytes, createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Action, Activity, Client, Entry } from './model';

export type Change = {
  op: Activity['op'];
  source: string;
  automatic: boolean;
  request?: string;
};

const shown = 30;
const requestDigest = (key: string) => createHash('sha256').update(key).digest();

// These tables belong to this computer. They are stripped from portable backups.
export class Connections {
  constructor(private db: DatabaseSync) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS clients(
        id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE COLLATE NOCASE NOT NULL,
        code TEXT UNIQUE NOT NULL, access TEXT NOT NULL CHECK(access IN ('read','ask','routine')),
        assistant TEXT NOT NULL DEFAULT 'other'
      );
      CREATE TABLE IF NOT EXISTS activity(
        id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, source TEXT NOT NULL,
        op TEXT NOT NULL, projectId INTEGER NOT NULL, project TEXT NOT NULL,
        entryId INTEGER, start INTEGER, end INTEGER, automatic INTEGER NOT NULL,
        undone INTEGER NOT NULL DEFAULT 0, fingerprint TEXT
      );
      CREATE TABLE IF NOT EXISTS time_requests(digest BLOB PRIMARY KEY) WITHOUT ROWID;
    `);
    // Profiles created by earlier builds of this feature lack the assistant column.
    if (!db.prepare("SELECT 1 FROM pragma_table_info('clients') WHERE name='assistant'").get())
      db.exec("ALTER TABLE clients ADD COLUMN assistant TEXT NOT NULL DEFAULT 'other'");
    // Preserve every surviving request before trimming older builds' activity logs.
    if (db.prepare("SELECT 1 FROM pragma_table_info('activity') WHERE name='request'").get()) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const save = db.prepare('INSERT OR IGNORE INTO time_requests(digest) VALUES(?)');
        for (const row of db.prepare('SELECT request FROM activity WHERE request IS NOT NULL').iterate())
          save.run(requestDigest(String(row.request)));
        db.exec('UPDATE activity SET request=NULL WHERE request IS NOT NULL');
        this.prune();
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    }
  }
  private prune() {
    this.db
      .prepare('DELETE FROM activity WHERE id <= (SELECT id FROM activity ORDER BY id DESC LIMIT 1 OFFSET ?)')
      .run(shown);
  }
  list() {
    return this.db
      .prepare('SELECT id,name,access,assistant FROM clients ORDER BY id')
      .all() as unknown as Client[];
  }
  manage(action: Extract<Action, { kind: 'connect' | 'disconnect' | 'permission' }>) {
    if (action.kind === 'connect') {
      if (this.db.prepare('SELECT 1 FROM clients WHERE name=?').get(action.name))
        throw Error('Choose a different name for this connection.');
      this.db
        .prepare('INSERT INTO clients(name,code,access,assistant) VALUES(?,?,?,?)')
        .run(
          action.name,
          randomBytes(32).toString('hex'),
          action.access ?? 'ask',
          action.assistant ?? 'other',
        );
      return;
    }
    const result =
      action.kind === 'disconnect'
        ? this.db.prepare('DELETE FROM clients WHERE id=?').run(action.id)
        : this.db.prepare('UPDATE clients SET access=? WHERE id=?').run(action.access, action.id);
    if (!result.changes) throw Error('This connection no longer exists.');
  }
  code(id: number) {
    const row = this.db.prepare('SELECT code FROM clients WHERE id=?').get(id);
    if (!row) throw Error('This connection no longer exists.');
    return String(row.code);
  }
  identify(code: unknown): Client {
    const client =
      typeof code === 'string' &&
      /^[0-9a-f]{64}$/.test(code) &&
      this.db.prepare('SELECT id,name,access,assistant FROM clients WHERE code=?').get(code);
    if (!client) throw Error('Unknown or revoked connection. Copy fresh setup instructions in Clockstitch.');
    return client as unknown as Client;
  }

  // Include the whole row in the comparison so undo never erases a subsequent
  // edit, including a private note. No copy of that note enters the log.
  private fingerprint(projectId: number, entryId: number | null) {
    const project = this.db.prepare('SELECT * FROM projects WHERE id=?').get(projectId);
    const entry = entryId ? this.db.prepare('SELECT * FROM sessions WHERE id=?').get(entryId) : null;
    return createHash('sha256')
      .update(JSON.stringify([project, entry]))
      .digest('hex');
  }
  record(change: Change, at: number, projectId: number, entry?: Entry) {
    const name = this.db.prepare('SELECT name FROM projects WHERE id=?').get(projectId)!.name;
    const entryId = entry?.id ?? null;
    // The receipt and time entry commit together. Undo keeps the receipt so a
    // delayed retry cannot silently re-create an entry the user removed.
    if (change.request)
      this.db.prepare('INSERT INTO time_requests(digest) VALUES(?)').run(requestDigest(change.request));
    this.db
      .prepare(
        `INSERT INTO activity(at,source,op,projectId,project,entryId,start,end,automatic,fingerprint)
       VALUES(?,?,?,?,?,?,?,?,?,?)`,
      )
      .run(
        at,
        change.source,
        change.op,
        projectId,
        name,
        entryId,
        entry?.start ?? null,
        entry?.end ?? null,
        +change.automatic,
        change.automatic ? this.fingerprint(projectId, entryId) : null,
      );
    this.prune();
  }
  checkRequest(request: string) {
    if (this.db.prepare('SELECT 1 FROM time_requests WHERE digest=?').get(requestDigest(request)))
      throw Error('This request already added time. No additional time was recorded.');
  }
  private available(row: ActivityRow) {
    if (!row.automatic || row.undone || this.fingerprint(row.projectId, row.entryId) !== row.fingerprint)
      return false;
    if (row.op === 'create')
      return !this.db.prepare('SELECT 1 FROM sessions WHERE projectId=? LIMIT 1').get(row.projectId);
    // Reopening a timer must not overlap later time on its project, or run beside
    // a timer started since the stop: the user never chose to run those together.
    if (row.op === 'stop')
      return !this.db
        .prepare(
          `SELECT 1 FROM sessions WHERE id<>? AND
           ((projectId=? AND (end IS NULL OR end>?)) OR (end IS NULL AND start>=?)) LIMIT 1`,
        )
        .get(row.entryId, row.projectId, row.start, row.end);
    return row.op === 'add' || row.op === 'start';
  }
  // Resuming retroactively fills the entire gap since the original stop.
  // Check stored history too, including timers reopened by another undo.
  private overlap(row: ActivityRow): Activity['overlap'] {
    if (row.op !== 'stop') return;
    if (
      this.db.prepare('SELECT 1 FROM sessions WHERE projectId<>? AND end IS NULL LIMIT 1').get(row.projectId)
    )
      return 'running';
    if (
      this.db
        .prepare('SELECT 1 FROM sessions WHERE end>? AND end>start AND projectId<>? LIMIT 1')
        .get(row.end, row.projectId)
    )
      return 'recorded';
  }
  recent(): Activity[] {
    const rows = this.db
      .prepare('SELECT * FROM activity ORDER BY id DESC LIMIT ?')
      .all(shown) as unknown as ActivityRow[];
    return rows.map((row) => {
      const canUndo = this.available(row);
      const overlap = canUndo && this.overlap(row);
      return {
        ...(overlap ? { overlap } : {}),
        id: row.id,
        at: row.at,
        source: row.source,
        op: row.op,
        project: row.project,
        start: row.start,
        end: row.end,
        automatic: !!row.automatic,
        undone: !!row.undone,
        canUndo,
      };
    });
  }
  // Called inside the same write transaction as the checks above.
  undo(id: number, overlap?: Activity['overlap']) {
    const row = this.db.prepare('SELECT * FROM activity WHERE id=?').get(id) as unknown as
      ActivityRow | undefined;
    if (!row || !this.available(row)) throw Error('This change can no longer be undone.');
    if (this.overlap(row) !== overlap) throw Error('Review the time overlap before resuming this timer.');
    if (row.op === 'create') this.db.prepare('DELETE FROM projects WHERE id=?').run(row.projectId);
    else if (row.op === 'stop') this.db.prepare('UPDATE sessions SET end=NULL WHERE id=?').run(row.entryId);
    else this.db.prepare('DELETE FROM sessions WHERE id=?').run(row.entryId);
    this.db.prepare('UPDATE activity SET undone=1 WHERE id=?').run(id);
  }
}
type ActivityRow = Omit<Activity, 'canUndo' | 'automatic' | 'undone'> & {
  projectId: number;
  entryId: number | null;
  fingerprint: string | null;
  automatic: number;
  undone: number;
};
