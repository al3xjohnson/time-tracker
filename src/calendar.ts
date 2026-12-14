import { DatabaseSync } from 'node:sqlite';
import type { Tracker } from './store';
import type { Service } from './service';
import { dayStart, addDays } from './model';
import { local } from './time-format';
import {
  calendarTask,
  providers,
  type CalendarReply,
  type CalendarSettings,
  type CalendarStatus,
  type CalendarTask,
  type Provider,
  type Suggestion,
  type ImportBatch,
} from './meetings';
import { fetchCalendar, renew, type Grant, type Client } from './providers';

type CalendarIO = {
  login: (client: Client, signal: AbortSignal) => Promise<{ access: string; refresh: string }>;
  encrypt: (data: string) => Promise<Buffer>;
  decrypt: (data: Buffer) => Promise<string>;
  readFile: (email?: string) => Promise<ImportBatch | undefined>;
  publish: (status: CalendarStatus) => void;
};
const defaults: CalendarSettings = { after: true, daily: true, time: '17:00' };
const minute = 60000;
const changed = 'Meeting changed. Review the current list and try again.';

// Device-local calendar data is intentionally separate from transferable tracker backups.
export class Calendar {
  private db: DatabaseSync;
  private busy = new Set<Provider>();
  private stop = new AbortController();
  private errors: Partial<Record<Provider, string>> = {};
  private lastCheck = 0;
  private nextWake = 0;
  private lastMinute = '';
  private hasPending = false;
  private settings = { ...defaults };
  constructor(
    file: string,
    private tracker: Tracker,
    private service: Service,
    private io: CalendarIO,
    private clock = Date.now,
  ) {
    this.db = new DatabaseSync(file);
    this.db.exec(`
      PRAGMA secure_delete=ON;
      CREATE TABLE IF NOT EXISTS accounts(source TEXT PRIMARY KEY, credentials BLOB, synced INTEGER);
      CREATE TABLE IF NOT EXISTS events(source TEXT, key TEXT, series TEXT, title TEXT, start INTEGER, end INTEGER, PRIMARY KEY(source,key));
      CREATE INDEX IF NOT EXISTS series_events ON events(source,series);
      CREATE TABLE IF NOT EXISTS decisions(key TEXT PRIMARY KEY, skipped INTEGER DEFAULT 0, later INTEGER, prompted INTEGER);
      CREATE TABLE IF NOT EXISTS projects(series TEXT PRIMARY KEY,projectId INTEGER);
      CREATE TABLE IF NOT EXISTS settings(id INTEGER PRIMARY KEY,after INTEGER,daily INTEGER,time TEXT,lastDay TEXT);
    `);
    const row = this.db.prepare('SELECT * FROM settings WHERE id=1').get();
    if (row) this.settings = { after: !!row.after, daily: !!row.daily, time: String(row.time) };
  }
  close() {
    this.stop.abort();
    this.db.close();
  }
  private account(provider: Provider) {
    return this.db.prepare('SELECT * FROM accounts WHERE source=?').get(provider);
  }
  private batch(source: Provider | 'ics', batch: ImportBatch) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      if (source === 'ics') {
        const series = this.db.prepare("DELETE FROM events WHERE source='ics' AND series=?");
        const remove = this.db.prepare("DELETE FROM events WHERE source='ics' AND key=?");
        for (const s of batch.replaceSeries) series.run(s);
        for (const key of batch.remove) remove.run(key);
      } else {
        this.db.prepare('DELETE FROM events WHERE source=?').run(source);
        this.db.prepare('UPDATE accounts SET synced=? WHERE source=?').run(this.clock(), source);
      }
      const insert = this.db.prepare('INSERT OR REPLACE INTO events VALUES(?,?,?,?,?,?)');
      for (const e of batch.events) insert.run(source, e.key, e.series, e.title, e.start, e.end);
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }
  private async sync(provider: Provider, client?: Client) {
    if (this.busy.has(provider)) throw Error('Calendar is busy. Try again shortly.');
    this.busy.add(provider);
    try {
      const existing = this.account(provider);
      if (!!existing === !!client) throw Error();
      const grant: Grant =
        client ?? JSON.parse(await this.io.decrypt(Buffer.from(existing!.credentials as Uint8Array)));
      if (grant.provider !== provider) throw Error();
      const token = client ? await this.io.login(client, this.stop.signal) : await renew(grant);
      this.stop.signal.throwIfAborted();
      if (grant.refresh !== token.refresh) {
        const encrypted = await this.io.encrypt(JSON.stringify({ ...grant, refresh: token.refresh }));
        this.stop.signal.throwIfAborted();
        this.db
          .prepare(
            'INSERT INTO accounts VALUES(?,?,0) ON CONFLICT(source) DO UPDATE SET credentials=excluded.credentials',
          )
          .run(provider, encrypted);
      }
      const day = dayStart(this.clock());
      const events = await fetchCalendar(provider, token.access, addDays(day, -30), addDays(day, 31));
      this.stop.signal.throwIfAborted();
      this.batch(provider, { events, replaceSeries: [], remove: [] });
      delete this.errors[provider];
    } catch {
      const error =
        'Calendar unavailable. Check your connection, sign-in and app registration. Retry or reconnect in Integrations.';
      if (!this.stop.signal.aborted) this.errors[provider] = error;
      throw Error(error);
    } finally {
      this.busy.delete(provider);
    }
  }
  status(schedule = false): CalendarStatus {
    const accounts: CalendarStatus['accounts'] = {};
    for (const p of providers) {
      const a = this.account(p);
      if (a) accounts[p] = { synced: Number(a.synced), error: this.errors[p] };
    }
    const now = this.clock();
    const pending: Suggestion[] = [];
    let upcoming = 0;
    const keys = new Set<string>();
    const rows = this.db
      .prepare(
        `SELECT e.*, d.later, p.projectId FROM events e
      LEFT JOIN decisions d ON e.key=d.key LEFT JOIN projects p ON e.series=p.series
      WHERE COALESCE(d.skipped,0)=0 ORDER BY e.end DESC,e.source`,
      )
      .all();
    let wake = Infinity;
    for (const row of rows) {
      const item = row as Suggestion;
      if (keys.has(item.key) || this.tracker.recordedMeeting(item.key)) continue;
      keys.add(item.key);
      if (item.end > now) {
        upcoming++;
        wake = Math.min(wake, item.end);
      } else {
        if (item.later && item.later > now) wake = Math.min(wake, item.later);
        pending.push(item);
      }
    }
    if (schedule) this.nextWake = wake;
    const files = Number(
      this.db.prepare("SELECT count(*) AS count FROM events WHERE source='ics'").get()!.count,
    );
    return { accounts, settings: { ...this.settings }, pending, upcoming, files };
  }
  private refresh() {
    if (this.stop.signal.aborted) return;
    const status = this.status(true);
    const now = this.clock(),
      today = local(now).slice(0, 10);
    this.hasPending = status.pending.length > 0;
    const due = status.pending.filter((e) => !e.later || e.later <= now);
    if (due.length) {
      const previous = this.db.prepare('SELECT lastDay FROM settings WHERE id=1').get()?.lastDay;
      const daily =
        this.settings.daily && local(now).slice(11, 16) >= this.settings.time && previous !== today;
      const get = this.db.prepare('SELECT prompted FROM decisions WHERE key=?');
      const after = due.filter(
        (e) =>
          (e.later || (this.settings.after && now - e.end < 60 * minute)) &&
          Number(get.get(e.key)?.prompted ?? 0) < Math.max(e.end, e.later ?? 0),
      );
      if (daily || after.length) {
        status.prompt = daily ? 'daily' : 'after';
        if (daily) this.saveSettings(today);
        const mark = this.db.prepare(
          'INSERT INTO decisions(key,prompted) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET prompted=excluded.prompted,later=NULL',
        );
        for (const e of after) mark.run(e.key, now);
        if (!daily) {
          const prompted = new Set(after);
          status.pending.sort((a, b) => Number(prompted.has(b)) - Number(prompted.has(a)));
        }
      }
    }
    this.io.publish(status);
    return status;
  }
  private saveSettings(day?: string) {
    const { after, daily, time } = this.settings;
    this.db
      .prepare(
        'INSERT INTO settings VALUES(1,?,?,?,?) ON CONFLICT(id) DO UPDATE SET after=excluded.after,daily=excluded.daily,time=excluded.time,lastDay=COALESCE(excluded.lastDay,lastDay)',
      )
      .run(+after, +daily, time, day ?? null);
  }
  tick() {
    const now = this.clock();
    if (!this.lastCheck || now - this.lastCheck >= 5 * minute || now < this.lastCheck) {
      this.lastCheck = now;
      for (const p of providers)
        if (this.account(p) && !this.busy.has(p)) {
          void this.sync(p)
            .catch(() => {})
            .then(() => this.refresh());
        }
    }
    const current = local(now).slice(0, 16);
    if (
      !this.lastMinute ||
      now >= this.nextWake ||
      (this.hasPending &&
        this.settings.daily &&
        current !== this.lastMinute &&
        current.slice(11) >= this.settings.time &&
        this.db.prepare('SELECT lastDay FROM settings WHERE id=1').get()?.lastDay !== current.slice(0, 10))
    )
      this.refresh();
    this.lastMinute = current;
  }
  private review(task: Extract<CalendarTask, { op: 'skip' | 'later' | 'log' }>) {
    const e = this.status().pending.find((m) => m.key === task.key);
    if (!e || task.start !== e.start || task.end !== e.end) throw Error(changed);
    if (task.op === 'log') {
      const overlaps = this.tracker.overlaps(task.from, task.to);
      if (overlaps.includes(task.projectId))
        throw Error('Time already tracked on this project. Adjust the times or skip this meeting.');
      if (overlaps.length && !task.confirmOverlap)
        throw Error('Confirm overlapping project time before logging.');
      this.service.dispatch(task.revision, {
        kind: 'save',
        meeting: e.key,
        projectId: task.projectId,
        start: task.from,
        end: task.to,
        note: task.note,
        billing: task.billing,
      });
      this.db.prepare('INSERT OR REPLACE INTO projects VALUES(?,?)').run(e.series, task.projectId);
    }
    this.db
      .prepare('INSERT OR REPLACE INTO decisions(key,skipped,later) VALUES(?,?,?)')
      .run(e.key, +(task.op !== 'later'), task.op === 'later' ? this.clock() + 15 * minute : null);
  }
  async handle(input: unknown): Promise<CalendarReply> {
    const parsed = calendarTask.safeParse(input);
    if (!parsed.success) return { error: 'Check your calendar settings and try again.' };
    const task = parsed.data;
    try {
      let message: string | undefined;
      switch (task.op) {
        case 'status':
          return { status: this.status() };
        case 'check':
          return { overlaps: this.tracker.overlaps(task.from, task.to) };
        case 'settings':
          this.settings = { after: task.after, daily: task.daily, time: task.time };
          this.saveSettings();
          message = 'Reminder preferences saved.';
          break;
        case 'connect':
          await this.sync(task.provider, {
            provider: task.provider,
            clientId: task.clientId,
            secret: task.secret,
          });
          message = 'Calendar connected.';
          break;
        case 'sync':
          await this.sync(task.provider);
          message = 'Calendar updated.';
          break;
        case 'disconnect':
          if (this.busy.has(task.provider)) throw Error('Wait for sync to finish before disconnecting.');
          this.db.exec('BEGIN IMMEDIATE');
          try {
            this.db.prepare('DELETE FROM accounts WHERE source=?').run(task.provider);
            this.db.prepare('DELETE FROM events WHERE source=?').run(task.provider);
            this.db.exec('COMMIT');
          } catch (error) {
            this.db.exec('ROLLBACK');
            throw error;
          }
          delete this.errors[task.provider];
          break;
        case 'clearFiles':
          this.db.exec("DELETE FROM events WHERE source='ics'");
          break;
        case 'import': {
          let batch;
          try {
            batch = await this.io.readFile(task.email);
          } catch {
            return {
              error:
                'Could not read this .ics file. Choose a valid UTF-8 calendar up to 8 MB with supported time zones and recurrence rules.',
            };
          }
          if (!batch) return {};
          this.batch('ics', batch);
          message = batch.events.length + ' timed meetings processed. Repeated invitations appear once.';
          break;
        }
        default:
          this.review(task);
      }
      return { status: this.refresh(), message };
    } catch (err) {
      if (!this.stop.signal.aborted && (task.op === 'connect' || task.op === 'sync'))
        this.io.publish(this.status());
      return {
        error: err instanceof Error ? err.message : 'Could not update calendar.',
        status: this.stop.signal.aborted ? undefined : this.status(),
      };
    }
  }
}
