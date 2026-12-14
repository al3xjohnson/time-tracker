import { useState, useEffect, useMemo } from 'react';
import { TriangleAlert } from 'lucide-react';
import { dateKey, currencyDigits, policyAt, rounded, price, type Money, type Period } from '../billing';
import type { BillingReport } from '../billing-report';
import { usage, budgetTime, type BudgetUpdate, type LiveMeter } from '../budget';
import { billableHoursMs, type Charge, type Meter } from '../ledger';
import { dayStart, type Project, type State } from '../model';
import { minute, type TimeRange } from '../duration';
import { api, compact, live, span, style, type UI } from './shared';

export function money(amount: number, currency: string, rate = false) {
  const formatted = new Intl.NumberFormat(undefined, {
    style: 'currency',
    currency,
    currencyDisplay: 'narrowSymbol',
    ...(rate && { maximumFractionDigits: 4 }),
  }).format(rate ? amount : amount / 10 ** currencyDigits(currency));
  return formatted + ' ' + currency;
}
export function moneyList(amounts: Money) {
  return (
    Object.entries(amounts)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([code, n]) => money(n, code))
      .join(' · ') || '—'
  );
}
export function useReport(ui: UI, period: Period, enabled = true) {
  const {
    date: day,
    state: { revision },
    now,
  } = ui;
  const [attempt, retry] = useState(0);
  const today = dayStart(now);
  const request = useMemo(() => ({ day, period }), [day, period, revision, today, attempt, enabled]);
  const [reply, setReply] = useState<{ request: typeof request; report?: BillingReport }>();
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    void api.billingReport(request, revision).then(
      (report) => {
        if (active) setReply({ request, report });
      },
      () => {
        if (active) setReply({ request });
      },
    );
    return () => {
      active = false;
    };
  }, [request]);
  const current = enabled && reply?.request === request;
  return {
    report: current ? reply.report : undefined,
    failed: current && !reply.report,
    retry: () => retry((n) => n + 1),
  };
}

export function useBudgets(state: State, now: number, notify: (message: string) => void) {
  const [value, setValue] = useState<BudgetUpdate>();
  const enabled = state.billing?.policies.some((p) => !!p.terms.budget);
  useEffect(() => {
    if (!enabled) return;
    let received = false,
      active = true;
    const receive = (update: BudgetUpdate) => {
      received = true;
      setValue(update);
    };
    const off = api.onBudgets(receive);
    void api
      .budgets()
      .then((v) => {
        if (active && !received && v) receive(v);
      })
      .catch(() => {});
    return () => {
      active = false;
      off();
    };
  }, [enabled]);
  const current =
    enabled && value?.revision === state.revision && value.day === dayStart(now) ? value : undefined;
  useEffect(() => {
    if (!compact && current?.alerts.length)
      notify(
        current.alerts
          .map(
            (a) => (state.projects.find((p) => p.id === a.projectId)?.name ?? 'Project') + ' · ' + a.message,
          )
          .join(' / '),
      );
  }, [current]);
  return current;
}

export function periodName(m: Meter) {
  switch (m.budget.period) {
    case 'lifetime':
      return 'Lifetime';
    case 'week':
    case 'custom':
      return dateKey(m.from) + ' – ' + dateKey(m.until - 1);
    case 'quarter':
      return 'Q' + (Math.floor(new Date(m.from).getMonth() / 3) + 1) + ' ' + new Date(m.from).getFullYear();
    case 'month':
      return new Date(m.from).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  }
}
export function MeterBar({ meter, now, name }: { meter: LiveMeter; now: number; name: string }) {
  const { limit, used, remaining, percent, attention } = usage(meter, now);
  const label =
    remaining < 0
      ? budgetTime(-remaining) + ' over'
      : remaining === 0
        ? 'Limit reached'
        : budgetTime(remaining) + ' left';
  return (
    <div className={'meter' + (remaining < 0 ? ' over' : attention ? ' near' : '')}>
      <div className="spread">
        <small>
          {meter.startPeriod && 'Billed on start date · '}
          {periodName(meter)} · {meter.budget.basis} · {budgetTime(used)} of {budgetTime(limit)}
          {meter.active?.rounding && ' if stopped now'}
        </small>
        <strong>
          {label} · {percent}%
        </strong>
      </div>
      <progress
        aria-label={name + ' ' + meter.budget.basis + ' hours used'}
        value={Math.min(used, limit)}
        max={limit}
      />
    </div>
  );
}
export function ProjectBudget({ p, ui }: { p: Project; ui: UI }) {
  const meters = ui.budgets?.meters.filter((x) => x.projectId === p.id) ?? [];
  const m =
    meters.find((x) => x.active && usage(x, ui.now).attention) ?? meters.find((x) => x.active) ?? meters[0];
  const [dismissed, dismiss] = useState('');
  const { billable, rate, currency, rounding } = policyAt(ui.state.billing, p.id, dateKey(ui.now));
  const details = ui.page === 'projects' && billable;
  if (!m && !details) return null;
  const progress = m && usage(m, ui.now);
  const active = m?.active;
  const id = [m?.from, active?.id, progress?.warning, progress?.remaining && progress.remaining < 0].join(
    ':',
  );
  const warn =
    ui.page === 'timers' &&
    active &&
    progress &&
    (progress.warning || progress.remaining <= 0) &&
    dismissed !== id &&
    active.id === live(ui.state, p)?.id;
  return (
    <div className="project project-budget" style={style(p.color)}>
      {details && (
        <small>
          {ui.state.billing?.hideAmounts
            ? 'Rate hidden'
            : rate === null
              ? 'Rate not set'
              : money(rate, currency, true) + '/hour'}
          {' · '}
          {rounding.mode === 'off'
            ? 'Exact time'
            : (rounding.mode === 'nearest'
                ? 'Nearest '
                : rounding.mode === 'up'
                  ? 'Round up to '
                  : 'Round down to ') +
              rounding.increment +
              ' min per ' +
              rounding.scope}
          {!m && ' · No active budget'}
        </small>
      )}
      {meters.map((meter) => (
        <MeterBar key={meter.from} meter={meter} now={ui.now} name={p.name} />
      ))}
      {warn && (
        <div className="budget-warning">
          <TriangleAlert />
          <span>
            {progress.warning && progress.remaining > 0
              ? 'The next ' + budgetTime(progress.next) + ' billing increment will put you over budget.'
              : progress.remaining < 0
                ? m.budget.basis === 'billable'
                  ? 'Stopping now would put you ' + budgetTime(-progress.remaining) + ' over budget.'
                  : 'You’re ' + budgetTime(-progress.remaining) + ' over budget.'
                : 'You’ve reached the budget.'}
          </span>
          <div className="row">
            <button className="ghost" onClick={() => dismiss(id)}>
              Keep running
            </button>
            <button
              className="outline"
              onClick={() => {
                if (live(ui.state, p)?.id === active.id) void ui.act({ kind: 'stop', id: p.id });
              }}
            >
              Stop timer
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
export function MiniWarning({ ui, p }: { ui: UI; p: Project }) {
  const meter = ui.budgets?.meters.find((m) => m.projectId === p.id && usage(m, ui.now).attention);
  if (!meter) return null;
  return (
    <span
      className="mini-warning"
      role="img"
      aria-label={p.name + ' budget warning'}
      title={periodName(meter) + ' · ' + meter.budget.basis + ' budget warning'}
    >
      <TriangleAlert />
    </span>
  );
}

export function entryLabel(row: Charge, hidden: boolean) {
  if (row.method === 'continued') return 'Billed on start date';
  const value = row.amount === null ? 'Rate not set' : money(row.amount, row.currency);
  return (
    span(billableHoursMs(row)) +
    ' billable' +
    (row.method === 'override' ? ' (manual)' : '') +
    (hidden ? '' : ' · ' + value) +
    (row.status === 'pending' ? ' · Review' : row.status === 'capped' ? ' · Capped' : '')
  );
}

// Null means calculate automatically. An explicit zero is a real override.
export function BillableField({
  ui,
  project,
  range,
  draft,
  setDraft,
}: {
  ui: UI;
  project: number;
  range?: TimeRange;
  draft: string | null;
  setDraft: (value: string | null) => void;
}) {
  const { billable, rate, currency, rounding, budget } = policyAt(
    ui.state.billing,
    project,
    dateKey(range?.start ?? ui.now),
  );
  const manual = draft !== null;
  if (!billable && !manual) return null;
  const daily = rounding.mode !== 'off' && rounding.scope === 'day';
  const amount = range && (manual ? Number(draft) * minute : rounded(range.end - range.start, rounding));
  const invalid = manual && (!/^\d+$/.test(draft) || Number(draft) > 60_000_000);
  const overnight = range && dayStart(range.start) !== dayStart(range.end - 1);
  const show =
    billable &&
    !invalid &&
    (manual || (!daily && (!overnight || rounding.scope === 'entry'))) &&
    amount !== undefined &&
    Number.isSafeInteger(amount) &&
    amount >= 0 &&
    amount <= 60_000_000 * minute;
  return (
    <div className="entry-billing stack">
      <div className="spread">
        <strong>Billable time</strong>
        {manual ? (
          <button type="button" className="tlink" onClick={() => setDraft(null)}>
            Reset to automatic
          </button>
        ) : (
          !daily && (
            <button
              type="button"
              className="tlink"
              onClick={() => setDraft(String(Math.ceil((amount ?? 0) / minute)))}
            >
              Override
            </button>
          )
        )}
      </div>
      {manual && (
        <label>
          Billable minutes
          <input
            type="text"
            inputMode="numeric"
            required
            pattern="[0-9]+"
            maxLength={8}
            value={draft}
            aria-invalid={invalid}
            onChange={(ev) => setDraft(ev.target.value)}
          />
          {invalid && <small className="error">Enter 0 to 60,000,000 whole minutes.</small>}
        </label>
      )}
      {show && (
        <small aria-live="polite">
          {span(amount)} billable
          {!ui.state.billing?.hideAmounts &&
            rate !== null &&
            ' · ' + money(price(amount, rate, currency), currency)}
          {budget?.basis === 'billable' && budget.overage !== 'warn' && ' before budget adjustments'}
        </small>
      )}
      <small>
        {!billable
          ? 'This override is inactive while billing is off.'
          : manual
            ? 'Manual minutes are billed separately. Tracked time stays unchanged.'
            : daily
              ? 'Rounding applies to the project day. See Reports for the total.'
              : rounding.scope === 'entry'
                ? 'Billed once on the start date.'
                : 'Billable time follows tracked time.'}
      </small>
    </div>
  );
}
