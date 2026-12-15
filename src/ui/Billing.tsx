import { useState, useEffect, useMemo } from 'react';
import { TriangleAlert } from 'lucide-react';
import { dateKey, currencyDigits, policyAt, rounded, price, type Money, type Period } from '../billing';
import type { BillingReport } from '../billing-report';
import { usage, budgetTime, type BudgetUpdate, type LiveMeter } from '../budget';
import { billableHoursMs, type Charge, type Meter } from '../ledger';
import { dayStart, type Project, type State } from '../model';
import { minute, type TimeRange } from '../duration';
import { api, compact, live, span, type UI } from './shared';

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

export function useBudgets(state: State, now: number, notify: (message: string) => void, page: UI['page']) {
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
    if (compact || !current?.alerts.length) return;
    // Timers already shows the live warning with a choice to stop or continue.
    const alerts = current.alerts.filter(
      ({ projectId }) =>
        page !== 'timers' ||
        !current.meters.some((m) => {
          if (m.projectId !== projectId || !m.active) return false;
          const progress = usage(m, now);
          return progress.warning || progress.remaining <= 0;
        }),
    );
    if (!alerts.length) return;
    const projects = new Set(alerts.map((a) => a.projectId));
    if (projects.size > 1) {
      notify('Budget alerts for ' + projects.size + ' projects. See Projects for details.');
    } else {
      const alert = alerts[alerts.length - 1];
      const name = state.projects.find((p) => p.id === alert.projectId)?.name ?? 'Project';
      notify(name + ' · ' + alert.message);
    }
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
const cadence = {
  week: 'Weekly',
  month: 'Monthly',
  quarter: 'Quarterly',
  lifetime: 'Lifetime',
  custom: 'Date range',
};

export function MeterBar({
  meter,
  now,
  name,
  detail = false,
}: {
  meter: LiveMeter;
  now: number;
  name: string;
  detail?: boolean;
}) {
  const { limit, used, remaining, percent, attention } = usage(meter, now);
  const label =
    remaining < 0
      ? budgetTime(-remaining) + ' over'
      : remaining === 0
        ? 'Limit reached'
        : budgetTime(remaining) + ' left';
  const period = meter.startPeriod ? 'Start date' : cadence[meter.budget.period];
  const basis = meter.budget.basis;
  const explanation =
    (meter.startPeriod ? 'Billed on start date · ' : '') +
    periodName(meter) +
    ' · ' +
    budgetTime(used) +
    ' of ' +
    budgetTime(limit) +
    ' ' +
    basis +
    (meter.active?.rounding ? ' if stopped now' : '') +
    ' · ' +
    percent +
    '%';
  return (
    <span className={'meter' + (remaining < 0 ? ' over' : attention ? ' near' : '')} title={explanation}>
      <span className="spread">
        <small>
          {period} · {budgetTime(limit)}
        </small>
        <strong>{label}</strong>
      </span>
      <progress
        aria-label={name + ' ' + basis + ' hours used'}
        aria-valuetext={explanation}
        value={Math.min(used, limit)}
        max={limit}
      />
      {(detail || meter.active?.rounding || meter.startPeriod) && (
        <small>
          {budgetTime(used)} {basis}
          {meter.active?.rounding ? ' if stopped now' : ' · ' + percent + '%'}
        </small>
      )}
    </span>
  );
}

function roundingLabel(rounding: ReturnType<typeof policyAt>['rounding']) {
  if (rounding.mode === 'off') return 'Exact time';
  const mode = { nearest: 'Nearest', up: 'Round up to', down: 'Round down to' }[rounding.mode];
  return mode + ' ' + rounding.increment + ' min per ' + rounding.scope;
}

export function ProjectRate({ p, ui }: { p: Project; ui: UI }) {
  const { billable, rate, currency, rounding } = policyAt(ui.state.billing, p.id, dateKey(ui.now));
  const rateLabel = ui.state.billing?.hideAmounts
    ? 'Rate hidden'
    : rate === null
      ? 'Set hourly rate'
      : money(rate, currency, true) + '/hr';
  return (
    <button
      className="edit-terms project-rate"
      onClick={() => ui.open({ kind: 'project', project: p, section: 'billing' })}
      title={'Edit billing for ' + p.name}
    >
      {billable ? (
        <>
          <strong>{rateLabel}</strong>
          <small>{roundingLabel(rounding)}</small>
        </>
      ) : (
        <small>Set up billing</small>
      )}
    </button>
  );
}

export function ProjectBudget({ p, ui }: { p: Project; ui: UI }) {
  const meters = ui.budgets?.meters.filter((x) => x.projectId === p.id) ?? [];
  const manage = ui.page === 'projects';
  if (!meters.length && !manage) return null;
  const budget = policyAt(ui.state.billing, p.id, dateKey(ui.now)).budget;
  return (
    <button
      className="edit-terms project-budget"
      title={'Edit budget for ' + p.name}
      onClick={() => ui.open({ kind: 'project', project: p, section: 'budget' })}
    >
      {meters.map((meter) => (
        <MeterBar key={meter.from} meter={meter} now={ui.now} name={p.name} detail={manage} />
      ))}
      {!meters.length && (
        <small>
          {!budget
            ? 'Set budget'
            : p.archived
              ? cadence[budget.period] + ' · ' + budgetTime(budget.minutes * minute)
              : ui.budgets?.failed
                ? 'Usage unavailable'
                : !ui.budgets
                  ? 'Loading…'
                  : 'Outside budget dates'}
        </small>
      )}
    </button>
  );
}

export function BudgetWarning({ p, ui }: { p: Project; ui: UI }) {
  const [dismissed, dismiss] = useState('');
  const m = ui.budgets?.meters.find((x) => x.projectId === p.id && x.active && usage(x, ui.now).attention);
  if (!m?.active || m.active.id !== live(ui.state, p)?.id) return null;
  const progress = usage(m, ui.now);
  const active = m.active;
  const id = [m.from, active.id, progress.warning, progress.remaining && progress.remaining < 0].join(':');
  if ((!progress.warning && progress.remaining > 0) || dismissed === id) return null;
  return (
    <div className="budget-warning" role="status">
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

export function EntryCharge({
  row,
  hidden,
  daily,
  running,
  loading,
}: {
  row?: Charge;
  hidden: boolean;
  daily: boolean;
  running: boolean;
  loading: boolean;
}) {
  if (!row || row.method === 'continued') {
    const reason = running
      ? 'Running'
      : loading
        ? '…'
        : row
          ? 'Billed on start date'
          : daily
            ? 'By day'
            : 'Nonbillable';
    return (
      <>
        <span className="entry-charge">
          <small>{reason}</small>
        </span>
        {!hidden && <span className="entry-value">—</span>}
      </>
    );
  }
  const pending = row.status === 'pending' && row.basis === 'billable';
  const held =
    pending && row.rate !== null ? price(row.billable, row.rate, row.currency) - row.amount! : null;
  const status =
    row.status === 'capped'
      ? 'Capped'
      : row.status === 'exclude'
        ? 'Excess excluded'
        : row.status === 'pending'
          ? pending
            ? 'Pending'
            : 'Flagged'
          : '';
  return (
    <>
      <span className="entry-charge">
        <span>{span(billableHoursMs(row))}</span>
        {row.method === 'override' && <small>Manual</small>}
        {status && (hidden || held === null) && (
          <small className={row.status === 'pending' ? 'held' : ''}>{status}</small>
        )}
      </span>
      {!hidden && (
        <span className="entry-value">
          {row.amount === null ? (
            <small>Rate not set</small>
          ) : (
            <>
              {(!pending || row.eligible > 0) && <span>{money(row.amount, row.currency)}</span>}
              {held !== null && <small className="held">{money(held, row.currency)} pending</small>}
            </>
          )}
        </span>
      )}
    </>
  );
}

export function invalidMinutes(value: string | null) {
  return value !== null && (!/^\d+$/.test(value) || Number(value) > 60_000_000);
}

// Null means calculate automatically. An explicit zero is a real override.
export function BillableField({
  ui,
  project,
  day,
  range,
  draft,
  setDraft,
}: {
  ui: UI;
  project: number;
  day: number;
  range?: TimeRange;
  draft: string | null;
  setDraft: (value: string | null) => void;
}) {
  const { billable, rate, currency, rounding, budget } = policyAt(
    ui.state.billing,
    project,
    dateKey(range?.start ?? day),
  );
  const manual = draft !== null;
  if (!billable && !manual) return null;
  const daily = rounding.mode !== 'off' && rounding.scope === 'day';
  const amount = range && (manual ? Number(draft) * minute : rounded(range.end - range.start, rounding));
  const invalid = invalidMinutes(draft);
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
          <button
            type="button"
            className="tlink"
            disabled={!range}
            onClick={() =>
              setDraft(String(Math.ceil((daily && range ? range.end - range.start : (amount ?? 0)) / minute)))
            }
          >
            Override
          </button>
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
            onFocus={(ev) => ev.target.select()}
          />
          {invalid && <small className="error">Enter 0 to 60,000,000 whole minutes.</small>}
        </label>
      )}
      {show && (
        <div className="spread entry-estimate" aria-live="polite">
          <strong>{span(amount)}</strong>
          {!ui.state.billing?.hideAmounts && rate !== null && (
            <strong>{money(price(amount, rate, currency), currency)}</strong>
          )}
        </div>
      )}
      <small>
        {!billable
          ? 'This override is inactive while billing is off.'
          : manual
            ? 'Manual minutes are billed separately. Tracked time stays unchanged.'
            : daily
              ? roundingLabel(rounding) + '. See Reports for the daily total.'
              : roundingLabel(rounding) +
                (overnight && rounding.scope === 'entry' ? '. Billed once on the start date.' : '')}
        {show && budget?.basis === 'billable' && budget.overage !== 'warn' && ' · Before budget adjustments'}
      </small>
    </div>
  );
}
