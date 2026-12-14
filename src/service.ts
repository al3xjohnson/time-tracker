import { randomUUID } from 'node:crypto';
import { minute, suggestRange } from './duration';
import type { Change } from './connections';
import { Tracker } from './store';
import {
  type State,
  type Source,
  type Client,
  type Activity,
  addDays,
  type Action,
  type Proposal,
  type Data,
  type Entry,
  mergeTimers,
  type Tool,
  ordered,
  projectKey,
  dayStart,
  weekStart,
  summary,
  schema,
  toolSchema,
} from './model';

type Pending = {
  request: Proposal;
  clientId: number;
  requestKey?: string;
  signal: AbortSignal;
  resolve: (result: unknown) => void;
  reject: (e: Error) => void;
  cleanup: () => void;
};
export class Service {
  private pending: Pending | null = null;
  private revision = 0;
  private connected = new Set<number>();
  private clients: Client[] = [];
  private activity: Activity[] = [];
  private data: Data;
  constructor(
    private store: Tracker,
    private onChange: (s: State, changed?: Entry[]) => void,
    private timeout = 45000,
    private transfer?: (op: 'import' | 'export', signal: AbortSignal, clientId: number) => Promise<unknown>,
    private clock: () => number = Date.now,
  ) {
    this.data = store.current();
    this.refreshConnections();
  }
  private refreshConnections() {
    this.clients = this.store.connections.list().map((c) => ({ ...c, connected: this.connected.has(c.id) }));
    this.activity = this.store.connections.recent();
  }
  connectionCode(id: number) {
    if (!Number.isSafeInteger(id)) throw Error('Choose a connected assistant.');
    return this.store.connections.code(id);
  }
  canRequest(clientId?: number) {
    return this.clients.some((c) => c.id === clientId && c.access !== 'read');
  }
  snapshot(): State {
    return {
      ...this.data,
      ...(this.clients.length ? { clients: this.clients } : {}),
      ...(this.activity.length ? { activity: this.activity } : {}),
      revision: this.revision,
      pending: this.pending?.request ?? null,
    };
  }
  history(day: number, revision: number) {
    if (revision !== this.revision) throw Error('History changed');
    return this.store.history(day, this.data.since!, this.data.settings.sundayStart);
  }
  claimBudgetAlerts(keys: string[]) {
    if (this.restoring) throw Error('Restore in progress.');
    return this.store.claimBudgetAlerts(keys);
  }
  editBounds(projectId: number, entryId: number, start: number, end: number, revision: number) {
    if (revision !== this.revision) throw Error('History changed');
    if (
      ![projectId, entryId, start, end].every(Number.isSafeInteger) ||
      projectId < 1 ||
      entryId < 1 ||
      start < 0 ||
      end < start ||
      end > 8640000000000000
    )
      throw Error('Invalid time entry.');
    return this.store.editBounds(projectId, entryId, start, end);
  }
  private restoring = false;
  async restoreWith(job: (revision: number) => Promise<void>) {
    if (this.restoring || this.pending)
      throw Error('Finish the pending request. Review the backup again before restoring.');
    this.restoring = true;
    try {
      await job(this.revision);
      this.data = this.store.current();
      this.publish();
    } finally {
      this.restoring = false;
    }
  }
  private apply(action: Action, change?: Change) {
    const changed = this.store.commit(action, change);
    if (changed && this.data.since === this.store.currentSince()) {
      this.data = { ...this.data, entries: mergeTimers(this.data.entries, changed) };
      return changed;
    }
    this.data = this.store.current();
  }
  private publish(changed?: Entry[]) {
    this.refreshConnections();
    if (!this.clients.length) this.connected.clear();
    this.revision++;
    this.onChange(this.snapshot(), changed);
  }
  private cancel(message: string) {
    const current = this.pending;
    if (!current) return;
    this.pending = null;
    current.cleanup();
    current.reject(Error(message));
  }
  close() {
    this.cancel('Clockstitch closed. No change made.');
    this.store.close();
  }
  private perform(
    request: Proposal,
    automatic: boolean,
    decision: 'allow' | 'switch' | 'parallel',
    signal: AbortSignal,
    clientId: number,
    requestKey?: string,
  ): { result: unknown; changed?: Entry[] } {
    const { op, source } = request;
    if (op === 'import' || op === 'export')
      return { result: Promise.resolve().then(() => this.transfer!(op, signal, clientId)) };
    const change = { op, source, automatic, request: requestKey };
    if (request.op === 'create') {
      const count = this.data.projects.length;
      this.apply(
        {
          kind: 'create',
          name: request.name,
          color: count % 7,
          icon: count % 8,
          pinned: false,
          start: false,
        },
        change,
      );
      return { result: { projectId: this.data.projects.at(-1)!.id, created: true, running: false } };
    }
    const id = request.projectId;
    if (request.op === 'add') {
      this.apply({ kind: 'save', projectId: id, start: request.start, end: request.end, note: '' }, change);
      const entry = this.store
        .entriesBetween(request.start, request.end)
        .find((e) => e.projectId === id && e.start === request.start && e.end === request.end)!;
      return {
        result: {
          projectId: id,
          entryId: entry.id,
          start: new Date(entry.start).toISOString(),
          end: new Date(request.end).toISOString(),
        },
      };
    }
    if (request.op === 'edit' || request.op === 'delete') {
      const entry = this.store.entry(request.entryId)!;
      this.apply(
        request.op === 'delete'
          ? { kind: 'delete', id: entry.id }
          : {
              kind: 'save',
              id: entry.id,
              projectId: id,
              start: entry.start,
              end: request.end,
              note: entry.note,
            },
        change,
      );
      return { result: { entryId: entry.id, changed: true } };
    }
    const changed = this.apply(
      op === 'stop'
        ? { kind: 'stop', id }
        : { kind: 'start', id, mode: decision === 'allow' ? undefined : decision },
      change,
    );
    // Timer updates carry no connection list, so a newly seen client needs a full update.
    return {
      result: { projectId: id, running: op === 'start', switched: decision === 'switch' },
      changed: this.connected.has(clientId) ? changed : undefined,
    };
  }
  dispatch(revision: number, input: Action) {
    if (this.restoring) throw Error('Restore in progress. Try again shortly.');
    if (revision !== this.revision)
      throw Error('Timers or projects changed. Check the current list and try again.');
    const a = schema.parse(input);
    let changed: Entry[] | undefined;
    if (a.kind === 'answer') {
      const p = this.pending;
      if (!p || p.request.id !== a.request) throw Error('Request is no longer active.');
      if (a.decision === 'deny' || p.request.expires <= this.clock() || !this.canRequest(p.clientId)) {
        this.cancel('Request denied or expired. No change made.');
        this.publish();
        return;
      }
      const { op } = p.request;
      const needsChoice = op === 'start' && this.data.entries.some((e) => e.end === null);
      if (needsChoice !== (a.decision !== 'allow')) throw Error('Choose a timer action.');
      const done = this.perform(p.request, false, a.decision, p.signal, p.clientId, p.requestKey);
      changed = done.changed;
      this.connected.add(p.clientId);
      this.pending = null;
      p.cleanup();
      p.resolve(done.result);
    } else {
      changed = this.apply(a);
      this.cancel('Clockstitch changed while approval was pending. Request again.');
    }
    this.publish(changed);
  }
  async tool(source: Source, input: Tool, signal: AbortSignal, connection?: unknown) {
    if (this.restoring) throw Error('Restore in progress. Try again shortly.');
    const { settings, entries, projects } = this.data;
    if (connection === undefined)
      throw Error(
        'Connect an assistant in Clockstitch Settings → Integrations and copy the new ' +
          (source === 'Local MCP' ? 'MCP configuration.' : 'setup instructions.'),
      );
    const client = this.store.connections.identify(connection);
    const a = toolSchema.parse(input);
    if (signal.aborted) throw Error('Client disconnected.');
    // A local self-test proves the helper can reach this profile, not that its assistant has used it.
    if (a.op === 'ping') return { ok: true };
    if (
      !this.connected.has(client.id) &&
      (a.op === 'check' || a.op === 'projects' || a.op === 'status' || a.op === 'report')
    ) {
      this.connected.add(client.id);
      this.publish();
    }
    if (a.op === 'check') {
      const now = this.clock();
      const localDate = (time: number) => {
        const d = new Date(time);
        return [d.getFullYear(), d.getMonth() + 1, d.getDate()]
          .map((n) => String(n).padStart(2, '0'))
          .join('-');
      };
      return {
        connected: true,
        access: client.access,
        today: localDate(now),
        yesterday: localDate(addDays(dayStart(now), -1)),
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      };
    }
    const active = entries.filter((e) => e.end === null);
    const projectList = ordered(projects).map(({ id, name }) => ({
      id,
      name,
      running: active.some((e) => e.projectId === id),
    }));
    if (a.op === 'projects') return { projects: projectList };
    if (a.op === 'status')
      return {
        running: active.map((e) => ({
          id: e.projectId,
          name: projects.find((p) => p.id === e.projectId)!.name,
          since: new Date(e.start).toISOString(),
        })),
      };
    if (a.op === 'report') {
      const now = this.clock(),
        from = a.period === 'today' ? dayStart(now) : weekStart(now, settings.sundayStart),
        s = summary(entries, from, now, now);
      return {
        period: a.period,
        from: new Date(from).toISOString(),
        elapsedMs: s.elapsed,
        projectMs: s.total,
        projects: projects
          .filter((p) => s.totals.has(p.id))
          .map((p) => ({ id: p.id, name: p.name, ms: s.totals.get(p.id) })),
      };
    }
    if (!this.canRequest(client.id)) throw Error('Change requests are disabled in Clockstitch.');
    const base = { id: randomUUID(), source: client.name, expires: this.clock() + this.timeout };
    let request: Proposal;
    let requestKey: string | undefined;
    let routine = false;
    if (a.op === 'edit' || a.op === 'delete') {
      const e = this.store.entry(a.entryId);
      if (!e || e.end === null || !projectList.some((p) => p.id === e.projectId))
        throw Error('Choose a completed time entry on an active project.');
      const end = a.op === 'edit' ? e.start + a.minutes * minute : e.end;
      if (end > this.clock()) throw Error('Times cannot be in the future.');
      if (
        a.op === 'edit' &&
        this.store
          .entriesBetween(e.start, end)
          .some((row) => row.id !== e.id && row.projectId === e.projectId)
      )
        throw Error('This project already has a time entry during that time.');
      request = {
        ...base,
        op: a.op,
        projectId: e.projectId,
        entryId: e.id,
        start: e.start,
        end,
        previousEnd: e.end,
      };
    } else if (a.op === 'start' || a.op === 'stop' || a.op === 'add') {
      const project = projectList.find((p) => p.id === a.id);
      if (!project) throw Error('Unknown or archived project.');
      if (a.op === 'add') {
        requestKey = String(client.id) + '/' + a.requestId;
        this.store.connections.checkRequest(requestKey);
        const day = Date.parse(a.date + 'T00:00:00');
        const now = this.clock();
        if (day < 0 || day > now) throw Error('Choose a date from 1970 through today.');
        const entries = this.store.entriesBetween(day, addDays(day, 1));
        const range = suggestRange(entries, a.id, day, now, a.minutes * minute);
        if (!range) throw Error('No free interval for this project on that date.');
        const overlap = entries.some((e) => e.start < range.end && (e.end ?? Infinity) > range.start);
        request = { ...base, op: 'add', projectId: a.id, ...range, overlap };
        routine = !overlap;
      } else {
        if (project.running === (a.op === 'start'))
          return { projectId: a.id, running: project.running, unchanged: true };
        request = { ...base, op: a.op, projectId: a.id };
        routine = a.op === 'stop' || active.length === 0;
      }
    } else if (a.op === 'create') {
      if (projects.some((p) => projectKey(p.name) === projectKey(a.name)))
        throw Error('This project name is already in use. Check archived projects too.');
      request = { ...base, ...a };
      routine = true;
    } else {
      if (!this.transfer) throw Error('File transfer is unavailable.');
      request = { ...base, ...a };
    }
    if (this.pending) throw Error('Another request is waiting for approval.');
    if (routine && client.access === 'routine') {
      const { result, changed } = this.perform(request, true, 'allow', signal, client.id, requestKey);
      this.connected.add(client.id);
      this.publish(changed);
      return result;
    }
    return new Promise((resolve, reject) => {
      const abort = () => {
        if (this.pending?.request !== request) return;
        this.cancel(
          signal.aborted ? 'Client disconnected. No change made.' : 'Request expired. No change made.',
        );
        this.publish();
      };
      const timer = setTimeout(abort, this.timeout);
      signal.addEventListener('abort', abort, { once: true });
      this.pending = {
        request,
        clientId: client.id,
        requestKey,
        signal,
        resolve,
        reject,
        cleanup: () => {
          clearTimeout(timer);
          signal.removeEventListener('abort', abort);
        },
      };
      this.publish();
    });
  }
}
