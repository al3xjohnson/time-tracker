import { memo, useMemo } from 'react';
import { Pencil, ArrowUpRight, Maximize2, ChevronDown, Plus, Timer, PictureInPicture2 } from 'lucide-react';
import { dayStart, ordered, summary, type Entry, type Project } from '../model';
import {
  type UI,
  api,
  compact,
  Running,
  NewProject,
  Heading,
  AddTime,
  Stats,
  Strip,
  Name,
  TimerButton,
  Brand,
  live,
  lastStop,
  style,
  span,
  clockFormat,
  dateLabel,
  duration,
  pages,
  destinations,
} from './shared';
const TimerRow = memo(function TimerRow({
  p,
  current,
  last,
  format,
  start,
  total,
  seconds,
  open,
  toggle,
}: {
  p: Project;
  current?: Entry;
  last?: number | null;
  format: (t: number) => string;
  start: number;
  total: number;
  seconds: boolean;
  open: UI['open'];
  toggle: UI['toggle'];
}) {
  const sub = compact
    ? undefined
    : current
      ? 'Running since ' +
        (current.start < start ? dateLabel(current.start, true) + ' · ' : '') +
        format(current.start)
      : last && last > start
        ? 'Stopped at ' + format(last)
        : 'No time today';
  return (
    <div className={'project ' + (compact ? 'fastrow' : 'timerow')} style={style(p.color)}>
      <Name
        p={p}
        sub={current && sub ? <span className="on">{sub}</span> : sub}
        onClick={() => (compact ? api.show('edit:' + p.id) : open({ kind: 'project', project: p }))}
      />
      <div className="row">
        {current && !compact && (
          <button
            className="iconbutton edit-live"
            title={'Edit ' + p.name + ' time entry'}
            onClick={() => open({ kind: 'session', entry: current, date: start })}
          >
            <Pencil />
          </button>
        )}
        {current && (
          <span className="wave" aria-hidden="true">
            <i />
            <i />
            <i />
            <i />
          </span>
        )}
        <span
          className={(compact ? 'mono' : 'clock') + (!current ? ' off muted' : '') + (!total ? ' empty' : '')}
        >
          {duration(total, seconds)}
        </span>
      </div>
      <TimerButton p={p} active={!!current} toggle={toggle} />
    </div>
  );
});
export function Timers({ ui }: { ui: UI }) {
  const { state, now, open } = ui;
  const start = dayStart(now),
    data = summary(state.entries, start, now, now),
    projects = useMemo(() => ordered(state.projects), [state.projects]);
  const rows = projects.map((p) => {
    const current = live(state, p),
      last = lastStop(state, p.id);
    return (
      <TimerRow
        key={p.id}
        p={p}
        current={current}
        last={last}
        format={clockFormat.format}
        start={start}
        total={data.totals.get(p.id) ?? 0}
        seconds={state.settings.seconds}
        open={open}
        toggle={ui.toggle}
      />
    );
  });
  if (compact)
    return (
      <div className="popup">
        <header className="pophead">
          <Brand />
          <div className="right">
            <button className="iconbutton" title="Open Clockstitch" onClick={() => api.show('timers')}>
              <Maximize2 />
            </button>
            <button className="iconbutton" title="Hide mini timer" onClick={() => api.hide()}>
              <ChevronDown />
            </button>
          </div>
        </header>
        <main className="quick">
          <h1 className="sr-only">Mini timer</h1>
          <div className="spread">
            <Running ui={ui} />
            <small>Today</small>
          </div>
          <div className="quickrows">
            {rows.length ? rows : <p>Add your first project to start tracking.</p>}
          </div>
          <div className="quickbottom">
            <button className="tlink" onClick={() => api.show('new')}>
              <Plus />
              New project
            </button>
            <div className="loc">
              Elapsed today <b>{span(data.elapsed)}</b>
            </div>
          </div>
        </main>
        <nav className="appnav" aria-label="Open in Clockstitch">
          {destinations.map((k) => {
            const [label, I] = pages[k];
            return (
              <button className="navitem" key={k} onClick={() => api.show(k)}>
                <I />
                {label}
              </button>
            );
          })}
        </nav>
      </div>
    );
  if (!rows.length)
    return (
      <>
        <Heading title={pages.timers[0]} sub={dateLabel(start)} />
        <div className="welcome">
          <div className="illustration" aria-hidden>
            <div />
            <div />
            <div />
            <span>
              <Timer />
            </span>
          </div>
          <h2>{state.projects.length ? 'All projects archived' : 'What are you working on?'}</h2>
          <p>
            {state.projects.length
              ? 'Restore a project or create a new one to track time.'
              : 'Name a project, then click Start. You can run several timers at once.'}
          </p>
          <button className="primary" onClick={() => open({ kind: 'project' })}>
            <Plus />
            {state.projects.length ? 'New project' : 'Create your first project'}
          </button>
          {state.projects.length > 0 ? (
            <button className="tlink" onClick={() => ui.go('projects')}>
              Manage projects
            </button>
          ) : (
            <button className="tlink" onClick={() => ui.go('settings')}>
              Import CSV or restore a backup
            </button>
          )}
        </div>
        <div className="welcomefoot">
          <PictureInPicture2 />
          Clockstitch stays in your {navigator.platform.startsWith('Mac') ? 'menu bar' : 'system tray'} when
          you close this window.
        </div>
      </>
    );
  return (
    <>
      <Heading title={pages.timers[0]} sub={dateLabel(start)}>
        <NewProject ui={ui} />
      </Heading>
      <div className="toc">
        <Running ui={ui} />
        <small className="total-label">Time today</small>
        <AddTime ui={ui} link />
      </div>
      {rows}
      <div className="daily">
        <div className="sumbar">
          <Stats data={data} />
          <button className="tlink" onClick={() => ui.go('reports')}>
            View report
            <ArrowUpRight />
          </button>
        </div>
        <Strip data={data} ui={ui} />
      </div>
    </>
  );
}
