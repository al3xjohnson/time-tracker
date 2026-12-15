import { useId } from 'react';
import { Check } from 'lucide-react';
import { hour } from '../billing';
import { minute } from '../duration';
import type { BudgetPace } from '../billing-report';
import { budgetTime, thresholdTime, usage } from '../budget';
import { addDays, dayStart, type Project } from '../model';
import { cadence, periodName } from './Billing';
import { style, Tile } from './shared';

const shortDate = (day: number, year = false) =>
  new Date(day).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: year ? 'numeric' : undefined,
  });
// Calendar columns have equal width, including 23- and 25-hour local days.
function ordinal(t: number) {
  const d = new Date(t);
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000;
}

function PacePlot({ meter, through }: { meter: BudgetPace; through: number }) {
  const id = useId();
  const { budget, days, used } = meter;
  const { limit } = usage(meter, through);
  const lifetime = budget.period === 'lifetime';
  const first = lifetime ? (days[0]?.day ?? through) : meter.from;
  const last = lifetime ? through : dayStart(meter.until - 1);
  const count = ordinal(last) - ordinal(first) + 1;
  const x = (day: number) => (100 * (ordinal(day) - ordinal(first) + 0.5)) / count;
  const top = Math.max(used, limit) * 1.2;
  const y = (value: number) => 100 - (value / top) * 100;
  const end = through === last ? 100 : x(through);
  const line = 'M0 100 ' + days.map(({ day, used }) => 'H' + x(day) + 'V' + y(used)).join(' ') + ' H' + end;
  const thresholds = budget.thresholds.toSorted((a, b) => a - b);
  const ticks = Math.min(count, count > 365 ? 3 : count === 7 ? 7 : 5);
  const unit = top >= 3 * hour ? hour : minute;
  const target = Math.max(1, top / unit / 4);
  const magnitude = 10 ** Math.floor(Math.log10(target));
  const step =
    magnitude *
    [1, 2, 5, 10].reduce((best, n) =>
      Math.abs(n - target / magnitude) < Math.abs(best - target / magnitude) ? n : best,
    );
  const levels = Array.from({ length: Math.ceil(top / (step * unit)) }, (_, i) => i * step);
  const compact = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 });
  const showYear = new Date(first).getFullYear() !== new Date(last).getFullYear();
  const limitY = y(limit);
  const basis =
    budget.basis === 'tracked'
      ? 'Tracked hours'
      : budget.overage === 'cap'
        ? 'Billable hours before cap'
        : 'Billable hours';
  const caption =
    basis +
    ' · ' +
    (budget.period === 'week' || budget.period === 'custom'
      ? shortDate(first, showYear) + ' – ' + shortDate(last, showYear)
      : periodName(meter)) +
    (through < last || lifetime ? ' · through ' + shortDate(through, showYear) : '');
  return (
    <>
      <small className="pace-caption">{caption}</small>
      <div
        className="pace-plot"
        role="img"
        aria-label={
          caption + '. ' + budgetTime(used) + ' used of ' + budgetTime(limit) + ' from completed work.'
        }
      >
        {levels.map((v) => (
          <span key={v} className="pace-level" style={{ top: y(v * unit) + '%' }}>
            {compact.format(v)}
            {unit === hour ? 'h' : 'm'}
          </span>
        ))}
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
          <defs>
            <linearGradient id={id} gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="0" y2="100">
              <stop offset={limitY + '%'} stopColor="var(--bad)" />
              <stop offset={limitY + '%'} stopColor="var(--tone)" />
            </linearGradient>
          </defs>
          {levels.map((v) => (
            <line
              key={v}
              x1="0"
              x2="100"
              y1={y(v * unit)}
              y2={y(v * unit)}
              vectorEffect="non-scaling-stroke"
              stroke="var(--line)"
            />
          ))}
          <path d={line + ' V100 Z'} fill={'url(#' + id + ')'} opacity=".13" />
          <path
            d={line}
            fill="none"
            stroke={'url(#' + id + ')'}
            strokeWidth="2.5"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        <span className="pace-limit" style={{ top: limitY + '%' }}>
          <span>{budgetTime(limit)} limit</span>
        </span>
        <i className={used > limit ? 'beyond' : ''} style={{ left: end + '%', top: y(used) + '%' }} />
        <div className="pace-dates">
          {Array.from({ length: ticks }, (_, i) => {
            const day = addDays(first, Math.round((i * (count - 1)) / Math.max(1, ticks - 1)));
            return (
              <span key={i} style={{ left: x(day) + '%' }}>
                {shortDate(day, showYear && (i === 0 || i === ticks - 1))}
              </span>
            );
          })}
        </div>
      </div>
      {thresholds.length ? (
        <div className="pace-crossings" role="group" aria-label="Thresholds at this budget limit">
          {thresholds.map((t) => {
            const hit = days.find((d) => d.used * 100 >= limit * t);
            const value = thresholdTime((limit * t) / 100);
            return (
              <div key={t} title={t + '% of ' + budgetTime(limit) + ' · ' + value}>
                <strong>
                  {hit && <Check aria-hidden />}
                  {t}%
                </strong>
                <small>{hit ? 'Reached ' + shortDate(hit.day, showYear) : 'At ' + value}</small>
              </div>
            );
          })}
        </div>
      ) : (
        <small className="pace-note">Alerts only when usage goes over budget.</small>
      )}
    </>
  );
}

export function BudgetChart({
  budgets,
  projects,
  through,
  selected,
  choose,
}: {
  budgets: BudgetPace[];
  projects: Map<number, Project>;
  through: number;
  selected?: number;
  choose: (id: number) => void;
}) {
  const current = budgets.find((b) => b.projectId === selected) ?? budgets[0];
  if (!current)
    return (
      <p className="chart-empty">
        No active budgets for this period. Set an hour budget in Projects to see usage here.
      </p>
    );
  const p = projects.get(current.projectId)!;
  const { used, limit } = usage(current, through);
  return (
    <div className="budget-pace">
      <div className="pace-list" role="group" aria-label="Inspect a project budget">
        <div className="spread chart-caption">
          <h2>Hour budgets</h2>
          <small>Completed work</small>
        </div>
        {budgets.map((m) => {
          const project = projects.get(m.projectId)!;
          const { percent, limit, remaining } = usage(m, through);
          return (
            <button
              key={project.id}
              className="project pace-row"
              style={style(project.color)}
              aria-pressed={current.projectId === project.id}
              onClick={() => choose(project.id)}
              title={project.name}
            >
              <Tile p={project} />
              <span className="spread">
                <strong className="cut">{project.name}</strong>
                {current.projectId === project.id && <Check aria-hidden />}
              </span>
              <small className="spread">
                {cadence[m.budget.period]} · {budgetTime(limit)}
                <b className={remaining < 0 ? 'beyond' : ''}>{percent.toLocaleString()}%</b>
              </small>
              <span aria-hidden className="report-bar">
                <i style={{ width: Math.min(percent, 100) + '%' }} />
              </span>
            </button>
          );
        })}
      </div>
      <div className="project pace-detail" style={style(p.color)} aria-live="polite">
        <div className="spread chart-caption">
          <select
            className="pace-picker"
            aria-label="Project budget"
            value={current.projectId}
            onChange={(e) => choose(Number(e.target.value))}
          >
            {budgets.map((m) => (
              <option key={m.projectId} value={m.projectId}>
                {projects.get(m.projectId)!.name} · {usage(m, through).percent.toLocaleString()}%
              </option>
            ))}
          </select>
          <h2>{p.name}</h2>
          <small>Completed work</small>
          <strong className={used > limit ? 'beyond' : ''}>
            {budgetTime(used)} of {budgetTime(limit)}
          </strong>
        </div>
        <PacePlot meter={current} through={through} />
      </div>
    </div>
  );
}
