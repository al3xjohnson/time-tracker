import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type FormEvent } from 'react';
import { X, Clock3, CalendarDays, NotebookPen, TriangleAlert, ArrowRightLeft, Play } from 'lucide-react';
import { type Choice, type Project, type Entry, dayStart, weekStart, ordered, addDays } from '../model';
import { minute, splitDuration, durationMs, suggestRange, type TimeRange } from '../duration';
import { readLocal } from '../time-format';
import {
  type UI,
  type Editor,
  compact,
  style,
  colors,
  symbols,
  symbolNames,
  local,
  loadWeek,
  running,
  clock,
  dateLabel,
  span,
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
  useLayoutEffect(() => {
    const previous = document.activeElement;
    const el = ref.current!;
    el.showModal();
    el.querySelector<HTMLElement>('[data-initial]')?.focus();
    return () => {
      el.close();
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
      queueMicrotask(() => {
        if (document.activeElement === document.body && !document.querySelector('dialog[open]')) {
          const fallback = compact ? 'main .runinfo' : 'main h1';
          document.querySelector<HTMLElement>(fallback)?.focus({ preventScroll: true });
        }
      });
    };
  }, []);
  return (
    <dialog
      aria-label={title}
      ref={ref}
      className={'panel ' + (warning ? 'warning' : '')}
      onCancel={(e) => {
        e.stopPropagation();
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
  const names = useMemo(() => new Map(ui.state.projects.map((p) => [p.id, p.name])), [ui.state.projects]);
  return (
    <Dialog title="Time is still running" close={cancel} warning>
      <div className="warninglist">
        <TriangleAlert />
        <div className="stack">
          {active.map((e) => (
            <div key={e.id} className="spread">
              <b className="cut" title={names.get(e.projectId)}>
                {names.get(e.projectId)}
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
  const time = (ms: number) => new Date(ms).toLocaleString();
  const answer = (decision: Choice | 'allow' | 'deny') => ui.act({ kind: 'answer', request: r.id, decision });
  if (r.op === 'start' && running(ui.state).length)
    return (
      <ConfirmStart ui={ui} name={name} source={r.source} choose={answer} cancel={() => answer('deny')} />
    );
  return (
    <Dialog
      title={
        r.op === 'add'
          ? 'Add time?'
          : r.op === 'edit'
            ? 'Edit time entry?'
            : r.op === 'delete'
              ? 'Delete time entry?'
              : r.op === 'create'
                ? 'Create project?'
                : name
                  ? 'Timer request'
                  : 'File request'
      }
      close={() => answer('deny')}
    >
      <p className="dialogcopy">
        {r.source} wants to {r.op}{' '}
        {r.op === 'create' ? (
          <>
            the project <b>{r.name}</b>. Its timer will stay stopped.
          </>
        ) : r.op === 'add' || r.op === 'edit' || r.op === 'delete' ? (
          <>
            a time entry for <b>{name}</b>.<br />
            {time(r.start)} – {time(r.end)} ({span(r.end - r.start)}).
            {r.op === 'add' && r.overlap && (
              <>
                <br />
                This overlaps another project. Both projects will count the shared time.
              </>
            )}
            {r.op === 'edit' && (
              <>
                <br />
                Current end time is {time(r.previousEnd)}. The note stays unchanged.
              </>
            )}
            {r.op === 'delete' && (
              <>
                <br />
                This also deletes the note. This action cannot be undone here.
              </>
            )}
          </>
        ) : name ? (
          <>
            <b>{name}</b>.
          </>
        ) : (
          <>
            projects and time entries as CSV. You choose the file.{' '}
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
            {r.op === 'delete' ? 'Delete entry' : 'Allow once'}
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
                <label className="swatch" key={i}>
                  <input
                    title={label}
                    aria-label={label}
                    type="radio"
                    name="color"
                    className="project"
                    style={style(i)}
                    checked={color === i}
                    onChange={() => setColor(i)}
                  />
                  <span>{label}</span>
                </label>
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
function AddEntry({ ui, projectId, date, close, error }: Props & { projectId?: number; date: number }) {
  const projects = ordered(ui.state.projects);
  const [project, select] = useState(projectId ?? projects[0]?.id);
  const [hours, setHours] = useState('');
  const [openedAt] = useState(ui.now);
  const [day, setDay] = useState(date);
  const [startTime, setStart] = useState<string | null>(null);
  const [changeDay, setChangeDay] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const { sundayStart } = ui.state.settings;
  const week = weekStart(day, sundayStart);
  const past =
    week < (ui.state.since ?? -Infinity) && (week !== weekStart(ui.date, sundayStart) || !!ui.historyStatus);
  const [older, setOlder] = useState<{ week: number; revision: number; entries?: Entry[] }>();
  const revision = ui.state.revision;
  useEffect(() => {
    if (!past) return;
    let current = true;
    void loadWeek(week, revision).then(
      (loaded) => {
        if (current) setOlder({ week, ...loaded });
      },
      () => {
        if (current) setOlder({ week, revision });
      },
    );
    return () => {
      current = false;
    };
  }, [week, revision, past]);
  const prior = older?.week === week && older.revision === revision ? older : undefined;
  const entries = past ? [...ui.state.entries, ...(prior?.entries ?? [])] : ui.state.entries;
  const parts = /^(\d+):([0-5]\d)$/.exec(hours.trim());
  const amount = durationMs({ hours: parts?.[1] ?? hours, minutes: parts?.[2] ?? '' });
  const start = startTime ? readLocal(local(day).slice(0, 10) + 'T' + startTime) : undefined;
  const range =
    amount && start !== undefined
      ? { start, end: start + amount }
      : amount
        ? suggestRange(entries, project, day, openedAt, amount)
        : undefined;
  const dayText = day === dayStart(openedAt) ? 'Today' : dateLabel(day, true);
  const issue = !projects.some((p) => p.id === project)
    ? 'Choose an active project.'
    : past && !prior?.entries
      ? prior
        ? 'Could not load that week. Choose another day or reopen Add time.'
        : 'Checking this week…'
      : !amount
        ? 'Enter hours like 1.5 or 1:30.'
        : start !== undefined && !Number.isFinite(start)
          ? 'Choose a valid start time.'
          : !range
            ? 'No free time fits. Try fewer hours or change the day.'
            : range.end > Date.now()
              ? 'This would end in the future. Choose an earlier start or change the day.'
              : entries.some(
                    (e) =>
                      e.projectId === project && e.start < range.end && (e.end ?? Infinity) > range.start,
                  )
                ? 'This overlaps another entry for the same project.'
                : '';
  function submit(event: FormEvent) {
    event.preventDefault();
    setSubmitted(true);
    if (!issue && range) ui.act({ kind: 'save', projectId: project, ...range, note: note ?? '' });
  }
  return (
    <Dialog title="Add time" close={close}>
      <form onSubmit={submit}>
        <label>
          Project
          <select name="project" value={project} onChange={(e) => select(Number(e.target.value))}>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Hours
          <input
            name="hours"
            data-initial
            inputMode="decimal"
            placeholder="e.g. 1.5"
            maxLength={8}
            value={hours}
            onChange={(e) => setHours(e.target.value)}
          />
        </label>
        <div className="time-summary" aria-live="polite">
          <b>{dayText}</b>
          {range && !issue
            ? ' · ' +
              span(range.end - range.start) +
              ' · ' +
              clock(range.start) +
              ' – ' +
              (dayStart(range.end) !== day ? dateLabel(range.end, true) + ' ' : '') +
              clock(range.end)
            : ''}
        </div>
        <div className="entry-options">
          <button
            className="tlink"
            type="button"
            aria-expanded={startTime !== null}
            onClick={() =>
              setStart(startTime === null ? (range && !issue ? local(range.start).slice(11, 16) : '') : null)
            }
          >
            <Clock3 />
            {startTime === null ? 'Set start time' : 'Auto start time'}
          </button>
          <button
            className="tlink"
            type="button"
            aria-expanded={changeDay}
            onClick={() => setChangeDay(!changeDay)}
          >
            <CalendarDays />
            {changeDay ? 'Done' : 'Change day'}
          </button>
          {note === null && (
            <button className="tlink" type="button" onClick={() => setNote('')}>
              <NotebookPen />
              Add note
            </button>
          )}
        </div>
        {changeDay && (
          <label>
            Day
            <input
              type="date"
              name="day"
              value={local(day).slice(0, 10)}
              max={local(openedAt).slice(0, 10)}
              onChange={(e) => {
                const value = Date.parse(e.target.value + 'T00:00');
                if (Number.isFinite(value) && value <= openedAt) setDay(dayStart(value));
              }}
            />
          </label>
        )}
        {startTime !== null && (
          <label>
            Start time
            <input type="time" name="start" value={startTime} onChange={(e) => setStart(e.target.value)} />
          </label>
        )}
        {note !== null && (
          <label>
            Note (optional)
            <textarea
              autoFocus
              name="note"
              rows={2}
              maxLength={500}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </label>
        )}
        <div aria-live="polite" className="error" hidden={!issue || !(submitted || hours)}>
          {issue}
        </div>
        <ErrorLine error={error} />
        <div className="right">
          <button type="button" className="ghost" onClick={close}>
            Cancel
          </button>
          <button type="submit" className="primary">
            Add time
          </button>
        </div>
      </form>
    </Dialog>
  );
}
function SessionEditor({
  ui,
  entry: e,
  externallyStopped,
  projectId,
  date,
  close,
  error,
}: Props & { entry?: Entry; externallyStopped?: boolean; projectId?: number; date: number }) {
  const live = e?.end === null;
  const [draft, setDraft] = useState(e?.note ?? '');
  const [deleteRevision, confirmDelete] = useState<number>();
  const stoppedDialog =
    externallyStopped && e ? (
      <Dialog key="stopped" title="Timer stopped" close={close}>
        <p role="alert">
          Your timer stopped while you were editing. Save your note to the finished entry? Its recorded times
          will stay unchanged.
        </p>
        <label>
          Note (optional)
          <textarea data-initial value={draft} maxLength={500} onChange={(ev) => setDraft(ev.target.value)} />
        </label>
        <ErrorLine error={error} />
        <div className="right">
          <button className="ghost" onClick={close}>
            Discard
          </button>
          <button className="primary" onClick={() => ui.act({ kind: 'save', ...e, note: draft })}>
            Save note
          </button>
        </div>
      </Dialog>
    ) : null;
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
  const mixed = !Number.isInteger(Number(fields.hours.replace(',', '.'))) && Number(fields.minutes) > 0;
  const invalid = mixed
    ? 'Use decimal hours or whole hours and minutes, not both.'
    : !amount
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
        ? 'This overlaps another entry for this project. Shorten it or adjust the times.'
        : invalid;
  function read(form: HTMLFormElement, key: string, original: number) {
    return readLocal(String(new FormData(form).get(key)), original);
  }
  function readExact(form: HTMLFormElement) {
    const start = read(form, 'start', initialExact!.start);
    const end = live ? openedAt : read(form, 'end', initialExact!.end);
    if (!Number.isFinite(start) || !Number.isFinite(end)) {
      setError('Choose a valid local time.');
      return;
    }
    if (!live && end <= start && !(e && e.end === end && e.start === start && end === start)) {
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
  if (stoppedDialog) return stoppedDialog;
  return (
    <Dialog title={e ? 'Edit time entry' : 'Add time'} close={close}>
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
          <textarea
            name="note"
            rows={2}
            maxLength={500}
            value={draft}
            onChange={(ev) => setDraft(ev.target.value)}
          />
        </label>
        <div
          aria-live="polite"
          className="error"
          hidden={!!localError || exact || !edited || (!amount && !mixed) || !warning}
        >
          {warning}
        </div>
        <ErrorLine error={localError || error} />
        <div className="toolbar">
          {e && e.end !== null && (
            <button type="button" className="ghost danger" onClick={() => confirmDelete(ui.state.revision)}>
              Delete
            </button>
          )}
          <div className="right">
            {e?.end === null && (
              <button type="button" className="outline" onClick={(ev) => save(ev.currentTarget.form!, true)}>
                Save & stop
              </button>
            )}
            <button type="button" className="ghost" onClick={close}>
              Cancel
            </button>
            <button type="submit" className="primary">
              {e ? 'Save' : 'Add time'}
            </button>
          </div>
        </div>
      </form>
      {e && deleteRevision === ui.state.revision && (
        <EditorDialog
          editor={{ kind: 'delete', id: e.id }}
          ui={ui}
          close={() => confirmDelete(undefined)}
          error={error}
        />
      )}
    </Dialog>
  );
}
export function EditorDialog(props: Props & { editor: Editor }) {
  const { editor, close, ui, error } = props;
  if (editor.kind === 'project') return <ProjectEditor {...props} project={editor.project} />;
  if (editor.kind === 'session' && !editor.entry) return <AddEntry {...props} {...editor} />;
  if (editor.kind === 'session') return <SessionEditor {...props} {...editor} />;
  const stop = editor.kind === 'stopAll';
  return (
    <Dialog title={stop ? 'Stop all timers?' : 'Delete time entry?'} close={close}>
      <p className="dialogcopy">
        {stop
          ? `Finish and save ${running(ui.state).length === 1 ? 'the running timer' : 'all ' + running(ui.state).length + ' running timers'}.`
          : 'This removes this time entry from your list and reports.'}
      </p>
      <ErrorLine error={error} />
      <div className="right">
        <button className="ghost" data-initial onClick={close}>
          Cancel
        </button>
        <button className={stop ? 'primary' : 'primary destructive'} onClick={() => ui.act(editor)}>
          {stop ? 'Stop all' : 'Delete'}
        </button>
      </div>
    </Dialog>
  );
}
