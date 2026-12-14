import { useEffect, useRef, useState, type ReactNode, type FormEvent } from 'react';
import { X, TriangleAlert, ArrowRightLeft, Play } from 'lucide-react';
import { type Choice, type Project, type Entry, dayStart, ordered, addDays } from '../model';
import { minute, splitDuration, durationMs, suggestRange, type TimeRange } from '../duration';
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
  const live = e?.end === null;
  const [openedAt] = useState(ui.now);
  const [project, setProject] = useState(e?.projectId ?? projectId ?? ordered(ui.state.projects)[0]?.id);
  const [exact, setExact] = useState(live);
  const [fixed, setFixed] = useState<TimeRange | undefined>(() =>
    e && e.end !== null ? { start: e.start, end: e.end } : undefined,
  );
  const [fields, setFields] = useState(() =>
    fixed ? splitDuration(fixed.end - fixed.start) : { hours: '', minutes: '' },
  );
  const [localError, setError] = useState('');
  const hoursInput = useRef<HTMLInputElement>(null);
  const startInput = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const [edited, setEdited] = useState(false);
  const amount = durationMs(fields);
  const range =
    fixed && !edited
      ? fixed
      : amount
        ? fixed
          ? { start: fixed.start, end: fixed.start + amount }
          : suggestRange(ui.state.entries, project, date, openedAt, amount)
        : undefined;
  const validRange = range && range.end <= 8640000000000000 ? range : undefined;
  const initialExact = live ? { start: e.start, end: openedAt } : fixed;
  const displayTime = (t: number) => (dayStart(t) === date ? clock(t) : dateLabel(t, true) + ' ' + clock(t));
  const preview = validRange
    ? (dayStart(validRange.start) === date ? dateLabel(date, true) + ' · ' : '') +
      displayTime(validRange.start) +
      ' – ' +
      displayTime(validRange.end)
    : dateLabel(date, true);
  const invalid = !amount
    ? 'Enter a duration, like 1.5 hours or 45 minutes.'
    : !validRange
      ? 'No open time fits on this day. Shorten the entry or adjust the times.'
      : validRange.end > Date.now()
        ? 'This would end in the future. Shorten the entry or adjust the times.'
        : '';
  const conflict =
    validRange &&
    ui.state.entries.some(
      (row) =>
        row.id !== e?.id &&
        row.projectId === project &&
        row.start < validRange.end &&
        (row.end ?? Infinity) > validRange.start,
    );
  const warning =
    !edited && fixed
      ? ''
      : conflict
        ? 'This overlaps another session for this project. Shorten it or adjust the times.'
        : invalid;
  function read(form: HTMLFormElement, key: string, original: number) {
    const raw = String(new FormData(form).get(key)),
      value = raw.length === 16 ? raw + ':00' : raw;
    // Preserve the original instant through note-only edits and DST transitions.
    if (local(original) === value) return original;
    const ms = Date.parse(value);
    if (!Number.isFinite(ms) || local(ms) !== value) return NaN;
    return ms;
  }
  function readExact(form: HTMLFormElement) {
    const start = read(form, 'start', initialExact!.start);
    const end = live ? openedAt : read(form, 'end', initialExact!.end);
    if (!Number.isFinite(start) || !Number.isFinite(end)) {
      setError('Choose a valid local time.');
      return;
    }
    if (!live && end <= start) {
      setError('The end must be after the start.');
      return;
    }
    return { start, end };
  }
  function changeMode() {
    if (exact) {
      const form = formRef.current!;
      if (!form.reportValidity()) return;
      const next = readExact(form);
      if (!next) return;
      setFixed(next);
      setFields(splitDuration(next.end - next.start));
      setEdited(false);
    } else {
      const fallbackEnd = Math.min(openedAt, addDays(date, 1));
      setFixed(
        validRange ??
          fixed ??
          suggestRange(ui.state.entries, project, date, openedAt, 30 * minute) ?? {
            start: Math.max(date, fallbackEnd - 30 * minute),
            end: fallbackEnd,
          },
      );
    }
    setError('');
    setExact(!exact);
    requestAnimationFrame(() => (exact ? hoursInput : startInput).current?.focus());
  }
  function save(form: HTMLFormElement, stop = false) {
    if (!form.reportValidity()) return;
    if (!exact && warning) {
      setError(warning);
      return;
    }
    const times = exact ? readExact(form) : validRange;
    if (!times) return;
    setError('');
    ui.act({
      kind: 'save',
      id: e?.id,
      projectId: project,
      note: String(new FormData(form).get('note')),
      start: times.start,
      end: live ? (stop ? 'now' : null) : times.end,
    });
  }
  function change(field: 'hours' | 'minutes', value: string) {
    setEdited(true);
    setError('');
    setFields((prev) => ({
      ...prev,
      [field]: value,
      ...(field === 'hours' && /[.,]/.test(value) ? { minutes: '' } : {}),
    }));
  }
  return (
    <Dialog title={e ? 'Edit session' : 'Add time'} close={close}>
      <form
        ref={formRef}
        onSubmit={(ev) => {
          ev.preventDefault();
          save(ev.currentTarget);
        }}
      >
        <label>
          Project
          <select
            name="project"
            required
            disabled={live}
            value={project}
            onChange={(ev) => {
              setProject(Number(ev.target.value));
              setError('');
            }}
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
        {exact ? (
          <>
            <label>
              Start
              <input
                data-initial
                ref={startInput}
                required
                type="datetime-local"
                name="start"
                step="1"
                defaultValue={local(initialExact!.start)}
              />
            </label>
            {live ? (
              <div className="on">Timer running</div>
            ) : (
              <>
                <label>
                  End
                  <input
                    required
                    type="datetime-local"
                    name="end"
                    step="1"
                    defaultValue={local(initialExact!.end)}
                  />
                </label>
                <button type="button" className="tlink time-mode" onClick={changeMode}>
                  Use hours and minutes
                </button>
              </>
            )}
          </>
        ) : (
          <div className="duration-editor">
            <div className="duration-inputs">
              <label>
                Hours
                <input
                  data-initial
                  ref={hoursInput}
                  name="hours"
                  inputMode="decimal"
                  placeholder="0"
                  maxLength={8}
                  value={fields.hours}
                  onFocus={(ev) => ev.target.select()}
                  onChange={(ev) => change('hours', ev.target.value)}
                />
              </label>
              <label>
                Minutes
                <input
                  name="minutes"
                  inputMode="numeric"
                  placeholder="0"
                  maxLength={2}
                  value={fields.minutes}
                  onFocus={(ev) => ev.target.select()}
                  onChange={(ev) => change('minutes', ev.target.value)}
                />
              </label>
            </div>
            <div className="spread time-preview">
              <small aria-live="polite">
                {preview}
                {validRange && validRange.end - validRange.start < minute ? ' · < 1 min' : ''}
              </small>
              <button type="button" className="tlink" onClick={changeMode}>
                Adjust times
              </button>
            </div>
          </div>
        )}

        <label>
          Note (optional)
          <textarea name="note" rows={2} maxLength={500} defaultValue={e?.note} />
        </label>
        <ErrorLine error={localError || (!exact && edited && amount ? warning : '') || error} />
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
