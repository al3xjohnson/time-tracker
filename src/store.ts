import { DatabaseSync, type StatementSync } from 'node:sqlite';
import { Connections, type Change } from './connections';
import type { ImportPlan } from './transfers';
import {
  type Action,
  type Choice,
  type Data,
  type Entry,
  type Project,
  type Settings,
  addDays,
  weekStart,
  schema,
} from './model';

const initial: Settings = {
  seconds: true,
  sundayStart: false,
  shortcuts: true,
  connector: false,
  control: false,
};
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
      const schemaVersion = Number(this.db.prepare('PRAGMA user_version').get()?.user_version);
      if (schemaVersion > 1)
        throw Error(
          'This database was created by a newer version of Clockstitch. Update Clockstitch to open it.',
        );
      this.db.exec(`
      PRAGMA foreign_keys=ON;
      PRAGMA journal_mode=WAL;
      PRAGMA synchronous=FULL;
      CREATE TABLE IF NOT EXISTS projects(
        id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE COLLATE NOCASE NOT NULL,
        color INTEGER NOT NULL, icon INTEGER NOT NULL,pinned INTEGER NOT NULL, archived INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS sessions(
        id INTEGER PRIMARY KEY AUTOINCREMENT,projectId INTEGER NOT NULL REFERENCES projects(id),
        start INTEGER NOT NULL,end INTEGER CHECK(end IS NULL OR end>=start),note TEXT NOT NULL DEFAULT ''
      );
      CREATE UNIQUE INDEX IF NOT EXISTS one_running ON sessions(projectId) WHERE end IS NULL;
      CREATE INDEX IF NOT EXISTS by_time ON sessions(projectId,start,end);
      CREATE INDEX IF NOT EXISTS by_end ON sessions(end,start);
      CREATE INDEX IF NOT EXISTS by_project_end ON sessions(projectId,end);
      CREATE TABLE IF NOT EXISTS preferences(key TEXT PRIMARY KEY,value INTEGER NOT NULL);
      `);
      this.connections = new Connections(this.db);
      if (schemaVersion === 0) this.db.exec('PRAGMA user_version=1');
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
    return this.stmt(
      `SELECT * FROM sessions WHERE end>=? AND end<? AND start<?
      ORDER BY start DESC,id DESC`,
    ).all(first, upper, until) as Entry[];
  }
  static readData(db: DatabaseSync, since?: number): Data {
    const projects = db
      .prepare('SELECT * FROM projects ORDER BY id')
      .all()
      .map((row) => ({ ...row, pinned: !!row.pinned, archived: !!row.archived })) as Project[];
    const entries = (
      since === undefined
        ? db.prepare('SELECT * FROM sessions ORDER BY start DESC,id DESC').all()
        : db
            .prepare('SELECT * FROM sessions WHERE end IS NULL OR end>=? ORDER BY start DESC,id DESC')
            .all(since)
    ) as Entry[];
    const settings = { ...initial };
    for (const row of db.prepare('SELECT * FROM preferences').all()) {
      if (typeof row.key === 'string' && Object.hasOwn(initial, row.key))
        settings[row.key as keyof Settings] = !!row.value;
    }
    return { projects, entries, settings, ...(since === undefined ? {} : { since }) };
  }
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
  entry(id: number) {
    return this.stmt('SELECT * FROM sessions WHERE id=?').get(id) as Entry | undefined;
  }
  entriesBetween(from: number, until: number) {
    return this.stmt('SELECT * FROM sessions WHERE start<? AND (end IS NULL OR end>?)').all(
      until,
      from,
    ) as Entry[];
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
          if (change) entry = this.entry(a.id ?? Number(saved.lastInsertRowid));
          if (this.maxSpan && finish !== null)
            this.maxSpan.span = Math.max(this.maxSpan.span, finish - a.start);
          break;
        }
        case 'connect':
        case 'disconnect':
        case 'permission':
          if (!get("SELECT key FROM preferences WHERE key='connector' AND value=1"))
            throw Error('Enable local access first.');
          this.connections.manage(a);
          break;
        case 'undoAutomatic':
          this.connections.undo(a.id, a.overlap);
          this.maxSpan = undefined;
          break;
        case 'settings':
          if (
            a.key === 'control' &&
            a.value &&
            !get("SELECT key FROM preferences WHERE key='connector' AND value=1")
          )
            throw Error('Enable local access first.');
          run('INSERT OR REPLACE INTO preferences(key,value) VALUES(?,?)', a.key, +a.value);
          if (a.key === 'connector' && !a.value)
            this.db.exec("DELETE FROM preferences WHERE key='control'; DELETE FROM clients;");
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
