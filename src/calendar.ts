import { CalendarStorage, transaction } from './calendar-storage';
import type { Tracker } from './store';
import type { Service } from './service';
import { ordered, projectKey, type Project } from './model';
import { local } from './time-format';
import {
  sourceNames,
  type CalendarReply,
  type CalendarSettings,
  type CalendarStatus,
  type Meeting,
  type Source,
  type Suggestion,
  type ImportBatch,
} from './meetings';
import { calendarTask, type CalendarTask } from './meeting-tasks';
import { CalendarAccounts, type AccountIO } from './calendar-accounts';

type CalendarIO = AccountIO & {
  readFile: (email?: string) => Promise<ImportBatch | undefined>;
  publish: (status: CalendarStatus) => void;
};
const defaults: CalendarSettings = { after: true, daily: true, time: '17:00' };
const minute = 60000;
const changed = 'Meeting changed. Review the current list and try again.';

// Device-local calendar data is intentionally separate from transferable tracker backups.
export class Calendar {
  private get db() {
    return this.storage.db;
  }
  private accounts: CalendarAccounts;
  private stop = new AbortController();
  private lastCheck = 0;
  private nextWake = 0;
  private lastMinute = '';
  private hasPending = false;
  private settings = { ...defaults };
  static async open(file: string, tracker: Tracker, service: Service, io: CalendarIO, clock = Date.now) {
    const storage = await CalendarStorage.open(file, io);
    try {
      return new Calendar(storage, tracker, service, io, clock);
    } catch (error) {
      storage.close();
      throw error;
    }
  }
  private constructor(
    private storage: CalendarStorage,
    private tracker: Tracker,
    private service: Service,
    private io: CalendarIO,
    private clock = Date.now,
  ) {
    this.accounts = new CalendarAccounts(storage, io, this.stop.signal, clock);
    const row = this.db.prepare('SELECT * FROM settings WHERE id=1').get();
    if (row) this.settings = { after: !!row.after, daily: !!row.daily, time: String(row.time) };
  }
  close() {
    this.stop.abort();
    this.storage.close();
  }
  trackerRestored(previous: Project[]) {
    if (this.stop.signal.aborted) return;
    // A backup from another device can reuse a local project number.
    // Preserve a default only when the project ID and name still match.
    const before = new Map(previous.map((p) => [p.id, projectKey(p.name)]));
    const retained = this.service
      .snapshot()
      .projects.filter((p) => before.get(p.id) === projectKey(p.name))
      .map((p) => p.id);
    const ids = JSON.stringify(retained);
    transaction(this.db, () => {
      this.db
        .prepare('DELETE FROM projects WHERE projectId NOT IN (SELECT value FROM json_each(?))')
        .run(ids);
      this.db
        .prepare(
          'UPDATE calendars SET projectId=NULL WHERE projectId IS NOT NULL AND projectId NOT IN (SELECT value FROM json_each(?))',
        )
        .run(ids);
    });
    this.refresh();
  }
  private activeProjects() {
    return new Set(ordered(this.service.snapshot().projects).map((p) => p.id));
  }
  private importFile(batch: ImportBatch) {
    transaction(this.db, () => {
      const series = this.db.prepare("DELETE FROM events WHERE source='ics' AND series=?");
      const remove = this.db.prepare("DELETE FROM events WHERE source='ics' AND key=?");
      for (const s of batch.replaceSeries) series.run(s);
      for (const key of batch.remove) remove.run(key);
      this.storage.insertEvents('ics', batch.events);
    });
  }
  status(schedule = false): CalendarStatus {
    const active = this.activeProjects();
    const accounts = this.accounts.status(active);
    const now = this.clock();
    const pending: Suggestion[] = [];
    let upcoming = 0;
    type Row = Meeting & {
      source: Source;
      name: string | null;
      label: string | null;
      later: number | null;
      remembered: number | null;
      projectId: number | null;
    };
    const labels = new Map(
      accounts.flatMap((a) => a.calendars.map((c) => [c.id, { label: a.label, name: c.name }] as const)),
    );
    const rows = this.db
      .prepare(
        `SELECT e.source AS localId,e.key,e.series,e.details,COALESCE(a.provider,'ics') AS source,
          d.later,p.projectId AS remembered,c.projectId
        FROM events e
        LEFT JOIN calendars c ON e.source=c.id LEFT JOIN connections a ON c.accountId=a.id
        LEFT JOIN decisions d ON e.key=d.key LEFT JOIN projects p ON e.series=p.series
        WHERE COALESCE(d.skipped,0)=0 AND (e.source='ics' OR c.enabled=1)
        ORDER BY c.id IS NULL,a.rowid,c.rowid`,
      )
      .all()
      .map((row) => {
        const { details, localId, ...rest } = row;
        return {
          ...rest,
          ...labels.get(String(localId)),
          ...this.storage.event(String(localId), String(row.key), String(row.series), details as Uint8Array),
        } as Row;
      })
      .sort((a, b) => b.end - a.end);
    const byKey = new Map<string, Row[]>();
    for (const row of rows) {
      const copies = byKey.get(row.key);
      if (copies) copies.push(row);
      else byKey.set(row.key, [row]);
    }
    let wake = Infinity;
    for (const copies of byKey.values()) {
      const { key, series, title, start, end, source, later } = copies[0];
      if (this.tracker.recordedMeeting(key)) continue;
      if (end > now) {
        upcoming++;
        wake = Math.min(wake, end);
        continue;
      }
      if (later && later > now) wake = Math.min(wake, later);
      // Prefer the user's previous decision for this series. Never break a tie
      // between calendar defaults by provider or synchronization order.
      const valid = (id: number | null): id is number => id !== null && active.has(id);
      const remembered = copies.map((c) => c.remembered).find(valid);
      const defaults = new Set(copies.map((c) => c.projectId).filter(valid));
      pending.push({
        key,
        series,
        title,
        start,
        end,
        source,
        later: later ?? undefined,
        calendars: copies.map((c) => (c.name ? c.name + ' · ' + c.label : sourceNames[c.source])),
        projectId: remembered ?? (defaults.size === 1 ? [...defaults][0] : undefined),
        conflictingDefaults: !remembered && defaults.size > 1,
      });
    }
    if (schedule) this.nextWake = wake;
    const files = Number(
      this.db.prepare("SELECT count(*) AS count FROM events WHERE source='ics'").get()!.count,
    );
    return {
      configured: this.accounts.configured(),
      accounts,
      settings: { ...this.settings },
      pending,
      upcoming,
      files,
    };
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
        status.prompt = daily ? { kind: 'daily' } : { kind: 'after', key: after[0].key };
        if (daily) this.saveSettings(today);
        const mark = this.db.prepare(
          'INSERT INTO decisions(key,prompted) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET prompted=excluded.prompted,later=NULL',
        );
        for (const e of after) mark.run(e.key, now);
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
  tick(onError: () => void = () => {}) {
    const now = this.clock();
    if (!this.lastCheck || now - this.lastCheck >= 5 * minute || now < this.lastCheck) {
      this.lastCheck = now;
      this.accounts.poll(() => this.refresh(), onError);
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
      const overlaps = this.tracker.overlappingProjects(task.from, task.to);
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
        ...(!task.billable && { billableMinutes: 0 }),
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
          return { overlaps: this.tracker.overlappingProjects(task.from, task.to) };
        case 'settings':
          this.settings = { after: task.after, daily: task.daily, time: task.time };
          this.saveSettings();
          message = 'Reminder preferences saved.';
          break;
        case 'signIn':
        case 'connect':
        case 'addAccount':
        case 'reconnect': {
          const result = await this.accounts.connect(task);
          if (result.error) return { error: result.error };
          return { accountId: result.accountId, status: this.refresh(), message: 'Account connected.' };
        }
        case 'select':
          await this.accounts.select(task, this.activeProjects());
          message = 'Calendar choices saved.';
          break;
        case 'sync':
          await this.accounts.sync(task.accountId);
          message = 'Calendar list updated.';
          break;
        case 'disconnect':
          this.accounts.disconnect(task.accountId);
          message = 'Account disconnected.';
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
          await this.storage.ensureKey();
          this.stop.signal.throwIfAborted();
          this.importFile(batch);
          message = batch.events.length + ' timed meetings processed. Repeated invitations appear once.';
          break;
        }
        default:
          this.review(task);
      }
      return { status: this.refresh(), message };
    } catch (err) {
      try {
        const status = this.stop.signal.aborted ? undefined : this.status();
        if (status && (task.op === 'select' || task.op === 'sync')) this.io.publish(status);
        return { error: err instanceof Error ? err.message : 'Could not update calendar.', status };
      } catch {
        return { error: 'Calendar storage unavailable. Check secure storage and reopen Clockstitch.' };
      }
    }
  }
}
