import { createHash, randomUUID } from 'node:crypto';
import {
  closeSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  renameSync,
  rmSync,
} from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import {
  projectFields,
  dayStart,
  type BackupItem,
  type BackupKind,
  type BackupStatus,
  type Data,
  type RestorePreview,
  type State,
} from './model';
import { Tracker } from './store';

const filePattern = /^(?:Clockstitch|Tandem)-(\d{13})-(auto|manual|safety|import)-[a-f0-9]{8}\.sqlite$/;
const version = 1;
const hour = 3600000;
const id = z.number().int().positive();
const instant = z.number().int().nonnegative().max(8640000000000000);
const content = z.strictObject({
  projects: z.array(z.strictObject({ ...projectFields, id, archived: z.boolean() })),
  entries: z.array(
    z.strictObject({ id, projectId: id, start: instant, end: instant.nullable(), note: z.string().max(500) }),
  ),
  settings: z.strictObject({
    seconds: z.boolean(),
    shortcuts: z.boolean(),
    sundayStart: z.boolean(),
    connector: z.literal(false),
    control: z.literal(false),
  }),
});
const invalid = 'Choose an intact Clockstitch backup. This file is damaged or has an unsupported format.';
function fingerprint(data: Data, created: number, kind: BackupKind) {
  return createHash('sha256')
    .update(
      JSON.stringify([
        version,
        created,
        kind,
        data.projects,
        data.entries,
        data.settings.seconds,
        data.settings.shortcuts,
        // Preserve the original v1 checksum for the default Monday start.
        ...(data.settings.sundayStart ? [true] : []),
      ]),
    )
    .digest('hex');
}

function validateRows(data: Data) {
  if (!content.safeParse(data).success) throw Error(invalid);
  const projects = new Map(data.projects.map((p) => [p.id, p]));
  const earliest = new Map<number, number>();
  for (const e of data.entries) {
    const p = projects.get(e.projectId);
    if (!p || (e.end === null && p.archived) || (e.end !== null && e.start > e.end)) throw Error(invalid);
    // readData returns newest first. A session must end by the next start in this project.
    const next = earliest.get(e.projectId);
    if (next !== undefined && (e.end === null || e.end > next)) throw Error(invalid);
    earliest.set(e.projectId, e.start);
  }
}

function readBackupHeader(file: string) {
  let db: DatabaseSync | undefined;
  try {
    if (!lstatSync(file).isFile()) throw Error(invalid);
    db = new DatabaseSync(file, { readOnly: true, allowExtension: false });
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; BEGIN;');
    if (Number(db.prepare('PRAGMA user_version').get()?.user_version) > 1) throw Error(invalid);
    const tables = db
      .prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
      .all();
    if (
      tables.map((t) => t.name).join(',') !== 'preferences,projects,sessions,tandem_backup' ||
      db
        .prepare(
          "SELECT 1 FROM sqlite_schema WHERE type IN ('trigger','view') OR upper(sql) LIKE 'CREATE VIRTUAL%'",
        )
        .get() ||
      db.prepare('PRAGMA quick_check(1)').get()?.quick_check !== 'ok' ||
      db.prepare('PRAGMA foreign_key_check').get()
    )
      throw Error(invalid);
    const rows = db.prepare('SELECT version,created,kind,checksum FROM tandem_backup').all();
    if (rows.length !== 1 || rows[0].version !== version) throw Error(invalid);
    const created = instant.parse(rows[0].created);
    const kind = z.enum(['auto', 'manual', 'safety', 'import']).parse(rows[0].kind);
    const checksum = z
      .string()
      .regex(/^[0-9a-f]{64}$/)
      .parse(rows[0].checksum);
    return { db, created, kind, checksum };
  } catch {
    db?.close();
    throw Error(invalid);
  }
}

export function readBackup(file: string) {
  const { db, created, kind, checksum } = readBackupHeader(file);
  try {
    const data = Tracker.readData(db);
    if (checksum !== fingerprint(data, created, kind)) throw Error(invalid);
    validateRows(data);
    return { created, kind, data, checksum };
  } catch {
    throw Error(invalid);
  } finally {
    db.close();
  }
}

export type Snapshot = ReturnType<typeof readBackup>;
export function expiredAutos(items: BackupItem[]) {
  const autos = items.filter((i) => i.kind === 'auto').sort((a, b) => b.created - a.created);
  const days = new Set<number>();
  return autos.filter((item, i) => {
    const day = dayStart(item.created);
    const daily = !days.has(day) && days.size < 30;
    days.add(day);
    return i >= 10 && !daily;
  });
}

export class Backups {
  readonly folder: string;
  private warning = '';
  private last?: {
    created: number;
    checksum: string;
    file: string;
    modified: number;
    data?: Data;
  };
  private selection?: { preview: RestorePreview; file: string; checksum: string };
  constructor(
    dir: string,
    private store: Tracker,
    private clock: () => number = Date.now,
  ) {
    this.folder = join(dir, 'Backups');
  }
  ensure() {
    mkdirSync(this.folder, { recursive: true, mode: 0o700 });
    if (!lstatSync(this.folder).isDirectory()) throw Error('The backup folder is unavailable.');
  }
  clearInterrupted() {
    this.ensure();
    for (const file of readdirSync(this.folder)) {
      // Only a newly started single-instance backup worker calls this.
      if (
        /^\.(?:Clockstitch|Tandem)-\d{13}-(auto|manual|safety|import)-[a-f0-9]{8}\.sqlite\.partial(?:-journal|-wal|-shm)?$/.test(
          file,
        )
      ) {
        const path = join(this.folder, file);
        if (lstatSync(path, { throwIfNoEntry: false })?.isFile()) rmSync(path, { force: true });
      }
    }
  }
  private list() {
    this.ensure();
    const items: BackupItem[] = [];
    for (const file of readdirSync(this.folder)) {
      const match = filePattern.exec(file);
      if (!match) continue;
      const stat = lstatSync(join(this.folder, file), { throwIfNoEntry: false });
      if (stat?.isFile())
        items.push({ file, created: Number(match[1]), kind: match[2] as BackupKind, size: stat.size });
    }
    return items.sort((a, b) => b.created - a.created);
  }
  status(): BackupStatus {
    try {
      return { items: this.list(), warning: this.warning };
    } catch {
      return {
        items: [],
        warning: 'Cannot open the local Backups folder. Check its permissions and available space.',
      };
    }
  }
  private prune() {
    for (const item of expiredAutos(this.list())) {
      const path = join(this.folder, item.file);
      // Only clean up verified, app-generated automatic files. Leave user files and damaged copies alone.
      let header;
      try {
        header = readBackupHeader(path);
        header.db.close();
      } catch {
        continue;
      }
      if (header.kind === 'auto' && header.created === item.created) rmSync(path);
    }
  }
  remove(file: string) {
    const match = filePattern.exec(file);
    if (!match || match[2] === 'auto') throw Error('Only manual or pre-action backups can be removed here.');
    const path = join(this.folder, file);
    const header = readBackupHeader(path);
    header.db.close();
    if (header.kind !== match[2] || header.created !== Number(match[1])) throw Error(invalid);
    rmSync(path);
  }
  private finishAutomatic() {
    this.warning = '';
    try {
      this.prune();
    } catch {
      this.warning = 'Backup saved. Some older automatic backups could not be removed.';
    }
  }
  create(kind: BackupKind) {
    this.ensure();
    const created = this.clock(),
      suffix = randomUUID().slice(0, 8);
    const file = `Clockstitch-${created}-${kind}-${suffix}.sqlite`;
    const temporary = join(this.folder, '.' + file + '.partial');
    let checksum: string;
    try {
      this.store.writeSnapshot(temporary);
      const copy = new DatabaseSync(temporary);
      try {
        copy.exec(`PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL;
          BEGIN;
          DELETE FROM preferences WHERE key IN ('connector','control');
          CREATE TABLE tandem_backup(version INTEGER, created INTEGER, kind TEXT, checksum TEXT);
        `);
        // The UI may commit another change during VACUUM. Hash and validate
        // the exact standalone snapshot we are about to publish.
        const snapshot = Tracker.readData(copy);
        validateRows(snapshot);
        checksum = fingerprint(snapshot, created, kind);
        copy.prepare('INSERT INTO tandem_backup VALUES(?,?,?,?)').run(version, created, kind, checksum);
        copy.exec('COMMIT');
      } finally {
        copy.close();
      }
      const verified = readBackupHeader(temporary);
      verified.db.close();
      if (verified.checksum !== checksum) throw Error('Backup verification failed.');
      const fd = openSync(temporary, 'r+');
      try {
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      renameSync(temporary, join(this.folder, file));
    } finally {
      rmSync(temporary, { force: true });
    }
    if (kind === 'auto') this.finishAutomatic();
    return { file, created, checksum };
  }
  // Called at launch, on a 30-second timer and before shutdown. Unchanged idle stores cost no writes.
  automatic(data: Data): boolean {
    const active = data.entries.some((e) => e.end === null);
    const now = this.clock();
    if (
      !data.projects.length &&
      data.settings.seconds &&
      data.settings.shortcuts &&
      !data.settings.sundayStart
    )
      return false;
    try {
      if (this.last) {
        const stat = lstatSync(join(this.folder, this.last.file), { throwIfNoEntry: false });
        if (!stat?.isFile() || stat.mtimeMs !== this.last.modified) this.last = undefined;
      }
      if (this.last?.data === data && (!active || now - this.last.created < hour) && !this.warning)
        return false;
      if (!this.last) {
        const latest = this.list().find((i) => i.kind === 'auto');
        if (latest) {
          try {
            const backup = readBackup(join(this.folder, latest.file));
            if (backup.kind === 'auto' && backup.created === latest.created)
              this.last = {
                created: backup.created,
                checksum: backup.checksum,
                file: latest.file,
                modified: lstatSync(join(this.folder, latest.file)).mtimeMs,
              };
          } catch {
            /* Start a new chain if the last file is damaged. */
          }
        }
      }
      if (
        this.last &&
        (!active || now - this.last.created < hour) &&
        this.last.checksum ===
          fingerprint(data.since === undefined ? data : this.store.snapshot(), this.last.created, 'auto')
      ) {
        this.last.data = data;
        if (this.warning) {
          this.finishAutomatic();
          return true;
        }
        return false;
      }
      const saved = this.create('auto');
      this.last = {
        ...saved,
        modified: lstatSync(join(this.folder, saved.file)).mtimeMs,
        data,
      };
      return true;
    } catch {
      this.warning =
        'Automatic backup failed. Check disk space and folder permissions. Clockstitch will retry.';
      return true;
    }
  }
  select(file: string, state: Pick<State, 'revision'>) {
    if (!filePattern.test(file)) throw Error(invalid);
    return this.preview(join(this.folder, file), state);
  }
  preview(file: string, state: Pick<State, 'revision'>): RestorePreview {
    this.selection = undefined;
    const { created, data, checksum } = readBackup(file);
    const running = new Set(data.entries.filter((e) => e.end === null).map((e) => e.projectId));
    const preview = {
      token: randomUUID(),
      created,
      revision: state.revision,
      projects: data.projects.length,
      sessions: data.entries.length,
      running: data.projects.filter((p) => running.has(p.id)).map((p) => p.name),
    };
    this.selection = { preview, file, checksum };
    return preview;
  }
  restore(token: string, resume: boolean, state: Pick<State, 'revision' | 'pending'>) {
    const selected = this.selection;
    this.selection = undefined;
    if (
      !selected ||
      selected.preview.token !== token ||
      typeof resume !== 'boolean' ||
      selected.preview.revision !== state.revision ||
      state.pending
    )
      throw Error('Clockstitch changed. Review the backup again before restoring.');
    const source = readBackup(selected.file);
    if (source.checksum !== selected.checksum) throw Error('The file changed. Choose the backup again.');
    try {
      this.create('safety');
    } catch {
      throw Error(
        'Unable to save a safety copy. Your current data is unchanged. Check disk space and permissions.',
      );
    }
    return this.store.replace(source.data, source.created, resume);
  }
}
