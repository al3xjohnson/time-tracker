import type { CSSProperties } from 'react';
import type { BillingReport } from '../billing-report';
import { budgetTime } from '../budget';
import { minute } from '../duration';
import { addDays, dayStart, summary } from '../model';
import { dateLabel, duration, type UI } from './shared';
import { money, moneyValue } from './Billing';
import { ChartControls, chartScale, metrics, type ChartSelection } from './ReportCharts';

// With no billing policies, Reports already has the entire selected week
// locally. Use the same clipped durations as the Day view.
export function trackedWeek({ state, now }: UI, from: number): BillingReport['week'] {
  return Array.from({ length: 7 }, (_, i) => {
    const day = addDays(from, i);
    const tracked = summary(state.entries, day, addDays(day, 1), now).total;
    return { day, tracked, billable: 0, earnings: {} };
  });
}

export function WeekChart({
  ui,
  days,
  open,
  options,
  change,
}: {
  ui: UI;
  days: BillingReport['week'];
  open: (day: number) => void;
  options?: ChartSelection;
  change?: (options: ChartSelection) => void;
}) {
  const today = dayStart(ui.now);
  const billing = ui.state.billing;
  const billable = billing?.policies.some((p) => p.terms.billable);
  const codes =
    billable && !billing?.hideAmounts
      ? [...new Set(days.flatMap((d) => Object.keys(d.earnings)))].sort()
      : [];
  const requested = options?.metric ?? 'tracked';
  const metric = !billable || (requested === 'earnings' && !codes.length) ? 'tracked' : requested;
  const selected = options?.currency && codes.includes(options.currency) ? options.currency : codes[0];
  const currency = metric === 'earnings' ? selected : undefined;
  const values = days.map((d) => (metric === 'earnings' ? d.earnings[selected] : d[metric]));
  const max = Math.max(0, ...values.map((v) => v ?? 0));
  const { unit, top, pointLabel, axis, step } = chartScale(max, currency, 4);
  const weekday = new Intl.DateTimeFormat(undefined, { weekday: 'short' });
  const caption = currency ? 'Estimated · ' + currency : metrics[metric];

  return (
    <section className={'report-charts week-chart week-' + metric} aria-label="Compare days">
      <div className="week-heading">
        <h2>By day</h2>
        <span className="chart-key">
          <span>
            <i />
            {caption}
          </span>
        </span>
        {billable && change && (
          <ChartControls
            label="Weekly metric"
            codes={codes}
            currency={selected}
            active={metric}
            change={change}
          />
        )}
      </div>
      <div className="trend week-plot" role="group" aria-label="Open a day report">
        <div className="trend-axis" aria-hidden>
          {[4, 3, 2, 1, 0].map((i) => (
            <span key={i}>{axis(i * step)}</span>
          ))}
        </div>
        <div className="trend-plot">
          {days.map(({ day, tracked }, index) => {
            const unavailable = day > today || day < 0;
            const value = values[index];
            const size = value ? `max(2px, ${(100 * value) / top}%)` : '0%';
            const empty = value === undefined || (!value && !tracked);
            const detail =
              value === undefined
                ? 'No priced work in ' + currency
                : currency
                  ? money(value, currency) + ' estimated'
                  : (metric === 'tracked' ? duration(value, ui.state.settings.seconds) : budgetTime(value)) +
                    ' ' +
                    metric;
            const text = empty
              ? '—'
              : currency
                ? moneyValue(value, currency).replace(currency, '').trim()
                : budgetTime(value);
            const short = empty
              ? text
              : currency && text.length > 7
                ? pointLabel.format(value / unit)
                : !currency && value >= minute && text.length > 7
                  ? duration(value, false)
                  : text;
            const hint = dateLabel(day, true) + (unavailable ? '' : ' · ' + detail);
            return (
              <button
                key={day}
                title={hint}
                disabled={unavailable}
                aria-current={day === today ? 'date' : undefined}
                aria-description={hint + (unavailable ? '' : ' · Open day report')}
                style={{ '--size': size } as CSSProperties}
                onClick={() => open(day)}
              >
                <span className="trend-label">
                  {weekday.format(day)} {new Date(day).getDate()}
                </span>
                {!unavailable && (
                  <>
                    <i className="week-bar" />
                    <span className="week-value">
                      <span>{text.length > 9 ? short : text}</span>
                      <span>{short}</span>
                    </span>
                  </>
                )}
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
}
