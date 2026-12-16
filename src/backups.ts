import { projectFields } from './validation';
import { createHash, randomUUID } from 'node:crypto';
import {
  constants,
  copyFileSync,
  realpathSync,
  readFileSync,
  readSync,
  writeFileSync,
  closeSync,
  fsyncSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  renameSync,
  rmSync,
} from 'node:fs';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import * as z from 'zod';
import {
  dayStart,
  type BackupItem,
  type BackupKind,
  type BackupStatus,
  type BackupReply,
  type Data,
  type RestorePreview,
  type State,
} from './model';
import type { Tracker } from './store';
import { readData } from './rows';
import { billingSchema, overrideSchema } from './billing-model';
import { billingTables, hasBillingTables } from './billing-store';

const filePattern = /^Clockstitch-(\d{13})-(auto|manual|safety|import|upgrade)-[a-f0-9]{8}\.sqlite$/;
const baseTables = ['clockstitch_backup', 'preferences', 'projects', 'sessions'];
const maxBackupBytes = 256 * 1024 * 1024;
const sqliteMagic = Buffer.from('SQLite format 3\0');
const tableColumns: Record<string, readonly string[]> = {
  clockstitch_backup: ['version', 'created', 'kind', 'checksum'],
  preferences: ['key', 'value'],
  projects: ['id', 'name', 'color', 'icon', 'pinned', 'archived'],
  sessions: ['id', 'projectId', 'start', 'end', 'note'],
  billing_defaults: ['effective', 'rounding'],
  billing_overrides: ['entryId', 'minutes'],
  billing_policies: ['projectId', 'effective', 'terms'],
  billing_reviews: ['projectId', 'key', 'decision'],
};
const allowedIndexes = new Set([
  'CREATE UNIQUE INDEX one_running ON sessions(projectId) WHERE end IS NULL',
  'CREATE INDEX by_time ON sessions(projectId,start,end)',
  'CREATE INDEX by_end ON sessions(end,start)',
  'CREATE INDEX by_project_end ON sessions(projectId,end)',
]);
const safeChecks =
  /\bCHECK\s*\(\s*(?:end\s+IS\s+NULL\s+OR\s+end\s*>=\s*start|minutes\s+BETWEEN\s+0\s+AND\s+60000000|decision\s+IN\s*\(\s*'bill'\s*,\s*'exclude'\s*\))\s*\)/gi;
const noFollow = process.platform === 'win32' ? 0 : constants.O_NOFOLLOW;
// Older builds can still restore a plain profile. They must reject a billing
// backup rather than silently lose its rates, history or explicit overrides.
function backupVersion(data: Data) {
  return data.billing || data.entries.some((e) => e.billableMinutes !== undefined) ? 2 : 1;
}
const hour = 3600000;
const id = z.number().int().positive();
const instant = z.number().int().nonnegative().max(8640000000000000);
const session = z.strictObject({
  id,
  projectId: id,
  start: instant,
  end: instant.nullable(),
  note: z.string().max(500),
  billableMinutes: overrideSchema.optional(),
});
const content = z.strictObject({
  projects: z.array(z.strictObject({ ...projectFields, id, archived: z.boolean() })),
  billing: billingSchema.optional(),
  settings: z.strictObject({
    seconds: z.boolean(),
    shortcuts: z.boolean(),
    sundayStart: z.boolean(),
  }),
});
const invalid = 'Choose an intact Clockstitch backup. This file is damaged or has an unsupported format.';
function fingerprint(data: Data, created: number, kind: BackupKind) {
  // Preserve the format-1 and format-2 JSON byte stream, including the order and brackets
  // of its entries array, without allocating one string for the whole history.
  const hash = createHash('sha256');
  hash.update(JSON.stringify([backupVersion(data), created, kind, data.projects]).slice(0, -1));
  hash.update(',[');
  const batch = 1024;
  for (let i = 0; i < data.entries.length; i += batch) {
    if (i) hash.update(',');
    hash.update(JSON.stringify(data.entries.slice(i, i + batch)).slice(1, -1));
  }
  const { seconds, shortcuts, sundayStart } = data.settings;
  hash.update('],');
  hash.update(
    JSON.stringify([seconds, shortcuts, sundayStart, ...(data.billing ? [data.billing] : [])]).slice(1),
  );
  return hash.digest('hex');
}

function validateRows(data: Data) {
  const { entries, ...metadata } = data;
  if (!content.safeParse(metadata).success || !Array.isArray(entries)) throw Error(invalid);
  const projects = new Map(data.projects.map((p) => [p.id, p]));
  // A file can replace tables and remove primary and foreign key constraints.
  // Check uniqueness and references independently before offering a restore.
  if (
    projects.size !== data.projects.length ||
    new Set(data.entries.map((e) => e.id)).size !== data.entries.length
  )
    throw Error(invalid);
  if (data.billing) {
    const { defaults, policies, reviews } = data.billing;
    if (
      new Set(defaults.map((d) => d.effective)).size !== defaults.length ||
      new Set(policies.map((p) => p.projectId + ':' + p.effective)).size !== policies.length ||
      new Set(reviews.map((r) => r.projectId + ':' + r.key)).size !== reviews.length ||
      policies.some((p) => !projects.has(p.projectId)) ||
      reviews.some((r) => !projects.has(r.projectId))
    )
      throw Error(invalid);
  }
  const earliest = new Map<number, number>();
  // Parse one row at a time so validation never clones the entire history.
  for (const e of entries) {
    if (!session.safeParse(e).success) throw Error(invalid);
    const p = projects.get(e.projectId);
    if (
      !p ||
      (e.end === null && (p.archived || e.billableMinutes !== undefined)) ||
      (e.end !== null && e.start > e.end)
    )
      throw Error(invalid);
    // readData returns newest first. A session must end by the next start in this project.
    const next = earliest.get(e.projectId);
    if (next !== undefined && (e.end === null || e.end > next)) throw Error(invalid);
    earliest.set(e.projectId, e.start);
  }
}

function checkBackupFile(file: string) {
  if (!lstatSync(file).isFile()) throw Error(invalid);
  for (const suffix of ['-wal', '-shm', '-journal'])
    if (lstatSync(file + suffix, { throwIfNoEntry: false })) throw Error(invalid);
  const fd = openSync(file, constants.O_RDONLY | noFollow);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size < 100 || stat.size > maxBackupBytes) throw Error(invalid);
    const header = Buffer.alloc(100);
    if (readSync(fd, header, 0, 100, 0) < 100 || !header.subarray(0, 16).equals(sqliteMagic))
      throw Error(invalid);
    if (header[18] === 2 || header[19] === 2) throw Error(invalid);
  } finally {
    closeSync(fd);
  }
}

function readBackupHeader(file: string) {
  let db: DatabaseSync | undefined;
  try {
    checkBackupFile(file);
    db = new DatabaseSync(pathToFileURL(file).href + '?immutable=1', {
      readOnly: true,
      allowExtension: false,
    });
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; BEGIN;');
    const version = Number(db.prepare('PRAGMA user_version').get()?.user_version) || 1;
    if (version !== 1 && version !== 2) throw Error(invalid);
    const expected = version === 1 ? baseTables : [...billingTables, ...baseTables];
    const listed = db
      .prepare(
        "SELECT name, type FROM pragma_table_list WHERE schema='main' AND name NOT LIKE 'sqlite_%' ORDER BY name",
      )
      .all();
    const schemas = db
      .prepare("SELECT type, name, sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%'")
      .all();
    if (
      listed.length !== expected.length ||
      listed.some((table, i) => table.name !== expected[i] || table.type !== 'table') ||
      schemas.some((row) => {
        const sql = String(row.sql ?? '')
          .replace(/\s+/g, ' ')
          .trim();
        if (row.type === 'table') return /\bCHECK\b/i.test(sql.replace(safeChecks, ''));
        if (row.type === 'index') return row.sql !== null && !allowedIndexes.has(sql);
        return true;
      }) ||
      expected.some((table) => {
        const cols = db!.prepare('PRAGMA table_xinfo(' + table + ')').all();
        const want = tableColumns[table];
        return cols.length !== want.length || cols.some((c, i) => c.name !== want[i] || c.hidden !== 0);
      }) ||
      db.prepare("SELECT 1 FROM preferences WHERE key IN ('connector','control') AND value<>0").get() ||
      db.prepare('SELECT 1 FROM preferences GROUP BY key HAVING COUNT(*)>1').get() ||
      (version === 2 &&
        (db.prepare('SELECT 1 FROM billing_overrides GROUP BY entryId HAVING COUNT(*)>1').get() ||
          db
            .prepare(
              `SELECT 1 FROM billing_overrides b LEFT JOIN sessions s ON s.id=b.entryId
               WHERE s.id IS NULL OR b.minutes IS NULL LIMIT 1`,
            )
            .get() ||
          db.prepare('SELECT 1 FROM billing_defaults WHERE length(rounding)>2048 LIMIT 1').get() ||
          db.prepare('SELECT 1 FROM billing_policies WHERE length(terms)>4096 LIMIT 1').get())) ||
      db.prepare('PRAGMA quick_check(1)').get()?.quick_check !== 'ok' ||
      db.prepare('PRAGMA foreign_key_check').get()
    )
      throw Error(invalid);
    const rows = db.prepare('SELECT version,created,kind,checksum FROM clockstitch_backup').all();
    if (rows.length !== 1 || rows[0].version !== version) throw Error(invalid);
    const created = instant.parse(rows[0].created);
    const kind = z.enum(['auto', 'manual', 'safety', 'import', 'upgrade']).parse(rows[0].kind);
    const checksum = z
      .string()
      .regex(/^[0-9a-f]{64}$/)
      .parse(rows[0].checksum);
    return { db, created, kind, checksum, version };
  } catch {
    db?.close();
    throw Error(invalid);
  }
}

export function readBackup(file: string) {
  const { db, created, kind, checksum, version } = readBackupHeader(file);
  try {
    const data = readData(db);
    if (version !== backupVersion(data) || checksum !== fingerprint(data, created, kind))
      throw Error(invalid);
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

const copyRecord = z.strictObject({
  file: z.string().regex(filePattern),
  checksum: z.string().regex(/^[a-f0-9]{64}$/),
});
type CopyRecord = z.infer<typeof copyRecord>;
const copySettings = z.strictObject({
  folder: z.string().refine(isAbsolute),
  copiedAt: instant.optional(),
  pending: z.array(copyRecord),
  cleanup: z.boolean(),
  managed: z.array(copyRecord),
});

function canonicalPath(path: string) {
  try {
    return realpathSync.native(path);
  } catch {
    return realpathSync(path);
  }
}

// Device-only preferences and retry queue. Never include these in a restored database.
class BackupCopies {
  private settings?: z.infer<typeof copySettings>;
  private warning = '';
  private queueDirty = false;
  private readonly config: string;
  constructor(
    private local: string,
    private clock: () => number,
  ) {
    this.config = join(local, '..', 'backup-destination.json');
    try {
      const stat = lstatSync(this.config, { throwIfNoEntry: false });
      if (stat) {
        if (!stat.isFile()) throw Error('Invalid destination configuration.');
        this.settings = copySettings.parse(JSON.parse(readFileSync(this.config, 'utf8')));
      }
    } catch {
      this.warning = 'Cannot read the backup destination. Choose a folder again.';
    }
  }
  get status() {
    if (!this.settings && !this.warning) return undefined;
    return {
      folder: this.settings?.folder ?? '',
      cleanup: this.settings?.cleanup ?? false,
      copiedAt: this.settings?.copiedAt,
      warning: this.warning,
    };
  }
  private save(next: typeof this.settings) {
    const temp = this.config + '.' + randomUUID() + '.partial';
    try {
      if (next) {
        writeFileSync(temp, JSON.stringify(next), { flag: 'wx', mode: 0o600, flush: true });
        renameSync(temp, this.config);
      } else rmSync(this.config, { force: true });
      this.settings = next;
      this.queueDirty = false;
    } finally {
      rmSync(temp, { force: true });
    }
  }
  private resolveFolder(path: string) {
    if (!path) throw Error('Choose an existing folder.');
    const folder = canonicalPath(path);
    const stat = lstatSync(folder);
    if (!stat.isDirectory()) throw Error('Choose an existing folder.');
    const dataDir = canonicalPath(dirname(this.local));
    const rel = relative(dataDir, folder);
    if (!rel || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep)))
      throw Error('Choose a folder outside the local Backups folder and data directory.');
    return { folder, dev: stat.dev, ino: stat.ino };
  }
  private verifyFolder(expected: { folder: string; dev: number; ino: number }) {
    const current = this.resolveFolder(expected.folder);
    if (current.folder !== expected.folder || current.dev !== expected.dev || current.ino !== expected.ino)
      throw Error('Destination changed.');
  }
  select(path: string | null, cleanup: boolean) {
    const folder = path === null ? null : this.resolveFolder(path).folder;
    const existing = folder && folder === this.settings?.folder ? this.settings : undefined;
    this.save(folder ? { pending: [], managed: [], ...existing, folder, cleanup } : undefined);
    this.warning = '';
  }
  private publish(destination: { folder: string; dev: number; ino: number }, file: string, checksum: string) {
    const { folder } = destination;
    this.verifyFolder(destination);
    const source = join(this.local, file);
    const target = join(folder, file);
    if (lstatSync(target, { throwIfNoEntry: false })) {
      if (readBackup(target).checksum !== checksum) throw Error('Backup name conflict.');
      return;
    }
    const temp = join(folder, '.Clockstitch-' + randomUUID() + '.partial');
    // A retry may happen after the source was edited or replaced. Validate it
    // before any bytes enter the selected sync folder.
    if (readBackup(source).checksum !== checksum) throw Error(invalid);
    try {
      this.verifyFolder(destination);
      copyFileSync(source, temp, constants.COPYFILE_EXCL);
      if (readBackup(temp).checksum !== checksum) throw Error(invalid);
      const fd = openSync(temp, process.platform === 'win32' ? 'r+' : constants.O_RDWR | noFollow);
      try {
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      this.verifyFolder(destination);
      renameSync(temp, target);
    } finally {
      try {
        rmSync(temp, { force: true });
      } catch {
        /* Sync clients or antivirus on Windows may briefly hold the partial file. */
      }
    }
  }
  // Only manage automatic files published by this installation. Never discover
  // deletion candidates by scanning a shared folder or guessing from a name.
  private prune(destination: { folder: string; dev: number; ino: number }, managed: CopyRecord[]) {
    const { folder } = destination;
    const days = new Set<number>();
    let failed = false;
    // Missing files must not push the remaining recovery points out of retention.
    const available = managed
      .map((record) => {
        const match = filePattern.exec(record.file);
        return match && match[2] === 'auto' ? { record, created: Number(match[1]) } : undefined;
      })
      .filter(
        (item): item is { record: CopyRecord; created: number } =>
          !!item && !!lstatSync(join(folder, item.record.file), { throwIfNoEntry: false })?.isFile(),
      )
      .sort((a, b) => b.created - a.created || b.record.file.localeCompare(a.record.file));
    const kept = available
      .filter(({ record, created }, index) => {
        const day = dayStart(created);
        const daily = !days.has(day) && days.size < 8;
        days.add(day);
        if (index < 5 || daily) return true;
        try {
          this.verifyFolder(destination);
          const path = join(folder, record.file);
          const backup = readBackup(path);
          if (backup.kind !== 'auto' || backup.checksum !== record.checksum || backup.created !== created) {
            failed = true;
            return false;
          }
          this.verifyFolder(destination);
          rmSync(path);
          return false;
        } catch {
          failed = true;
          return true;
        }
      })
      .map(({ record }) => record);
    return { kept, failed };
  }
  // Copy failures must not turn a successful local backup, restore or import into a failure.
  flush(newCopy?: CopyRecord) {
    const settings = this.settings;
    // A cleanup warning alone is retried with the next backup, not on every idle check.
    if (!settings || (!newCopy && !settings.pending.length)) return false;
    const previousJson = JSON.stringify(settings);
    const previousWarning = this.warning;
    // Keep the job in memory if the configuration file is temporarily locked.
    // Persist it before touching the destination, even on an idle retry.
    if (newCopy) {
      settings.pending.push(newCopy);
      this.queueDirty = true;
    }
    let next = settings;
    try {
      if (this.queueDirty) this.save(settings);
      const pending = next.pending.filter(({ file }) =>
        lstatSync(join(this.local, file), { throwIfNoEntry: false })?.isFile(),
      );
      const { folder } = next;
      const destination = this.resolveFolder(folder);
      if (destination.folder !== folder) throw Error('Destination changed.');
      const remaining: CopyRecord[] = [];
      const managed = new Map(next.managed.map((record) => [record.file, record]));
      let copiedAt = next.copiedAt;
      for (const item of pending) {
        try {
          this.publish(destination, item.file, item.checksum);
          if (next.cleanup && item.file.includes('-auto-')) managed.set(item.file, item);
          copiedAt = this.clock();
        } catch {
          remaining.push(item);
        }
      }
      this.verifyFolder(destination);
      const { kept, failed } = next.cleanup
        ? this.prune(destination, [...managed.values()])
        : { kept: next.managed, failed: false };
      next = { ...next, copiedAt, pending: remaining, managed: kept };
      if (JSON.stringify(next) !== JSON.stringify(this.settings)) this.save(next);
      this.warning = remaining.length
        ? 'Some backups could not be copied. Check space and permissions. Clockstitch will retry.'
        : failed
          ? 'Could not clean up older automatic copies. Check the backup destination.'
          : '';
    } catch {
      this.warning =
        'Cannot save backup copies. Check the folder and its permissions. Clockstitch will retry.';
    }
    return JSON.stringify(this.settings) !== previousJson || this.warning !== previousWarning;
  }
}

function ensureFolder(folder: string) {
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  if (!lstatSync(folder).isDirectory()) throw Error('The backup folder is unavailable.');
}

// Connection credentials, history and desktop alert receipts are local to this device.
export function saveLocalBackup(
  folder: string,
  kind: BackupKind,
  created: number,
  writeSnapshot: (file: string) => void,
) {
  ensureFolder(folder);
  const suffix = randomUUID().slice(0, 8);
  const file = `Clockstitch-${created}-${kind}-${suffix}.sqlite`;
  const temporary = join(folder, '.' + file + '.partial');
  let checksum: string;
  try {
    writeSnapshot(temporary);
    const copy = new DatabaseSync(temporary);
    try {
      copy.exec(`PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL; PRAGMA secure_delete=ON;
          BEGIN;
          DROP TABLE IF EXISTS clients;
          DROP TABLE IF EXISTS activity;
          DROP TABLE IF EXISTS time_requests;
          DROP TABLE IF EXISTS budget_alerts;
          DELETE FROM preferences WHERE key IN ('connector','control');
          CREATE TABLE clockstitch_backup(version INTEGER, created INTEGER, kind TEXT, checksum TEXT);
        `);
      // The UI may commit another change during VACUUM. Hash and validate
      // the exact standalone snapshot we are about to publish.
      const snapshot = readData(copy);
      validateRows(snapshot);
      const version = backupVersion(snapshot);
      if (version === 1 && hasBillingTables(copy)) {
        // An orphan override would otherwise disappear in the session join.
        if (copy.prepare('SELECT 1 FROM billing_overrides LIMIT 1').get()) throw Error(invalid);
        for (const table of billingTables) copy.exec('DROP TABLE ' + table);
      }
      copy.exec('PRAGMA user_version=' + version);
      checksum = fingerprint(snapshot, created, kind);
      copy.prepare('INSERT INTO clockstitch_backup VALUES(?,?,?,?)').run(version, created, kind, checksum);
      copy.exec('COMMIT');
    } finally {
      copy.close();
    }
    const verified = readBackup(temporary);
    if (verified.checksum !== checksum) throw Error('Backup verification failed.');
    const fd = openSync(temporary, 'r+');
    try {
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(temporary, join(folder, file));
  } finally {
    rmSync(temporary, { force: true });
  }
  return { file, created, checksum };
}

export class Backups {
  private copies: BackupCopies;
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
    this.copies = new BackupCopies(this.folder, clock);
  }
  setDestination(path: string | null, cleanup = true) {
    if (path) this.ensure();
    this.copies.select(path, cleanup);
    if (path) this.create('manual');
  }
  ensure() {
    ensureFolder(this.folder);
  }
  clearInterrupted() {
    this.ensure();
    for (const file of readdirSync(this.folder)) {
      // Only a newly started single-instance backup worker calls this.
      if (
        /^\.Clockstitch-\d{13}-(auto|manual|safety|import|upgrade)-[a-f0-9]{8}\.sqlite\.partial(?:-journal|-wal|-shm)?$/.test(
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
  failure(error: unknown): BackupReply {
    return { error: error instanceof Error ? error.message : 'Backup failed.', status: this.status() };
  }
  status(): BackupStatus {
    try {
      return { items: this.list(), warning: this.warning, destination: this.copies.status };
    } catch {
      return {
        items: [],
        warning: 'Cannot open the local Backups folder. Check its permissions and available space.',
        destination: this.copies.status,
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
    const saved = saveLocalBackup(this.folder, kind, this.clock(), (file) => this.store.writeSnapshot(file));
    if (kind === 'auto') this.finishAutomatic();
    this.copies.flush({ file: saved.file, checksum: saved.checksum });
    return saved;
  }
  // Called at launch, on a 30-second timer and before shutdown. Unchanged idle stores cost no writes.
  automatic(data: Data): boolean {
    const retried = this.copies.flush();
    return this.checkLocal(data) || retried;
  }
  private checkLocal(data: Data): boolean {
    const active = data.entries.some((e) => e.end === null);
    const now = this.clock();
    if (
      !data.projects.length &&
      !data.billing &&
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
