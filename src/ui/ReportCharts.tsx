import { useMemo, useState } from 'react';
import { ChartNoAxesCombined, ChartPie, ChevronDown, Check, ChartColumn, ChartLine } from 'lucide-react';
import { monthStart } from '../billing';
import type { BillingReport, ProjectSummary } from '../billing-report';
import { budgetTime, usage } from '../budget';
import { dayStart, type Project } from '../model';
import { moneyValue } from './Billing';
import { SeriesLegend } from './SeriesLegend';
import { TrendPlot, type PlotPoint } from './TrendPlot';
import { projectSeries, type GraphStyle, type Measure, type Metric, type Visibility } from '../report-graphs';
import { dateLabel, span, style, Tile, type UI } from './shared';

export type ReportRow = ProjectSummary & { project: Project; extra: number };
type RankRow = Pick<ReportRow, 'project' | 'tracked' | 'billable' | 'earnings'>;
type View = 'trend' | 'mix';

export function monthName(t: number, short = false) {
  return new Date(t).toLocaleDateString(
    undefined,
    short ? { month: 'short' } : { year: 'numeric', month: 'long' },
  );
}

export function rankProjects<T extends RankRow>(
  rows: T[],
  metric: Metric,
  currency: string,
  descending = true,
) {
  const value = (r: T) => (metric === 'earnings' ? r.earnings[currency] : r[metric]);
  return rows.toSorted((a, b) => {
    const left = value(a),
      right = value(b);
    // Always put unpriced work last, even when sorting low to high.
    if (left === undefined || right === undefined)
      return Number(left === undefined) - Number(right === undefined);
    return descending ? right - left : left - right;
  });
}

export function HoursKey() {
  return (
    <span className="chart-key">
      <span>
        <i className="tracked-color" />
        Tracked
      </span>
      <span>
        <i className="billable-color" />
        Billable
      </span>
    </span>
  );
}

function Bar({ value, max }: { value: number; max: number }) {
  return (
    <span aria-hidden className="report-bar">
      <i style={{ width: Math.min(100, (value / Math.max(1, max)) * 100) + '%' }} />
    </span>
  );
}

export function HourBars({ row, max, compare = true }: { row: RankRow; max: number; compare?: boolean }) {
  return (
    <span className="hour-bars" aria-hidden>
      <Bar value={row.tracked} max={max} />
      {compare && <Bar value={row.billable} max={max} />}
    </span>
  );
}

export function CurrencyPicker({
  codes,
  selected,
  change,
  label,
}: {
  codes: string[];
  selected: string;
  change: (code: string) => void;
  label: string;
}) {
  if (codes.length < 2) return null;
  return (
    <select
      className="report-currency"
      value={selected}
      onChange={(e) => change(e.target.value)}
      aria-label={label}
    >
      {codes.map((code) => (
        <option key={code}>{code}</option>
      ))}
    </select>
  );
}

function ProjectRanking({
  rows,
  metric,
  currency,
  caption,
  open,
}: {
  rows: RankRow[];
  metric: Measure;
  currency?: string;
  caption: string;
  open?: (projectId?: number) => void;
}) {
  const sort = metric === 'compare' ? 'tracked' : metric;
  const top = rankProjects(rows, sort, currency ?? '').slice(0, 5);
  const value = (r: RankRow) =>
    currency ? r.earnings[currency] : metric === 'billable' ? r.billable : r.tracked;
  const max = Math.max(
    1,
    ...top.map((row) => (metric === 'compare' ? Math.max(row.tracked, row.billable) : (value(row) ?? 0))),
  );
  const total = (field: 'tracked' | 'billable') => span(rows.reduce((sum, row) => sum + row[field], 0));
  const Row = open ? 'button' : 'div';
  return (
    <div className="project-ranking">
      <div className="spread chart-caption">
        <h2>{rows.length > 5 ? 'Top 5 projects' : 'By project'}</h2>
        <small>
          {caption}
          {currency ? ' · ' + currency : metric === 'compare' ? ' · Tracked / billable' : ''}
        </small>
      </div>
      {top.map((row) => {
        const p = row.project;
        const n = value(row);
        return (
          <Row
            key={p.id}
            className="project rank-row"
            style={style(p.color)}
            onClick={open ? () => open(p.id) : undefined}
            title={open ? 'Show details for ' + p.name : p.name}
          >
            <Tile p={p} />
            <span className="cut">{p.name}</span>
            <strong>
              {metric === 'compare'
                ? span(row.tracked) + ' / ' + span(row.billable)
                : n === undefined
                  ? '—'
                  : currency
                    ? moneyValue(n, currency)
                    : span(n)}
            </strong>
            {metric === 'compare' ? <HourBars row={row} max={max} /> : <Bar value={n ?? 0} max={max} />}
          </Row>
        );
      })}
      {!rows.length && <p className="chart-empty">No time tracked in this period</p>}
      {metric === 'compare' && rows.length > 0 && (
        <div className="spread comparison-total">
          All projects
          <strong>
            {total('tracked')} / {total('billable')}
          </strong>
        </div>
      )}
      {open && rows.length > 5 && (
        <button className="tlink" onClick={() => open()}>
          See all {rows.length} projects
        </button>
      )}
    </div>
  );
}

export const metrics = {
  tracked: 'Tracked hours',
  billable: 'Billable hours',
  earnings: 'Estimated earnings',
};
function budgetStatus(row: ReportRow, now: number) {
  if (!row.meter) return <small>No budget</small>;
  const { remaining } = usage(row.meter, now);
  return (
    <small className={remaining < 0 ? 'beyond' : ''}>
      {remaining === 0
        ? 'Limit reached'
        : remaining < 0
          ? budgetTime(-remaining) + ' over'
          : budgetTime(remaining) + ' left'}
    </small>
  );
}
function ProjectMix({
  rows,
  currency,
  metric,
  now,
}: {
  rows: ReportRow[];
  currency: string;
  metric: Metric;
  now: number;
}) {
  const [highlight, setHighlight] = useState<number>();
  const sorted = rankProjects(rows, metric, currency);
  const value = (row: ReportRow) => (metric === 'earnings' ? (row.earnings[currency] ?? 0) : row[metric]);
  const formatted = (value: number) => (metric === 'earnings' ? moneyValue(value, currency) : span(value));
  const total = rows.reduce((sum, row) => sum + value(row), 0);
  const share = (n: number) => (total ? (100 * n) / total : 0);
  const unpriced = (r: ReportRow) => metric === 'earnings' && r.earnings[currency] === undefined;
  const selected = sorted.find((r) => r.projectId === highlight);
  const toggle = (id: number) => setHighlight(highlight === id ? undefined : id);
  const label = metrics[metric] + (metric === 'earnings' ? ' · ' + currency : '');
  const percent = (n: number) =>
    n > 0 && n < 0.1 ? '<0.1%' : n.toLocaleString(undefined, { maximumFractionDigits: 1 }) + '%';
  let offset = 0;
  return (
    <div className="project-mix">
      <div className="share-ring">
        <svg viewBox="0 0 100 100" aria-hidden="true">
          <circle cx="50" cy="50" r="42" stroke="var(--line)" />
          {sorted.map((row) => {
            const { id, color, name } = row.project;
            const size = share(value(row));
            if (!size) return null;
            const start = offset;
            offset += size;
            const gap = size === 100 ? 0 : Math.min(0.24, size * 0.08);
            return (
              <circle
                key={id}
                className="project"
                style={style(color)}
                cx="50"
                cy="50"
                r="42"
                pathLength="100"
                strokeDasharray={size - gap + ' 100'}
                strokeDashoffset={-start}
                opacity={!selected || highlight === id ? 1 : 0.22}
                onClick={() => toggle(id)}
              >
                <title>{name + ' · ' + formatted(value(row)) + ' · ' + percent(size)}</title>
              </circle>
            );
          })}
        </svg>
        <div className="share-center" aria-live="polite">
          <span className="cut" title={selected?.project.name}>
            {selected ? selected.project.name : metrics[metric]}
          </span>
          <strong>
            {(selected ? unpriced(selected) : metric === 'earnings' && rows.every(unpriced))
              ? '—'
              : formatted(selected ? value(selected) : total)}
          </strong>
          <span>
            {selected
              ? unpriced(selected)
                ? 'No estimate in ' + currency
                : percent(share(value(selected))) + ' of total'
              : metric === 'earnings'
                ? currency
                : rows.length + (rows.length === 1 ? ' project' : ' projects')}
          </span>
        </div>
      </div>
      <div className="share-list">
        <div className="share-row share-head" aria-hidden>
          <span>Project</span>
          <span>Budget</span>
          <span>{metric === 'earnings' ? 'Est. · ' + currency : label}</span>
          <span>Share</span>
        </div>
        {sorted.map((row) => {
          const { id, name, color } = row.project;
          const missing = unpriced(row);
          return (
            <button
              key={id}
              className="project share-row"
              style={style(color)}
              aria-pressed={highlight === id}
              onClick={() => toggle(id)}
              title={name}
            >
              <span>
                <i />
                <span className="cut">{name}</span>
                {highlight === id && <Check aria-hidden />}
              </span>
              {budgetStatus(row, now)}
              <strong>{missing ? '—' : formatted(value(row))}</strong>
              <span>{total ? percent(share(value(row))) : '—'}</span>
            </button>
          );
        })}
        {!rows.length && <p className="chart-empty">No projects recorded time this month.</p>}
        {!!rows.length && !total && (
          <p className="chart-empty">
            No {metrics[metric].toLowerCase()}
            {metric === 'earnings' ? ' in ' + currency : ''} to compare this month.
          </p>
        )}
      </div>
    </div>
  );
}

type ChartPeriod = 'week' | 'month';
type Preferences = { graph: GraphStyle; hidden: boolean };
type Options = {
  view?: View;
  metric?: Measure;
  mixMetric?: Metric;
  currency?: string;
  weekCurrency?: string;
  visibility?: Visibility;
  week: Preferences;
  month: Preferences;
};

function preferences(period: ChartPeriod): Preferences {
  const defaults: Preferences = { graph: period === 'week' ? 'bars' : 'lines', hidden: false };
  try {
    const key = 'reports.' + period;
    const graph = localStorage.getItem(key + '.graph');
    return {
      graph: graph === 'bars' || graph === 'lines' ? graph : defaults.graph,
      hidden: localStorage.getItem(key + '.hidden') === 'true',
    };
  } catch {
    return defaults;
  }
}

// Store only display preferences. Project selections, amounts and dates
// stay within the open Reports screen.
export function useReportCharts() {
  const [options, setOptions] = useState<Options>(() => ({
    week: preferences('week'),
    month: preferences('month'),
  }));
  const change = (updates: Partial<Options>) => setOptions((prev) => ({ ...prev, ...updates }));
  const remember = (period: ChartPeriod, updates: Partial<Preferences>) => {
    setOptions((prev) => ({ ...prev, [period]: { ...prev[period], ...updates } }));
    try {
      for (const [key, value] of Object.entries(updates))
        localStorage.setItem('reports.' + period + '.' + key, String(value));
    } catch {
      // Still remember the selection while the report is open.
    }
  };
  return { options, change, remember };
}

export type ChartState = ReturnType<typeof useReportCharts>;

function ChartControls({
  weekly,
  view,
  billable,
  earnings,
  active,
  charts,
}: {
  weekly: boolean;
  view: View;
  billable: boolean;
  earnings: boolean;
  active: Measure;
  charts: ChartState;
}) {
  const { options, change, remember } = charts;
  const period = weekly ? 'week' : 'month';
  const label = weekly ? 'Weekly metric' : view === 'trend' ? 'Trend metric' : 'Project share by';
  const measures: [Measure, string][] = [['tracked', 'Tracked']];
  if (billable) measures.push(['billable', 'Billable']);
  if (earnings) measures.push(['earnings', 'Earnings']);
  if (view === 'trend' && billable) measures.push(['compare', 'Compare hours']);
  return (
    <>
      {measures.length > 1 && (
        <div className="seg chart-controls" role="group" aria-label={label}>
          {measures.map(([key, name]) => (
            <button
              key={key}
              aria-pressed={active === key}
              className={active === key ? 'picked' : ''}
              onClick={() =>
                change(view === 'mix' && key !== 'compare' ? { mixMetric: key } : { metric: key })
              }
            >
              {name}
            </button>
          ))}
        </div>
      )}
      {view === 'trend' && (
        <div className="seg graph-style" role="group" aria-label="Graph style">
          {(
            [
              ['bars', 'Bars', ChartColumn],
              ['lines', 'Lines', ChartLine],
            ] as const
          ).map(([key, name, Icon]) => (
            <button
              key={key}
              className={options[period].graph === key ? 'picked' : ''}
              aria-pressed={options[period].graph === key}
              onClick={() => remember(period, { graph: key })}
            >
              <Icon aria-hidden />
              {name}
            </button>
          ))}
        </div>
      )}
    </>
  );
}

type Props = {
  ui: UI;
  charts: ChartState;
  select: (date: number) => void;
  open?: (id?: number) => void;
} & (
  | { days: BillingReport['week']; rows: RankRow[] }
  | { report: BillingReport; trend: BillingReport['trend']; rows: ReportRow[] }
);

const views = [
  ['trend', '6-month trend', ChartNoAxesCombined],
  ['mix', 'Project mix', ChartPie],
] as const;

function plotDates(props: Props): PlotPoint[] {
  const now = props.ui.now;
  if ('days' in props) {
    const today = dayStart(now);
    const weekday = new Intl.DateTimeFormat(undefined, { weekday: 'short' });
    return props.days.map((p) => ({
      ...p,
      date: p.day,
      label: weekday.format(p.day) + ' ' + new Date(p.day).getDate(),
      weekday: weekday.format(p.day),
      description: dateLabel(p.day, true),
      disabled: p.day > today || p.day < 0,
      current: p.day === today,
    }));
  }
  return props.trend.map((p) => {
    const current = p.month === monthStart(now);
    return {
      ...p,
      date: p.month,
      label: monthName(p.month, true),
      description: monthName(p.month) + (current ? ' through day ' + new Date(now).getDate() : ''),
      disabled: p.month < 0,
      current,
    };
  });
}
export function ReportCharts(props: Props) {
  const { ui, charts, rows, select, open } = props;
  const { options, change } = charts;
  const { now, state } = ui;
  const [highlight, setHighlight] = useState<number>();
  const [preview, setPreview] = useState<number>();
  const projects = useMemo(() => new Map(state.projects.map((p) => [p.id, p])), [state.projects]);
  const weekly = 'days' in props;
  const period = weekly ? 'week' : 'month';
  const { graph, hidden } = options[period];
  const billable = ui.billingEnabled;
  const view = weekly ? 'trend' : (options.view ?? 'trend');
  const showChart = (hidden: boolean) => {
    setPreview(undefined);
    setHighlight(undefined);
    charts.remember(period, { hidden });
  };
  const points = plotDates(props);
  const codes =
    !billable || state.billing?.hideAmounts
      ? []
      : [...new Set(points.flatMap((p) => Object.keys(p.earnings)))].sort();
  const requested = weekly ? options.weekCurrency : options.currency;
  const currency =
    requested && codes.includes(requested)
      ? requested
      : ((!weekly && codes.length ? Object.keys(props.report.totals.earnings).sort()[0] : undefined) ??
        codes[0]);
  const metric = view === 'mix' ? (options.mixMetric ?? 'tracked') : (options.metric ?? 'earnings');
  const active = !billable || (metric === 'earnings' && !codes.length) ? 'tracked' : metric;
  const earnings = active === 'earnings';
  const compare = active === 'compare';
  const code = earnings ? currency : undefined;
  const selected = weekly ? -1 : points.findIndex((p) => p.date === props.report.from);
  const index = preview ?? (weekly ? undefined : selected);
  const inspected = index === undefined ? undefined : points[index];
  const range = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
  const caption = inspected?.label ?? range.formatRange(points[0].date, points.at(-1)!.date);
  const series =
    !hidden && view === 'trend' && !compare
      ? projectSeries(points, projects, active, currency, options.visibility)
      : [];
  const partial = series.some((s) => s.visible) && series.some((s) => !s.visible);
  // The week summary always includes hidden projects. A preview or selected
  // month reads its exact total, including the distinction between zero and unpriced.
  const total = !inspected
    ? series.reduce((sum, line) => sum + line.total, 0)
    : earnings
      ? inspected.earnings[currency]
      : active === 'billable'
        ? inspected.billable
        : inspected.tracked;
  const picker = earnings && (
    <CurrencyPicker
      codes={codes}
      selected={currency}
      label="Chart currency"
      change={(c) => change(weekly ? { weekCurrency: c } : { currency: c })}
    />
  );
  const legend = earnings
    ? 'Total earnings' + (codes.length === 1 ? ' · ' + currency : '')
    : 'Total ' + active + ' hours';
  const shown =
    preview === undefined || !inspected
      ? rows
      : Object.entries(inspected.byProject).map(([id, p]) => ({
          project: projects.get(Number(id))!,
          tracked: p.tracked,
          billable: p.billable ?? 0,
          earnings: p.earnings,
        }));
  return (
    <section
      className={'report-charts' + (weekly ? ' week-chart' : '')}
      aria-label={weekly ? 'Compare days' : 'Monthly graphs'}
    >
      <div className={'chart-navigation' + (weekly ? ' week-heading' : ' monthly-heading')}>
        {weekly ? (
          <h2>By day</h2>
        ) : (
          <div className="chart-views" role="group" aria-label="Report graph">
            {views.map(([value, label, Icon]) => (
              <button
                key={value}
                aria-pressed={view === value}
                onClick={() => {
                  change({ view: value });
                  if (hidden) showChart(false);
                }}
              >
                <Icon aria-hidden />
                {label}
              </button>
            ))}
          </div>
        )}
        {!hidden && (
          <div className="chart-tools">
            {view === 'mix' && picker}
            <ChartControls
              weekly={weekly}
              view={view}
              billable={billable}
              earnings={!!codes.length}
              active={active}
              charts={charts}
            />
          </div>
        )}
        <button
          className="chart-disclosure"
          aria-controls="report-graph"
          aria-expanded={!hidden}
          onClick={() => showChart(!hidden)}
        >
          {hidden ? 'Show chart' : 'Hide chart'} <ChevronDown aria-hidden />
        </button>
      </div>
      <div id="report-graph" hidden={hidden}>
        {!hidden &&
          (view === 'trend' ? (
            <section
              className={'trend-overview graph-' + graph + (earnings ? ' earnings-trend' : '')}
              aria-label={earnings ? 'Earnings trend' : 'Hours trend'}
            >
              <div className="trend-panel">
                <div className="spread chart-caption">
                  {compare ? (
                    <HoursKey />
                  ) : (
                    <span className="chart-key">
                      <span>
                        {graph === 'lines' ? (
                          <i className="total-key" />
                        ) : (
                          !series.some((s) => s.visible) && <i className="total-bar" />
                        )}
                        {legend}
                        {picker}
                      </span>
                      {graph === 'bars' && partial && (
                        <span>
                          <i className="other-projects" />
                          Other projects
                        </span>
                      )}
                    </span>
                  )}
                  {weekly ? (
                    <small>{range.formatRange(points[0].date, Math.min(points.at(-1)!.date, now))}</small>
                  ) : (
                    points.at(-1)!.current && (
                      <small>
                        {monthName(now, true)} 1–{new Date(now).getDate()}
                      </small>
                    )
                  )}
                </div>
                <TrendPlot
                  points={points}
                  selected={selected}
                  weekly={weekly}
                  seconds={ui.state.settings.seconds}
                  graph={graph}
                  metric={active}
                  currency={code}
                  series={series}
                  highlight={highlight}
                  select={select}
                  preview={setPreview}
                />
              </div>
              {series.length ? (
                <SeriesLegend
                  series={series}
                  labels={points.map((p) => p.label)}
                  index={index}
                  caption={caption}
                  total={total}
                  count={rows.length}
                  currency={code}
                  graph={graph}
                  open={open}
                  choose={(selection) =>
                    change({
                      visibility: selection.projects
                        ? {
                            ...options.visibility,
                            projects: { ...options.visibility?.projects, ...selection.projects },
                          }
                        : selection,
                    })
                  }
                  highlight={setHighlight}
                />
              ) : (
                <ProjectRanking rows={shown} currency={code} metric={active} caption={caption} open={open} />
              )}
            </section>
          ) : (
            !weekly && (
              <ProjectMix
                rows={props.rows}
                currency={currency}
                metric={active === 'compare' ? 'tracked' : active}
                now={now}
              />
            )
          ))}
      </div>
    </section>
  );
}
