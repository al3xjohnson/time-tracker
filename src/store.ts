import { migrate } from './migrations';
import { entryRows, readData, selectEntries, selectTimes } from './rows';
import { DatabaseSync, type StatementSync } from 'node:sqlite';
import { Connections, requestDigest, type Change } from './connections';
import { restoreBilling, saveDefault, savePolicy, updatePolicy, saveReview } from './billing-store';
import type { ImportPlan } from './transfers';
import { type Action, type Choice, type Data, type Entry, addDays, weekStart, schema } from './model';

export class Tracker {
  private db: DatabaseSync;
  readonly connections: Connections;
  private statements = new Map<string, StatementSync>();
  private maxSpan?: { version: unknown; span: number };
  constructor(
    file: string,
    private clock: () => number = Date.now,
  ) {
    this.db = new DatabaseSync(file);
    try {
      this.db.exec('PRAGMA busy_timeout=2000');
      migrate(this.db, file);
      this.connections = new Connections(this.db);
    } catch (e) {
      this.db.close();
      throw e;
    }
  }
  private stmt(sql: string) {
    let cached = this.statements.get(sql);
    if (!cached) {
      cached = this.db.prepare(sql);
      this.statements.set(sql, cached);
    }
    return cached;
  }
  close() {
    this.statements.clear();
    this.db.close();
  }
  snapshot(): Data {
    return Tracker.readData(this.db);
  }
  current(): Data {
    return Tracker.readData(this.db, this.currentSince());
  }
  currentSince() {
    return addDays(weekStart(this.clock()), -7);
  }
  version() {
    return this.stmt('PRAGMA data_version').get()!.data_version;
  }
  private closedMaxSpan() {
    const version = this.version();
    if (!this.maxSpan || this.maxSpan.version !== version) {
      const row = this.stmt(
        'SELECT COALESCE(MAX(end - start), 0) AS span FROM sessions WHERE end IS NOT NULL',
      ).get();
      // The aggregate returns one row even for an empty history. COALESCE supplies zero.
      this.maxSpan = { version, span: Number(row!.span) };
    }
    return this.maxSpan.span;
  }
  // Recent and still-running sessions are already in the live state. Only
  // fetch the remaining sessions intersecting the requested local week.
  history(day: number, since: number, sundayStart = false): Entry[] {
    if (!Number.isSafeInteger(day) || Math.abs(day) > 8.63e15) throw Error('Invalid date');
    const first = weekStart(day, sundayStart),
      until = addDays(first, 7);
    const upper = Math.min(since, until + this.closedMaxSpan() + 1);
    return entryRows(
      this.stmt(
        `${selectEntries} WHERE end>=? AND end<? AND start<?
      ORDER BY start DESC,id DESC`,
      ).all(first, upper, until),
    );
  }
  static readData = readData;
  writeSnapshot(file: string) {
    // Include committed WAL pages without copying the live database or its sidecars.
    this.db.prepare('VACUUM INTO ?').run(file);
  }
  append(plan: ImportPlan) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const project = this.db.prepare(
        'INSERT INTO projects(name,color,icon,pinned,archived) VALUES(?,?,?,?,?)',
      );
      for (const p of plan.projects) project.run(p.name, p.color, p.icon, +p.pinned, +p.archived);
      const entry = this.db.prepare(
        'INSERT INTO sessions(projectId,start,end,note) VALUES((SELECT id FROM projects WHERE name=?),?,?,?)',
      );
      for (const e of plan.entries) entry.run(e.project, e.start, e.end, e.note);
      this.db.exec('COMMIT');
      this.maxSpan = undefined;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  replace(data: Data, at: number, resume: boolean): Data {
    // Rebuild rows under our own schema. Never install schema, triggers or access grants from a backup.
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.exec(
        'DELETE FROM sessions; DELETE FROM projects; DELETE FROM preferences; DELETE FROM clients; DELETE FROM activity; DELETE FROM time_requests;',
      );
      const project = this.db.prepare(
        'INSERT INTO projects(id,name,color,icon,pinned,archived) VALUES(?,?,?,?,?,?)',
      );
      for (const p of data.projects) project.run(p.id, p.name, p.color, p.icon, +p.pinned, +p.archived);
      const session = this.db.prepare('INSERT INTO sessions(id,projectId,start,end,note) VALUES(?,?,?,?,?)');
      for (const e of data.entries)
        session.run(e.id, e.projectId, e.start, e.end ?? (resume ? null : Math.max(at, e.start)), e.note);
      const pref = this.db.prepare('INSERT INTO preferences(key,value) VALUES(?,?)');
      pref.run('seconds', +data.settings.seconds);
      pref.run('shortcuts', +data.settings.shortcuts);
      pref.run('sundayStart', +data.settings.sundayStart);
      restoreBilling(this.db, data);
      const restored = this.snapshot();
      this.db.exec('COMMIT');
      this.maxSpan = undefined;
      return restored;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  apply(input: Action) {
    this.commit(input);
    return this.snapshot();
  }
  entry(id: number): Entry | undefined {
    return entryRows(this.stmt(selectEntries + ' WHERE id=?').all(id))[0];
  }
  entriesBetween(from: number, until: number, options?: { omitNotes: boolean }) {
    const select = options?.omitNotes ? selectTimes : selectEntries;
    return entryRows(this.stmt(select + ' WHERE start<? AND (end IS NULL OR end>?)').all(until, from));
  }
  editBounds(projectId: number, entryId: number, start: number, end: number) {
    // Anchor one endpoint at a time. Include a running timer as an open-ended obstacle.
    const row = this.stmt(
      `
      SELECT (SELECT COALESCE(MAX(COALESCE(end,8640000000000000)),0) FROM sessions
        WHERE projectId=? AND id<>? AND start<?) AS earliest,
        (SELECT COALESCE(MIN(start),8640000000000000) FROM sessions
        WHERE projectId=? AND id<>? AND (end IS NULL OR end>?)) AS latest
    `,
    ).get(projectId, entryId, end, projectId, entryId, start)!;
    return { earliest: Number(row.earliest), latest: Number(row.latest) };
  }
  claimBudgetAlerts(keys: string[]): string[] {
    if (!keys.length) return [];
    const claim = this.stmt('INSERT OR IGNORE INTO budget_alerts(digest) VALUES(?)');
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const fresh = keys.filter((key) => claim.run(requestDigest(key)).changes);
      this.db.exec('COMMIT');
      return fresh;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  commit(input: Action, change?: Change): Entry[] | undefined {
    let projectId: number | undefined, entry: Entry | undefined;
    const a = schema.parse(input),
      t = this.clock();
    const changed: Entry[] = [];
    const run = (sql: string, ...args: (number | string | null)[]) => this.stmt(sql).run(...args);
    const get = (sql: string, ...args: (number | string | null)[]) => this.stmt(sql).get(...args);
    const project = (id: number) => {
      const p = get('SELECT * FROM projects WHERE id=?', id);
      if (!p) throw Error('This project no longer exists.');
      return p;
    };
    const validateName = (name: string, id: number = 0) => {
      if (get('SELECT id FROM projects WHERE name=? AND id<>?', name, id))
        throw Error('This project name is already in use. Check archived projects too.');
    };
    const end = (id?: number) => {
      const sql =
        'UPDATE sessions SET end=MAX(?,start) WHERE end IS NULL' +
        (id === undefined ? '' : ' AND projectId=?') +
        ' RETURNING *';
      const rows = this.stmt(sql).all(...(id === undefined ? [t] : [t, id]));
      for (const row of rows) {
        const item = row as Entry;
        if (this.maxSpan && item.end !== null)
          this.maxSpan.span = Math.max(this.maxSpan.span, item.end - item.start);
        changed.push(item);
      }
    };
    const start = (id: number, mode?: Choice) => {
      if (project(id).archived) throw Error('Restore this project before starting a timer.');
      if (get('SELECT id FROM sessions WHERE projectId=? AND end IS NULL', id)) return;
      if (get('SELECT id FROM sessions WHERE end IS NULL')) {
        if (!mode) throw Error('Another project is still running. Choose whether to switch or run both.');
        if (mode === 'switch') end();
      }
      if (get('SELECT id FROM sessions WHERE projectId=? AND end>?', id, t))
        throw Error('Check the system clock before starting this timer.');
      changed.push(
        this.stmt('INSERT INTO sessions(projectId,start) VALUES(?,?) RETURNING *').get(id, t) as Entry,
      );
    };
    this.db.exec('BEGIN IMMEDIATE');
    try {
      switch (a.kind) {
        case 'create': {
          validateName(a.name);
          const row = run(
            'INSERT INTO projects(name,color,icon,pinned) VALUES(?,?,?,?)',
            a.name,
            a.color,
            a.icon,
            +a.pinned,
          );
          projectId = Number(row.lastInsertRowid);
          if (a.billing) savePolicy(this.db, projectId, a.billing);
          if (a.start) start(projectId, a.mode);
          break;
        }
        case 'update':
          project(a.id);
          validateName(a.name, a.id);
          run(
            'UPDATE projects SET name=?,color=?,icon=?,pinned=? WHERE id=?',
            a.name,
            a.color,
            a.icon,
            +a.pinned,
            a.id,
          );
          if (a.billing) updatePolicy(this.db, a.id, a.billing, t);
          break;
        case 'archive':
          project(a.id);
          if (a.archived && get('SELECT id FROM sessions WHERE projectId=? AND end IS NULL', a.id))
            throw Error('Stop this timer before archiving the project.');
          run('UPDATE projects SET archived=? WHERE id=?', +a.archived, a.id);
          break;
        case 'start':
          start(a.id, a.mode);
          break;
        case 'stop':
          project(a.id);
          end(a.id);
          break;
        case 'stopAll':
          end();
          break;
        case 'delete': {
          if (change) entry = this.entry(a.id);
          if (!run('DELETE FROM sessions WHERE id=? AND end IS NOT NULL', a.id).changes)
            throw Error('Stop the timer before deleting this time entry.');
          break;
        }
        case 'save': {
          const old = a.id ? get('SELECT * FROM sessions WHERE id=?', a.id) : undefined;
          if (a.id && !old) throw Error('Time entry no longer exists.');
          // Save & stop and ordinary Stop both take time from the store.
          // The renderer's clock can be slightly ahead of this process.
          if (a.end === 'now' && (old?.end !== null || old.projectId !== a.projectId))
            throw Error('This timer is no longer running.');
          const finish = a.end === 'now' ? t : a.end;
          if (finish === null && a.billableMinutes != null)
            throw Error('Stop the timer before setting billable time.');
          if (project(a.projectId).archived && old?.projectId !== a.projectId)
            throw Error('Restore that project first.');
          if (a.start > t || (finish !== null && finish > t)) throw Error('Times cannot be in the future.');
          if (
            finish !== null &&
            (finish < a.start ||
              (finish === a.start && !(old && old.start === a.start && old.end === finish)))
          )
            throw Error('The end must be after the start.');
          if (finish === null && (old?.end !== null || old.projectId !== a.projectId))
            throw Error('Use Start to open a timer.');
          const endLimit = finish ?? Number.MAX_SAFE_INTEGER;
          if (
            get(
              `SELECT id FROM sessions WHERE projectId=? AND end IS NULL AND id<>? AND start<?
               UNION ALL
               SELECT id FROM sessions WHERE projectId=? AND end>? AND id<>? AND start<? LIMIT 1`,
              a.projectId,
              a.id ?? 0,
              endLimit,
              a.projectId,
              a.start,
              a.id ?? 0,
              endLimit,
            )
          )
            throw Error('This project already has a time entry during that time.');
          const saved = a.id
            ? run(
                'UPDATE sessions SET projectId=?,start=?,end=?,note=? WHERE id=?',
                a.projectId,
                a.start,
                finish,
                a.note,
                a.id,
              )
            : run(
                'INSERT INTO sessions(projectId,start,end,note) VALUES(?,?,?,?)',
                a.projectId,
                a.start,
                finish,
                a.note,
              );
          const id = a.id ?? Number(saved.lastInsertRowid);
          if (a.billableMinutes === null) run('DELETE FROM billing_overrides WHERE entryId=?', id);
          else if (a.billableMinutes !== undefined)
            run(
              'INSERT OR REPLACE INTO billing_overrides(entryId,minutes) VALUES(?,?)',
              id,
              a.billableMinutes,
            );
          if (change) entry = this.entry(id);
          if (this.maxSpan && finish !== null)
            this.maxSpan.span = Math.max(this.maxSpan.span, finish - a.start);
          break;
        }
        case 'connect':
        case 'disconnect':
        case 'permission':
          this.connections.manage(a);
          break;
        case 'undoAutomatic':
          this.connections.undo(a.id, a.overlap);
          this.maxSpan = undefined;
          break;
        case 'disconnectAll':
          this.db.exec('DELETE FROM clients');
          break;
        case 'settings':
          run('INSERT OR REPLACE INTO preferences(key,value) VALUES(?,?)', a.key, +a.value);
          break;
        case 'rounding':
          saveDefault(this.db, a);
          break;
        case 'hideAmounts':
          if (a.value) run("INSERT OR REPLACE INTO preferences(key,value) VALUES('hideAmounts',1)");
          else run("DELETE FROM preferences WHERE key='hideAmounts'");
          break;
        case 'reviewBilling':
          project(a.projectId);
          if (a.decision === null)
            run('DELETE FROM billing_reviews WHERE projectId=? AND key=?', a.projectId, a.key);
          else saveReview(this.db, { ...a, decision: a.decision });
          break;
        case 'answer':
          throw Error('There is no active request.');
      }
      if (change) {
        entry ??= changed.at(-1);
        if (!projectId && !entry) throw Error('Nothing changed.');
        this.connections.record(change, t, projectId ?? entry!.projectId, entry);
      }
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
    // Only pure timer actions leave projects, settings and all other rows unchanged.
    return a.kind === 'start' || a.kind === 'stop' || a.kind === 'stopAll' ? changed : undefined;
  }
}
