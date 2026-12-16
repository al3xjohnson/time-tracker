import { memo, useMemo } from 'react';
import { Pencil, ArrowUpRight, Maximize2, ChevronDown, Plus, Timer, PictureInPicture2 } from 'lucide-react';
import { dayStart, ordered, summary, type Entry, type Project } from '../model';
import { BudgetWarning, MiniWarning, ProjectBudget, useProjectMeters } from './Billing';
import type { LiveMeter } from '../budget';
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
  meters,
  withBudgets,
  billingEnabled,
  now,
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
  meters?: LiveMeter[];
  withBudgets: boolean;
  billingEnabled: boolean;
  now: number;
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
        : undefined;
  return (
    <>
      <div
        className={'project ' + (compact ? 'fastrow' : withBudgets ? 'timerow timed' : 'timerow')}
        style={style(p.color)}
      >
        <Name
          p={p}
          sub={sub}
          active={!!current}
          onClick={() => (compact ? api.show('edit:' + p.id) : open({ kind: 'project', project: p }))}
        />
        {withBudgets && (
          <ProjectBudget p={p} meters={meters} now={now} open={open} billingEnabled={billingEnabled} />
        )}
        <div className="row">
          {compact && <MiniWarning p={p} meters={meters} now={now} />}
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
            className={
              (compact ? 'mono' : 'clock') + (!current ? ' off muted' : '') + (!total ? ' empty' : '')
            }
          >
            {duration(total, seconds)}
          </span>
        </div>
        <TimerButton p={p} active={!!current} toggle={toggle} />
      </div>
      {!compact && current && <BudgetWarning current={current} meters={meters} now={now} />}
    </>
  );
});
export function Timers({ ui }: { ui: UI }) {
  const { state, now, open } = ui;
  const start = dayStart(now),
    data = summary(state.entries, start, now, now),
    projects = useMemo(() => ordered(state.projects), [state.projects]);
  const meters = useProjectMeters(ui.budgets);
  // Keep columns stable between a timer action and the worker's next usage update.
  const withBudgets =
    !compact &&
    (ui.budgets ? !!ui.budgets.meters.length : !!state.billing?.policies.some((row) => row.terms.budget));
  const rows = projects.map((p) => {
    const current = live(state, p),
      last = lastStop(state, p.id);
    return (
      <TimerRow
        key={p.id}
        p={p}
        meters={meters.get(p.id)}
        withBudgets={withBudgets}
        billingEnabled={ui.billingEnabled}
        now={current ? now : start}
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
              Tracked today <b>{span(data.total)}</b>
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
        <AddTime ui={ui} />
      </Heading>
      {ui.budgets?.failed && (
        <p role="alert">Budget usage is temporarily unavailable. Timers are still tracking.</p>
      )}
      {ui.budgets?.desktopUnavailable && ui.budgets.meters.some((m) => m.budget.desktop) && (
        <p role="status" className="delivery-warning">
          Desktop alerts couldn’t be delivered. Check system notification settings, then use Test alert in the
          project’s Budget settings. In-app alerts still work.
        </p>
      )}
      <div className={withBudgets ? 'toc timed' : 'toc'}>
        <Running ui={ui} />
        {withBudgets && <small className="budget-heading">Hour budget</small>}
        <small className="total-label">Time today</small>
      </div>
      {rows}
      <div className="daily">
        <div className="sumbar">
          <Stats data={data} />
          <button
            className="tlink"
            onClick={() => {
              ui.setPeriod('day');
              ui.go('reports');
            }}
          >
            View today’s report
            <ArrowUpRight />
          </button>
        </div>
        <Strip data={data} ui={ui} />
      </div>
    </>
  );
}
