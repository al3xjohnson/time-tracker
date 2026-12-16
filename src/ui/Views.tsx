import { flushSync } from 'react-dom';
import { memo, useLayoutEffect, useRef, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { ArrowUpRight, Pin, PinOff, Pencil, Plus, ChevronRight, Clock3, Sparkles } from 'lucide-react';
import {
  type UI,
  pages,
  Appearance,
  Name,
  Running,
  NewProject,
  Picker,
  AddTime,
  TimerButton,
  live,
  dateFormatter,
  useRowAction,
  Stats,
  Strip,
  Heading,
  style,
  span,
  duration,
  clock,
  clockFormat,
  dateLabel,
  Tile,
  api,
} from './shared';
import { addDays, ordered, dayStart, summary, weekStart, type Project, type Entry } from '../model';
import { Dialog } from './Dialogs';
import { BackupSettings, BackupDestination } from './Backups';

function Empty({ children }: { children: ReactNode }) {
  return (
    <div className="blank">
      <Clock3 />
      {children}
    </div>
  );
}
function Segment({
  first,
  last,
  selected,
  set,
}: {
  first: string;
  last: string;
  selected: boolean;
  set: (value: boolean) => void;
}) {
  return (
    <div className="seg">
      {[first, last].map((v, i) => (
        <button
          key={v}
          className={selected === !!i ? 'picked' : ''}
          aria-pressed={selected === !!i}
          onClick={() => set(!!i)}
        >
          {v}
        </button>
      ))}
    </div>
  );
}
const ProjectRow = memo(function ProjectRow({
  p,
  open,
  toggle,
  act,
  setArchived,
  time,
  active,
}: Pick<UI, 'open' | 'toggle' | 'act'> & {
  p: Project;
  setArchived: (value: boolean) => void;
  time: string;
  active: boolean;
}) {
  const archived = p.archived;
  const edit = () => open({ kind: 'project', project: p });
  return (
    <div className="project entry" style={style(p.color)}>
      <Name p={p} sub={archived && 'Archived'} onClick={edit} />
      <span className="mono">{time}</span>
      {!archived && (
        <button
          className="iconbutton"
          title={(p.pinned ? 'Unpin ' : 'Pin ') + p.name}
          onClick={() =>
            act({
              kind: 'update',
              id: p.id,
              name: p.name,
              color: p.color,
              icon: p.icon,
              pinned: !p.pinned,
            })
          }
        >
          {p.pinned ? <PinOff /> : <Pin />}
        </button>
      )}
      <button className="iconbutton" onClick={edit} title={'Edit ' + p.name}>
        <Pencil />
      </button>
      {archived ? (
        <button
          className="outline project-restore"
          onClick={async () => {
            if (await act({ kind: 'archive', id: p.id, archived: false })) setArchived(false);
          }}
        >
          Restore
        </button>
      ) : (
        <TimerButton active={active} toggle={toggle} p={p} />
      )}
    </div>
  );
});
export function Projects({ ui }: { ui: UI }) {
  const { state, now, open } = ui;
  const act = useRowAction(ui.act);
  const [archived, setArchived] = useState(
    () => !!state.projects.length && state.projects.every((p) => p.archived),
  );
  const projects = useMemo(
    () => (archived ? state.projects.filter((p) => p.archived) : ordered(state.projects)),
    [archived, state.projects],
  );
  const data = summary(state.entries, dayStart(now), now, now);
  return (
    <>
      <Heading title={pages.projects[0]}>
        <NewProject ui={ui} />
      </Heading>
      <div className="spread">
        <Segment first="Active" last="Archived" selected={archived} set={setArchived} />
        <small>
          {projects.length} {projects.length === 1 ? 'project' : 'projects'}
        </small>
      </div>
      <div className={archived ? 'groupname project-heading archived' : 'groupname project-heading'}>
        Project<span>Time today</span>
      </div>
      {projects.map((p) => (
        <ProjectRow
          key={p.id}
          p={p}
          open={open}
          toggle={ui.toggle}
          act={act}
          setArchived={setArchived}
          time={duration(data.totals.get(p.id) ?? 0, state.settings.seconds)}
          active={!!live(state, p)}
        />
      ))}
      {!projects.length && <Empty>{archived ? 'No archived projects' : 'No active projects'}</Empty>}
    </>
  );
}
function HistoryStatus({ ui }: { ui: UI }) {
  return (
    <p role="status" className="history-status">
      {ui.historyStatus === 'error'
        ? 'Could not load this week. Choose another date to try again.'
        : ui.historyStatus
          ? 'Loading entries…'
          : ''}
    </p>
  );
}
function UndoNotice({ restore, dismiss }: NonNullable<UI['undo']>) {
  const notice = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const bar = notice.current!;
    const main = bar.closest('main')!;
    main.scrollTo(0, 0);
    return () => {
      if (bar.contains(document.activeElement)) main.querySelector('h1')?.focus();
    };
  }, []);
  return (
    <div className="row undo-notice" ref={notice}>
      <span>Time entry deleted</span>
      <button className="tlink" onClick={restore}>
        Undo
      </button>
      <button className="ghost" aria-label="Dismiss undo" onClick={dismiss}>
        Dismiss
      </button>
    </div>
  );
}
function EntriesHeader({ ui }: { ui: UI }) {
  return (
    <>
      <Heading title={pages.history[0]}>
        <NewProject ui={ui} />
        <AddTime ui={ui} />
      </Heading>
      <div role="status" className="sr-only">
        {ui.undo &&
          (ui.undo.count === 1
            ? 'Time entry deleted. Undo is available.'
            : `${ui.undo.count} time entries deleted. Undo restores the last entry.`)}
      </div>
      {ui.undo && <UndoNotice {...ui.undo} />}
      <div className="spread entry-toolbar">
        <Picker ui={ui} />
        <Segment
          first="List"
          last="Timeline"
          selected={ui.page === 'day'}
          set={(timeline) => ui.go(timeline ? 'day' : 'history')}
        />
      </div>
      <HistoryStatus ui={ui} />
    </>
  );
}
// Entry objects are replaced on edit. Reuse their localized labels across
// List and Timeline until the system clock format changes.
const times = new WeakMap<Entry, { format: (ms: number) => string; start: string; end: string }>();
function entryTimes(e: Entry, format: (ms: number) => string) {
  let labels = times.get(e);
  if (labels?.format !== format) {
    labels = { format, start: format(e.start), end: e.end === null ? 'Now' : format(e.end) };
    times.set(e, labels);
  }
  return labels;
}
const EntryRow = memo(function EntryRow({
  e,
  p,
  date,
  until,
  end,
  seconds,
  open,
  format,
}: {
  e: Entry;
  p: Project;
  date: number;
  until: number;
  end: number;
  seconds: boolean;
  open: UI['open'];
  format: (ms: number) => string;
}) {
  const edit = () => open({ kind: 'session', date, entry: e });
  const labels = entryTimes(e, format);
  const range =
    (e.start < date ? 'Earlier' : labels.start) + ' – ' + (end >= until ? 'Next day' : labels.end);
  return (
    <div className="project entry" style={style(p.color)}>
      <Name p={p} sub={e.note || 'Time entry'} onClick={edit} />
      <span className="range">{range}</span>
      <span className={'mono ' + (e.end === null ? 'on' : '')}>
        {duration(Math.min(until, end) - Math.max(e.start, date), seconds)}
      </span>
      <button className="iconbutton" onClick={edit} title={'Edit ' + p.name + ' time entry'}>
        <Pencil />
      </button>
    </div>
  );
});
function useDayEntries(entries: Entry[], date: number, until: number, now: number) {
  const started = now > date;
  return useMemo(
    () => entries.filter((e) => e.start < until && (e.end === null ? started : e.end > date)),
    [entries, date, until, started],
  );
}
export function History({ ui }: { ui: UI }) {
  const { date, state, now } = ui,
    until = addDays(date, 1);
  const es = useDayEntries(state.entries, date, until, now);
  const total = summary(es, date, until, now);
  const byId = useMemo(() => new Map(state.projects.map((p) => [p.id, p])), [state.projects]);
  if (ui.historyStatus === 'loading' || ui.historyStatus === 'error') return <EntriesHeader ui={ui} />;
  return (
    <>
      <EntriesHeader ui={ui} />
      <div className="groupname">
        {es.length} {es.length === 1 ? 'entry' : 'entries'}
        <span>{span(total.total)} tracked</span>
      </div>
      {es.map((e) => (
        <EntryRow
          key={e.id}
          e={e}
          p={byId.get(e.projectId)!}
          date={date}
          until={until}
          end={e.end ?? now}
          seconds={state.settings.seconds}
          open={ui.open}
          format={clockFormat.format}
        />
      ))}
      {!es.length && (
        <Empty>
          {state.projects.length
            ? 'No entries this day'
            : 'Create a project to start tracking or add past time.'}
        </Empty>
      )}
    </>
  );
}
type TimelineScale = {
  date: number;
  until: number;
  today: boolean;
  axisWidth: number;
  position: (time: number) => number;
  format: (time: number) => string;
};
const TimelineRow = memo(function TimelineRow({
  p,
  entries = [],
  runningAt,
  time,
  scale,
  open,
  toggle,
  selectEntries,
}: Pick<UI, 'open' | 'toggle'> & {
  p: Project;
  entries?: Entry[];
  runningAt?: number;
  time: string;
  scale: TimelineScale;
  selectEntries: (ids: Set<number>) => void;
}) {
  const { date, until, today, axisWidth, position, format } = scale;
  // Only running projects receive a new timestamp on every tick.
  const end = (entry: Entry) => entry.end ?? runningAt!;
  // Group hit targets only when they would collide. Entries and their
  // timestamps stay separate and can still be opened individually.
  const groups: { left: number; right: number; items: Entry[] }[] = [];
  const min = Math.min(1, 26 / Math.max(1, axisWidth));
  for (const entry of entries) {
    const left = Math.min(position(entry.start), 1 - min);
    const right = Math.max(position(end(entry)), left + min);
    const previous = groups.at(-1);
    if (previous && left + 1e-9 < previous.right) {
      previous.items.push(entry);
      previous.right = Math.max(previous.right, right);
    } else groups.push({ left, right, items: [entry] });
  }
  return (
    <div className="timeline-row">
      <div className="project linetitle" style={style(p.color)}>
        <Name p={p} simple onClick={() => open({ kind: 'project', project: p })} sub={time} />
      </div>
      <div className="project lane" style={style(p.color)}>
        {groups.map(({ left, right, items }) => {
          const e = items[0];
          const multiple = items.length > 1;
          const elapsed = span(Math.min(until, end(e)) - Math.max(date, e.start));
          const labels = multiple ? null : entryTimes(e, format);
          const title =
            p.name + ' · ' + (labels ? labels.start + ' – ' + labels.end : items.length + ' time entries');
          return (
            <button
              key={e.id}
              title={title}
              aria-label={multiple ? title : title + ' · ' + elapsed}
              className={
                'block ' + (items.some((e) => e.end === null) ? 'current ' : '') + (multiple ? 'grouped' : '')
              }
              style={{ left: left * 100 + '%', width: (right - left) * 100 + '%' }}
              onClick={() =>
                multiple
                  ? selectEntries(new Set(items.map((e) => e.id)))
                  : open({ kind: 'session', date, entry: e })
              }
            >
              {multiple ? <b>{items.length}</b> : <span>{elapsed}</span>}
            </button>
          );
        })}
      </div>
      <div className="linebutton">
        {!p.archived &&
          (today ? (
            <TimerButton active={runningAt !== undefined} toggle={toggle} p={p} />
          ) : (
            <button
              className="iconbutton"
              title={'Add time for ' + p.name}
              onClick={() => open({ kind: 'add', date, projectId: p.id })}
            >
              <Plus />
            </button>
          ))}
      </div>
    </div>
  );
});
const hourLabel = dateFormatter({ hour: 'numeric' });
export function Day({ ui }: { ui: UI }) {
  const { date, now, state } = ui,
    today = date === dayStart(now),
    until = addDays(date, 1),
    hour = 3600000;
  const es = useDayEntries(state.entries, date, until, now);
  const data = summary(es, date, until, now);
  const projects = [
    ...ordered(state.projects),
    ...state.projects.filter((p) => p.archived && data.totals.has(p.id)),
  ];
  const [selection, selectEntries] = useState<Set<number>>();
  const axis = useRef<HTMLDivElement>(null);
  const [axisWidth, setAxisWidth] = useState(0);
  useLayoutEffect(() => {
    const el = axis.current;
    if (!el) return;
    const measure = () => setAxisWidth(el.clientWidth);
    measure();
    // The grid already has its new width. Commit the matching labels and
    // entry groups before paint so a narrow frame cannot show the old ticks.
    const observer = new ResizeObserver(() => flushSync(measure));
    observer.observe(el);
    return () => observer.disconnect();
  }, [ui.historyStatus]);
  const ref = today ? now : date + 12 * hour;
  const first = es.reduce((t, e) => Math.min(t, e.start), ref - 3 * hour),
    last = es.reduce((t, e) => Math.max(t, e.end ?? now), ref + hour);
  const from = Math.max(date, date + Math.floor((first - date) / hour) * hour);
  const to = Math.min(until, Math.max(from + 6 * hour, date + Math.ceil((last - date) / hour) * hour));
  const format = clockFormat.format;
  const scale = useMemo(
    () => ({
      date,
      until,
      today,
      axisWidth,
      format,
      position: (t: number) => Math.max(0, Math.min(1, (t - from) / (to - from))),
    }),
    [date, until, today, axisWidth, format, from, to],
  );
  const { position } = scale;
  const lanes = useMemo(() => {
    const byProject = new Map<number, Entry[]>();
    for (const entry of es.toReversed()) {
      const entries = byProject.get(entry.projectId) ?? [];
      entries.push(entry);
      byProject.set(entry.projectId, entries);
    }
    return byProject;
  }, [es]);
  if (ui.historyStatus === 'loading' || ui.historyStatus === 'error') return <EntriesHeader ui={ui} />;
  const count = Math.max(1, Math.min(8, Math.floor(axisWidth / 64)));
  const step = Math.ceil((to - from) / hour / count) * hour;
  const choices = selection ? es.filter((e) => selection.has(e.id)) : [];
  const ticks = [];
  for (let t = from; t < to; t += step) {
    if (today && Math.abs(position(t) - position(now)) * axisWidth < 62) continue;
    const tick = hourLabel(t);
    ticks.push(
      <span key={t} style={{ left: position(t) * 100 + '%' }}>
        {tick}
      </span>,
    );
  }
  return (
    <>
      <EntriesHeader ui={ui} />
      {choices.length > 0 && (
        <Dialog title="Choose a time entry" close={() => selectEntries(undefined)}>
          {choices.map((e) => (
            <button
              className="outline entry-choice"
              key={e.id}
              onClick={() => {
                selectEntries(undefined);
                ui.open({ kind: 'session', date, entry: e });
              }}
            >
              <span className="cut">
                {dayStart(e.start) !== date && dateLabel(e.start, true) + ' '}
                {clock(e.start, state.settings.seconds)} · {e.note || 'Time entry'}
              </span>
              {e.end === null ? 'Running' : duration(e.end - e.start, state.settings.seconds)}
            </button>
          ))}
        </Dialog>
      )}
      <div className="day">
        <div className="gantt" style={{ '--unit': (100 * step) / (to - from) + '%' } as CSSProperties}>
          <div className="nowhead">Projects</div>
          <div className="axis" ref={axis}>
            {ticks}
          </div>
          <div />
          {/* Measure the axis in the layout effect before building the rows. */}
          {axisWidth > 0 &&
            projects.map((p) => (
              <TimelineRow
                key={p.id}
                p={p}
                entries={lanes.get(p.id)}
                runningAt={live(state, p) ? now : undefined}
                time={duration(data.totals.get(p.id) ?? 0, state.settings.seconds)}
                scale={scale}
                open={ui.open}
                toggle={ui.toggle}
                selectEntries={selectEntries}
              />
            ))}
          {!!projects.length && today && (
            <div className="needle" style={{ '--at': position(now) } as CSSProperties}>
              <span>{clock(now)}</span>
            </div>
          )}
        </div>
        {!projects.length && <Empty>Add a project to see your timeline</Empty>}
        <div className="footday">
          <Stats data={data} />
          {today ? (
            <Running ui={ui} />
          ) : (
            <button className="tlink" onClick={() => ui.go('history')}>
              View time entries <ArrowUpRight />
            </button>
          )}
        </div>
      </div>
    </>
  );
}
const ReportRow = memo(function ReportRow({ p, count, time }: { p: Project; count: number; time: string }) {
  return (
    <div className="project entry" style={style(p.color)}>
      <Tile p={p} />
      <div className="stack expand">
        <strong className="cut">{p.name}</strong>
        <small>
          {count} {count === 1 ? 'entry' : 'entries'}
        </small>
      </div>
      <span className="mono">{time}</span>
    </div>
  );
});
export function Reports({ ui }: { ui: UI }) {
  const { weekly: week, setWeekly: setWeek } = ui;
  const { now, state, date } = ui,
    from = week ? weekStart(date, state.settings.sundayStart) : date,
    until = addDays(from, week ? 7 : 1);
  const d = summary(state.entries, from, until, now);
  const projects = state.projects
    .filter((p) => d.totals.has(p.id))
    .sort((a, b) => d.totals.get(b.id)! - d.totals.get(a.id)!);
  return (
    <>
      <Heading title={pages.reports[0]}>
        <Segment first="Day" last="Week" selected={week} set={setWeek} />
      </Heading>
      <div className="spread">
        <Picker ui={ui} weekly={week} />
      </div>
      <HistoryStatus ui={ui} />
      {ui.historyStatus !== 'loading' && ui.historyStatus !== 'error' && (
        <>
          <div className="sumbar reporthead">
            <Stats data={d} exact seconds={state.settings.seconds} />
          </div>
          <div className="note">
            {d.total > d.elapsed && (
              <>
                Overlapping timers add{' '}
                <strong>{duration(d.total - d.elapsed, state.settings.seconds)}</strong> to project
                hours.{' '}
              </>
            )}
            Elapsed time counts overlapping time only once.
          </div>
          <Strip data={d} ui={ui} />
          <div className="groupname">
            Project<span>Tracked time</span>
          </div>
          {projects.map((p) => (
            <ReportRow
              key={p.id}
              p={p}
              count={d.counts.get(p.id)!}
              time={duration(d.totals.get(p.id)!, state.settings.seconds)}
            />
          ))}
          {!projects.length && <Empty>No time tracked in this period</Empty>}
        </>
      )}
    </>
  );
}
function Setting({ label, sub, children }: { label: ReactNode; sub: string; children: ReactNode }) {
  return (
    <div className="setting">
      <div className="stack">
        <strong>{label}</strong>
        <p>{sub}</p>
      </div>
      {children}
    </div>
  );
}
function Switch({
  ui,
  k,
  label,
  disabled = false,
}: {
  ui: UI;
  k: keyof UI['state']['settings'];
  label: string;
  disabled?: boolean;
}) {
  return (
    <input
      type="checkbox"
      role="switch"
      className="toggle"
      aria-label={label}
      checked={ui.state.settings[k]}
      disabled={disabled}
      onChange={(e) => ui.act({ kind: 'settings', key: k, value: e.target.checked })}
    />
  );
}
export function Settings({ ui }: { ui: UI }) {
  const {
    login,
    setLogin,
    csv: { busy, failed, message },
    setCsv,
  } = ui;
  const [loginError, setLoginError] = useState('');
  const [folderError, setFolderError] = useState(false);
  const [backups, setBackups] = useState(false);
  const manageBackups = useRef<HTMLButtonElement>(null);
  const wasInBackups = useRef(false);
  useLayoutEffect(() => {
    if (backups) {
      document.querySelector('main')?.scrollTo(0, 0);
      document.querySelector<HTMLElement>('main h1')?.focus();
    } else if (wasInBackups.current) {
      manageBackups.current?.focus();
    }
    wasInBackups.current = backups;
  }, [backups]);
  async function transfer(op: 'import' | 'export') {
    setCsv({ busy: true, failed: false, message: '' });
    let result = { busy: false, failed: false, message: '' };
    try {
      const { counts, error } = await api.transfer(op);
      if (error) {
        result = { ...result, failed: true, message: error };
      } else if (counts) {
        const { projects, sessions, skipped } = counts;
        const total =
          projects +
          ' ' +
          (projects === 1 ? 'project' : 'projects') +
          ' and ' +
          sessions +
          ' ' +
          (sessions === 1 ? 'entry' : 'entries');
        const summary =
          op === 'export'
            ? 'Exported ' + total + '.'
            : projects || sessions
              ? 'Imported ' + total + '.'
              : 'No new projects or entries.';
        result.message =
          summary +
          (skipped ? ' ' + skipped + ' ' + (skipped === 1 ? 'duplicate' : 'duplicates') + ' skipped.' : '');
      }
    } catch {
      result = { ...result, failed: true, message: 'Could not complete CSV transfer.' };
    } finally {
      setCsv(result);
    }
  }
  if (backups) return <BackupSettings ui={ui} back={() => setBackups(false)} />;
  const update = ui.update;
  const downloading = update?.stage === 'downloading';
  return (
    <>
      <Heading title={pages.settings[0]}>
        <button
          className="outline"
          aria-description={ui.highlights.unread ? 'New release highlights' : undefined}
          onClick={() => ui.go('highlights')}
        >
          <Sparkles />
          What’s new
          {ui.highlights.unread && <i className="news-dot" aria-hidden="true" />}
        </button>
      </Heading>
      {update && (
        <Setting
          label={
            <>
              Current version <span className="current-version">{update.current}</span>
            </>
          }
          sub={
            ui.updateBannerVisible
              ? 'Updating keeps your projects, timers and backup settings in place.'
              : (update.error ??
                (downloading
                  ? 'Downloading Clockstitch ' + update.latest + ' in the background.'
                  : update.stage === 'current'
                    ? 'You have the latest version.'
                    : 'Clockstitch checks for updates automatically every six hours.'))
          }
        >
          <div className="update-actions">
            {update.manualDownload && (
              <button className="outline" onClick={() => void api.updates('releases')}>
                Open releases
                <ArrowUpRight />
              </button>
            )}
            {downloading ? (
              <div className="update-progress">
                {update.progress === undefined ? 'Downloading…' : update.progress + '%'}
                <progress aria-label="Download progress" value={update.progress} max={100} />
              </div>
            ) : (
              !ui.updateBannerVisible && (
                <button
                  className="outline"
                  disabled={update.stage === 'checking'}
                  onClick={() => void api.updates('check')}
                >
                  {update.stage === 'checking' ? 'Checking…' : 'Check for updates'}
                </button>
              )
            )}
          </div>
        </Setting>
      )}
      <Setting label="Appearance" sub="System follows your computer’s light or dark mode.">
        <Appearance ui={ui} />
      </Setting>
      <Setting
        label="Assistants and local apps"
        sub="Connect assistants, manage permissions and review recent changes."
      >
        <button className="outline" onClick={() => ui.go('bot')}>
          Integrations
          <ChevronRight />
        </button>
      </Setting>
      <Setting label="Local backups" sub="Save a copy or restore a backup from this computer or a file.">
        <button ref={manageBackups} className="outline" onClick={() => setBackups(true)}>
          Manage backups
          <ChevronRight />
        </button>
      </Setting>
      <BackupDestination />
      <Setting
        label="Projects and time entries"
        sub="Export includes notes and time tracked so far. Import adds stopped entries and skips duplicates."
      >
        <div className="row">
          <button className="outline" disabled={busy} onClick={() => transfer('import')}>
            Import CSV
          </button>
          <button className="outline" disabled={busy} onClick={() => transfer('export')}>
            Export CSV
          </button>
        </div>
      </Setting>
      <div className="error" role="alert">
        {failed ? message : ''}
      </div>
      <div className="on" role="status">
        {failed ? '' : message}
      </div>
      <details className="csv-help">
        <summary>Which CSV format can I import?</summary>
        <p>
          Use a Project column for a list of names. To include time, add Start and End with a date, time and
          time zone. Note is optional. Export a CSV to get a template.
        </p>
        <code>
          Project,Start,End,Note
          <br />
          Planning,2026-01-08T15:00:00Z,2026-01-08T15:30:00Z,Review
        </code>
      </details>
      {ui.setup.moveToApplications && (
        <Setting
          label="Install Clockstitch"
          sub="Move the app to Applications before copying your connector settings."
        >
          <button
            className="outline"
            onClick={async () => {
              try {
                if (await api.moveToApplications()) return;
              } catch {
                /* Show manual fallback below. */
              }
              setLoginError('Quit Clockstitch and drag the app to Applications.');
            }}
          >
            Move to Applications
          </button>
        </Setting>
      )}
      {ui.setup.installed && (
        <Setting
          label="Open at login"
          sub="Start in the menu bar or system tray with the main window hidden."
        >
          <input
            className="toggle"
            role="switch"
            type="checkbox"
            aria-label="Open at login"
            checked={login}
            onChange={async (e) => {
              const enabled = e.target.checked;
              setLoginError('');
              try {
                const saved = await api.setLogin(enabled);
                setLogin(saved);
                if (saved === enabled) return;
              } catch {
                /* Report the OS refusal. */
              }
              setLoginError('Could not change startup. Check your system login settings.');
            }}
          />
        </Setting>
      )}
      <div role="alert">{loginError}</div>
      <Setting label="Show seconds" sub="Show seconds on timers and time entries.">
        <Switch ui={ui} k="seconds" label="Show seconds" />
      </Setting>
      <Setting label="Start weeks on Sunday" sub="Reports and the local connector use Monday by default.">
        <Switch ui={ui} k="sundayStart" label="Start weeks on Sunday" />
      </Setting>
      <Setting
        label="Number shortcuts"
        sub="Use 1–9 to toggle projects in list order while Timers, Timeline or the mini timer has focus."
      >
        <Switch ui={ui} k="shortcuts" label="Number shortcuts" />
      </Setting>
      <Setting label="Local data" sub="Your projects and time entries are saved in SQLite on this computer.">
        <button
          className="outline"
          onClick={async () => {
            const opened = await api.openDataFolder().catch(() => false);
            setFolderError(!opened);
          }}
        >
          Open data folder
        </button>
      </Setting>
      {folderError && <div role="alert">Could not open the data folder. Check your folder permissions.</div>}
      <Setting
        label="Close or quit"
        sub="Closing the window keeps Clockstitch in the tray or menu bar. Timers include sleep and time while the app is closed. Stop them to finish tracking."
      >
        <button onClick={() => api.quit()} className="outline">
          Quit Clockstitch
        </button>
      </Setting>
    </>
  );
}
