import { useEffect, useRef, useState, type ReactNode, type FormEvent } from 'react';
import { X, TriangleAlert, ArrowRightLeft, Play } from 'lucide-react';
import { type Choice, type Project, type Entry, dayStart, ordered } from '../model';
import {
  type UI,
  type Editor,
  style,
  colors,
  symbols,
  symbolNames,
  local,
  running,
  clock,
  dateLabel,
} from './shared';

export function Dialog({
  title,
  close,
  children,
  warning = false,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
  warning?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    el.querySelector<HTMLElement>('[data-initial]')?.focus();
    return () => el.close();
  }, []);
  return (
    <dialog
      aria-label={title}
      ref={ref}
      className={'panel ' + (warning ? 'warning' : '')}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <div className="heading">
        <h2>{title}</h2>
        <button className="iconbutton" title="Close" onClick={close}>
          <X />
        </button>
      </div>
      {children}
    </dialog>
  );
}
export function ConfirmStart({
  ui,
  name,
  source,
  choose,
  cancel,
}: {
  ui: UI;
  name: string;
  source?: string;
  choose: (choice: Choice) => void;
  cancel: () => void;
}) {
  const active = running(ui.state);
  return (
    <Dialog title="Time is still running" close={cancel} warning>
      <div className="warninglist">
        <TriangleAlert />
        <div className="stack">
          {active.map((e) => (
            <div key={e.id} className="spread">
              <b className="cut" title={ui.state.projects.find((p) => p.id === e.projectId)?.name}>
                {ui.state.projects.find((p) => p.id === e.projectId)?.name}
              </b>
              <small>
                Since {e.start < dayStart(ui.now) ? dateLabel(e.start, true) + ' · ' : ''}
                {clock(e.start)}
              </small>
            </div>
          ))}
        </div>
      </div>
      <p className="dialogcopy">
        {source ? source + ' wants to start ' : 'Start '}
        <b>{name}</b>
        {source ? '.' : '?'}{' '}
        {active.length > 1 ? 'Switching stops all running timers.' : 'Switching stops the current timer.'}
      </p>
      <div className="choices">
        <button className="primary" onClick={() => choose('parallel')}>
          <Play />
          {active.length > 1 ? 'Run all together' : 'Run both'}
        </button>
        <button className="outline" onClick={() => choose('switch')}>
          <ArrowRightLeft />
          {active.length > 1 ? 'Stop all & switch' : 'Switch projects'}
        </button>
        <button className="ghost" data-initial onClick={cancel}>
          {source ? 'Deny' : 'Cancel'}
        </button>
      </div>
    </Dialog>
  );
}
export function RequestDialog({ ui }: { ui: UI }) {
  const r = ui.state.pending!;
  const name = 'projectId' in r ? ui.state.projects.find((x) => x.id === r.projectId)!.name : '';
  const answer = (decision: Choice | 'allow' | 'deny') => ui.act({ kind: 'answer', request: r.id, decision });
  if (r.op === 'start' && running(ui.state).length)
    return (
      <ConfirmStart ui={ui} name={name} source={r.source} choose={answer} cancel={() => answer('deny')} />
    );
  return (
    <Dialog
      title={r.op === 'create' ? 'Create project?' : name ? 'Timer request' : 'File request'}
      close={() => answer('deny')}
    >
      <p className="dialogcopy">
        {r.source} wants to {r.op}{' '}
        {r.op === 'create' ? (
          <>
            the project <b>{r.name}</b>. Its timer will stay stopped.
          </>
        ) : name ? (
          <>
            <b>{name}</b>.
          </>
        ) : (
          <>
            projects and sessions as CSV. You choose the file.{' '}
            {r.op === 'export'
              ? 'Notes will be included in the file.'
              : 'You can review the changes before importing.'}{' '}
            The helper only receives a summary.
          </>
        )}
      </p>
      <div className="toolbar">
        <small>Expires in {Math.max(0, Math.ceil((r.expires - ui.now) / 1000))}s</small>
        <div className="right">
          <button className="ghost" data-initial onClick={() => answer('deny')}>
            Deny
          </button>
          <button className="primary" onClick={() => answer('allow')}>
            Allow once
          </button>
        </div>
      </div>
    </Dialog>
  );
}
type Props = { ui: UI; close: () => void; error: string };
function ErrorLine({ error }: { error: string }) {
  return (
    <div role="alert" className="error">
      {error}
    </div>
  );
}
function ProjectEditor({ ui, close, error, project: p }: Props & { project?: Project }) {
  const [color, setColor] = useState(p?.color ?? ui.state.projects.length % colors.length);
  const [icon, setIcon] = useState(p?.icon ?? ui.state.projects.length % symbols.length);
  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const details = { color, icon, name: String(data.get('name')).trim(), pinned: data.has('pinned') };
    ui.act(
      p ? { kind: 'update', id: p.id, ...details } : { kind: 'create', start: data.has('start'), ...details },
    );
  }
  return (
    <Dialog title={p ? 'Edit project' : 'New project'} close={close}>
      <form onSubmit={save}>
        <label>
          Project name
          <input
            data-initial
            name="name"
            defaultValue={p?.name}
            required
            pattern=".*\S.*"
            maxLength={64}
            autoComplete="off"
            placeholder="e.g. Website redesign"
          />
        </label>
        {!p && (
          <label className="check">
            <input type="checkbox" name="start" />
            Start timer now
          </label>
        )}
        <details className="customize" open={!!p}>
          <summary>Color, icon and pin</summary>
          <fieldset>
            <legend>Color</legend>
            <div className="row">
              {colors.map(([label], i) => (
                <input
                  key={i}
                  title={label}
                  aria-label={label}
                  type="radio"
                  name="color"
                  className="project"
                  style={style(i)}
                  checked={color === i}
                  onChange={() => setColor(i)}
                />
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend>Icon</legend>
            <div className="row project iconpicker" style={style(color)}>
              {symbols.map((I, i) => (
                <button
                  key={i}
                  type="button"
                  title={symbolNames[i]}
                  className="iconbutton"
                  aria-pressed={icon === i}
                  onClick={() => setIcon(i)}
                >
                  <I />
                </button>
              ))}
            </div>
          </fieldset>
          <label className="check">
            <input type="checkbox" name="pinned" defaultChecked={p?.pinned} />
            Pin to top
          </label>
        </details>
        <ErrorLine error={error} />
        <div className="toolbar">
          {p && (
            <button
              type="button"
              className="ghost danger"
              onClick={() => ui.act({ kind: 'archive', id: p.id, archived: !p.archived })}
            >
              {p.archived ? 'Restore' : 'Archive'}
            </button>
          )}
          <div className="right">
            <button type="button" className="ghost" onClick={close}>
              Cancel
            </button>
            <button type="submit" className="primary">
              {p ? 'Save' : 'Create project'}
            </button>
          </div>
        </div>
      </form>
    </Dialog>
  );
}
function SessionEditor({
  ui,
  entry: e,
  projectId,
  date,
  close,
  error,
}: Props & { entry?: Entry; projectId?: number; date: number }) {
  const [end] = useState(e ? e.end : date === dayStart(ui.now) ? ui.now : date + 10 * 3600000);
  const [start] = useState(e?.start ?? Math.max(date, (end ?? ui.now) - 1800000));
  const [localError, setError] = useState('');
  function save(form: HTMLFormElement, stop = false) {
    if (!form.reportValidity()) return;
    const f = new FormData(form);
    // Retain original subsecond precision and offset for fields the user didn't change.
    function read(key: string, original: number) {
      const raw = String(f.get(key)),
        value = raw.length === 16 ? raw + ':00' : raw;
      if (local(original) === value) return original;
      const ms = Date.parse(value);
      if (!Number.isFinite(ms) || local(ms) !== value) return NaN;
      return ms;
    }
    const begin = read('start', start),
      finish = end === null ? (stop ? Date.now() : null) : read('end', end);
    if (!Number.isFinite(begin) || Number.isNaN(finish)) {
      setError('Choose a valid local time.');
      return;
    }
    setError('');
    ui.act({
      kind: 'save',
      id: e?.id,
      projectId: end === null ? e!.projectId : Number(f.get('project')),
      note: String(f.get('note')),
      start: begin,
      end: finish,
    });
  }
  return (
    <Dialog title={e ? 'Edit session' : 'Add time'} close={close}>
      <form
        onSubmit={(ev) => {
          ev.preventDefault();
          save(ev.currentTarget);
        }}
      >
        <label>
          Project
          <select
            data-initial
            name="project"
            required
            disabled={end === null}
            defaultValue={e?.projectId ?? projectId ?? ordered(ui.state.projects)[0]?.id}
          >
            {ui.state.projects
              .filter((p) => !p.archived || p.id === e?.projectId)
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
          </select>
        </label>
        <label>
          Start
          <input required type="datetime-local" name="start" step="1" defaultValue={local(start)} />
        </label>
        {end === null ? (
          <div className="on">Timer running</div>
        ) : (
          <label>
            End
            <input required type="datetime-local" name="end" step="1" defaultValue={local(end)} />
          </label>
        )}
        <label>
          Note (optional)
          <textarea name="note" rows={2} maxLength={500} defaultValue={e?.note} />
        </label>
        <ErrorLine error={localError || error} />
        <div className="toolbar">
          {e && (
            <button
              type="button"
              className="ghost danger"
              onClick={(ev) =>
                e.end === null ? save(ev.currentTarget.form!, true) : ui.open({ kind: 'delete', id: e.id })
              }
            >
              {e.end === null ? 'Save & stop' : 'Delete'}
            </button>
          )}
          <div className="right">
            <button type="button" className="ghost" onClick={close}>
              Cancel
            </button>
            <button type="submit" className="primary">
              {e ? 'Save' : 'Add time'}
            </button>
          </div>
        </div>
      </form>
    </Dialog>
  );
}
export function EditorDialog(props: Props & { editor: Editor }) {
  const { editor, close, ui, error } = props;
  if (editor.kind === 'project') return <ProjectEditor {...props} project={editor.project} />;
  if (editor.kind === 'session') return <SessionEditor {...props} {...editor} />;
  const stop = editor.kind === 'stopAll';
  return (
    <Dialog title={stop ? 'Stop all timers?' : 'Delete session?'} close={close}>
      <p className="dialogcopy">
        {stop
          ? `Finish and save ${running(ui.state).length === 1 ? 'the running timer' : 'all ' + running(ui.state).length + ' running timers'}.`
          : 'This removes the session from your history and reports.'}
      </p>
      <ErrorLine error={error} />
      <div className="right">
        <button className="ghost" data-initial onClick={close}>
          Cancel
        </button>
        <button className="primary" onClick={() => ui.act(editor)}>
          {stop ? 'Stop all' : 'Delete'}
        </button>
      </div>
    </Dialog>
  );
}
