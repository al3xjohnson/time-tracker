import { randomBytes, createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Action, Activity, Client, Entry } from './model';

export type Change = {
  op: Activity['op'];
  source: string;
  automatic: boolean;
  request?: string;
};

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
        undone INTEGER NOT NULL DEFAULT 0, request TEXT UNIQUE, fingerprint TEXT
      );
    `);
    // Profiles created by earlier builds of this feature lack the assistant column.
    if (!db.prepare("SELECT 1 FROM pragma_table_info('clients') WHERE name='assistant'").get())
      db.exec("ALTER TABLE clients ADD COLUMN assistant TEXT NOT NULL DEFAULT 'other'");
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
        .prepare("INSERT INTO clients(name,code,access,assistant) VALUES(?,?,'ask',?)")
        .run(action.name, randomBytes(32).toString('hex'), action.assistant ?? 'other');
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
    const added = this.db
      .prepare(
        `INSERT INTO activity(at,source,op,projectId,project,entryId,start,end,automatic,request,fingerprint)
       VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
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
        change.request ?? null,
        change.automatic ? this.fingerprint(projectId, entryId) : null,
      );
    // Keep the rows shown in the app, plus request IDs long enough to catch a retry.
    this.db
      .prepare('DELETE FROM activity WHERE id<=? AND (request IS NULL OR at<?)')
      .run(Number(added.lastInsertRowid) - shown, at - retention);
  }
  checkRequest(request: string) {
    if (this.db.prepare('SELECT 1 FROM activity WHERE request=?').get(request))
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
  recent(): Activity[] {
    const rows = this.db
      .prepare('SELECT * FROM activity ORDER BY id DESC LIMIT ?')
      .all(shown) as unknown as ActivityRow[];
    return rows.map((row) => ({
      id: row.id,
      at: row.at,
      source: row.source,
      op: row.op,
      project: row.project,
      start: row.start,
      end: row.end,
      automatic: !!row.automatic,
      undone: !!row.undone,
      canUndo: this.available(row),
    }));
  }
  // Called inside the same write transaction as the checks above.
  undo(id: number) {
    const row = this.db.prepare('SELECT * FROM activity WHERE id=?').get(id) as unknown as
      ActivityRow | undefined;
    if (!row || !this.available(row)) throw Error('This change can no longer be undone.');
    if (row.op === 'create') this.db.prepare('DELETE FROM projects WHERE id=?').run(row.projectId);
    else if (row.op === 'stop') this.db.prepare('UPDATE sessions SET end=NULL WHERE id=?').run(row.entryId);
    else this.db.prepare('DELETE FROM sessions WHERE id=?').run(row.entryId);
    this.db.prepare('UPDATE activity SET undone=1 WHERE id=?').run(id);
  }
}
const shown = 30;
const retention = 30 * 24 * 60 * 60 * 1000;
type ActivityRow = Omit<Activity, 'canUndo' | 'automatic' | 'undone'> & {
  projectId: number;
  entryId: number | null;
  fingerprint: string | null;
  automatic: number;
  undone: number;
};
