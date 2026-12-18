import type { Tracker } from './store';
import type { Budget } from './billing-model';
import { budgetPeriod, dateKey, hour, indexPolicies, rounded, price } from './billing';
import { minute } from './duration';
import { addDays, dayStart, type Data } from './model';

export type HistoryStore = Pick<Tracker, 'current' | 'entriesBetween'> &
  Partial<Pick<Tracker, 'trackedUsage'>>;
export type HistoryRanges = { starts: Map<number, number>; tracked?: Map<number, number> };
export type LedgerData = Data & { opening?: { day: number; tracked: ReadonlyMap<number, number> } };

export type Meter = {
  projectId: number;
  budget: Budget;
  from: number;
  until: number;
  used: number;
};
type Piece = {
  projectId: number;
  entryId?: number;
  groupSize?: number;
  day: number;
  start: number;
  end: number;
  method: 'daily' | 'entry' | 'override' | 'continued' | 'nonbillable' | 'running';
  tracked: number;
  billable: number;
  currency: string;
  rate: number | null;
};
export type Charge = Piece & {
  eligible: number;
  amount: number | null;
  over: number;
  basis?: Budget['basis'];
  status?: 'warn' | 'capped' | 'pending' | 'bill' | 'exclude' | 'reviewed';
  reviewKey?: string;
};

// Monitor the full calculated usage even when an agreement caps the hours
// that can be presented for billing. Pending reviews are a separate hold.
export function billableHoursMs(row: Charge) {
  return row.status === 'capped' ? row.eligible : row.billable;
}

const maxPieces = 500_000;

// A daily subtotal only contains ordinary sessions. Explicit overrides are
// separate charges, including zero. An entry charge belongs entirely to its
// starting day, even if later days have a different rate or rounding policy.
function pieces(data: LedgerData, since: number, until: number, now: number, chargeFrom: number) {
  const rows: Piece[] = [];
  const days = new Map<string, Piece>();
  const rules = indexPolicies(data.billing);
  const budgeted = new Set(
    data.billing?.policies.filter((p) => p.terms.budget).map((p) => p.projectId) ?? [],
  );
  // Reuse calendar boundaries and the effective policy on each local day.
  // Always advance with addDays, including weeks with a DST transition.
  type CalendarDay = {
    key: string;
    midnight: number;
    next: number;
    policies: Map<number, ReturnType<typeof rules.at>>;
    periods: Partial<Record<Budget['period'], { from: number; until: number }>>;
  };
  const calendar = new Map<number, CalendarDay>();
  function localDay(day: number) {
    let found = calendar.get(day);
    if (!found) {
      found = {
        key: dateKey(day),
        midnight: day,
        next: addDays(day, 1),
        policies: new Map(),
        periods: {},
      };
      calendar.set(day, found);
    }
    return found;
  }
  // Adjacent projects often visit the same hours of history. Only reuse a
  // local day inside its actual boundaries (midnight can fall mid-hour).
  const byHour = new Map<number, CalendarDay>();
  function calendarDay(time: number) {
    const bucket = Math.floor(time / hour);
    const cached = byHour.get(bucket);
    if (cached && time >= cached.midnight && time < cached.next) return cached.midnight;
    const midnight = dayStart(time);
    byHour.set(bucket, localDay(midnight));
    return midnight;
  }
  function policy(id: number, day: number) {
    const { policies, key } = localDay(day);
    let terms = policies.get(id);
    if (!terms) {
      terms = rules.at(id, key);
      policies.set(id, terms);
    }
    return terms;
  }
  for (const entry of data.entries) {
    const { projectId, start, end, billableMinutes } = entry;
    // An opening balance includes the completed portion before midnight.
    // Keep the real entry start for its rounding policy and overrides.
    const from = data.opening?.tracked.has(projectId)
      ? data.opening.day
      : budgeted.has(projectId)
        ? since
        : chargeFrom;
    const stop = end ?? now;
    if (start >= until || stop <= from || stop <= start) continue;
    const first = calendarDay(start);
    const original = policy(projectId, first);
    const manual = billableMinutes != null;
    const atStart = original.billable && (manual || original.rounding.scope === 'entry');
    for (let day = Math.max(first, from); day < stop && day < until;) {
      if (rows.length >= maxPieces) throw Error('Report range exceeds supported limit.');
      const next = localDay(day).next;
      const left = Math.max(day, start),
        right = Math.min(next, stop),
        tracked = right - left;
      const current = day === first ? original : policy(projectId, day);
      const part: Piece = {
        projectId,
        entryId: entry.id,
        day,
        start: left,
        end: right,
        tracked,
        billable: 0,
        method: 'nonbillable',
        rate: null,
        currency: current.currency,
      };
      if (end === null) part.method = 'running';
      else if (atStart && day !== first) part.method = 'continued';
      else if (current.billable) {
        part.rate = current.rate;
        if (manual && atStart) {
          part.method = 'override';
          part.billable = billableMinutes * minute;
        } else if (atStart || current.rounding.scope === 'entry' || current.rounding.mode === 'off') {
          part.method = 'entry';
          part.billable = rounded(atStart ? stop - start : tracked, current.rounding);
        } else {
          const key = projectId + ':' + day;
          const group = days.get(key);
          if (group) {
            group.start = Math.min(left, group.start);
            group.end = Math.max(right, group.end);
            group.tracked += tracked;
            group.groupSize!++;
            day = next;
            continue;
          }
          part.method = 'daily';
          part.groupSize = 1;
          delete part.entryId;
          days.set(key, part);
        }
      }
      rows.push(part);
      day = next;
    }
  }
  for (const group of days.values())
    group.billable = rounded(group.tracked, policy(group.projectId, group.day).rounding);
  return {
    rows: rows.sort((a, b) => a.end - b.end || a.start - b.start || a.projectId - b.projectId),
    policy,
    calendarDay,
    localDay,
    days,
  };
}

// Prefix sums let a new rate or allowance take effect inside an existing
// period without losing earlier usage, or scanning the entire period per row.
type Balance = { tracked: number; billable: number; day: number };
const empty: Balance = { tracked: 0, billable: 0, day: -Infinity };
function before(rows: Balance[], day: number) {
  let low = 0,
    high = rows.length;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (rows[mid].day < day) low = mid + 1;
    else high = mid;
  }
  return rows[low - 1] ?? empty;
}
function account(row: Piece, meter: Meter | undefined, decisions: Map<string, string>): Charge {
  const line: Charge = { ...row, eligible: row.billable, amount: null, over: 0 };
  if (row.method === 'running') return line;
  if (meter) {
    const {
      projectId,
      from,
      until,
      used,
      budget: { minutes, basis, overage },
    } = meter;
    const remaining = Math.max(0, minutes * minute - used);
    line.over = Math.max(0, row[basis] - remaining);
    line.basis = basis;
    if (line.over > 0) {
      if (overage === 'warn') line.status = 'warn';
      else if (overage === 'cap') line.status = 'capped';
      else {
        // A correction or a change in the excess must never implicitly
        // approve new work using an old decision.
        const key = [
          from,
          until,
          basis,
          minutes,
          row.day,
          row.entryId ?? 'day',
          row.start,
          row.end,
          row.tracked,
          row.billable,
          line.over,
          row.currency,
          row.rate,
        ].join('|');
        const decision = decisions.get(projectId + ':' + key);
        line.reviewKey = key;
        line.status = !decision
          ? 'pending'
          : basis === 'tracked'
            ? 'reviewed'
            : decision === 'bill'
              ? 'bill'
              : 'exclude';
      }
      if (basis === 'billable' && line.status !== 'bill' && line.status !== 'warn')
        line.eligible -= line.over;
    }
  }
  if (line.rate !== null) line.amount = price(line.eligible, line.rate, line.currency);
  return line;
}
export function ledger(data: LedgerData, from: number, until: number, now: number, chargeFrom = from) {
  const { rows, policy, calendarDay, localDay, days } = pieces(data, from, until, now, chargeFrom);
  const balances = new Map<number, Balance[]>();
  const decisions = new Map(data.billing?.reviews.map((r) => [r.projectId + ':' + r.key, r.decision]));
  const result: Charge[] = [];
  function meter(projectId: number, asOf: number): Meter | undefined {
    const day = calendarDay(asOf);
    const { budget } = policy(projectId, day);
    if (!budget) return;
    const { next, periods } = localDay(day);
    const period =
      budget.period === 'custom'
        ? budgetPeriod(budget, asOf, data.settings.sundayStart)
        : (periods[budget.period] ??= budgetPeriod(budget, asOf, data.settings.sundayStart));
    if (!period) return;
    const history = balances.get(projectId) ?? [];
    const end = before(history, next);
    const start = before(history, period.from);
    const prior = data.opening?.tracked.get(projectId) ?? 0;
    return { projectId, budget, ...period, used: prior + end[budget.basis] - start[budget.basis] };
  }
  for (const row of rows) {
    // Older work contributes to usage but needs no amounts or review keys.
    if (row.day >= chargeFrom) result.push(account(row, meter(row.projectId, row.day), decisions));
    if (row.method === 'running') continue;
    const history = balances.get(row.projectId) ?? [];
    const last = history.at(-1) ?? empty;
    const tracked = last.tracked + row.tracked,
      billable = last.billable + row.billable;
    if (last.day === row.day) history.pop();
    history.push({ day: row.day, tracked, billable });
    balances.set(row.projectId, history);
  }
  return {
    rows: result,
    meter,
    // Use the same gross prefix sums as the meter, including days before the
    // report window. A cap or a review changes the invoice, never the pace.
    usageByDay({ projectId, budget: { basis }, from }: Meter, asOf: number) {
      const history = balances.get(projectId) ?? [];
      const prior = before(history, from)[basis];
      return history
        .filter(({ day }) => day >= from && day <= asOf)
        .map((row) => ({ day: row.day, used: row[basis] - prior }));
    },
    dailyTracked: (id: number, day: number) => days.get(id + ':' + day)?.tracked ?? 0,
  };
}

// The same live window can serve several reports and automatic backups.
// Never replace its entries when loading a period outside that window.
export function historyEntries(
  store: Pick<Tracker, 'entriesBetween'>,
  data: Data,
  {
    first,
    visible,
    until,
    starts,
    visibleOnly = false,
  }: {
    first: number;
    visible: number;
    until: number;
    starts: ReadonlyMap<number, number>;
    visibleOnly?: boolean;
  },
) {
  if (data.since === undefined || first >= data.since) return data.entries;
  // Use a single end-time range when every project needs the same history.
  // Otherwise seek each project's earlier work from its own budget boundary.
  const shared =
    !visibleOnly &&
    starts.size === data.projects.length &&
    data.projects.every((p) => starts.get(p.id) === first);
  return store.entriesBetween(first, until, {
    omitNotes: true,
    prior: starts.size && !shared ? { through: visible, starts, visibleOnly } : undefined,
  });
}

// The epoch can fall partway through a local calendar day. The ledger
// counts days starting on or after the period boundary.
export function trackedStart(from: number) {
  const midnight = dayStart(from);
  return midnight < from ? addDays(midnight, 1) : from;
}

// Include work before the report when a week, quarter, custom or lifetime
// allowance can span its left edge. Database reads stay in the worker.
export function historyStart(
  data: Pick<Data, 'billing' | 'settings' | 'since'>,
  from: number,
  until: number,
  ranges?: HistoryRanges,
) {
  const { starts, tracked } = ranges ?? {};
  let first = from;
  const ending = new Map<number, number>();
  for (const {
    projectId,
    effective,
    terms: { budget },
  } of data.billing?.policies.toSorted((a, b) => b.effective.localeCompare(a.effective)) ?? []) {
    const end = ending.get(projectId) ?? until;
    const start = Date.parse(effective + 'T00:00:00');
    ending.set(projectId, start);
    if (!budget || end <= from) continue;
    const at = Math.max(from, start);
    if (at >= until) continue;
    const period = budgetPeriod(budget, at, data.settings.sundayStart);
    if (period) {
      if (
        tracked &&
        budget.basis === 'tracked' &&
        period.from < from &&
        data.since !== undefined &&
        period.from < data.since
      ) {
        tracked.set(projectId, trackedStart(period.from));
        continue;
      }
      const since = dayStart(period.from);
      first = Math.min(first, since);
      if (starts && since < (starts.get(projectId) ?? from)) starts.set(projectId, since);
    }
  }
  return first;
}
