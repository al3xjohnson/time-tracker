import { useLayoutEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Download } from 'lucide-react';
import { monthStart, dateKey, price, type Money } from '../billing';
import { type BillingReport, type ProjectSummary } from '../billing-report';
import type { Charge } from '../ledger';
import { dayStart, summary } from '../model';
import { api, clock, dateLabel, duration, span, style, Tile, type UI } from './shared';
import { MeterBar, money, moneyList, useReport } from './Billing';

function monthName(t: number, short = false) {
  return new Date(t).toLocaleDateString(
    undefined,
    short ? { month: 'short' } : { year: 'numeric', month: 'long' },
  );
}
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

function Trend({ ui, trend }: { ui: UI; trend: BillingReport['trend'] }) {
  const currencies = [...new Set(trend.flatMap((m) => Object.keys(m.earnings)))].sort();
  if (!currencies.length) return null;
  return (
    <section aria-label="Earnings trend" className="earnings-trend">
      <div className="spread">
        <h2>Monthly earnings</h2>
        <small>Estimated from completed work</small>
      </div>
      {currencies.map((code) => {
        const max = Math.max(1, ...trend.map((t) => t.earnings[code] ?? 0));
        return (
          <div className="trend" key={code} role="group" aria-label={'Monthly estimates in ' + code}>
            {trend.map(({ month, earnings }) => {
              const amount = earnings[code] ?? 0,
                label = earnings[code] === undefined ? '—' : money(amount, code);
              return (
                <button
                  key={month}
                  title={monthName(month) + ' · ' + label}
                  aria-label={monthName(month) + ' · ' + label}
                  aria-pressed={month === monthStart(ui.date)}
                  disabled={month < 0}
                  onClick={() => ui.setDate(month === monthStart(ui.now) ? dayStart(ui.now) : month)}
                >
                  <span className="trend-value">{label}</span>
                  <span className="bar-track">
                    <span style={{ blockSize: (100 * amount) / max + '%' }} />
                  </span>
                  <span>{monthName(month, true)}</span>
                </button>
              );
            })}
          </div>
        );
      })}
    </section>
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
function Review({ row, ui, decide }: { row: Charge; ui: UI; decide: Decide }) {
  const tracked = row.basis === 'tracked';
  const value =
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
        <strong>
          {dateLabel(row.day, true)} · {row.method === 'daily' ? 'Day total' : clock(row.start)}
        </strong>
        <small>
          {span(row.over)} {row.basis} over{value && ' · ' + value} · {statuses[row.status!]}
          {tracked && ' · Charges unchanged'}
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
function ProjectLine({
  ui,
  item,
  extra,
  decide,
}: {
  ui: UI;
  item: ProjectSummary;
  extra: number;
  decide: Decide;
}) {
  const p = ui.state.projects.find((p) => p.id === item.projectId)!;
  const hidden = ui.state.billing?.hideAmounts;
  const rates = item.rates.map((r) =>
    r.rate === null ? 'Rate not set' : money(r.rate, r.currency, true) + '/hr',
  );
  const pending = item.overages.filter((r) => r.status === 'pending').length;
  return (
    <section className="project billing-project" style={style(p.color)} aria-label={p.name}>
      <div className="billing-line">
        <Tile p={p} />
        <div className="stack">
          <strong>{p.name}</strong>
          <small>
            {item.rates.length
              ? hidden
                ? 'Billable'
                : rates.join(' · ')
              : item.running
                ? 'Running'
                : item.continued
                  ? 'Billed on start date'
                  : 'Nonbillable'}
            {!item.meter && ' · No active budget'}
            {ui.period !== 'month' && ' · ' + item.count + (item.count === 1 ? ' entry' : ' entries')}
            {p.archived && ' · Archived'}
          </small>
        </div>
        <div className="stack">
          <small>Tracked</small>
          <span>
            {ui.period === 'month'
              ? span(item.tracked + extra)
              : duration(item.tracked + extra, ui.state.settings.seconds)}
          </span>
        </div>
        <div className="stack">
          <small>Billable</small>
          <span>{span(item.billable)}</span>
        </div>
        {!hidden && (
          <div className="stack">
            <small>Estimated</small>
            <strong>
              <Amounts totals={item.earnings} />
            </strong>
          </div>
        )}
      </div>
      {(item.eligible !== item.billable || item.capped > 0) && (
        <p>
          {span(item.eligible)} eligible
          {item.pending > 0 && ' · ' + span(item.pending) + ' pending review'}
          {item.capped > 0 && ' · ' + span(item.capped) + ' beyond cap'}
          {item.excluded > 0 && ' · ' + span(item.excluded) + ' excluded'}
        </p>
      )}
      {item.meter && <MeterBar meter={item.meter} name={p.name} now={ui.now} />}
      {item.overages.length > 0 && (
        <details className="review" open={pending > 0}>
          <summary id={'overages-' + p.id}>
            {pending ? 'Review overages · ' + pending + ' pending' : 'Overages · ' + item.overages.length}
          </summary>
          {item.overages.map((row, i) => (
            <Review ui={ui} key={row.reviewKey ?? i} row={row} decide={decide} />
          ))}
        </details>
      )}
      {ui.period !== 'day' && (
        <details className="day-totals">
          <summary>Daily breakdown</summary>
          {item.days.map((d) => (
            <div key={d.day} className="spread">
              <button
                className="tlink"
                onClick={() => {
                  ui.setDate(d.day);
                  ui.setPeriod('day');
                }}
              >
                {dateLabel(d.day, true)}
              </button>
              <small>
                {span(d.tracked + (d.day === dayStart(ui.now) ? extra : 0))} tracked · {span(d.billable)}{' '}
                billable
              </small>
            </div>
          ))}
        </details>
      )}
    </section>
  );
}

function Export({ ui }: { ui: UI }) {
  const [status, setStatus] = useState('');
  const busy = status === 'Saving…';
  const hidden = !!ui.state.billing?.hideAmounts;
  async function save() {
    setStatus('Saving…');
    try {
      const result = await api.billingCsv({ day: ui.date, period: ui.period }, ui.state.revision);
      setStatus(result.error ?? (result.canceled ? '' : hidden ? 'Hours CSV saved' : 'Billing CSV saved'));
    } catch {
      setStatus('Could not save billing CSV. Try again.');
    }
  }
  return (
    <div className="report-export">
      <small role="status">{status}</small>
      <button className="outline" disabled={busy} onClick={save}>
        <Download />
        {hidden ? 'Export hours CSV' : 'Export billing CSV'}
      </button>
    </div>
  );
}

export function BillingReportView({ ui }: { ui: UI }) {
  const { report, failed, retry } = useReport(ui, ui.period);
  const container = useRef<HTMLDivElement>(null);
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
    if (ui.state.revision === review.revision && document.activeElement === document.body)
      document.getElementById('overages-' + review.projectId)?.focus();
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
  const financial = ui.state.billing?.policies.some((x) => x.terms.billable);
  const monthly = ui.period === 'month';
  const running = t.running + extra.total;
  return (
    <div className="billing-report" ref={container}>
      <div className={(monthly ? 'reporthead ' : '') + 'billing-totals'}>
        {monthly && (
          <div>
            <small>Tracked hours</small>
            <strong>{span(t.tracked + extra.total)}</strong>
          </div>
        )}
        <div>
          <small>Billable hours</small>
          <strong>{span(t.billable)}</strong>
        </div>
        {!hidden && financial && (
          <div>
            <small>Estimated earnings</small>
            <strong>
              <Amounts totals={t.earnings} />
            </strong>
          </div>
        )}
        {!hidden && financial && projection && (
          <div>
            <small>Projected month-end</small>
            <strong>
              {Object.keys(projection).length ? <Amounts totals={projection} /> : 'Unavailable'}
            </strong>
          </div>
        )}
      </div>
      <div className="billing-notes">
        {monthly && (
          <p>{span(elapsed + extra.elapsed)} elapsed · Overlapping time counts once in elapsed time.</p>
        )}
        {running > 0 && <p>{span(running)} still running. Billable hours update when timers stop.</p>}
        {financial && !hidden && (
          <p>
            Estimates include eligible completed work.
            {projection &&
              Object.keys(projection).length > 0 &&
              ' The projection uses average daily billable hours through today, scheduled rates and budget limits.'}
            {projection &&
              !Object.keys(projection).length &&
              ' Add a rate and finish a billable entry to see a projection.'}
          </p>
        )}
        {hidden && <p>Financial amounts are hidden. The CSV includes hours only.</p>}
        {!financial && (
          <p>To estimate earnings, open a project and enable billing under Billing &amp; budgets.</p>
        )}
        {!hidden && t.unpriced > 0 && <p>{span(t.unpriced)} has no rate and is excluded from earnings.</p>}
        {!hidden && report.missingFutureRate && (
          <p>Some upcoming work has no scheduled rate and is excluded from the projection.</p>
        )}
        {(t.eligible !== t.billable || t.capped > 0) && (
          <p>
            <strong>{span(t.eligible)} eligible</strong>
            {t.capped > 0 && ' · ' + span(t.capped) + ' beyond cap'}
            {t.excluded > 0 && ' · ' + span(t.excluded) + ' excluded'}
          </p>
        )}
        {t.pending > 0 && (
          <p className="review-note">
            {span(t.pending)} pending review
            {!hidden && Object.keys(t.held).length > 0 && ' · ' + moneyList(t.held)} · Excluded from estimates
          </p>
        )}
        {t.flagged > 0 && (
          <p className="review-note">{span(t.flagged)} tracked over budget · Charges unchanged</p>
        )}
      </div>
      <div className="spread report-actions">
        <h2>Projects</h2>
        <Export ui={ui} />
      </div>
      {projects.map((item) => (
        <ProjectLine
          key={item.projectId}
          item={item}
          ui={ui}
          extra={extra.totals.get(item.projectId) ?? 0}
          decide={decide}
        />
      ))}
      {!projects.length && <div className="blank">No time tracked in this period</div>}
      {!hidden && <Trend trend={trend} ui={ui} />}
    </div>
  );
}
