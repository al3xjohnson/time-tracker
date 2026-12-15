import { createCipheriv, createDecipheriv, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type { Meeting } from './meetings';

export type Protection = {
  encrypt(data: string): Promise<Buffer>;
  decrypt(data: Buffer): Promise<{ result: string; shouldReEncrypt: boolean }>;
};

export function transaction(db: DatabaseSync, update: () => void) {
  db.exec('BEGIN IMMEDIATE');
  try {
    update();
    db.exec('COMMIT');
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw error;
  }
}

const prefix = 'clockstitch-calendar-v1:';
const unavailable = 'Could not unlock calendar storage. Check secure storage and reopen Clockstitch.';

// One OS-wrapped data key keeps synchronous SQLite transactions independent of
// Keychain prompts. OAuth grants are protected separately, directly by the OS.
export class CalendarStorage {
  private key?: Buffer;
  private creating?: Promise<void>;
  private constructor(
    readonly db: DatabaseSync,
    private protection: Protection,
  ) {}

  static async open(file: string, protection: Protection) {
    const db = new DatabaseSync(file);
    const storage = new CalendarStorage(db, protection);
    try {
      db.exec(
        'PRAGMA secure_delete=ON; PRAGMA foreign_keys=ON; PRAGMA temp_store=MEMORY; PRAGMA trusted_schema=OFF;',
      );
      const version = db.prepare('PRAGMA user_version').get()!.user_version;
      if (version === 0) {
        // Wait for secure storage before touching a legacy cache. No key is
        // requested for a new profile until it actually links or imports data.
        // Finish any old WAL checkpoint before rewriting plaintext pages.
        db.exec('PRAGMA journal_mode=DELETE');
        const tables = db
          .prepare(
            "SELECT name FROM sqlite_schema WHERE type='table' AND name IN ('events','accounts','connections')",
          )
          .all();
        const populated = tables.some(({ name }) => db.prepare('SELECT 1 FROM ' + name + ' LIMIT 1').get());
        const pair = populated ? await storage.generate() : undefined;
        transaction(db, () => storage.upgrade(pair));
      } else if (version === 1) {
        const row = db.prepare('SELECT wrapped FROM calendar_key WHERE id=1').get();
        if (row) {
          const { result, shouldReEncrypt } = await protection.decrypt(
            Buffer.from(row.wrapped as Uint8Array),
          );
          if (!result.startsWith(prefix)) throw Error(unavailable);
          storage.key = Buffer.from(result.slice(prefix.length), 'base64');
          if (storage.key.length !== 32) throw Error(unavailable);
          if (shouldReEncrypt) {
            const wrapped = await protection.encrypt(result);
            db.prepare('UPDATE calendar_key SET wrapped=? WHERE id=1').run(wrapped);
          }
        } else if (db.prepare('SELECT 1 FROM connections UNION ALL SELECT 1 FROM events LIMIT 1').get()) {
          throw Error(unavailable);
        }
      } else throw Error(unavailable);
      return storage;
    } catch {
      storage.close();
      throw Error(unavailable);
    }
  }

  private async generate() {
    const key = randomBytes(32);
    const wrapped = await this.protection.encrypt(prefix + key.toString('base64'));
    return { key, wrapped };
  }

  // Concurrent first imports and sign-ins must use the same key. A failed
  // write must leave the next attempt free to try again.
  async ensureKey() {
    if (this.key) return;
    this.creating ??= this.generate().then((pair) => this.saveKey(pair));
    try {
      await this.creating;
    } catch {
      throw Error(unavailable);
    } finally {
      this.creating = undefined;
    }
  }

  private saveKey({ key, wrapped }: { key: Buffer; wrapped: Buffer }) {
    this.db.prepare('INSERT INTO calendar_key VALUES(1,?)').run(wrapped);
    this.key = key;
  }

  close() {
    this.key?.fill(0);
    this.key = undefined;
    this.db.close();
  }

  // The provider's primary ID can be an email address. Key the lookup so
  // a database copy cannot be used to check guesses against a public hash.
  identity(digest: string) {
    const lookupKey = createHmac('sha256', this.key!).update('calendar-identity').digest();
    return createHmac('sha256', lookupKey).update(digest).digest('hex');
  }

  // Bind each value to its purpose and row so moving a valid ciphertext
  // to another account, feed or meeting fails authentication.
  private seal(context: string[], value: unknown) {
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key!, nonce);
    cipher.setAAD(Buffer.from(JSON.stringify(context)));
    return Buffer.concat([nonce, cipher.update(JSON.stringify(value)), cipher.final(), cipher.getAuthTag()]);
  }

  private read<T>(context: string[], bytes: Uint8Array): T {
    try {
      const cipher = createDecipheriv('aes-256-gcm', this.key!, bytes.subarray(0, 12));
      cipher.setAAD(Buffer.from(JSON.stringify(context)));
      cipher.setAuthTag(bytes.subarray(-16));
      return JSON.parse(Buffer.concat([cipher.update(bytes.subarray(12, -16)), cipher.final()]).toString());
    } catch {
      throw Error(unavailable);
    }
  }

  sealLabel(id: string, label: string) {
    return this.seal(['label', id], label);
  }
  label(id: string, bytes: Uint8Array) {
    return this.read<string>(['label', id], bytes);
  }
  sealFeed(account: string, id: string, name: string, remote: string | null) {
    return this.seal(['calendar', account, id], { name, remote });
  }
  feed(account: string, id: string, bytes: Uint8Array) {
    return this.read<{ name: string; remote: string | null }>(['calendar', account, id], bytes);
  }
  insertEvents(source: string, events: Meeting[]) {
    const insert = this.db.prepare('INSERT OR REPLACE INTO events VALUES(?,?,?,?)');
    for (const { key, series, title, start, end } of events)
      insert.run(source, key, series, this.seal(['event', source, key, series], { title, start, end }));
  }
  event(source: string, key: string, series: string, bytes: Uint8Array) {
    return this.read<Pick<Meeting, 'title' | 'start' | 'end'>>(['event', source, key, series], bytes);
  }

  private upgrade(pair?: { key: Buffer; wrapped: Buffer }) {
    const db = this.db;
    // Read the two preview formats in memory. Replacing their tables and
    // indexes with secure_delete enabled also scrubs the old SQLite pages.
    const old = (table: string) =>
      db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(table)
        ? db.prepare('SELECT * FROM ' + table + ' ORDER BY rowid').all()
        : [];
    const accounts = old('accounts'),
      connections = old('connections'),
      calendars = old('calendars'),
      events = old('events');
    db.exec(`
      DROP TABLE IF EXISTS calendars;
      DROP TABLE IF EXISTS connections;
      DROP TABLE IF EXISTS accounts;
      DROP TABLE IF EXISTS events;
      CREATE TABLE calendar_key(id INTEGER PRIMARY KEY CHECK(id=1), wrapped BLOB NOT NULL);
      CREATE TABLE connections(
        id TEXT PRIMARY KEY,provider TEXT NOT NULL,identity TEXT,label BLOB NOT NULL,
        credentials BLOB NOT NULL,shared INTEGER NOT NULL,UNIQUE(provider,identity));
      CREATE TABLE calendars(
        id TEXT PRIMARY KEY,accountId TEXT NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
        details BLOB NOT NULL,isPrimary INTEGER NOT NULL,enabled INTEGER NOT NULL DEFAULT 0,
        projectId INTEGER,synced INTEGER NOT NULL DEFAULT 0,failed INTEGER NOT NULL DEFAULT 0);
      CREATE INDEX account_calendars ON calendars(accountId);
      CREATE TABLE events(source TEXT, key TEXT, series TEXT, details BLOB NOT NULL, PRIMARY KEY(source,key));
      CREATE INDEX series_events ON events(source,series);
      CREATE TRIGGER remove_events AFTER DELETE ON calendars BEGIN DELETE FROM events WHERE source=OLD.id; END;
      CREATE TABLE IF NOT EXISTS decisions(key TEXT PRIMARY KEY, skipped INTEGER DEFAULT 0, later INTEGER, prompted INTEGER);
      CREATE TABLE IF NOT EXISTS projects(series TEXT PRIMARY KEY,projectId INTEGER);
      CREATE TABLE IF NOT EXISTS settings(id INTEGER PRIMARY KEY,after INTEGER,daily INTEGER,time TEXT,lastDay TEXT);
      PRAGMA user_version=1;
    `);
    if (pair) this.saveKey(pair);
    const sources = new Map<string, string>();
    for (const account of accounts) {
      const accountId = randomUUID(),
        id = randomUUID();
      sources.set(String(account.source), id);
      connections.push({
        id: accountId,
        provider: account.source,
        identity: null,
        label: 'Existing connection',
        credentials: account.credentials,
        shared: 0,
      });
      calendars.push({
        id,
        accountId,
        name: 'Default calendar',
        remote: null,
        isPrimary: 1,
        enabled: 1,
        projectId: null,
        synced: account.synced,
        failed: 0,
      });
    }
    const save = db.prepare('INSERT INTO connections VALUES(?,?,?,?,?,?)');
    for (const row of connections)
      save.run(
        row.id,
        row.provider,
        row.identity ? this.identity(String(row.identity)) : null,
        this.sealLabel(String(row.id), String(row.label)),
        row.credentials,
        row.shared,
      );
    const feed = db.prepare('INSERT INTO calendars VALUES(?,?,?,?,?,?,?,?)');
    for (const row of calendars)
      feed.run(
        row.id,
        row.accountId,
        this.sealFeed(String(row.accountId), String(row.id), String(row.name), row.remote as string | null),
        row.isPrimary,
        row.enabled,
        row.projectId,
        row.synced,
        row.failed,
      );
    for (const row of events) {
      const source = String(row.source);
      this.insertEvents(sources.get(source) ?? source, [row as Meeting]);
    }
  }
}
