import { randomUUID } from 'node:crypto';
import { Tracker } from './store';
import {
  type State,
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
  signal: AbortSignal;
  resolve: (result: unknown) => void;
  reject: (e: Error) => void;
  cleanup: () => void;
};
export class Service {
  private pending: Pending | null = null;
  private revision = 0;
  private data: Data;
  constructor(
    private store: Tracker,
    private onChange: (s: State, changed?: Entry[]) => void,
    private timeout = 45000,
    private transfer?: (op: 'import' | 'export', signal: AbortSignal) => Promise<unknown>,
    private clock: () => number = Date.now,
  ) {
    this.data = store.current();
  }
  snapshot(): State {
    return { ...this.data, revision: this.revision, pending: this.pending?.request ?? null };
  }
  history(day: number, revision: number) {
    if (revision !== this.revision) throw Error('History changed');
    return this.store.history(day, this.data.since!, this.data.settings.sundayStart);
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
  private apply(action: Action) {
    const changed = this.store.commit(action);
    if (changed && this.data.since === this.store.currentSince()) {
      this.data = { ...this.data, entries: mergeTimers(this.data.entries, changed) };
      return changed;
    }
    this.data = this.store.current();
  }
  private publish(changed?: Entry[]) {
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
  dispatch(revision: number, input: Action) {
    if (this.restoring) throw Error('Restore in progress. Try again shortly.');
    if (revision !== this.revision)
      throw Error('Timers or projects changed. Check the current list and try again.');
    const a = schema.parse(input);
    let changed: Entry[] | undefined;
    if (a.kind === 'answer') {
      const p = this.pending;
      if (!p || p.request.id !== a.request) throw Error('Request is no longer active.');
      if (a.decision === 'deny' || p.request.expires <= this.clock() || !this.data.settings.control) {
        this.cancel('Request denied or expired. No change made.');
        this.publish();
        return;
      }
      const { op } = p.request;
      const needsChoice = op === 'start' && this.data.entries.some((e) => e.end === null);
      if (needsChoice !== (a.decision !== 'allow')) throw Error('Choose a timer action.');
      let result: unknown;
      if (p.request.op === 'create') {
        const count = this.data.projects.length;
        changed = this.apply({
          kind: 'create',
          name: p.request.name,
          color: count % 7,
          icon: count % 8,
          pinned: false,
          start: false,
        });
        result = { projectId: this.data.projects.at(-1)!.id, created: true, running: false };
      } else if ('projectId' in p.request) {
        const id = p.request.projectId;
        changed = this.apply(
          op === 'stop'
            ? { kind: 'stop', id }
            : { kind: 'start', id, mode: a.decision === 'allow' ? undefined : a.decision },
        );
        result = { projectId: id, running: op === 'start', switched: a.decision === 'switch' };
      } else {
        const transfer = p.request.op;
        result = Promise.resolve().then(() => this.transfer!(transfer, p.signal));
      }
      this.pending = null;
      p.cleanup();
      p.resolve(result);
    } else {
      changed = this.apply(a);
      this.cancel('Clockstitch changed while approval was pending. Request again.');
    }
    this.publish(changed);
  }
  async tool(source: Proposal['source'], input: Tool, signal: AbortSignal) {
    if (this.restoring) throw Error('Restore in progress. Try again shortly.');
    const { settings, entries, projects } = this.data;
    if (!settings.connector) throw Error('Enable local access in Clockstitch first.');
    const a = toolSchema.parse(input);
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
    if (!settings.control) throw Error('Change requests are disabled in Clockstitch.');
    if (a.op === 'start' || a.op === 'stop') {
      const project = projectList.find((p) => p.id === a.id);
      if (!project) throw Error('Unknown or archived project.');
      if (project.running === (a.op === 'start'))
        return { projectId: a.id, running: project.running, unchanged: true };
    } else if (a.op === 'create') {
      if (projects.some((p) => projectKey(p.name) === projectKey(a.name)))
        throw Error('This project name is already in use. Check archived projects too.');
    } else if (!this.transfer) throw Error('File transfer is unavailable.');
    if (this.pending) throw Error('Another request is waiting for approval.');
    if (signal.aborted) throw Error('Client disconnected.');
    const request: Proposal = {
      id: randomUUID(),
      source,
      ...('id' in a ? { op: a.op, projectId: a.id } : a),
      expires: this.clock() + this.timeout,
    };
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
