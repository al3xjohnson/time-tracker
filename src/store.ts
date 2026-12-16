import { schema } from './validation';
import { migrate } from './migrations';
import { projectRow, readData, readEntries, readProjects } from './rows';
import { DatabaseSync, type StatementSync } from 'node:sqlite';
import { Connections, type Change } from './connections';
import type { ImportPlan } from './transfers';
import { type Action, type Choice, type Data, type DataPatch, type Entry, addDays, weekStart } from './model';

// A project cannot overlap itself. Of the entries starting before the
// cutoff only its last can extend past it. Prefer a positive duration to
// an instant stop at the same start. The by_time index supports this seek.
const crossing = `SELECT s.* FROM projects p JOIN sessions s ON s.id=(
  SELECT id FROM sessions WHERE projectId=p.id AND start<:until
  ORDER BY start DESC, end DESC LIMIT 1
) WHERE s.end>:until`;

export class Tracker {
  private db: DatabaseSync;
  readonly connections: Connections;
  private statements = new Map<string, StatementSync>();
  constructor(
    file: string,
    private clock: () => number = Date.now,
  ) {
    this.db = new DatabaseSync(file);
    try {
      this.db.exec('PRAGMA busy_timeout=2000');
      migrate(this.db, file);
      this.connections = new Connections(this.db, (sql) => this.stmt(sql));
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
  projects() {
    return readProjects(this.db);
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
  // Recent and still-running sessions are already in the live state. Only
  // fetch the remaining sessions intersecting the requested local week.
  history(day: number, since: number, sundayStart = false): Entry[] {
    if (!Number.isSafeInteger(day) || Math.abs(day) > 8.63e15) throw Error('Invalid date');
    const first = weekStart(day, sundayStart),
      until = addDays(first, 7);
    return readEntries(
      this.stmt(
        `SELECT * FROM sessions WHERE end>=:first AND end<=:until AND end<:since AND start<:until
       UNION ALL
       ${crossing} AND end<:since
       ORDER BY start DESC,id DESC`,
      ),
      { first, until, since },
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
    return readEntries(this.stmt('SELECT * FROM sessions WHERE id=:id'), { id }).at(0);
  }
  entriesBetween(from: number, until: number) {
    return readEntries(
      this.stmt(
        `SELECT * FROM sessions WHERE end IS NULL AND start<:until
       UNION ALL
       SELECT * FROM sessions WHERE end>:from AND end<=:until AND start<:until
       UNION ALL
       ${crossing}`,
      ),
      { from, until },
    );
  }
  // Unlike report windows this range includes both endpoints, so reimporting
  // an instant stop still finds it. Only the predecessor can cross its start.
  importEntries(project: number, first: number, last: number) {
    return readEntries(
      this.stmt(
        `SELECT * FROM sessions WHERE projectId=:project AND start BETWEEN :first AND :last
       UNION ALL
       SELECT * FROM sessions WHERE id=(
         SELECT id FROM sessions WHERE projectId=:project AND start<:first
         ORDER BY start DESC, end DESC NULLS FIRST LIMIT 1
       ) AND (end IS NULL OR end>=:first)`,
      ),
      { project, first, last },
    );
  }
  // Check the latest candidate in this project. A running timer takes
  // precedence over an instant stop with the same start, even on edits.
  overlaps(project: number, from: number, until: number, id = 0) {
    return !!this.stmt(
      `SELECT 1 FROM (
         SELECT end FROM sessions WHERE projectId=:project AND id<>:id AND start<:until
         ORDER BY start DESC, end DESC NULLS FIRST LIMIT 1
       ) WHERE end IS NULL OR end>:from`,
    ).get({ project, from, until, id });
  }
  commit(input: Action, change?: Change): DataPatch | undefined {
    let projectId: number | undefined, entry: Entry | undefined;
    const a = schema.parse(input),
      t = this.clock();
    const changed: Entry[] = [];
    let patch: DataPatch | undefined;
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
        'UPDATE sessions SET end=MAX(:t,start) WHERE end IS NULL' +
        (id === undefined ? '' : ' AND projectId=:id') +
        ' RETURNING *';
      const rows = readEntries(this.stmt(sql), id === undefined ? { t } : { t, id });
      for (const row of rows) changed.push(row);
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
        readEntries(this.stmt('INSERT INTO sessions(projectId,start) VALUES(:id,:t) RETURNING *'), {
          id,
          t,
        })[0],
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
          const old = a.id ? this.entry(a.id) : undefined;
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
          if (this.overlaps(a.projectId, a.start, finish ?? Number.MAX_SAFE_INTEGER, a.id))
            throw Error('This project already has a time entry during that time.');
          const args = { project: a.projectId, start: a.start, end: finish, note: a.note };
          entry = a.id
            ? readEntries(
                this.stmt(
                  'UPDATE sessions SET projectId=:project,start=:start,end=:end,note=:note WHERE id=:id RETURNING *',
                ),
                { ...args, id: a.id },
              )[0]
            : readEntries(
                this.stmt(
                  'INSERT INTO sessions(projectId,start,end,note) VALUES(:project,:start,:end,:note) RETURNING *',
                ),
                args,
              )[0];
          changed.push(entry);
          break;
        }
        case 'connect':
        case 'disconnect':
        case 'permission':
          this.connections.manage(a);
          break;
        case 'undoAutomatic':
          this.connections.undo(a.id, a.overlap);
          break;
        case 'disconnectAll':
          this.db.exec('DELETE FROM clients');
          break;
        case 'settings':
          run('INSERT OR REPLACE INTO preferences(key,value) VALUES(?,?)', a.key, +a.value);
          break;
        case 'answer':
          throw Error('There is no active request.');
      }
      // Only publish rows read inside the committing transaction. Undo,
      // restores and client changes still require a full snapshot.
      if (a.kind === 'create' || a.kind === 'update' || a.kind === 'archive')
        patch = { changed, project: projectRow(project(a.kind === 'create' ? projectId! : a.id)) };
      else if (a.kind === 'settings') patch = { changed, setting: a };
      else if (a.kind === 'delete') patch = { changed, removed: a.id };
      else if (a.kind === 'start' || a.kind === 'stop' || a.kind === 'stopAll' || a.kind === 'save')
        patch = { changed };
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
    return patch;
  }
}
