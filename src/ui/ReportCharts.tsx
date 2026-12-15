import { useId, useState } from 'react';
import { ChartNoAxesCombined, ChartPie, Gauge, Check } from 'lucide-react';
import { currencyDigits, hour, monthStart } from '../billing';
import type { BillingReport, ProjectSummary } from '../billing-report';
import { budgetTime, usage } from '../budget';
import { dayStart, type Project } from '../model';
import { minute } from '../duration';
import { money, moneyValue } from './Billing';
import { BudgetChart } from './BudgetChart';
import { earningsLines, ProjectLines, ProjectTraces, trendPath } from './EarningsLines';
import { span, style, Tile } from './shared';

type Trend = BillingReport['trend'];
export type ReportRow = ProjectSummary & { project: Project; extra: number };
export type Metric = 'tracked' | 'billable' | 'earnings';
type View = 'trend' | 'mix' | 'pace';

export function monthName(t: number, short = false) {
  return new Date(t).toLocaleDateString(
    undefined,
    short ? { month: 'short' } : { year: 'numeric', month: 'long' },
  );
}

export function rankProjects(rows: ReportRow[], metric: Metric, currency: string, descending = true) {
  const value = (r: ReportRow) => (metric === 'earnings' ? r.earnings[currency] : r[metric]);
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

export function HourBars({ row, max }: { row: ReportRow; max: number }) {
  return (
    <span className="hour-bars" aria-hidden>
      <Bar value={row.tracked} max={max} />
      <Bar value={row.billable} max={max} />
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

function TrendPlot({
  trend,
  selected,
  currency,
  now,
  select,
  lines,
  highlight,
}: {
  trend: Trend;
  lines: ReturnType<typeof earningsLines>;
  highlight?: number;
  selected: number;
  currency?: string;
  now: number;
  select: (month: number) => void;
}) {
  const id = useId();
  const values = trend.map((t) => (currency ? (t.earnings[currency] ?? 0) : Math.max(t.tracked, t.billable)));
  const max = Math.max(...values);
  const { unit, step, top, pointLabel, axis } = chartScale(max, currency, 3);
  const amounts: (number | undefined)[] = currency ? trend.map((t) => t.earnings[currency]) : [];
  const path = trendPath(amounts, top);
  const visible = lines.filter((line) => line.visible);
  const focused = visible.find((line) => line.project.id === highlight);
  const current = monthStart(now);
  const partial = trend.at(-1)!.month === current;
  return (
    <div className="trend-panel">
      <div className="spread chart-caption">
        {currency ? (
          <span className="chart-key">
            <span>
              <i className={lines.length ? 'total-key' : 'earned-color'} />
              {lines.length ? 'Total earnings' : 'Estimated earnings'} · {currency}
            </span>
          </span>
        ) : (
          <HoursKey />
        )}
        {partial && (
          <small>
            {monthName(now, true)} 1–{new Date(now).getDate()}
          </small>
        )}
      </div>
      <div className="trend" role="group" aria-label="Choose a month">
        <div className="trend-axis" aria-hidden>
          {[3, 2, 1, 0].map((k) => (
            <span key={k}>{axis(k * step)}</span>
          ))}
        </div>
        <div className="trend-plot">
          <svg aria-hidden viewBox="0 0 600 180" preserveAspectRatio="none">
            {[0, 60, 120, 180].map((y) => (
              <line key={y} x1="0" x2="600" y1={y} y2={y} stroke="var(--line)" />
            ))}
            {currency && (
              <>
                <defs>
                  <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
                    <stop stopColor="var(--trend-color)" stopOpacity=".16" />
                    <stop offset="1" stopColor="var(--trend-color)" stopOpacity=".01" />
                  </linearGradient>
                </defs>
                {visible.length ? (
                  <ProjectTraces
                    lines={visible}
                    selected={trend.findIndex((m) => m.month === selected)}
                    top={top}
                    highlight={focused?.project.id}
                  />
                ) : (
                  !amounts.includes(undefined) && <path d={path + ' V180 H50 Z'} fill={'url(#' + id + ')'} />
                )}
                <path
                  d={path}
                  fill="none"
                  stroke="var(--trend-color)"
                  strokeWidth={lines.length ? 3 : 2.5}
                  strokeLinejoin="round"
                  vectorEffect="non-scaling-stroke"
                />
              </>
            )}
          </svg>
          {trend.map(({ month, tracked, billable }, i) => {
            const amount = amounts[i];
            const label = currency
              ? typeof amount === 'number'
                ? money(amount, currency)
                : 'No priced work in ' + currency
              : span(tracked) + ' tracked, ' + span(billable) + ' billable';
            const description =
              monthName(month) +
              (month === current ? ' through day ' + new Date(now).getDate() : '') +
              ' · ' +
              label;
            const low =
              !visible.length &&
              i > 0 &&
              i < values.length - 1 &&
              values[i] < Math.min(values[i - 1], values[i + 1]) &&
              values[i] > top * 0.22;
            // Leave room for a rising segment on either side of the value.
            // With project lines underneath, keep the total label above them.
            const rise = (Math.max(values[i - 1] ?? 0, values[i + 1] ?? 0) - values[i]) / top;
            return (
              <button
                key={month}
                title={description}
                aria-description={description}
                aria-pressed={month === selected}
                disabled={month < 0}
                onClick={() => select(month)}
              >
                <span className="trend-label">{monthName(month, true)}</span>
                {currency && amount === undefined ? (
                  <span className="trend-gap">—</span>
                ) : currency ? (
                  <span className="trend-point" style={{ bottom: (100 * values[i]) / top + '%' }}>
                    <span
                      className={low ? 'below' : ''}
                      style={low ? undefined : { bottom: Math.max(12, 6 + 44 * rise) }}
                    >
                      {pointLabel.format(values[i] / unit)}
                    </span>
                  </span>
                ) : (
                  <span className="trend-bars">
                    <i className="tracked-color" style={{ height: (100 * tracked) / top + '%' }} />
                    <i className="billable-color" style={{ height: (100 * billable) / top + '%' }} />
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function ProjectRanking({
  rows,
  currency,
  month,
  open,
}: {
  rows: ReportRow[];
  currency?: string;
  month: number;
  open: (projectId?: number) => void;
}) {
  const top = rankProjects(rows, currency ? 'earnings' : 'tracked', currency ?? '').slice(0, 5);
  const max = Math.max(
    1,
    ...top.map((row) => (currency ? (row.earnings[currency] ?? 0) : Math.max(row.tracked, row.billable))),
  );
  return (
    <div className="project-ranking">
      <div className="spread chart-caption">
        <h2>{rows.length > 5 ? 'Top 5 projects' : 'By project'}</h2>
        <small>
          {monthName(month, true)} · {currency || 'Tracked / billable'}
        </small>
      </div>
      {top.map((row) => {
        const p = row.project;
        const amount = currency ? row.earnings[currency] : undefined;
        return (
          <button
            key={p.id}
            className="project rank-row"
            style={style(p.color)}
            onClick={() => open(p.id)}
            title={'Show details for ' + p.name}
          >
            <Tile p={p} />
            <span className="cut">{p.name}</span>
            <strong>
              {currency
                ? amount === undefined
                  ? '—'
                  : moneyValue(amount, currency)
                : span(row.tracked) + ' / ' + span(row.billable)}
            </strong>
            {currency ? <Bar value={amount ?? 0} max={max} /> : <HourBars row={row} max={max} />}
          </button>
        );
      })}
      {!rows.length && <p className="chart-empty">No time tracked this month</p>}
      {rows.length > 5 && (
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

export type ChartSelection = { metric?: Metric; currency?: string };

export function ChartControls({
  label,
  combined = false,
  codes,
  currency,
  active,
  change,
}: {
  label: string;
  combined?: boolean;
  codes: string[];
  currency: string;
  active: Metric;
  change: (updates: ChartSelection) => void;
}) {
  const measures: [Metric, string][] = combined
    ? [['tracked', 'Hours']]
    : [
        ['tracked', 'Tracked'],
        ['billable', 'Billable'],
      ];
  if (codes.length) measures.push(['earnings', 'Earnings']);
  if (measures.length < 2) return null;
  return (
    <div className="row chart-controls">
      {active === 'earnings' && (
        <CurrencyPicker
          codes={codes}
          selected={currency}
          label="Chart currency"
          change={(currency) => change({ currency })}
        />
      )}
      <div className="seg" role="group" aria-label={label}>
        {measures.map(([key, name]) => (
          <button
            key={key}
            aria-pressed={active === key}
            className={active === key ? 'picked' : ''}
            onClick={() => change({ metric: key })}
          >
            {name}
          </button>
        ))}
      </div>
    </div>
  );
}

export type ChartOptions = ChartSelection & {
  view?: View;
  hours?: boolean;
  budget?: number;
  lines?: Record<string, number[]>;
};

export function ReportCharts({
  rows,
  projects,
  report,
  trend,
  hidden,
  now,
  options,
  change,
  select,
  open,
}: {
  rows: ReportRow[];
  projects: Map<number, Project>;
  report: BillingReport;
  trend: Trend;
  hidden: boolean;
  now: number;
  options: ChartOptions;
  change: (updates: ChartOptions) => void;
  select: (month: number) => void;
  open: (id?: number) => void;
}) {
  const [highlight, setHighlight] = useState<number>();
  const { budgets, from, totals } = report;
  const view = options.view ?? 'trend';
  const codes = hidden ? [] : [...new Set(trend.flatMap((t) => Object.keys(t.earnings)))].sort();
  const currency =
    options.currency && codes.includes(options.currency)
      ? options.currency
      : (Object.keys(totals.earnings).sort()[0] ?? codes[0]);
  const metric = view === 'trend' ? (options.hours ? 'tracked' : 'earnings') : (options.metric ?? 'tracked');
  const active = metric === 'earnings' && !codes.length ? 'tracked' : metric;
  const earnings = active === 'earnings';
  const lines =
    view === 'trend' && earnings ? earningsLines(trend, projects, currency, options.lines?.[currency]) : [];
  const views = [
    ['trend', '6-month trend', ChartNoAxesCombined],
    ['mix', 'Project mix', ChartPie],
    ['pace', 'Budget pace', Gauge],
  ] as const;
  return (
    <div className="report-charts">
      <div className="chart-navigation">
        <div className="chart-views" role="group" aria-label="Report graph">
          {views.map(([value, label, Icon]) => (
            <button key={value} aria-pressed={view === value} onClick={() => change({ view: value })}>
              <Icon aria-hidden />
              {label}
            </button>
          ))}
        </div>
        {view !== 'pace' && (
          <ChartControls
            label={view === 'trend' ? 'Trend metric' : 'Project share by'}
            combined={view === 'trend'}
            codes={codes}
            currency={currency}
            active={active}
            change={(update) =>
              change(view === 'trend' && update.metric ? { hours: update.metric !== 'earnings' } : update)
            }
          />
        )}
      </div>
      {view === 'trend' ? (
        <section
          className={
            'trend-overview' + (earnings ? ' earnings-trend' : '') + (lines.length ? ' with-lines' : '')
          }
          aria-label={earnings ? 'Earnings trend' : 'Hours trend'}
        >
          <TrendPlot
            trend={trend}
            selected={from}
            currency={earnings ? currency : undefined}
            now={now}
            select={select}
            lines={lines}
            highlight={highlight}
          />
          {lines.length ? (
            <ProjectLines
              lines={lines}
              months={trend.map((t) => monthName(t.month, true))}
              index={trend.findIndex((m) => m.month === from)}
              total={totals.earnings[currency]}
              count={rows.length}
              currency={currency}
              open={open}
              choose={(ids) => change({ lines: { ...options.lines, [currency]: ids } })}
              highlight={setHighlight}
            />
          ) : (
            <ProjectRanking rows={rows} currency={earnings ? currency : undefined} month={from} open={open} />
          )}
        </section>
      ) : view === 'mix' ? (
        <ProjectMix rows={rows} currency={currency} metric={active} now={now} />
      ) : (
        <BudgetChart
          budgets={budgets}
          projects={projects}
          through={dayStart(Math.min(report.at, report.until - 1))}
          selected={options.budget}
          choose={(budget) => change({ budget })}
        />
      )}
    </div>
  );
}
