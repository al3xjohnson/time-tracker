import {
  dateKey,
  credit,
  interval,
  monthStart,
  indexPolicies,
  price,
  type Money,
  type Period,
} from './billing';
import {
  ledger,
  historyEntries,
  historyStart,
  billableHoursMs,
  type Charge,
  type HistoryStore,
  type HistoryRanges,
  type LedgerData,
  type Meter,
} from './ledger';
import { addDays, dayStart, summary, type Data } from './model';
import { minute } from './duration';

export type BillingQuery = { day: number; period: Period };
function blank() {
  return {
    tracked: 0,
    running: 0,
    billable: 0,
    eligible: 0,
    unpriced: 0,
    pending: 0,
    flagged: 0,
    capped: 0,
    excluded: 0,
    earnings: {} as Money,
    held: {} as Money,
  };
}
export type Totals = ReturnType<typeof blank>;
// A missing value means there was no charge. An override of zero minutes
// or a zero rate should still appear as an explicit zero on the graph.
type Contribution = { tracked: number; billable?: number; earnings: Money };
export type ChartPoint = Pick<Totals, 'tracked' | 'billable' | 'earnings'> & {
  byProject: Record<number, Contribution>;
};
export type ProjectSummary = Totals & {
  projectId: number;
  rates: { rate: number | null; currency: string }[];
  meter?: Meter;
  overages: Charge[];
  // The shared charge excludes running entries and manual overrides.
  daily?: Charge;
  continued: boolean;
  count: number;
  days: { day: number; billable: number; tracked: number }[];
};
export type BudgetPace = Meter & { days: { day: number; used: number }[] };
export type BillingReport = {
  at: number;
  from: number;
  until: number;
  elapsed: number;
  totals: Totals;
  projects: ProjectSummary[];
  trend: (ChartPoint & { month: number })[];
  week: (ChartPoint & { day: number })[];
  budgets: BudgetPace[];
  projection?: Money;
  missingFutureRate?: boolean;
  entries: Record<number, Charge>;
};
function completed(r: Charge) {
  return r.method === 'entry' || r.method === 'daily' || r.method === 'override';
}
function addChartTotals(t: Contribution, r: Charge) {
  t.tracked += r.tracked;
  if (completed(r)) t.billable = (t.billable ?? 0) + billableHoursMs(r);
  if (r.amount !== null) credit(t.earnings, r.currency, r.amount);
}
function add(t: Totals, r: Charge) {
  addChartTotals(t, r);
  if (r.method === 'running') t.running += r.tracked;
  t.eligible += r.eligible;
  if (r.status === 'capped') t.capped += r.over;
  if (r.status === 'exclude') t.excluded += r.over;
  if (r.status === 'pending') {
    if (r.basis === 'tracked') t.flagged += r.over;
    else {
      t.pending += r.over;
      if (r.rate !== null) credit(t.held, r.currency, price(r.billable, r.rate, r.currency) - r.amount!);
    }
  }
  if (r.amount === null) t.unpriced += r.eligible;
}

// Through today, use actual completed work. For the remaining calendar
// days, carry each project's gross daily pace forward under its dated
// rates. Pending and capped time never inflates the estimated revenue.
function forecast(
  data: Data,
  projects: ProjectSummary[],
  totals: Totals,
  now: number,
  until: number,
  meter: ReturnType<typeof ledger>['meter'],
) {
  const earnings = { ...totals.earnings };
  let missingFutureRate = false;
  const elapsed = new Date(now).getDate();
  const policies = indexPolicies(data.billing);
  const archived = new Set(data.projects.filter((p) => p.archived).map((p) => p.id));
  const remaining = [];
  for (let day = addDays(dayStart(now), 1); day < until; day = addDays(day, 1))
    remaining.push({ day, date: dateKey(day) });
  for (const { projectId, billable, capped } of projects) {
    if ((!billable && !capped) || archived.has(projectId)) continue;
    const pace = (billable + capped) / elapsed;
    const future: { day: number; work: number }[] = [];
    const rates = new Map<string, { rate: number; currency: string; ms: number }>();
    for (const { day, date } of remaining) {
      const { billable: enabled, rate, currency } = policies.at(projectId, date);
      if (!enabled) continue;
      const allowance = meter(projectId, day);
      let ms = pace;
      if (allowance && allowance.budget.basis === 'billable' && allowance.budget.overage !== 'warn') {
        const used = future.reduce((sum, r) => sum + (r.day >= allowance.from ? r.work : 0), allowance.used);
        ms = Math.min(ms, Math.max(0, allowance.budget.minutes * minute - used));
      }
      future.push({ day, work: pace });
      if (rate === null) {
        if (ms > 0) missingFutureRate = true;
        continue;
      }
      const key = currency + rate;
      const item = rates.get(key) ?? { rate, currency, ms: 0 };
      item.ms += ms;
      rates.set(key, item);
    }
    for (const { currency, rate, ms } of rates.values())
      credit(earnings, currency, price(Math.round(ms), rate, currency));
  }
  return { projection: earnings, missingFutureRate };
}

type Purpose = 'report' | 'export' | 'tracking';
export function reportWindow(
  data: Pick<Data, 'settings' | 'billing' | 'since'>,
  { day, period }: BillingQuery,
  purpose: Purpose = 'report',
  ranges?: HistoryRanges,
) {
  const { from, until } = interval(day, period, data.settings.sundayStart);
  // Only the on-screen monthly trend needs the preceding five months.
  const chargeFrom = purpose === 'report' && period === 'month' ? monthStart(from, -5) : from;
  return {
    from,
    until,
    chargeFrom,
    first: purpose === 'tracking' ? from : historyStart(data, chargeFrom, until, ranges),
  };
}
export function reportRows(data: LedgerData, query: BillingQuery, now: number, purpose: Purpose = 'report') {
  const { from, until, first, chargeFrom } = reportWindow(data, query, purpose);
  const { rows, meter, usageByDay } = ledger(data, first, until, now, chargeFrom);
  return { from, until, rows, meter, usageByDay };
}
export function report(data: LedgerData, query: BillingQuery, now: number): BillingReport {
  const { from, until, rows, meter, usageByDay } = reportRows(data, query, now);
  const { counts, elapsed } = summary(data.entries, from, until, now);
  const totals = blank();
  const byProject = new Map<number, ProjectSummary>();
  // Use local midnights, including days with no entries and 23/25-hour days.
  const week: BillingReport['week'] =
    query.period === 'week'
      ? Array.from({ length: 7 }, (_, i) => ({
          day: addDays(from, i),
          tracked: 0,
          billable: 0,
          earnings: {},
          byProject: {},
        }))
      : [];
  const byDay = new Map(week.map((d) => [d.day, d]));
  const trend: BillingReport['trend'] =
    query.period === 'month'
      ? Array.from({ length: 6 }, (_, i) => ({
          month: monthStart(from, i - 5),
          earnings: {},
          byProject: {},
          tracked: 0,
          billable: 0,
        }))
      : [];
  const entries: Record<number, Charge> = {};
  const asOf = Math.max(from, Math.min(until - 1, now));
  for (const r of rows) {
    const point = trend.findLast((t) => t.month <= r.day) ?? byDay.get(r.day);
    if (point) {
      addChartTotals(point, r);
      addChartTotals((point.byProject[r.projectId] ??= { tracked: 0, earnings: {} }), r);
    }
    if (r.day < from) continue;
    if (
      query.period === 'day' &&
      r.entryId !== undefined &&
      r.method !== 'nonbillable' &&
      r.method !== 'running'
    )
      entries[r.entryId] = r;
    const { projectId } = r;
    let project = byProject.get(projectId);
    if (!project) {
      project = {
        ...blank(),
        projectId,
        meter: meter(projectId, asOf),
        rates: [],
        overages: [],
        continued: false,
        count: counts.get(projectId) ?? 0,
        days: [],
      };
      byProject.set(projectId, project);
    }
    if (query.period === 'day' && r.method === 'daily') project.daily = r;
    if (r.method === 'continued') project.continued = true;
    if (r.over) project.overages.push(r);
    if (completed(r) && !project.rates.some((q) => q.rate === r.rate && q.currency === r.currency))
      project.rates.push({ rate: r.rate, currency: r.currency });
    let current = project.days.at(-1);
    if (!current || current.day !== r.day) {
      current = { day: r.day, billable: 0, tracked: 0 };
      project.days.push(current);
    }
    current.tracked += r.tracked;
    current.billable += billableHoursMs(r);
    add(project, r);
    add(totals, r);
  }
  const projects = [...byProject.values()].sort((a, b) => b.tracked - a.tracked || a.projectId - b.projectId);
  // Include unused budgets without adding zero-hour projects to the report.
  const budgets: BudgetPace[] = [];
  if (query.period !== 'day') {
    const ids = new Set(data.billing?.policies.filter((p) => p.terms.budget).map((p) => p.projectId));
    for (const { id, archived } of data.projects) {
      if (!ids.has(id) || (archived && !byProject.has(id))) continue;
      const m = byProject.get(id)?.meter ?? meter(id, asOf);
      if (m) budgets.push({ ...m, days: usageByDay(m, asOf) });
    }
  }
  const projected =
    query.period === 'month' && from === monthStart(now)
      ? forecast(data, projects, totals, now, until, meter)
      : undefined;
  return {
    at: now,
    from,
    until,
    totals,
    projects,
    trend,
    week,
    budgets,
    ...projected,
    entries,
    elapsed,
  };
}
export function loadPeriod(
  store: HistoryStore,
  query: BillingQuery,
  purpose: Purpose = 'report',
): LedgerData {
  const data = store.current();
  const starts = new Map<number, number>();
  const tracked = query.period === 'day' && store.trackedUsage ? new Map<number, number>() : undefined;
  const { first, until, chargeFrom } = reportWindow(data, query, purpose, { starts, tracked });
  let entries = historyEntries(store, data, {
    first,
    visible: chargeFrom,
    until,
    starts,
    visibleOnly: query.period === 'day' || purpose === 'export',
  });
  // Day reports never plot earlier days. Bring forward only the elapsed
  // time of projects visible today. Week and month charts need daily detail.
  if (tracked?.size && store.trackedUsage) {
    if (entries === data.entries)
      entries = entries.filter((e) => e.start < until && (e.end === null || e.end > first));
    const ranges = new Map<number, number>();
    for (const e of entries) {
      const since = tracked.get(e.projectId);
      if (since !== undefined && (e.end === null || e.end > chargeFrom)) ranges.set(e.projectId, since);
    }
    if (ranges.size)
      return {
        ...data,
        entries,
        opening: { day: chargeFrom, tracked: store.trackedUsage(ranges, chargeFrom) },
      };
  }
  return { ...data, entries };
}
