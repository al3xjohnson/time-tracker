import { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { PictureInPicture2, TriangleAlert } from 'lucide-react';
import {
  dayStart,
  weekStart,
  type Entry,
  ordered,
  type Action,
  type Setup,
  type State,
  type StateUpdate,
  type UpdateStatus,
  receiveUpdate,
  type Project,
  type StartAction,
} from '../model';
import {
  type Page,
  type UI,
  type Editor,
  pages,
  Brand,
  api,
  compact,
  useClock,
  running,
  live,
} from './shared';
import { Timers } from './Timers';
import { Day, History, Reports, Projects, Settings, Bot } from './Views';
import { ConfirmStart, EditorDialog, RequestDialog } from './Dialogs';

function Sidebar({ ui }: { ui: UI }) {
  const [backupWarning, setBackupWarning] = useState('');
  useEffect(() => {
    const off = api.onBackup((status) => setBackupWarning(status.warning));
    void api.backup({ kind: 'list' }).then((reply) => setBackupWarning(reply.status?.warning ?? ''));
    return off;
  }, []);
  function nav(items: Page[], lower = false) {
    return (
      <nav className={'appnav' + (lower ? ' lower' : '')}>
        {items.map((k) => {
          const [label, Icon] = pages[k],
            n = running(ui.state).length;
          return (
            <button
              key={k}
              title={
                k === 'settings' && backupWarning
                  ? backupWarning
                  : k === 'settings' && ui.update?.latest
                    ? 'Settings · Update available'
                    : label
              }
              aria-label={label}
              aria-current={ui.page === k ? 'page' : undefined}
              className={'navitem ' + (ui.page === k ? 'chosen' : '')}
              onClick={() => ui.go(k)}
            >
              {k === 'settings' && backupWarning ? (
                <TriangleAlert className="danger" aria-label="Check local backups" />
              ) : (
                <Icon />
              )}
              <span>{label}</span>
              {k === 'timers' && n > 0 && <b className="badge">{n}</b>}
              {k === 'settings' && ui.update?.latest && (
                <b className="badge update-badge" title="Update available">
                  ↑
                </b>
              )}
            </button>
          );
        })}
      </nav>
    );
  }
  return (
    <aside className="side">
      <Brand />
      {nav(['timers', 'day', 'history', 'reports', 'projects'])}
      <div className="gap" />
      <button className="navitem" title="Mini timer" onClick={() => api.show('tray')}>
        <PictureInPicture2 />
        <span>Mini timer</span>
      </button>
      {nav(['bot', 'settings'], true)}
    </aside>
  );
}
const screens = {
  timers: Timers,
  history: History,
  day: Day,
  reports: Reports,
  projects: Projects,
  settings: Settings,
  bot: Bot,
};
function App({ initial, setup }: { initial: State; setup: Setup }) {
  const [state, setState] = useState(initial);
  const [update, setUpdate] = useState<UpdateStatus>();
  useEffect(() => {
    if (compact) return;
    const off = api.onUpdate(setUpdate);
    void api.updates('status').then(setUpdate);
    return off;
  }, []);
  const [page, setPage] = useState<Page>('timers');
  const [weekly, setWeekly] = useState(false);
  const [past, setPast] = useState<number | null>(null);
  const visibleClock =
    page !== 'settings' && page !== 'bot' && (!past || page === 'reports' || page === 'projects');
  const now = useClock(!!state.pending || (visibleClock && running(state).length > 0)),
    today = dayStart(now);
  const date = past ?? today;
  const week = weekStart(date);
  const needsHistory = week < (state.since ?? -Infinity) && ['reports', 'day', 'history'].includes(page);
  const [history, setHistory] = useState<{
    week: number;
    revision: number;
    entries: Entry[];
    failed?: boolean;
  }>();
  const revision = state.revision;
  useEffect(() => {
    if (!needsHistory) return;
    let active = true;
    void api
      .history(week, revision)
      .then((entries) => {
        if (active) setHistory({ week, revision, entries });
      })
      .catch(() => {
        if (active) setHistory({ week, revision, entries: [], failed: true });
      });
    return () => {
      active = false;
    };
  }, [week, revision, needsHistory]);
  const selected =
    needsHistory && history?.week === week && history.revision === revision ? history : undefined;
  const displayed = useMemo(
    () =>
      selected
        ? {
            ...state,
            entries: [...state.entries, ...selected.entries].sort((a, b) => b.start - a.start || b.id - a.id),
          }
        : state,
    [state, selected],
  );
  const [editor, setEditor] = useState<Editor | null>(null);
  const [conflict, setConflict] = useState<{ action: StartAction; name: string; revision: number } | null>(
    null,
  );
  const [error, setError] = useState('');
  const [message, notify] = useState('');
  const submitting = useRef<number | null>(null);
  useEffect(() => {
    let current = initial;
    const update = (message: StateUpdate) => {
      const next = receiveUpdate(current, message);
      if (!next) {
        // A window that missed an event needs a fresh snapshot before applying more changes.
        void api.get().then(update);
      } else if (next !== current) {
        current = next;
        setState(next);
      }
    };
    const off = api.subscribe(update);
    void api.get().then(update);
    return off;
  }, [initial]);
  useEffect(() => {
    // A connector asking for permission must not discard an unsaved form.
    setEditor((current) => {
      if (current?.kind === 'session' && current.entry) {
        if (needsHistory && !selected) return current;
        const fresh = displayed.entries.find((e) => e.id === current.entry!.id);
        if (!fresh || fresh.end !== current.entry.end) return null;
      }
      if (current?.kind === 'stopAll' || current?.kind === 'delete') return null;
      return current;
    });
    setConflict((old) => (old?.revision === state.revision ? old : null));
    setError('');
  }, [state.revision, selected]);
  useEffect(() => {
    if (!message) return;
    const t = setTimeout(() => notify(''), 3600);
    return () => clearTimeout(t);
  }, [message]);
  useEffect(() => {
    const off = api.onShow((view) => {
      if (view === 'new') {
        setPage('timers');
        setEditor({ kind: 'project' });
      } else if (Object.hasOwn(pages, view)) {
        setPage(view as Page);
        setEditor(null);
      }
      setPast(null);
      setConflict(null);
      setError('');
    });
    function hide() {
      if (compact) {
        setEditor(null);
        setConflict(null);
      }
    }
    window.addEventListener('blur', hide);
    return () => {
      off();
      window.removeEventListener('blur', hide);
    };
  }, []);
  function go(p: Page) {
    notify('');
    if (p === 'timers' || !['history', 'reports', 'day'].includes(page)) setPast(null);
    setPage(p);
    document.querySelector('.main')?.scrollTo(0, 0);
  }
  function open(value: Editor) {
    setError('');
    notify('');
    setEditor(
      value.kind === 'session' && !value.entry && !ordered(state.projects).length
        ? { kind: 'project' }
        : value,
    );
  }
  function close() {
    setEditor(null);
    setError('');
  }
  async function send(a: Action, revision = state.revision) {
    // The committed state can arrive before the previous IPC call returns.
    // Suppress duplicate clicks only while showing the same revision.
    if (submitting.current === revision) return;
    submitting.current = revision;
    setError('');
    try {
      const r = await api.dispatch(revision, a);
      if (r.error) {
        if (editor) setError(r.error);
        else notify(r.error);
        return;
      }
      if (a.kind !== 'answer') close();
      if (a.kind === 'create') {
        go('timers');
        notify(a.start ? 'Project created and timer started' : 'Project created');
      }
      if (a.kind === 'save') {
        if (page === 'day' || page === 'history')
          setPast(dayStart(a.start) === today ? null : dayStart(a.start));
        notify('Session saved');
      }
      if (a.kind === 'archive') notify(a.archived ? 'Archived. History kept.' : 'Project restored');
      if (a.kind === 'delete') notify('Session deleted');
      if (a.kind === 'answer') {
        const messages = {
          start: 'Timer started',
          stop: 'Timer stopped',
          create: 'Project created',
          import: 'CSV import approved',
          export: 'CSV export approved',
        };
        if (a.decision === 'deny') notify('Request denied');
        else if (state.pending) notify(messages[state.pending.op]);
      }
    } catch {
      notify('Could not save. Please reopen Tandem.');
    } finally {
      if (submitting.current === revision) submitting.current = null;
    }
  }
  function act(a: Action) {
    notify('');
    if ((a.kind === 'start' || (a.kind === 'create' && a.start)) && running(state).length) {
      setConflict({
        action: a,
        name: a.kind === 'create' ? a.name : state.projects.find((p) => p.id === a.id)!.name,
        revision: state.revision,
      });
    } else void send(a);
  }
  function toggle(p: Project) {
    act({ kind: live(state, p) ? 'stop' : 'start', id: p.id });
  }
  const ui: UI = {
    update,
    weekly,
    setWeekly,
    state: displayed,
    now,
    setup,
    page,
    date,
    setDate: (n) => setPast(n === today ? null : n),
    go,
    open,
    toggle,
    act,
  };
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (
        e.defaultPrevented ||
        e.repeat ||
        e.metaKey ||
        e.ctrlKey ||
        e.altKey ||
        editor ||
        conflict ||
        state.pending
      )
        return;
      if (e.key === 'Escape' && compact) {
        api.hide();
        return;
      }
      if (
        !state.settings.shortcuts ||
        !['timers', 'day'].includes(page) ||
        date !== today ||
        !/^[1-9]$/.test(e.key)
      )
        return;
      if ((e.target as HTMLElement)?.matches?.('input,select,textarea')) return;
      const p = ordered(state.projects)[Number(e.key) - 1];
      if (p) {
        e.preventDefault();
        toggle(p);
      }
    }
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });
  const Screen = screens[page];
  return (
    <div data-revision={state.revision} className={'td ' + (compact ? 'tray' : 'list')}>
      {compact ? (
        <Timers ui={ui} />
      ) : (
        <div className="page">
          <Sidebar ui={ui} />
          <main className="main" key={page}>
            {needsHistory && !selected ? (
              <p role="status">Loading history…</p>
            ) : selected?.failed ? (
              <p role="alert">History could not be loaded. Reopen this view to retry.</p>
            ) : (
              <Screen ui={ui} />
            )}
          </main>
        </div>
      )}
      {editor && <EditorDialog editor={editor} ui={ui} close={close} error={error} />}
      {conflict && (
        <ConfirmStart
          ui={ui}
          name={conflict.name}
          cancel={() => setConflict(null)}
          choose={(mode) => {
            setConflict(null);
            void send({ ...conflict.action, mode }, conflict.revision);
          }}
        />
      )}
      {!compact && state.pending && <RequestDialog ui={ui} key={state.pending.id} />}
      {message && (
        <div className="toast" role="status">
          <span>{message}</span>
        </div>
      )}
    </div>
  );
}
const root = createRoot(document.getElementById('root')!);
Promise.all([api.get(), api.setup()])
  .then(([initial, setup]) => root.render(<App initial={initial} setup={setup} />))
  .catch((e) => root.render(<p role="alert">Tandem could not open your timers. {e.message}</p>));
