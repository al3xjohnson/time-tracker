import { currencyDigits, hour } from './billing';
import type { BillingReport, ChartPoint } from './billing-report';
import { minute } from './duration';
import { addDays, type summary, type Project, type Entry } from './model';

export type Metric = 'tracked' | 'billable' | 'earnings';
export type Measure = Metric | 'compare';
export type GraphStyle = 'bars' | 'lines';
export type Visibility = { all?: boolean; projects?: Record<number, boolean> };
export const defaultSeriesCount = 5;
export type Series = {
  project: Project;
  values: (number | undefined)[];
  total: number;
  visible: boolean;
  dash?: string;
};

// Without billing policies the week is already available in the renderer.
export function trackedWeek(entries: Entry[], from: number, now: number): BillingReport['week'] {
  const days = Array.from({ length: 8 }, (_, i) => addDays(from, i));
  const week: BillingReport['week'] = days.slice(0, 7).map((day) => ({
    day,
    tracked: 0,
    billable: 0,
    earnings: {},
    byProject: {},
  }));
  // The graph needs only tracked time. Split each overlapping entry at
  // local midnights without sorting the same history for each day.
  for (const { start, end, projectId } of entries) {
    const stop = end ?? now;
    if (start >= days[7] || stop <= from) continue;
    for (let i = 0; i < week.length && days[i] < stop; i++) {
      const tracked = Math.min(stop, days[i + 1]) - Math.max(start, days[i]);
      if (tracked <= 0) continue;
      const point = week[i];
      point.tracked += tracked;
      (point.byProject[projectId] ??= { tracked: 0, earnings: {} }).tracked += tracked;
    }
  }
  return week;
}

// Keep the worker snapshot immutable. Only tracked time advances between commits.
export function withLiveTime<T extends ChartPoint>(point: T, extra: ReturnType<typeof summary>): T {
  if (!extra.total) return point;
  const byProject = { ...point.byProject };
  for (const [id, ms] of extra.totals) {
    const prior = byProject[id] ?? { tracked: 0, earnings: {} };
    byProject[id] = { ...prior, tracked: prior.tracked + ms };
  }
  return { ...point, tracked: point.tracked + extra.total, byProject };
}

// Rank across the plotted window so selecting another month never shuffles
// projects. Explicit choices follow a project even outside the current view.
export function projectSeries(
  points: ChartPoint[],
  projects: Map<number, Project>,
  metric: Metric,
  currency: string,
  visibility: Visibility = {},
): Series[] {
  const totals = new Map<number, number>();
  const value = (p: ChartPoint['byProject'][number] | undefined) =>
    metric === 'earnings' ? p?.earnings[currency] : p?.[metric];
  for (const point of points) {
    for (const [key, entry] of Object.entries(point.byProject)) {
      const n = value(entry);
      if (n === undefined) continue;
      const id = Number(key);
      totals.set(id, (totals.get(id) ?? 0) + n);
    }
  }
  // A single project would trace the total exactly.
  if (totals.size < 2) return [];
  const ordered = [...totals].sort(([a, left], [b, right]) => right - left || a - b);
  const patterns = [undefined, '7 4', '2 4', '8 3 2 3'];
  const used = new Map<number, number>();
  return ordered.map(([id, total], order) => {
    const project = projects.get(id)!;
    const index = used.get(project.color) ?? 0;
    used.set(project.color, index + 1);
    return {
      project,
      total,
      values: points.map((point) => value(point.byProject[id])),
      visible: visibility.projects?.[id] ?? visibility.all ?? order < defaultSeriesCount,
      dash: patterns[index % patterns.length],
    };
  });
}

export function trendPath(values: (number | undefined)[], top: number) {
  return values
    .map((value, i) => {
      // Missing work is a gap. A real zero-dollar charge is a point at zero.
      if (value === undefined) return '';
      return (values[i - 1] === undefined ? 'M' : 'L') + (50 + i * 100) + ' ' + (180 - (180 * value) / top);
    })
    .filter(Boolean)
    .join(' ');
}

export function chartScale(max: number, currency: string | undefined, intervals: number) {
  const unit = currency
    ? 10 ** currencyDigits(currency)
    : !max || max >= hour
      ? hour
      : max >= minute
        ? minute
        : 1000;
  // Equal intervals, rounded up so the labels stay short.
  const target = max / unit / intervals || 1;
  const minimum = currency ? 1 / unit : unit === hour ? 0.5 : 1;
  const magnitude = Math.max(minimum, 10 ** Math.floor(Math.log10(target)) / 2);
  const step = Math.ceil(target / magnitude) * magnitude;
  const top = intervals * step * unit;
  const currencyOptions = currency
    ? ({ style: 'currency', currency, currencyDisplay: 'narrowSymbol', minimumFractionDigits: 0 } as const)
    : {};
  const compact = new Intl.NumberFormat(undefined, {
    ...currencyOptions,
    notation: 'compact',
    maximumFractionDigits: currency && step < 1 ? currencyDigits(currency) : 1,
  });
  // The axis and legend already identify currencies such as CHF. Keep point labels short.
  const pointLabel = new Intl.NumberFormat(undefined, {
    ...(currency && compact.format(0).includes(currency) ? {} : currencyOptions),
    ...(max / unit >= 10000
      ? { notation: 'compact', maximumSignificantDigits: 3 }
      : { maximumFractionDigits: currency && max / unit < 10 ? currencyDigits(currency) : 0 }),
  });
  const axis = (n: number) =>
    compact.format(n) + (currency ? '' : unit === hour ? 'h' : unit === minute ? 'm' : 's');
  return { unit, step, top, pointLabel, axis };
}
