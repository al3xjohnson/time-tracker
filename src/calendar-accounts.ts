import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { dayStart, addDays } from './model';
import type { CalendarAccount, CalendarTask, Meeting, Provider } from './meetings';
import { AccessLost, fetchCalendar, listCalendars, renew, type Grant, type Client } from './providers';

export type AccountIO = {
  login: (client: Client, signal: AbortSignal) => Promise<{ access: string; refresh: string }>;
  encrypt: (data: string) => Promise<Buffer>;
  decrypt: (data: Buffer) => Promise<string>;
};
type Account = {
  id: string;
  provider: Provider;
  label: string;
  identity: string | null;
  credentials: Uint8Array;
  shared: number;
};
type Feed = {
  id: string;
  remote: string | null;
  name: string;
  isPrimary: number;
  enabled: number;
  projectId: number | null;
  synced: number;
  failed: number;
};
const unavailable = 'Calendar unavailable. Check your connection or reconnect this account.';
const stale = 'Calendar list changed. Reopen the calendar settings and try again.';
const busy = 'Calendar is busy. Wait for sync to finish and try again.';
const missing = 'Could not update this calendar. Check access and sync again.';

export function transaction(db: DatabaseSync, update: () => void) {
  db.exec('BEGIN IMMEDIATE');
  try {
    update();
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function insertEvents(db: DatabaseSync, source: string, events: Meeting[]) {
  const insert = db.prepare('INSERT OR REPLACE INTO events VALUES(?,?,?,?,?,?)');
  for (const e of events) insert.run(source, e.key, e.series, e.title, e.start, e.end);
}

export class CalendarAccounts {
  private busy = new Set<string>();
  private errors = new Set<string>();
  private signingIn = false;
  constructor(
    private db: DatabaseSync,
    private io: AccountIO,
    private stop: AbortSignal,
    private clock: () => number,
  ) {
    db.exec('PRAGMA foreign_keys=ON');
    transaction(db, () => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS connections(
          id TEXT PRIMARY KEY,provider TEXT NOT NULL,identity TEXT,label TEXT NOT NULL,
          credentials BLOB NOT NULL, shared INTEGER NOT NULL, UNIQUE(provider,identity));
        CREATE TABLE IF NOT EXISTS calendars(
          id TEXT PRIMARY KEY,accountId TEXT NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
          remote TEXT,name TEXT NOT NULL,isPrimary INTEGER NOT NULL,
          enabled INTEGER NOT NULL DEFAULT 0,projectId INTEGER,synced INTEGER NOT NULL DEFAULT 0,
          failed INTEGER NOT NULL DEFAULT 0, UNIQUE(accountId,remote));
        CREATE TRIGGER IF NOT EXISTS remove_events AFTER DELETE ON calendars
          BEGIN DELETE FROM events WHERE source=OLD.id; END;
      `);
      // Older grants lack calendar discovery and an account identifier. Keep their
      // default endpoint and cache until the user explicitly replaces the link.
      if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='accounts'").get()) {
        for (const old of db.prepare('SELECT * FROM accounts').all()) {
          const account = randomUUID(),
            calendar = randomUUID();
          db.prepare("INSERT INTO connections VALUES(?,?,NULL,'Existing connection',?,0)").run(
            account,
            old.source,
            old.credentials,
          );
          db.prepare(
            "INSERT INTO calendars(id,accountId,name,isPrimary,enabled,synced) VALUES(?,?,'Default calendar',1,1,?)",
          ).run(calendar, account, old.synced);
          db.prepare('UPDATE events SET source=? WHERE source=?').run(calendar, old.source);
        }
        db.exec('DROP TABLE accounts');
      }
    });
  }

  private account(id: string) {
    const row = this.db.prepare('SELECT * FROM connections WHERE id=?').get(id);
    if (!row) throw Error(stale);
    return row as Account;
  }
  private feeds(id: string) {
    return this.db
      .prepare('SELECT * FROM calendars WHERE accountId=? ORDER BY isPrimary DESC,name COLLATE NOCASE,id')
      .all(id) as Feed[];
  }
  status(active: Set<number>): CalendarAccount[] {
    return this.db
      .prepare('SELECT id,provider,label,identity,shared FROM connections ORDER BY rowid')
      .all()
      .map((row) => {
        const { id, provider, label, identity, shared } = row as Omit<Account, 'credentials'>;
        const calendars = this.feeds(id).map((f) => ({
          id: f.id,
          name: f.name,
          primary: !!f.isPrimary,
          enabled: !!f.enabled,
          synced: f.synced,
          projectId: f.projectId && active.has(f.projectId) ? f.projectId : undefined,
          error: f.failed ? missing : undefined,
        }));
        return {
          id,
          provider,
          label,
          legacy: !identity,
          shared: !!shared,
          calendars,
          error: this.errors.has(id)
            ? unavailable
            : calendars.some((f) => f.error)
              ? 'Some calendars could not sync. Check Manage calendars.'
              : undefined,
        };
      });
  }
  private async grant(account: Account) {
    const data = await this.io.decrypt(Buffer.from(account.credentials));
    this.stop.throwIfAborted();
    const grant: Grant & { accountId?: string } = JSON.parse(data);
    if (
      grant.provider !== account.provider ||
      (grant.accountId ?? null) !== (account.identity ? account.id : null)
    )
      throw Error();
    return grant;
  }
  private reconcile(id: string, items: Awaited<ReturnType<typeof listCalendars>>['items']) {
    const keep = new Set(items.map((e) => e.id));
    const remove = this.db.prepare('DELETE FROM calendars WHERE id=? AND accountId=?');
    for (const f of this.feeds(id)) if (!f.remote || !keep.has(f.remote)) remove.run(f.id, id);
    const save = this.db.prepare(`INSERT INTO calendars(id,accountId,remote,name,isPrimary) VALUES(?,?,?,?,?)
      ON CONFLICT(accountId,remote) DO UPDATE SET name=excluded.name,isPrimary=excluded.isPrimary`);
    for (const f of items) save.run(randomUUID(), id, f.id, f.name, +f.primary);
  }
  async connect(task: Extract<CalendarTask, { op: 'connect' | 'addAccount' | 'reconnect' }>) {
    if (this.signingIn) throw Error(busy);
    const source = task.op === 'connect' ? undefined : this.account(task.accountId);
    const prior = task.op === 'reconnect' ? source : undefined;
    if (source && this.busy.has(source.id)) throw Error(busy);
    this.signingIn = true;
    if (source) this.busy.add(source.id);
    try {
      const registration = task.op === 'connect' ? task : await this.grant(source!);
      const { provider, clientId, secret } = registration;
      const shared = provider === 'outlook' && !!task.shared;
      const client: Client = { provider, clientId, secret, shared };
      const token = await this.io.login(client, this.stop);
      this.stop.throwIfAborted();
      const list = await listCalendars(provider, token.access);
      this.stop.throwIfAborted();
      if (prior?.identity && prior.identity !== list.identity)
        return { error: 'Choose the original account to reconnect, or add a different account.' };
      const id = prior?.id ?? randomUUID();
      if (
        this.db
          .prepare('SELECT 1 FROM connections WHERE provider=? AND identity=? AND id<>?')
          .get(provider, list.identity, id)
      )
        return { error: 'This account is already connected. Use Manage calendars to change its selections.' };
      const encrypted = await this.io.encrypt(
        JSON.stringify({ ...client, refresh: token.refresh, accountId: id }),
      );
      this.stop.throwIfAborted();
      transaction(this.db, () => {
        this.db
          .prepare(
            `INSERT INTO connections VALUES(?,?,?,?,?,?)
          ON CONFLICT(id) DO UPDATE SET identity=excluded.identity,label=excluded.label,credentials=excluded.credentials,shared=excluded.shared`,
          )
          .run(id, provider, list.identity, list.label, encrypted, +shared);
        this.reconcile(id, list.items);
      });
      this.errors.delete(id);
      return { accountId: id };
    } catch {
      return {
        error:
          'Could not connect. Check the app registration, browser approval and secure credential storage.',
      };
    } finally {
      if (source) this.busy.delete(source.id);
      this.signingIn = false;
    }
  }
  disconnect(id: string) {
    if (this.busy.has(id)) throw Error(busy);
    if (!this.db.prepare('DELETE FROM connections WHERE id=?').run(id).changes) throw Error(stale);
    this.errors.delete(id);
  }
  async select(task: Extract<CalendarTask, { op: 'select' }>, active: Set<number>) {
    const id = task.accountId;
    if (this.busy.has(id)) throw Error(busy);
    const feeds = this.feeds(id);
    const choices = new Map(task.calendars.map((c) => [c.id, c]));
    if (
      !feeds.length ||
      choices.size !== feeds.length ||
      choices.size !== task.calendars.length ||
      feeds.some((f) => !choices.has(f.id))
    )
      throw Error(stale);
    if (task.calendars.some((c) => c.projectId && !active.has(c.projectId)))
      throw Error('Choose an active project or leave the default empty.');
    const update = this.db.prepare(
      'UPDATE calendars SET enabled=?,projectId=?,failed=CASE WHEN ? THEN failed ELSE 0 END,synced=CASE WHEN ? THEN synced ELSE 0 END WHERE id=? AND accountId=?',
    );
    let added = false;
    transaction(this.db, () => {
      for (const f of feeds) {
        const choice = choices.get(f.id)!;
        const enabled = +choice.enabled;
        update.run(enabled, choice.projectId ?? null, enabled, enabled, f.id, id);
        if (!enabled) this.db.prepare('DELETE FROM events WHERE source=?').run(f.id);
        else if (!f.enabled) added = true;
      }
    });
    if (!task.calendars.some((c) => c.enabled)) this.errors.delete(id);
    if (added) await this.sync(id, false);
  }
  poll(publish: () => void) {
    for (const row of this.db.prepare('SELECT DISTINCT accountId FROM calendars WHERE enabled=1').all()) {
      const id = String(row.accountId);
      if (!this.busy.has(id)) void this.sync(id, false).then(publish, publish);
    }
  }
  async sync(id: string, discover = true) {
    if (this.busy.has(id)) throw Error(busy);
    const account = this.account(id);
    this.busy.add(id);
    try {
      const grant = await this.grant(account);
      const token = await renew(grant);
      this.stop.throwIfAborted();
      if (grant.refresh !== token.refresh) {
        const encrypted = await this.io.encrypt(JSON.stringify({ ...grant, refresh: token.refresh }));
        this.stop.throwIfAborted();
        this.db.prepare('UPDATE connections SET credentials=? WHERE id=?').run(encrypted, id);
      }
      if (discover && account.identity) {
        const list = await listCalendars(account.provider, token.access);
        this.stop.throwIfAborted();
        if (list.identity !== account.identity) throw Error();
        transaction(this.db, () => {
          this.db.prepare('UPDATE connections SET label=? WHERE id=?').run(list.label, id);
          this.reconcile(id, list.items);
        });
      }
      this.errors.delete(id);
      const day = dayStart(this.clock());
      for (const f of this.feeds(id)) {
        if (!f.enabled) continue;
        try {
          const events = await fetchCalendar(
            account.provider,
            token.access,
            addDays(day, -30),
            addDays(day, 31),
            f.remote ?? undefined,
          );
          this.stop.throwIfAborted();
          transaction(this.db, () => {
            this.db.prepare('DELETE FROM events WHERE source=?').run(f.id);
            insertEvents(this.db, f.id, events);
            this.db.prepare('UPDATE calendars SET synced=?,failed=0 WHERE id=?').run(this.clock(), f.id);
          });
        } catch (error) {
          this.stop.throwIfAborted();
          transaction(this.db, () => {
            if (error instanceof AccessLost) this.db.prepare('DELETE FROM events WHERE source=?').run(f.id);
            this.db.prepare('UPDATE calendars SET failed=1 WHERE id=?').run(f.id);
          });
        }
      }
    } catch {
      this.errors.add(id);
      throw Error(unavailable);
    } finally {
      this.busy.delete(id);
    }
  }
}
