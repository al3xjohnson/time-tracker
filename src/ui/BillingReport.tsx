import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Download, Eye, EyeOff } from 'lucide-react';
import { monthStart, dateKey, price, type Money } from '../billing';
import type { BillingReport, BudgetPace, ProjectSummary } from '../billing-report';
import type { Charge } from '../ledger';
import { addDays, dayStart, summary } from '../model';
import { api, clock, dateLabel, duration, span, style, Tile, type UI } from './shared';
import { budgetTime } from '../budget';
import { MeterBar, money, moneyList, useReport } from './Billing';
import { BudgetChart } from './BudgetChart';
import { type Metric, withLiveTime } from '../report-graphs';
import {
  type ChartState,
  CurrencyPicker,
  HourBars,
  HoursKey,
  monthName,
  rankProjects,
  ReportCharts,
  type ReportRow,
} from './ReportCharts';

export function MonthPicker({ ui }: { ui: UI }) {
  const month = monthStart(ui.date),
    latest = monthStart(ui.now),
    today = dayStart(ui.now);
  function select(t: number) {
    ui.setDate(t === latest ? today : t);
  }
  return (
    <div className="row picker">
      <button
        className="iconbutton"
        title="Previous month"
        disabled={monthStart(month, -1) < 0}
        onClick={() => select(monthStart(month, -1))}
      >
        <ChevronLeft />
      </button>
      <label className="datelabel">
        <span aria-live="polite">{monthName(month)}</span>
        <input
          type="month"
          aria-label="Choose month"
          value={dateKey(month).slice(0, 7)}
          max={dateKey(latest).slice(0, 7)}
          min="1970-01"
          onChange={(e) => {
            const t = Date.parse(e.target.value + '-01T00:00');
            if (t >= 0 && t <= latest) select(t);
          }}
        />
      </label>
      <button
        className="iconbutton"
        title="Next month"
        disabled={month >= latest}
        onClick={() => select(monthStart(month, 1))}
      >
        <ChevronRight />
      </button>
      {month !== latest && (
        <button className="ghost" onClick={() => select(latest)}>
          This month
        </button>
      )}
    </div>
  );
}

const statuses = {
  warn: 'Warn only',
  capped: 'Capped',
  pending: 'Pending review',
  bill: 'Included',
  exclude: 'Excluded',
  reviewed: 'Reviewed',
};
type Decide = (row: Charge, decision: 'bill' | 'exclude' | null) => void;
function Review({
  row,
  ui,
  decide,
  inline = false,
}: {
  row: Charge;
  ui: UI;
  decide: Decide;
  inline?: boolean;
}) {
  const tracked = row.basis === 'tracked';
  const value =
    ui.billingEnabled &&
    !ui.state.billing?.hideAmounts &&
    !tracked &&
    row.rate !== null &&
    money(
      price(row.billable, row.rate, row.currency) - price(row.billable - row.over, row.rate, row.currency),
      row.currency,
    );
  return (
    <div className="review-line">
      <div className="stack">
        {!inline && (
          <strong>
            {dateLabel(row.day, true)} · {row.method === 'daily' ? 'Day total' : clock(row.start)}
          </strong>
        )}
        <small>
          {span(row.over)} {row.basis} over{value && ' · ' + value} · {statuses[row.status!]}
          {tracked && ui.billingEnabled && ' · Charges unchanged'}
        </small>
      </div>
      {row.reviewKey && (
        <div className="row">
          {row.status === 'pending' ? (
            tracked ? (
              <button className="outline" onClick={() => decide(row, 'bill')}>
                Mark reviewed
              </button>
            ) : (
              <>
                <button className="ghost" onClick={() => decide(row, 'exclude')}>
                  Exclude
                </button>
                <button className="outline" onClick={() => decide(row, 'bill')}>
                  Bill excess
                </button>
              </>
            )
          ) : (
            <button className="tlink" onClick={() => decide(row, null)}>
              Reopen review
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function Amounts({ totals }: { totals: Money }) {
  const codes = Object.keys(totals).sort();
  return <>{codes.length ? codes.map((code) => <span key={code}>{money(totals[code], code)}</span>) : '—'}</>;
}
// Native disclosure groups keep keyboard support and close the previous
// project. Only mount the selected chart or entry list, even on large reports.
export function ReportProject({
  heading,
  children,
  color,
  className,
}: {
  heading: ReactNode;
  children: ReactNode;
  color: number;
  className: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const row = useRef<HTMLDetailsElement>(null);
  useLayoutEffect(() => {
    // At the bottom of the viewport the entire disclosure can open offscreen.
    // Keep the summary in view even when many entries make the row taller than the window.
    if (!expanded || !row.current?.open) return;
    const element = row.current;
    const viewport = element.closest('main')!;
    element.scrollIntoView({ block: element.offsetHeight > viewport.clientHeight ? 'start' : 'nearest' });
  }, [expanded]);
  return (
    <details
      ref={row}
      name="report-projects"
      className={'project ' + className}
      style={style(color)}
      onToggle={(event) => {
        if (event.target === event.currentTarget) setExpanded(event.currentTarget.open);
      }}
    >
      {heading}
      {expanded && <div className="project-breakdown">{children}</div>}
    </details>
  );
}

export function DayEntries({
  ui,
  projectId,
  reviews,
}: {
  ui: UI;
  projectId: number;
  reviews?: Map<number, ReactNode>;
}) {
  const { state, date, now } = ui;
  const until = addDays(date, 1);
  if (ui.historyStatus)
    return <small>{ui.historyStatus === 'error' ? 'Entries unavailable' : 'Loading entries…'}</small>;
  const entries = state.entries.filter(
    (e) => e.projectId === projectId && Math.min(e.end ?? now, until) > Math.max(e.start, date),
  );
  return (
    <ul className="report-entries" aria-label="Time entries">
      {entries.map((e) => {
        const end = e.end ?? now;
        const running = e.end === null && end < until;
        const elapsed = Math.min(end, until) - Math.max(e.start, date);
        // A short entry can start and stop within the same clock minute.
        const precise =
          elapsed < 60_000 ||
          (state.settings.seconds && (e.start % 60_000 !== 0 || (!running && end % 60_000 !== 0)));
        return (
          <li key={e.id}>
            <span className="entry-range">
              {e.start < date ? 'Earlier' : clock(e.start, precise)} –{' '}
              {end >= until ? 'Next day' : running ? 'Now' : clock(end, precise)}
            </span>
            <span className="entry-note">{e.note}</span>
            <strong className={'mono' + (running ? ' on' : '')}>
              {duration(elapsed, state.settings.seconds || elapsed < 60_000)}
            </strong>
            {reviews?.get(e.id)}
          </li>
        );
      })}
    </ul>
  );
}

export function DailyBreakdown({
  days,
  openDay,
  ui,
  extra = 0,
}: {
  days: ProjectSummary['days'];
  openDay: (day: number) => void;
  ui: UI;
  extra?: number;
}) {
  return days.map((d) => (
    <div key={d.day} className="spread report-day">
      <button className="tlink" onClick={() => openDay(d.day)}>
        {dateLabel(d.day, true)}
      </button>
      <small>
        {span(d.tracked + (d.day === dayStart(ui.now) ? extra : 0))} tracked
        {ui.billingEnabled && ' · ' + span(d.billable) + ' billable'}
      </small>
    </div>
  ));
}

function ProjectLine({
  ui,
  item,
  maxHours,
  showMoney,
  showBudget,
  budget,
  decide,
  openDay,
}: {
  ui: UI;
  item: ReportRow;
  maxHours: number;
  showMoney: boolean;
  showBudget: boolean;
  budget?: ReactNode;
  decide: Decide;
  openDay: (day: number) => void;
}) {
  const { project: p } = item;
  const hidden = !showMoney;
  const rates = item.rates.map((r) =>
    r.rate === null ? 'Rate not set' : money(r.rate, r.currency, true) + '/hr',
  );
  const pending = item.overages.filter((r) => r.status === 'pending').length;
  const status = !ui.billingEnabled
    ? ''
    : item.rates.length
      ? hidden
        ? 'Billable'
        : rates.join(' · ')
      : item.running
        ? 'Running'
        : item.continued
          ? 'Billed on start date'
          : 'Nonbillable';
  return (
    <ReportProject
      className={'billing-project' + (item.overages.length ? ' review' : '')}
      color={p.color}
      heading={
        <summary className="billing-line" id={'overages-' + p.id} data-pending={pending > 0 || undefined}>
          <span className="project-title">
            <Tile p={p} />
            <span className="stack">
              <strong>{p.name}</strong>
              {(status || p.archived) && (
                <small>{[status, p.archived && 'Archived'].filter(Boolean).join(' · ')}</small>
              )}
            </span>
          </span>
          <HourBars row={item} max={maxHours} compare={ui.billingEnabled} />
          <span className="amount-cell">
            <small>Tracked</small>
            {ui.period === 'month' ? span(item.tracked) : duration(item.tracked, ui.state.settings.seconds)}
          </span>
          {ui.billingEnabled && (
            <span className="amount-cell">
              <small>Billable</small>
              {span(item.billable)}
            </span>
          )}
          {!hidden && (
            <span className="amount-cell estimate">
              <small>Estimated</small>
              <Amounts totals={item.earnings} />
            </span>
          )}
          {showBudget && (
            <span className="balance">
              {item.meter ? (
                <MeterBar meter={item.meter} name={p.name} now={ui.now} />
              ) : (
                <small>No budget</small>
              )}
            </span>
          )}
          <span className="line-state">
            {pending ? (
              <span className="needs-review">{pending} pending</span>
            ) : item.capped > 0 ? (
              <small>Capped</small>
            ) : item.overages.length > 0 ? (
              <small>Overages · {item.overages.length}</small>
            ) : null}
            <ChevronRight aria-hidden />
          </span>
        </summary>
      }
    >
      <ProjectDetails item={item} ui={ui} budget={budget} decide={decide} openDay={openDay} />
    </ReportProject>
  );
}

function ProjectDetails({
  item,
  ui,
  budget,
  decide,
  openDay,
}: {
  item: ReportRow;
  ui: UI;
  budget?: ReactNode;
  decide: Decide;
  openDay: (day: number) => void;
}) {
  const entryReviews = new Map<number, ReactNode>();
  const reviews: ReactNode[] = [];
  for (const [i, row] of item.overages.entries()) {
    // Daily rounding can produce one review shared by several entries.
    if (ui.period === 'day' && row.entryId !== undefined && !ui.historyStatus) {
      entryReviews.set(row.entryId, <Review ui={ui} row={row} decide={decide} inline />);
    } else {
      reviews.push(<Review ui={ui} key={row.reviewKey ?? i} row={row} decide={decide} />);
    }
  }
  const counts = (
    <small>
      {item.count} {item.count === 1 ? 'entry' : 'entries'}
      {ui.billingEnabled && ' · ' + span(item.eligible) + ' eligible'}
      {item.pending > 0 && ' · ' + span(item.pending) + ' pending review'}
      {item.capped > 0 && ' · ' + span(item.capped) + ' beyond cap'}
      {item.excluded > 0 && ' · ' + span(item.excluded) + ' excluded'}
    </small>
  );
  return (
    <>
      {' '}
      {budget}
      {ui.period === 'day' && (
        <>
          {counts}
          <DayEntries ui={ui} projectId={item.projectId} reviews={entryReviews} />
        </>
      )}
      {reviews}
      {ui.period !== 'day' && (
        <details className="day-totals" open={!budget}>
          <summary>
            <span>Daily breakdown</span>
            {counts}
          </summary>
          <DailyBreakdown days={item.days} ui={ui} openDay={openDay} extra={item.extra} />
        </details>
      )}
    </>
  );
}

export function ReportExport({ ui }: { ui: UI }) {
  const [status, setStatus] = useState('');
  const busy = status === 'Saving…';
  const hidden = !!ui.state.billing?.hideAmounts;
  const exportLabel = !ui.billingEnabled
    ? 'Export time CSV'
    : hidden
      ? 'Export hours CSV'
      : 'Export billing CSV';
  const saved = !ui.billingEnabled ? 'Time CSV saved' : hidden ? 'Hours CSV saved' : 'Billing CSV saved';
  async function save() {
    setStatus('Saving…');
    try {
      const result = await api.billingCsv(
        { day: ui.date, period: ui.period, trackingOnly: !ui.billingEnabled },
        ui.state.revision,
      );
      setStatus(result.error ?? (result.canceled ? '' : saved));
    } catch {
      setStatus('Could not save the report CSV. Try again.');
    }
  }
  return (
    <>
      <div className="report-export">
        {ui.billingEnabled && (
          <button
            className="ghost privacy-control"
            disabled={busy}
            title={
              hidden
                ? 'Show rates and earnings and include them in CSV exports'
                : 'Hide rates and earnings and export hours only'
            }
            onClick={() => ui.act({ kind: 'hideAmounts', value: !hidden })}
          >
            {hidden ? <Eye /> : <EyeOff />}
            {hidden ? 'Show amounts' : 'Hide amounts'}
          </button>
        )}
        <button className="outline" title={exportLabel} disabled={busy} onClick={save}>
          <Download />
          {exportLabel}
        </button>
      </div>
      <small className="export-status" role="status">
        {status}
      </small>
    </>
  );
}

export function BillingReportView({
  ui,
  openDay,
  charts,
}: {
  ui: UI;
  openDay: (day: number) => void;
  charts: ChartState;
}) {
  const { report, failed, retry } = useReport(ui, ui.period);
  const container = useRef<HTMLDivElement>(null);
  const [sort, setSort] = useState<{ metric: Metric; descending: boolean; currency?: string }>({
    metric: 'tracked',
    descending: true,
  });
  // Clicking a plotted month updates the report below it, without moving the
  // other five points. Never re-use that window after a data or date change.
  const [pinned, setPinned] = useState<{ trend: BillingReport['trend']; revision: number; day: number }>();
  const focusMonth = useRef(false);
  useLayoutEffect(() => {
    if (!report || !focusMonth.current) return;
    if (document.activeElement === document.body)
      container.current?.querySelector<HTMLElement>('.trend button[aria-pressed=true]')?.focus();
    focusMonth.current = false;
  }, [report]);
  const [review, setReview] = useState<{ projectId: number; revision: number; height: number }>();
  const decide: Decide = async ({ projectId, reviewKey }, decision) => {
    // The worker rebuilds totals after a decision. Preserve space for the
    // report and restore keyboard focus to the project being reviewed.
    setReview({ projectId, revision: ui.state.revision + 1, height: container.current!.offsetHeight });
    const saved = await ui.act({ kind: 'reviewBilling', projectId, key: reviewKey!, decision });
    if (!saved) setReview(undefined);
  };
  useLayoutEffect(() => {
    if (!review || !report || ui.state.revision < review.revision) return;
    if (ui.state.revision === review.revision && document.activeElement === document.body) {
      const row = document.getElementById('overages-' + review.projectId);
      if (row?.dataset.pending) row.closest('details')!.open = true;
      row?.focus();
    }
    setReview(undefined);
  }, [review, report, ui.state.revision]);
  if (failed)
    return (
      <div className="blank" role="alert">
        Couldn’t load this report.
        <button className="outline" onClick={retry}>
          Try again
        </button>
      </div>
    );
  if (!report)
    return (
      <p role="status" style={{ minHeight: review?.height }}>
        Calculating report…
      </p>
    );
  const { totals: t, trend, projection, projects, elapsed, at, from, until } = report;
  const hidden = !!ui.state.billing?.hideAmounts;
  // Only open timers keep advancing between commits. Completed charges stay
  // fixed while the displayed project hours follow the same clock as Timers.
  const extra = summary(ui.state.entries, Math.max(at, from), until, ui.now);
  const financial = ui.billingEnabled;
  const monthly = ui.period === 'month';
  const running = t.running + extra.total;
  const showMoney = !hidden && financial;
  const hasReviews = t.flagged > 0 || (financial && t.pending > 0);
  const formatTime = (ms: number) => (monthly ? span(ms) : duration(ms, ui.state.settings.seconds));
  const tracked = t.tracked + extra.total;
  const wallTime = elapsed + extra.elapsed;
  const byId = new Map(ui.state.projects.map((p) => [p.id, p]));
  const rows = projects.map((item) => {
    const live = extra.totals.get(item.projectId) ?? 0;
    const row = { ...item, project: byId.get(item.projectId)!, tracked: item.tracked + live, extra: live };
    if (!financial) {
      // Previous policies still exist for historical entries. Only expose
      // tracked budgets and their review actions while billing is inactive.
      if (row.meter?.budget.basis !== 'tracked') row.meter = undefined;
      row.overages = row.overages.filter((r) => r.basis === 'tracked');
      row.pending = row.capped = row.excluded = 0;
    }
    return row;
  });
  const budgets = new Map<number, BudgetPace>();
  for (const budget of report.budgets) {
    if (financial || budget.budget.basis === 'tracked') budgets.set(budget.projectId, budget);
  }
  const reported = new Set(rows.map((r) => r.projectId));
  const unused = [...budgets.values()].filter((b) => !reported.has(b.projectId));
  const through = dayStart(Math.max(from, Math.min(at, until - 1)));
  const chart = (meter?: BudgetPace) =>
    meter && <BudgetChart meter={meter} through={through} current={through === dayStart(ui.now)} />;
  const showBudget = financial || rows.some((r) => r.meter || r.overages.length);
  const maxHours = rows.reduce((max, r) => Math.max(max, r.tracked, financial ? r.billable : 0), 1);
  const codes = showMoney ? Object.keys(t.earnings).sort() : [];
  const currency = sort.currency && codes.includes(sort.currency) ? sort.currency : codes[0];
  const metric = !financial || (sort.metric === 'earnings' && !codes.length) ? 'tracked' : sort.metric;
  const sorted = rankProjects(rows, metric, currency, sort.descending);
  const chooseSort = (value: Metric, label: string) => {
    const selected = value === metric;
    const Icon = sort.descending ? ArrowDown : ArrowUp;
    return (
      <button
        aria-label={'Sort by ' + (value === 'earnings' ? 'estimated earnings' : value + ' hours')}
        aria-pressed={selected}
        aria-description={selected ? (sort.descending ? 'Highest first' : 'Lowest first') : undefined}
        onClick={() => setSort({ ...sort, metric: value, descending: !selected || !sort.descending })}
      >
        {label}
        {selected && <Icon aria-hidden />}
      </button>
    );
  };
  const openProject = (id?: number) => {
    const row = document.getElementById(id === undefined ? 'hours-compared' : 'overages-' + id);
    if (!row) return;
    if (id !== undefined) row.closest('details')!.open = true;
    row.focus({ preventScroll: true });
    row.scrollIntoView({ block: id === undefined ? 'start' : 'center' });
  };
  const reviewNext = () => openProject(sorted.find((r) => r.flagged || r.pending)?.projectId);
  const timeline =
    monthly &&
    pinned &&
    pinned.revision === ui.state.revision &&
    pinned.day === dayStart(at) &&
    pinned.trend.some((m) => m.month === from)
      ? pinned.trend
      : trend;
  // Pinned points keep the same six dates during drill-down. On return, use
  // the fresh worker snapshot so the active timer never adds the same time twice.
  const current = trend.at(-1);
  const points = timeline.map((m) => (current && m.month === from ? withLiveTime(current, extra) : m));
  const selectMonth = (month: number) => {
    if (month === from) return;
    setPinned({ trend: points, revision: ui.state.revision, day: dayStart(at) });
    focusMonth.current = true;
    ui.setDate(month === monthStart(ui.now) ? dayStart(ui.now) : month);
  };
  return (
    <div
      className={
        'billing-report' +
        (showMoney ? '' : ' hours-only') +
        (financial ? '' : ' tracking-only') +
        (showBudget ? '' : ' no-budget')
      }
      ref={container}
    >
      <div className="reporthead billing-totals">
        {(!monthly || !showMoney) && (
          <div className="stat">
            <small>Elapsed</small>
            <strong>{formatTime(wallTime)}</strong>
          </div>
        )}
        <div className="stat">
          <small>Tracked hours</small>
          <strong>{formatTime(tracked)}</strong>
        </div>
        {financial && (
          <div className="stat">
            <small>Billable hours</small>
            <strong>{span(t.billable)}</strong>
          </div>
        )}
        {showMoney && (
          <div className="stat earnings">
            <small>Estimated earnings</small>
            <strong>
              <Amounts totals={t.earnings} />
            </strong>
          </div>
        )}
        {showMoney && projection && (
          <div className="stat projection">
            <small>Projected month-end</small>
            <strong>
              {Object.keys(projection).length ? <Amounts totals={projection} /> : 'Unavailable'}
            </strong>
          </div>
        )}
      </div>
      {ui.period === 'week' && (
        <ReportCharts
          ui={ui}
          days={report.week.map((d) => (d.day === dayStart(ui.now) ? withLiveTime(d, extra) : d))}
          rows={rows}
          charts={charts}
          select={openDay}
          open={openProject}
        />
      )}
      {monthly && (
        <ReportCharts
          ui={ui}
          rows={rows}
          report={report}
          trend={points}
          charts={charts}
          select={selectMonth}
          open={openProject}
        />
      )}
      {hasReviews && (
        <div className="spread review-callout">
          <div className="stack">
            {financial && t.pending > 0 && (
              <p className="review-note">
                <strong>{span(t.pending)} pending review</strong>
                {!hidden && Object.keys(t.held).length > 0 && ' · ' + moneyList(t.held)} · Excluded from
                estimates
              </p>
            )}
            {t.flagged > 0 && (
              <p className="review-note">
                {span(t.flagged)} tracked over budget{financial && ' · Charges unchanged'}
              </p>
            )}
          </div>
          <button className="outline" onClick={reviewNext}>
            Review overages <ChevronRight />
          </button>
        </div>
      )}
      <div className="report-flags">
        {running > 0 && (
          <p>
            {span(running)} still running.{financial && ' Billable hours update when timers stop.'}
          </p>
        )}
        {financial && hidden && <p>Financial amounts are hidden. The CSV includes hours only.</p>}
        {showMoney && t.unpriced > 0 && <p>{span(t.unpriced)} has no rate and is excluded from earnings.</p>}
        {showMoney && report.missingFutureRate && (
          <p>Some upcoming work has no rate and is excluded from the projection.</p>
        )}
        {financial && (t.capped > 0 || t.excluded > 0) && (
          <p>
            <strong>{span(t.eligible)} eligible</strong>
            {t.capped > 0 && ' · ' + span(t.capped) + ' beyond cap'}
            {t.excluded > 0 && ' · ' + span(t.excluded) + ' excluded'}
          </p>
        )}
      </div>
      <div className="report-actions">
        <div className="row">
          <h2 id="hours-compared" tabIndex={-1}>
            {financial ? 'Hours compared' : 'Tracked time by project'}
          </h2>
          {financial && <HoursKey />}
          {metric === 'earnings' && (
            <CurrencyPicker
              codes={codes}
              selected={currency}
              label="Sort currency"
              change={(currency) => setSort({ ...sort, currency })}
            />
          )}
        </div>
        <details className="billing-notes">
          <summary>How totals are calculated</summary>
          <div className="stack">
            <p>
              {formatTime(wallTime)} elapsed. Overlapping time counts once in elapsed time.
              {tracked > wallTime &&
                ' Overlapping timers add ' + formatTime(tracked - wallTime) + ' to tracked hours.'}
            </p>
            {financial && (
              <p>
                Billable hours reflect rounding, manual overrides and caps. {span(t.eligible)} is eligible
                after reviews and exclusions.
              </p>
            )}
            {showMoney && (
              <p>
                Estimates include eligible completed work with a rate.
                {projection &&
                  (Object.keys(projection).length > 0
                    ? ' The projection uses average daily billable hours through today, scheduled rates and budget limits.'
                    : ' Add a rate and finish a billable entry to see a projection.')}
              </p>
            )}
          </div>
        </details>
      </div>
      {!!projects.length && (
        <div className="billing-line groupname" role="group" aria-label="Sort projects">
          <span>Project</span>
          <span className="bar-scale">
            0 <span>{budgetTime(maxHours)}</span>
          </span>
          {chooseSort('tracked', 'Tracked')}
          {financial && chooseSort('billable', 'Billable')}
          {showMoney && (codes.length ? chooseSort('earnings', 'Estimated') : <span>Estimated</span>)}
          {showBudget && <span>Hour budget</span>}
          <span>Details</span>
        </div>
      )}
      {sorted.map((item) => (
        <ProjectLine
          key={item.projectId}
          item={item}
          ui={ui}
          maxHours={maxHours}
          showMoney={showMoney}
          showBudget={showBudget}
          budget={chart(budgets.get(item.projectId))}
          decide={decide}
          openDay={openDay}
        />
      ))}
      {!projects.length && <div className="blank">No time tracked in this period</div>}
      {!!unused.length && (
        <section className="unused-budgets" aria-label="Other project budgets">
          <div className="groupname">Projects without entries this {ui.period}</div>
          {unused.map((meter) => {
            const p = byId.get(meter.projectId)!;
            return (
              <ReportProject
                key={p.id}
                color={p.color}
                className="budget-only"
                heading={
                  <summary className="budget-only-row">
                    <span className="row">
                      <Tile p={p} />
                      <strong>{p.name}</strong>
                    </span>
                    <MeterBar meter={meter} name={p.name} now={ui.now} />
                    <ChevronRight aria-hidden />
                  </summary>
                }
              >
                {chart(meter)}
              </ReportProject>
            );
          })}
        </section>
      )}
    </div>
  );
}
