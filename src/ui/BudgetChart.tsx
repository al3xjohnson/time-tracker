import { useId } from 'react';
import { Bell, Check } from 'lucide-react';
import { hour } from '../billing';
import { minute } from '../duration';
import type { BudgetPace } from '../billing-report';
import { budgetTime, thresholdTime, usage } from '../budget';
import { addDays, dayStart } from '../model';
import { cadence, periodName } from './Billing';
import { dateFormatter } from './shared';

const date = dateFormatter({ month: 'short', day: 'numeric' });
const withYear = dateFormatter({ month: 'short', day: 'numeric', year: 'numeric' });
const shortDate = (day: number, year = false) => (year ? withYear : date)(day);
// Calendar columns have equal width, including 23- and 25-hour local days.
function ordinal(t: number) {
  const d = new Date(t);
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000;
}

export function BudgetChart({
  meter,
  through,
  current,
}: {
  meter: BudgetPace;
  through: number;
  current: boolean;
}) {
  const id = useId();
  const { budget, days, used } = meter;
  const { limit, percent } = usage(meter, through);
  const lifetime = budget.period === 'lifetime';
  const first = lifetime ? (days[0]?.day ?? through) : meter.from;
  const last = lifetime ? through : dayStart(meter.until - 1);
  const count = ordinal(last) - ordinal(first) + 1;
  const x = (day: number) => (count === 1 ? 50 : (100 * (ordinal(day) - ordinal(first))) / (count - 1));
  const top = Math.max(used, limit) * 1.14;
  const y = (value: number) => 100 - (value / top) * 100;
  const end = x(through);
  const line = 'M0 100 ' + days.map(({ day, used }) => 'H' + x(day) + 'V' + y(used)).join(' ') + ' H' + end;
  const thresholds = budget.thresholds.toSorted((a, b) => a - b);
  const next = thresholds.find((t) => used * 100 < limit * t);
  const ticks = Math.min(count, count > 365 ? 3 : count === 7 ? 7 : 5);
  // Use calendar weeks for month labels so the same dates line up every month.
  const tickDay = (i: number) =>
    budget.period === 'month' && i < ticks - 1
      ? addDays(first, i * 7)
      : addDays(first, Math.round((i * (count - 1)) / Math.max(1, ticks - 1)));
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
    budget.basis === 'billable' && budget.overage === 'cap' ? 'billable before cap' : budget.basis;
  const dates = new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    year: showYear ? 'numeric' : undefined,
  });
  const range = lifetime || budget.period === 'quarter' ? periodName(meter) : dates.formatRange(first, last);
  const caption = range + (through < last || lifetime ? ' · through ' + shortDate(through, showYear) : '');
  const total = budgetTime(used) + ' of ' + budgetTime(limit);
  const title = budget.period === 'custom' ? 'Custom budget' : cadence[budget.period] + ' budget';
  return (
    <div className="pace-detail">
      <div className="spread pace-heading">
        <div className="row">
          <h3>{title}</h3>
          <small className="pace-caption">
            {lifetime ? 'Through ' + shortDate(through, showYear) : caption}
          </small>
        </div>
        <div className="row pace-total">
          <strong>{total}</strong>
          <small>{basis}</small>
          <b className={used > limit ? 'beyond' : ''}>{percent.toLocaleString()}%</b>
        </div>
      </div>
      <div className="pace-body">
        <div
          className="pace-plot"
          role="img"
          aria-label={caption + '. ' + total + ' ' + basis + ' hours from completed work.'}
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
          {through < last && used > 0 && (
            <span className="pace-through" style={{ left: end + '%', top: y(used) + '%' }} />
          )}
          <i className={used > limit ? 'beyond' : ''} style={{ left: end + '%', top: y(used) + '%' }} />
          <div className={'pace-dates' + (showYear ? ' with-year' : '')}>
            {Array.from({ length: ticks }, (_, i) => {
              const day = tickDay(i);
              return (
                <span key={i} className={day === through ? 'as-of' : ''} style={{ left: x(day) + '%' }}>
                  {shortDate(day, count > 365 && (i === 0 || i === ticks - 1))}
                </span>
              );
            })}
          </div>
        </div>
        <div className="pace-crossings" role="group" aria-label="Thresholds at this budget limit">
          <h4>
            <Bell aria-hidden /> Alert thresholds
          </h4>
          {thresholds.length ? (
            thresholds.map((t) => {
              const hit = days.find((d) => d.used * 100 >= limit * t);
              const threshold = (limit * t) / 100;
              const upcoming = current && next === t;
              return (
                <div key={t} className={hit ? 'reached' : upcoming ? 'upcoming' : ''}>
                  <span className="pace-point" aria-hidden>
                    {hit && <Check />}
                  </span>
                  <strong>{t}%</strong>
                  <span>{thresholdTime(threshold)}</span>
                  <span>
                    {hit
                      ? 'Reached ' + shortDate(hit.day, showYear)
                      : upcoming
                        ? thresholdTime(Math.ceil((threshold - used) / 1000) * 1000) + ' to go'
                        : 'Not reached'}
                  </span>
                </div>
              );
            })
          ) : (
            <small className="pace-note">Alerts only when usage goes over budget.</small>
          )}
        </div>
      </div>
    </div>
  );
}
