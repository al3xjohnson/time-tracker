import { randomUUID } from 'node:crypto';
import { CalendarStorage, transaction, type Protection } from './calendar-storage';
import { dayStart, addDays } from './model';
import { providers, type CalendarAccount, type CalendarTask, type Provider } from './meetings';
import { AccessLost, fetchCalendar, listCalendars, renew, type Grant, type Client } from './providers';

export type AccountIO = Protection & {
  clientIds?: Partial<Record<Provider, string>>;
  login: (client: Client, signal: AbortSignal) => Promise<{ access: string; refresh: string }>;
};
type Account = {
  id: string;
  provider: Provider;
  label: Uint8Array;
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

export class CalendarAccounts {
  private busy = new Set<string>();
  private errors = new Set<string>();
  private signingIn = false;
  constructor(
    private storage: CalendarStorage,
    private io: AccountIO,
    private stop: AbortSignal,
    private clock: () => number,
  ) {}
  private get db() {
    return this.storage.db;
  }
  private account(id: string) {
    const row = this.db.prepare('SELECT * FROM connections WHERE id=?').get(id);
    if (!row) throw Error(stale);
    return row as Account;
  }
  private feeds(id: string): Feed[] {
    return this.db
      .prepare('SELECT * FROM calendars WHERE accountId=?')
      .all(id)
      .map((row) => {
        const { details, ...feed } = row;
        return { ...feed, ...this.storage.feed(id, String(row.id), details as Uint8Array) } as Feed;
      })
      .sort(
        (a, b) =>
          b.isPrimary - a.isPrimary ||
          a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }) ||
          a.id.localeCompare(b.id),
      );
  }
  configured() {
    return providers.filter((provider) => !!this.io.clientIds?.[provider]);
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
          label: this.storage.label(id, label),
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
    const { result: data, shouldReEncrypt } = await this.io.decrypt(Buffer.from(account.credentials));
    this.stop.throwIfAborted();
    const grant: Grant & { accountId?: string } = JSON.parse(data);
    if (
      grant.provider !== account.provider ||
      (grant.accountId ?? null) !== (account.identity ? account.id : null)
    )
      throw Error();
    if (shouldReEncrypt) {
      const encrypted = await this.io.encrypt(data);
      this.stop.throwIfAborted();
      this.db
        .prepare('UPDATE connections SET credentials=? WHERE id=? AND credentials=?')
        .run(encrypted, account.id, account.credentials);
    }
    return grant;
  }
  private reconcile(id: string, items: Awaited<ReturnType<typeof listCalendars>>['items']) {
    const existing = new Map(this.feeds(id).map((f) => [f.remote, f.id]));
    const save = this.db.prepare(`INSERT INTO calendars(id,accountId,details,isPrimary) VALUES(?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET details=excluded.details,isPrimary=excluded.isPrimary`);
    for (const item of items) {
      const local = existing.get(item.id) ?? randomUUID();
      save.run(local, id, this.storage.sealFeed(id, local, item.name, item.id), +item.primary);
      existing.delete(item.id);
    }
    const remove = this.db.prepare('DELETE FROM calendars WHERE id=? AND accountId=?');
    for (const local of existing.values()) remove.run(local, id);
  }
  async connect(task: Extract<CalendarTask, { op: 'signIn' | 'connect' | 'addAccount' | 'reconnect' }>) {
    if (this.signingIn) throw Error(busy);
    if (task.op === 'signIn') {
      const clientId = this.io.clientIds?.[task.provider];
      if (!clientId)
        return {
          error: 'Sign-in is unavailable in this build. Use Advanced to supply your own registration.',
        };
      task = { op: 'connect', provider: task.provider, shared: task.shared, clientId };
    }
    const source = task.op === 'connect' ? undefined : this.account(task.accountId);
    const prior = task.op === 'reconnect' ? source : undefined;
    if (source && this.busy.has(source.id)) throw Error(busy);
    this.signingIn = true;
    if (source) this.busy.add(source.id);
    try {
      await this.storage.ensureKey();
      this.stop.throwIfAborted();
      const registration = task.op === 'connect' ? task : await this.grant(source!);
      const { provider, clientId, secret } = registration;
      const shared = provider === 'outlook' && !!task.shared;
      const client: Client = { provider, clientId, secret, shared };
      const token = await this.io.login(client, this.stop);
      this.stop.throwIfAborted();
      const list = await listCalendars(provider, token.access);
      this.stop.throwIfAborted();
      const identity = this.storage.identity(list.identity);
      if (prior?.identity && prior.identity !== identity)
        return { error: 'Choose the original account to reconnect, or add a different account.' };
      const id = prior?.id ?? randomUUID();
      if (
        this.db
          .prepare('SELECT 1 FROM connections WHERE provider=? AND identity=? AND id<>?')
          .get(provider, identity, id)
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
          .run(id, provider, identity, this.storage.sealLabel(id, list.label), encrypted, +shared);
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
    let needsSync = false;
    transaction(this.db, () => {
      for (const f of feeds) {
        const choice = choices.get(f.id)!;
        const enabled = +choice.enabled;
        update.run(enabled, choice.projectId ?? null, enabled, enabled, f.id, id);
        if (!enabled) this.db.prepare('DELETE FROM events WHERE source=?').run(f.id);
        // Choices commit before the network call. Saving again after an
        // outage must retry the first sync even though the feed is enabled.
        else if (!f.enabled || !f.synced || f.failed || this.errors.has(id)) needsSync = true;
      }
    });
    if (!task.calendars.some((c) => c.enabled)) this.errors.delete(id);
    if (needsSync) await this.sync(id, false);
  }
  poll(publish: () => void, onError: () => void) {
    for (const row of this.db.prepare('SELECT DISTINCT accountId FROM calendars WHERE enabled=1').all()) {
      const id = String(row.accountId);
      if (!this.busy.has(id)) void this.sync(id, false).then(publish, publish).catch(onError);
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
        if (this.storage.identity(list.identity) !== account.identity) throw Error();
        transaction(this.db, () => {
          this.db
            .prepare('UPDATE connections SET label=? WHERE id=?')
            .run(this.storage.sealLabel(id, list.label), id);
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
            this.storage.insertEvents(f.id, events);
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
