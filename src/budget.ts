import { hour, dateKey, policyAt, rounded, budgetPeriod } from './billing';
import { type Rounding } from './billing-model';
import { type Meter, ledger } from './ledger';
import { addDays, dayStart } from './model';
import { minute } from './duration';
import { span } from './time-format';
import type { Tracker } from './store';

export type LiveMeter = Meter & {
  startPeriod?: boolean;
  active?: { id: number; since: number; prior: number; rounding?: Rounding; group: number };
};
export type Alert = { projectId: number; key: string; message: string; desktop: boolean };
export type BudgetUpdate = {
  revision: number;
  day: number;
  meters: LiveMeter[];
  alerts: Alert[];
  failed?: boolean;
};

// The worker computes completed usage once after a write or a date change.
// Both windows and the notification scheduler can then advance the open
// portion of the timer without another database read.
export function loadMeters(store: Pick<Tracker, 'current' | 'entriesBetween'>, now: number) {
  const data = store.current();
  const day = dayStart(now),
    until = addDays(day, 1);
  const meters: LiveMeter[] = [];
  const active = new Set<number>();
  const overnight = new Set<number>();
  const running = new Map(data.entries.filter((e) => e.end === null).map((e) => [e.projectId, e]));
  let first = day;
  for (const p of data.projects) {
    if (p.archived) continue;
    // Entry rounding keeps charging the start date even after a reset.
    // Show its own meter alongside the fresh period until the timer stops.
    const entry = running.get(p.id);
    if (entry && entry.start < day) {
      const origin = policyAt(data.billing, p.id, dateKey(entry.start));
      if (origin.rounding.scope === 'entry' && origin.budget?.basis === 'billable') {
        const previous = budgetPeriod(origin.budget, entry.start, data.settings.sundayStart);
        if (previous && previous.until <= day) {
          overnight.add(p.id);
          first = Math.min(first, dayStart(previous.from));
        }
      }
    }
    const { budget } = policyAt(data.billing, p.id, dateKey(day));
    if (!budget) continue;
    const period = budgetPeriod(budget, day, data.settings.sundayStart);
    if (!period) continue;
    active.add(p.id);
    first = Math.min(first, dayStart(period.from));
  }
  if (!active.size && !overnight.size) return meters;
  data.entries = (
    first < data.since! ? store.entriesBetween(first, until, { omitNotes: true }) : data.entries
  ).filter((e) => active.has(e.projectId) || overnight.has(e.projectId));
  const closed = ledger(data, first, until, now, Infinity);
  // For an overnight daily timer, include its earlier days' increments
  // in this period. They may share a rounding group with other sessions.
  const throughYesterday = [...running.values()].some((e) => e.start < day)
    ? ledger(
        { ...data, entries: data.entries.map((e) => (e.end === null ? { ...e, end: day } : e)) },
        first,
        until,
        now,
        Infinity,
      )
    : closed;
  for (const id of active) {
    const meter: LiveMeter = closed.meter(id, day)!;
    meters.push(meter);
    const entry = running.get(id);
    if (!entry) continue;
    const { start } = entry;
    const timer = { id: entry.id, since: Math.max(meter.from, start), prior: 0, group: 0 };
    if (meter.budget.basis === 'tracked') {
      meter.active = timer;
      continue;
    }
    const initial = policyAt(data.billing, id, dateKey(start));
    if (initial.billable && initial.rounding.scope === 'entry') {
      if (start >= meter.from) meter.active = { ...timer, rounding: initial.rounding };
      continue;
    }
    const { rounding } = policyAt(data.billing, id, dateKey(day));
    meter.active = {
      ...timer,
      since: Math.max(day, start),
      prior: throughYesterday.meter(id, day)!.used - meter.used,
      group: closed.dailyTracked(id, day),
      rounding,
    };
  }
  for (const id of overnight) {
    const entry = running.get(id)!;
    const { rounding } = policyAt(data.billing, id, dateKey(entry.start));
    meters.push({
      ...closed.meter(id, entry.start)!,
      startPeriod: true,
      active: { id: entry.id, since: entry.start, prior: 0, group: 0, rounding },
    });
  }
  return meters;
}

export function usage(meter: LiveMeter, now: number) {
  const { budget, active } = meter;
  const limit = budget.minutes * minute;
  let used = meter.used,
    next = 0;
  if (active) {
    const ms = Math.max(0, now - active.since);
    const { group, rounding } = active;
    used += active.prior + (rounding ? rounded(group + ms, rounding) - rounded(group, rounding) : ms);
    if (rounding && rounding.mode !== 'off') next = rounding.increment * minute;
  }
  const remaining = limit - used;
  // Multiply first so 20.5 / 20 shows 102.5% and a usage just below a
  // threshold never appears to have crossed it.
  const percent = Math.floor((used * 1000) / limit) / 10;
  const warning = remaining >= 0 && next > remaining;
  const threshold = budget.thresholds.some((t) => used * 100 >= t * limit);
  return {
    limit,
    used,
    remaining,
    percent,
    warning,
    next,
    attention: threshold || remaining <= 0 || warning,
  };
}

export function budgetAlerts(meter: LiveMeter, now: number): Alert[] {
  const { projectId, from, until, budget, active } = meter;
  const { limit, used, remaining, warning, next } = usage(meter, now);
  const prefix = [projectId, budget.period, from, until, budget.basis].join(':') + ':';
  const label =
    (meter.startPeriod ? 'Start date ' + dateKey(active!.since) + ' · ' : '') +
    (active && budget.basis === 'billable' ? 'If stopped now, ' : '');
  const progress = budgetTime(used) + ' of ' + budgetTime(limit) + ' ' + budget.basis;
  const alerts: Alert[] = [];
  for (const t of [...budget.thresholds].sort((a, b) => a - b)) {
    if (used * 100 >= limit * t)
      alerts.push({
        projectId,
        desktop: budget.desktop,
        key: prefix + t,
        message:
          label +
          progress +
          ' · ' +
          (remaining <= 0 ? 'Limit reached' : t + '% threshold · ' + budgetTime(remaining) + ' left'),
      });
  }
  if (warning && remaining > 0)
    alerts.push({
      projectId,
      desktop: budget.desktop,
      key: prefix + 'step',
      message:
        budgetTime(remaining) +
        ' billable remaining. The next ' +
        budgetTime(next) +
        ' increment will go over budget.',
    });
  if (remaining < 0)
    alerts.push({
      projectId,
      desktop: budget.desktop,
      key: prefix + 'over',
      message: label + progress + ' · ' + budgetTime(-remaining) + ' over budget',
    });
  return alerts;
}

// Claim all crossed thresholds, but show only the most useful message when
// a single edit or an import jumps across more than one.
export function claimAlerts(
  meters: LiveMeter[],
  now: number,
  seen: Set<string>,
  claim: (keys: string[]) => string[],
) {
  const candidates = meters.flatMap((m) => budgetAlerts(m, now)).filter((r) => !seen.has(r.key));
  if (!candidates.length) return [];
  const keys = candidates.map((r) => r.key);
  const fresh = new Set(claim(keys));
  const chosen = new Map<number, Alert>();
  for (const candidate of candidates) {
    seen.add(candidate.key);
    if (fresh.has(candidate.key)) chosen.set(candidate.projectId, candidate);
  }
  return [...chosen.values()];
}
export function budgetTime(ms: number) {
  if (ms > 0 && ms < minute) return '< 1 min';
  if (ms < hour) return Math.floor(ms / minute) + ' min';
  return span(ms).replace(' 00m', '');
}
