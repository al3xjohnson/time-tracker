import { CalendarSettings, MeetingLink, MeetingTabs } from './Meetings';
import { flushSync } from 'react-dom';
import {
  Fragment,
  useLayoutEffect,
  useRef,
  useMemo,
  useEffect,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import {
  ArrowUpRight,
  ChevronLeft,
  Pin,
  PinOff,
  Pencil,
  Plus,
  ChevronRight,
  Copy,
  Check,
  PlugZap,
  Clock3,
} from 'lucide-react';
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
  Stats,
  Strip,
  Heading,
  style,
  span,
  duration,
  clock,
  dateLabel,
  Tile,
  api,
} from './shared';
import { addDays, ordered, dayStart, summary, weekStart } from '../model';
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
export function Projects({ ui }: { ui: UI }) {
  const { state, now, open, act } = ui;
  const [archived, setArchived] = useState(() => !!state.projects.length && !ordered(state.projects).length);
  const projects = archived ? state.projects.filter((p) => p.archived) : ordered(state.projects);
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
      {projects.map((p) => {
        const edit = () => open({ kind: 'project', project: p });
        return (
          <div key={p.id} className="project entry" style={style(p.color)}>
            <Name p={p} sub={archived ? 'Archived' : p.pinned ? 'Pinned' : ''} onClick={edit} />
            <span className="mono">{duration(data.totals.get(p.id) ?? 0, state.settings.seconds)}</span>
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
              <TimerButton ui={ui} p={p} />
            )}
          </div>
        );
      })}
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
  const calendar = ui.calendar;
  const connected =
    calendar && !!(calendar.files || calendar.pending.length || Object.keys(calendar.accounts).length);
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
      {connected && (
        <>
          <MeetingTabs ui={ui} />
          <MeetingLink ui={ui} />
        </>
      )}
      <div className="spread entry-toolbar">
        <Picker ui={ui} />
        {!connected && (
          <Segment
            first="List"
            last="Timeline"
            selected={ui.page === 'day'}
            set={(timeline) => ui.go(timeline ? 'day' : 'history')}
          />
        )}
      </div>
      <HistoryStatus ui={ui} />
    </>
  );
}
export function History({ ui }: { ui: UI }) {
  const { date, state, now } = ui,
    until = addDays(date, 1);
  const es = state.entries.filter((e) => e.start < until && (e.end ?? now) > date);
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
      {es.map((e) => {
        const p = byId.get(e.projectId)!;
        const edit = () => ui.open({ kind: 'session', date, entry: e });
        return (
          <div key={e.id} className="project entry" style={style(p.color)}>
            <Name
              p={p}
              sub={
                [e.billing === 'billable' ? 'Billable' : e.billing ? 'Non-billable' : '', e.note]
                  .filter(Boolean)
                  .join(' · ') || 'Time entry'
              }
              onClick={edit}
            />
            <span className="range">
              {e.start < date ? 'Earlier' : clock(e.start)} –{' '}
              {(e.end ?? now) >= until ? 'Next day' : e.end === null ? 'Now' : clock(e.end)}
            </span>
            <span className={'mono ' + (e.end === null ? 'on' : '')}>
              {duration(Math.min(until, e.end ?? now) - Math.max(e.start, date), state.settings.seconds)}
            </span>
            <button className="iconbutton" onClick={edit} title={'Edit ' + p.name + ' time entry'}>
              <Pencil />
            </button>
          </div>
        );
      })}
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
export function Day({ ui }: { ui: UI }) {
  const { date, now, state } = ui,
    today = date === dayStart(now),
    until = addDays(date, 1),
    hour = 3600000;
  const es = state.entries.filter((e) => e.start < until && (e.end ?? now) > date);
  const data = summary(es, date, until, now);
  const projects = [
    ...ordered(state.projects),
    ...state.projects.filter((p) => p.archived && data.totals.has(p.id)),
  ];
  const [selection, selectEntries] = useState<number[]>([]);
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
  if (ui.historyStatus === 'loading' || ui.historyStatus === 'error') return <EntriesHeader ui={ui} />;
  const ref = today ? now : date + 12 * hour;
  const first = es.reduce((t, e) => Math.min(t, e.start), ref - 3 * hour),
    last = es.reduce((t, e) => Math.max(t, e.end ?? now), ref + hour);
  const from = Math.max(date, date + Math.floor((first - date) / hour) * hour);
  const to = Math.min(until, Math.max(from + 6 * hour, date + Math.ceil((last - date) / hour) * hour));
  const position = (t: number) => Math.max(0, Math.min(1, (t - from) / (to - from)));
  const count = Math.max(1, Math.min(8, Math.floor(axisWidth / 64)));
  const step = Math.ceil((to - from) / hour / count) * hour;
  // Group hit targets only when they would collide. Entries and their
  // timestamps stay separate and can still be opened individually.
  const lanes = new Map<number, { left: number; right: number; items: typeof es }[]>();
  const min = Math.min(1, 26 / Math.max(1, axisWidth));
  for (const entry of [...es].reverse()) {
    const left = Math.min(position(entry.start), 1 - min);
    const right = Math.max(position(entry.end ?? now), left + min);
    const groups = lanes.get(entry.projectId) ?? [];
    const previous = groups.at(-1);
    if (previous && left + 1e-9 < previous.right) {
      previous.items.push(entry);
      previous.right = Math.max(previous.right, right);
    } else groups.push({ left, right, items: [entry] });
    lanes.set(entry.projectId, groups);
  }
  const choices = selection.length ? es.filter((e) => selection.includes(e.id)) : [];
  const ticks = [];
  for (let t = from; t < to; t += step) {
    if (today && Math.abs(position(t) - position(now)) * axisWidth < 62) continue;
    const tick = new Date(t).toLocaleTimeString(undefined, { hour: 'numeric' });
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
        <Dialog title="Choose a time entry" close={() => selectEntries([])}>
          {choices.map((e) => (
            <button
              className="outline entry-choice"
              key={e.id}
              onClick={() => {
                selectEntries([]);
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
        <div
          className="gantt"
          style={{ '--unit': (100 * step) / (to - from) + '%', '--at': position(now) } as CSSProperties}
        >
          <div className="nowhead">Projects</div>
          <div className="axis" ref={axis}>
            {ticks}
          </div>
          <div />
          {projects.map((p) => (
            <Fragment key={p.id}>
              <div className="project linetitle" style={style(p.color)}>
                <Name
                  p={p}
                  simple
                  onClick={() => ui.open({ kind: 'project', project: p })}
                  sub={duration(data.totals.get(p.id) ?? 0, state.settings.seconds)}
                />
              </div>
              <div className="project lane" style={style(p.color)}>
                {lanes.get(p.id)?.map(({ left, right, items }) => {
                  const e = items[0];
                  const multiple = items.length > 1;
                  const elapsed = span(Math.min(until, e.end ?? now) - Math.max(date, e.start));
                  const title =
                    p.name +
                    ' · ' +
                    (multiple
                      ? items.length + ' time entries'
                      : clock(e.start) + ' – ' + (e.end === null ? 'Now' : clock(e.end)));
                  return (
                    <button
                      key={e.id}
                      title={title}
                      aria-label={multiple ? title : title + ' · ' + elapsed}
                      className={
                        'block ' +
                        (items.some((e) => e.end === null) ? 'current ' : '') +
                        (multiple ? 'grouped' : '')
                      }
                      style={{ left: left * 100 + '%', width: (right - left) * 100 + '%' }}
                      onClick={() =>
                        multiple
                          ? selectEntries(items.map((e) => e.id))
                          : ui.open({ kind: 'session', date, entry: e })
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
                    <TimerButton ui={ui} p={p} />
                  ) : (
                    <button
                      className="iconbutton"
                      title={'Add time for ' + p.name}
                      onClick={() => ui.open({ kind: 'session', date, projectId: p.id })}
                    >
                      <Plus />
                    </button>
                  ))}
              </div>
            </Fragment>
          ))}
          {!!projects.length && today && (
            <div className="needle">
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
          {(d.billed.billable > 0 || d.billed['non-billable'] > 0) && (
            <div className="billing-summary">
              <span>
                Billable <b>{span(d.billed.billable)}</b>
              </span>
              <span>
                Non-billable <b>{span(d.billed['non-billable'])}</b>
              </span>
              <span>
                Unclassified <b>{span(d.total - d.billed.billable - d.billed['non-billable'])}</b>
              </span>
            </div>
          )}
          <Strip data={d} ui={ui} />
          <div className="groupname">
            Project<span>Tracked time</span>
          </div>
          {projects.map((p) => (
            <div key={p.id} className="project entry" style={style(p.color)}>
              <Tile p={p} />
              <div className="stack expand">
                <strong className="cut">{p.name}</strong>
                <small>
                  {d.counts.get(p.id)} {d.counts.get(p.id) === 1 ? 'entry' : 'entries'}
                </small>
              </div>
              <span className="mono">{duration(d.totals.get(p.id)!, state.settings.seconds)}</span>
            </div>
          ))}
          {!projects.length && <Empty>No time tracked in this period</Empty>}
        </>
      )}
    </>
  );
}
function Setting({ label, sub, children }: { label: string; sub: string; children: ReactNode }) {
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
  const pending = update?.stage === 'checking' || update?.stage === 'downloading';
  return (
    <>
      <Heading title={pages.settings[0]} />
      <Setting label="Appearance" sub="System follows your computer’s light or dark mode.">
        <Appearance ui={ui} />
      </Setting>
      <Setting
        label="Calendars, Grok Bot & MCP"
        sub="Import meetings and manage local access for timer tools."
      >
        <button className="outline" onClick={() => ui.go('bot')}>
          Integrations
          <ChevronRight />
        </button>
      </Setting>
      {update && (
        <Setting
          label={'Clockstitch ' + update.current}
          sub={
            update.error ??
            (update.stage === 'downloading'
              ? 'Downloading and verifying the installer…'
              : update.latest
                ? 'Version ' + update.latest + ' is ready. Your projects and backups stay on this computer.'
                : update.stage === 'current'
                  ? 'You have the latest version.'
                  : 'Checks GitHub for updates automatically. No time entries are sent.')
          }
        >
          <div className="update-actions">
            {update.manualDownload && (
              <button className="outline" onClick={() => void api.updates('releases')}>
                Open releases
                <ArrowUpRight />
              </button>
            )}
            <button
              className={update.latest ? 'primary' : 'outline'}
              disabled={pending}
              onClick={() => void api.updates(update.latest ? 'install' : 'check')}
            >
              {update.stage === 'checking'
                ? 'Checking…'
                : update.stage === 'downloading'
                  ? 'Downloading…' + (update.progress === undefined ? '' : ' ' + update.progress + '%')
                  : update.latest
                    ? 'Install update'
                    : 'Check for updates'}
            </button>
          </div>
        </Setting>
      )}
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
function CopyButton({ k, children }: { k: 'helper' | 'prompt' | 'mcp'; children: ReactNode }) {
  const [done, setDone] = useState(false);
  return (
    <button
      className="outline"
      aria-live="polite"
      onClick={async () => {
        await api.copy(k);
        setDone(true);
        setTimeout(() => setDone(false), 2000);
      }}
    >
      {done ? (
        <>
          <Check />
          Copied
        </>
      ) : (
        <>
          <Copy />
          {children}
        </>
      )}
    </button>
  );
}
export function Bot({ ui }: { ui: UI }) {
  const settings = ui.state.settings;
  const [result, setResult] = useState('');
  useEffect(() => {
    setResult('');
  }, [settings.connector]);
  async function test() {
    setResult('Testing…');
    try {
      const n = await api.checkHelper();
      setResult('Local helper responded with ' + n + ' running ' + (n === 1 ? 'timer.' : 'timers.'));
    } catch {
      setResult('Could not reach the helper. Check local access and reopen Clockstitch.');
    }
  }
  return (
    <>
      <button className="tlink back-settings" onClick={() => ui.go('settings')}>
        <ChevronLeft />
        Back to settings
      </button>
      <Heading title={pages.bot[0]} sub="Connect calendars and local tools on this computer" />
      <CalendarSettings ui={ui} />
      <div className="connector">
        <span className="tile">
          <PlugZap />
        </span>
        <div className="stack expand">
          <strong>Local access</strong>
          <small className={settings.connector ? 'on' : ''}>
            {settings.connector ? 'Enabled while Clockstitch is open' : 'Off'}
          </small>
        </div>
        <Switch ui={ui} k="connector" label="Local access" />
      </div>
      <Setting
        label="Read projects and time"
        sub={
          settings.connector
            ? 'Local clients can read project names, running timers and totals. Notes stay private.'
            : 'Local access is off. Clients cannot read your projects or timers.'
        }
      >
        <small>{settings.connector ? 'Allowed' : 'Off'}</small>
      </Setting>
      <Setting
        label="Allow requests"
        sub={
          settings.connector
            ? 'Approve each new project, timer change or CSV transfer here within 45 seconds.'
            : 'Turn on local access first to let tools request changes.'
        }
      >
        <Switch ui={ui} k="control" label="Allow requests" disabled={!settings.connector} />
      </Setting>
      <div className="try">
        <h2>Grok Bot</h2>
        <p>
          {!settings.connector && 'Turn on local access. '}Copy the instructions into Grok Bot and approve the
          helper on this computer. Grok receives the results of the commands you approve.
        </p>
        <div className="row">
          <CopyButton k="prompt">Copy Grok instructions</CopyButton>
          <button className="outline" disabled={!settings.connector || result === 'Testing…'} onClick={test}>
            Test local helper
          </button>
          <CopyButton k="helper">Copy test command</CopyButton>
        </div>
        <div role="status">{settings.connector && result}</div>
        <details>
          <summary>Preview instructions</summary>
          <pre>{ui.setup.prompt}</pre>
        </details>
        <h2>Local MCP clients</h2>
        <p>
          Add this server to a desktop client that supports stdio. Restart the client and try{' '}
          <b>running_timers</b>.
        </p>
        <div className="row">
          <CopyButton k="mcp">Copy MCP config</CopyButton>
        </div>
        <details>
          <summary>View configuration</summary>
          <pre>{ui.setup.mcp}</pre>
        </details>
      </div>
    </>
  );
}
