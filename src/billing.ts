import {
  exact,
  initialTerms,
  type BillingData,
  type BillingTerms,
  type Budget,
  type Rounding,
} from './billing-model';
import { addDays, dayStart, weekStart, type Data } from './model';
import { minute } from './duration';
import { pad } from './time-format';

export const hour = 60 * minute;
export const dateKey = (t: number) => {
  const d = new Date(t);
  return [d.getFullYear(), pad(d.getMonth() + 1), pad(d.getDate())].join('-');
};
export function monthStart(t: number, offset = 0) {
  const d = new Date(t);
  return new Date(d.getFullYear(), d.getMonth() + offset, 1).getTime();
}
export type Period = 'day' | 'week' | 'month';
export function interval(t: number, period: Period, sunday = false) {
  const from = period === 'day' ? dayStart(t) : period === 'week' ? weekStart(t, sunday) : monthStart(t);
  return { from, until: period === 'month' ? monthStart(from, 1) : addDays(from, period === 'day' ? 1 : 7) };
}
export function budgetPeriod(b: Budget, t: number, sunday: boolean) {
  switch (b.period) {
    case 'lifetime':
      return { from: 0, until: Infinity };
    case 'custom': {
      const from = Date.parse(b.start + 'T00:00:00'),
        until = addDays(Date.parse(b.end + 'T00:00:00'), 1);
      return from <= t && t < until ? { from, until } : undefined;
    }
    case 'quarter': {
      const from = monthStart(t, -(new Date(t).getMonth() % 3));
      return { from, until: monthStart(from, 3) };
    }
    default:
      return interval(t, b.period, sunday);
  }
}

function effective<T extends { effective: string }>(rows: T[] | undefined, day: string) {
  let match: T | undefined;
  for (const r of rows ?? []) if (r.effective <= day && (!match || r.effective > match.effective)) match = r;
  return match;
}
export function defaultAt(data: BillingData | undefined, day: string): Rounding {
  return effective(data?.defaults, day)?.rounding ?? exact;
}
// Project settings have effective dates. A previous rate, an archived project
// or a tracked-hour budget alone should not switch on billing throughout the app.
export function hasBillableProject(data: Pick<Data, 'projects' | 'billing'>, now: number) {
  if (!data.billing?.policies.length) return false;
  const today = dateKey(now);
  const current = new Map<number, BillingData['policies'][number]>();
  for (const rule of data.billing.policies) {
    if (rule.effective <= today && rule.effective > (current.get(rule.projectId)?.effective ?? ''))
      current.set(rule.projectId, rule);
  }
  return data.projects.some((p) => !p.archived && current.get(p.id)?.terms.billable);
}

export function termsAt(data: BillingData | undefined, projectId: number, day: string): BillingTerms {
  return (
    effective(
      data?.policies.filter((p) => p.projectId === projectId),
      day,
    )?.terms ?? initialTerms
  );
}
function resolvePolicy(terms: BillingTerms, data: BillingData | undefined, day: string) {
  return { ...terms, rounding: terms.rounding ?? defaultAt(data, day) };
}
export function policyAt(data: BillingData | undefined, projectId: number, day: string) {
  return resolvePolicy(termsAt(data, projectId, day), data, day);
}

function effectiveSorted<T extends { effective: string }>(rows: T[] | undefined, day: string) {
  if (!rows?.length) return undefined;
  let low = 0,
    high = rows.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (rows[mid].effective <= day) low = mid + 1;
    else high = mid;
  }
  return rows[low - 1];
}

// Keep this index local to a calculation. A single report can resolve
// thousands of dates against the same set of project policies.
export function indexPolicies(data: BillingData | undefined) {
  const byProject = new Map<number, BillingData['policies']>();
  for (const rule of data?.policies ?? []) {
    const changes = byProject.get(rule.projectId) ?? [];
    changes.push(rule);
    byProject.set(rule.projectId, changes);
  }
  for (const changes of byProject.values()) changes.sort((a, b) => a.effective.localeCompare(b.effective));
  const defaults = data?.defaults.toSorted((a, b) => a.effective.localeCompare(b.effective));
  const history = (id: number) => byProject.get(id) ?? [];
  // An explicit rounding rule is independent of the date. Inherited
  // rounding can change on any effective date in the default history.
  const resolved = new Map<BillingTerms, ReturnType<typeof resolvePolicy>>();
  return {
    history,
    at(id: number, day: string) {
      const terms = effectiveSorted(byProject.get(id), day)?.terms ?? initialTerms;
      if (!terms.rounding && defaults?.length)
        return { ...terms, rounding: effectiveSorted(defaults, day)?.rounding ?? exact };
      let policy = resolved.get(terms);
      if (!policy) {
        policy = { ...terms, rounding: terms.rounding ?? exact };
        resolved.set(terms, policy);
      }
      return policy;
    },
  };
}
export function rounded(ms: number, rounding: Rounding) {
  if (rounding.mode === 'off') return ms;
  const step = rounding.increment * minute;
  const round = rounding.mode === 'nearest' ? Math.round : rounding.mode === 'up' ? Math.ceil : Math.floor;
  return round(ms / step) * step;
}

const digits = new Map<string, number>();
export function currencyDigits(currency: string) {
  if (!digits.has(currency)) {
    digits.set(
      currency,
      new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits!,
    );
  }
  return digits.get(currency)!;
}
// Use the currency's actual minor unit. Round once per billing row so the
// amount on each CSV line adds up to the amount in any longer report.
export function price(ms: number, rate: number, currency: string) {
  const numerator = BigInt(ms) * BigInt(Math.round(rate * 10000)) * 10n ** BigInt(currencyDigits(currency));
  const denominator = BigInt(hour * 10000);
  const amount = Number((numerator + denominator / 2n) / denominator);
  if (!Number.isSafeInteger(amount)) throw Error('Amount exceeds the supported range.');
  return amount;
}
export type Money = Record<string, number>;
export function credit(amounts: Money, currency: string, amount: number) {
  const total = (amounts[currency] ?? 0) + amount;
  if (!Number.isSafeInteger(total)) throw Error('Amount exceeds the supported range.');
  amounts[currency] = total;
}
