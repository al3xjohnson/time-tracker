import { Fragment, useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import {
  ArrowUpRight,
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
  Tile,
  api,
} from './shared';
import { addDays, ordered, dayStart, summary, weekStart } from '../model';
import { BackupSettings } from './Backups';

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
      <Heading title="Projects">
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
                onClick={() => {
                  act({ kind: 'archive', id: p.id, archived: false });
                  setArchived(false);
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
export function History({ ui }: { ui: UI }) {
  const { date, state, now } = ui,
    until = addDays(date, 1);
  const es = state.entries.filter((e) => e.start < until && (e.end ?? now) > date);
  const total = summary(es, date, until, now);
  return (
    <>
      <Heading title="History">
        {state.projects.some((p) => !p.archived) ? <AddTime ui={ui} /> : <NewProject ui={ui} />}
      </Heading>
      <div className="spread">
        <Picker ui={ui} />
        <span className="mono">{span(total.total)}</span>
      </div>
      <div className="groupname">
        {es.length} {es.length === 1 ? 'session' : 'sessions'}
        <span>Duration this day</span>
      </div>
      {es.map((e) => {
        const p = state.projects.find((p) => p.id === e.projectId)!;
        const edit = () => ui.open({ kind: 'session', date, entry: e });
        return (
          <div key={e.id} className="project entry" style={style(p.color)}>
            <Name p={p} sub={e.note || 'Time entry'} onClick={edit} />
            <span className="range">
              {e.start < date ? 'Earlier' : clock(e.start)} –{' '}
              {(e.end ?? now) >= until ? 'Next day' : e.end === null ? 'Now' : clock(e.end)}
            </span>
            <span className={'mono ' + (e.end === null ? 'on' : '')}>
              {duration(Math.min(until, e.end ?? now) - Math.max(e.start, date), state.settings.seconds)}
            </span>
            <button className="iconbutton" onClick={edit} title={'Edit ' + p.name + ' session'}>
              <Pencil />
            </button>
          </div>
        );
      })}
      {!es.length && (
        <Empty>
          {state.projects.length
            ? 'No sessions this day'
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
  const ref = today ? now : date + 12 * hour;
  const first = es.reduce((t, e) => Math.min(t, e.start), ref - 3 * hour),
    last = es.reduce((t, e) => Math.max(t, e.end ?? now), ref + hour);
  const from = Math.max(date, date + Math.floor((first - date) / hour) * hour);
  const to = Math.min(until, Math.max(from + 6 * hour, date + Math.ceil((last - date) / hour) * hour));
  const position = (t: number) => Math.max(0, Math.min(1, (t - from) / (to - from)));
  const step = Math.ceil((to - from) / hour / 8) * hour;
  const ticks = [];
  for (let t = from; t < to; t += step) {
    if (today && Math.abs(position(t) - position(now)) < 0.125) continue;
    const h = new Date(t).getHours();
    ticks.push(
      <span key={t} style={{ left: position(t) * 100 + '%' }}>
        {h % 12 || 12}
        {h < 12 ? 'a' : 'p'}
      </span>,
    );
  }
  return (
    <>
      <Heading title="Day view">
        <NewProject ui={ui} />
        <AddTime ui={ui} />
      </Heading>
      <div className="day">
        <div className="dayhead">
          <Picker ui={ui} />
        </div>
        <div
          className="gantt"
          style={{ '--unit': (100 * step) / (to - from) + '%', '--at': position(now) } as CSSProperties}
        >
          <div className="nowhead">Projects</div>
          <div className="axis">{ticks}</div>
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
                {es
                  .filter((e) => e.projectId === p.id)
                  .map((e) => {
                    const start = position(e.start),
                      end = position(e.end ?? now);
                    const title =
                      p.name + ' · ' + clock(e.start) + ' – ' + (e.end === null ? 'Now' : clock(e.end));
                    return (
                      <button
                        key={e.id}
                        className={'block ' + (e.end === null ? 'current' : '')}
                        title={title}
                        aria-label={title}
                        style={{ left: start * 100 + '%', width: (end - start) * 100 + '%' }}
                        onClick={() => ui.open({ kind: 'session', date, entry: e })}
                      >
                        <span>{span(Math.min(until, e.end ?? now) - Math.max(date, e.start))}</span>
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
              View sessions <ArrowUpRight />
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
    from = week ? weekStart(date) : date,
    until = addDays(from, week ? 7 : 1);
  const d = summary(state.entries, from, until, now);
  const projects = state.projects
    .filter((p) => d.totals.has(p.id))
    .sort((a, b) => d.totals.get(b.id)! - d.totals.get(a.id)!);
  return (
    <>
      <Heading title="Reports">
        <Segment first="Day" last="Week" selected={week} set={setWeek} />
      </Heading>
      <div className="spread">
        <Picker ui={ui} weekly={week} />
      </div>
      <div className="sumbar reporthead">
        <Stats data={d} exact />
      </div>
      <div className="note">
        {d.total > d.elapsed && (
          <>
            Overlapping timers add <strong>{duration(d.total - d.elapsed)}</strong> to the project total.{' '}
          </>
        )}
        Elapsed time counts each minute once.
      </div>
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
              {d.counts.get(p.id)} {d.counts.get(p.id) === 1 ? 'session' : 'sessions'}
            </small>
          </div>
          <span className="mono">{duration(d.totals.get(p.id)!)}</span>
        </div>
      ))}
      {!projects.length && <Empty>No time tracked in this period</Empty>}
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
  const [backups, setBackups] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [failed, setFailed] = useState(false);
  async function transfer(op: 'import' | 'export') {
    setBusy(true);
    setFailed(false);
    setMessage('');
    try {
      const { counts, error } = await api.transfer(op);
      if (error) {
        setFailed(true);
        setMessage(error);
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
        setMessage(
          summary +
            (skipped ? ' ' + skipped + ' ' + (skipped === 1 ? 'duplicate' : 'duplicates') + ' skipped.' : ''),
        );
      }
    } catch {
      setFailed(true);
      setMessage('Could not complete CSV transfer.');
    } finally {
      setBusy(false);
    }
  }
  if (backups) return <BackupSettings ui={ui} back={() => setBackups(false)} />;
  const update = ui.update;
  const pending = update?.stage === 'checking' || update?.stage === 'downloading';
  return (
    <>
      <Heading title="Settings" />
      {update && (
        <Setting
          label={'Tandem ' + update.current}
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
          <button
            className={update.latest ? 'primary' : 'outline'}
            disabled={pending}
            onClick={() => void api.updates(update.latest ? 'install' : 'check')}
          >
            {update.stage === 'checking'
              ? 'Checking…'
              : update.stage === 'downloading'
                ? 'Downloading…'
                : update.latest
                  ? 'Install update'
                  : 'Check for updates'}
          </button>
        </Setting>
      )}
      <Setting label="Local backups" sub="Save a copy or restore a backup from this computer or a file.">
        <button className="outline" onClick={() => setBackups(true)}>
          Manage backups
          <ChevronRight />
        </button>
      </Setting>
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
      {message && (
        <p className={failed ? 'error' : 'on'} role={failed ? 'alert' : 'status'}>
          {message}
        </p>
      )}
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
      <Setting label="Show seconds" sub="Show seconds on project timers and in history.">
        <Switch ui={ui} k="seconds" label="Show seconds" />
      </Setting>
      <Setting
        label="Number shortcuts"
        sub="Use 1–9 to toggle projects in list order while Timers, Day view or the tray has focus."
      >
        <Switch ui={ui} k="shortcuts" label="Number shortcuts" />
      </Setting>
      <Setting
        label="Grok Bot & MCP"
        sub="Manage local access and approval for projects, timers and CSV files."
      >
        <button className="outline" onClick={() => ui.go('bot')}>
          Open
          <ChevronRight />
        </button>
      </Setting>
      <Setting label="Local data" sub={ui.setup.path}>
        <span className="loc">SQLite</span>
      </Setting>
      <Setting
        label="Close or quit"
        sub="Closing the window keeps Tandem in the tray or menu bar. Timers include sleep and time while the app is closed. Stop them to finish tracking."
      >
        <button onClick={api.quit} className="outline">
          Quit Tandem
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
      setResult('Could not reach the helper. Check local access and reopen Tandem.');
    }
  }
  return (
    <>
      <Heading title="Grok Bot & MCP" sub="Connect tools on this computer" />
      <div className="connector">
        <span className="tile">
          <PlugZap />
        </span>
        <div className="stack expand">
          <strong>Local access</strong>
          <small className={settings.connector ? 'on' : ''}>
            {settings.connector ? 'Enabled while Tandem is open' : 'Off'}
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
        <h3>Grok Bot</h3>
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
        {result && settings.connector && <p role="status">{result}</p>}
        <details>
          <summary>Preview instructions</summary>
          <pre>{ui.setup.prompt}</pre>
        </details>
        <h3>Local MCP clients</h3>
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
