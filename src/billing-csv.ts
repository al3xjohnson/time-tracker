import { stringify } from 'csv-stringify/sync';
import { currencyDigits, dateKey, hasBillableProject, hour, price } from './billing';
import { report, reportRows, type BillingQuery } from './billing-report';
import type { Data } from './model';
import { safeCell } from './transfers';
import { billableHoursMs } from './ledger';

const hours = (ms: number) => Number((ms / hour).toFixed(10));
const decimal = (minor: number, digits: number) => (minor / 10 ** digits).toFixed(digits);

// A time-only report uses the same project-day totals as the on-screen
// breakdown. Preserve that choice if a policy starts while a save dialog is open.
export function reportCsv(
  data: Data,
  query: BillingQuery,
  now: number,
  hidden: boolean,
  trackingOnly = false,
) {
  if (!trackingOnly && hasBillableProject(data, now)) return billingCsv(data, query, now, hidden);
  const names = new Map(data.projects.map((p) => [p.id, safeCell(p.name)]));
  const rows = report(data, query, now).projects.flatMap((p) =>
    p.days
      .filter((d) => d.tracked > 0)
      .map((d) => [names.get(p.projectId), dateKey(d.day), hours(d.tracked)]),
  );
  return stringify([['Project', 'Local date', 'Tracked hours'], ...rows], {
    bom: true,
    record_delimiter: 'windows',
    quoted_string: true,
  });
}

// Intentionally separate from the round-trip transfer format. Use exactly
// the rows that Reports adds up, and never export notes or review keys.
export function billingCsv(data: Data, query: BillingQuery, now: number, hidden = false) {
  const { from, rows } = reportRows(data, query, now);
  const priced = !hidden && !data.billing?.hideAmounts;
  const projects = new Map(data.projects.map((p) => [p.id, safeCell(p.name)]));
  const header = [
    'Project',
    'Local date',
    'Entry ID',
    'Calculation',
    'Tracked hours',
    'Calculated hours',
    'Billable hours',
    'Eligible hours',
    'Budget basis',
    'Overage hours',
    'Overage status',
    ...(priced ? ['Hourly rate', 'Currency', 'Estimated amount', 'Pending amount'] : []),
  ];
  const lines = rows
    .filter((r) => r.day >= from)
    .map((r) => {
      const row = [
        projects.get(r.projectId),
        dateKey(r.day),
        r.entryId ?? '',
        r.method,
        hours(r.tracked),
        hours(r.billable),
        hours(billableHoursMs(r)),
        hours(r.eligible),
        r.basis ?? '',
        hours(r.over),
        r.status ?? '',
      ];
      if (priced) {
        if (r.amount === null || r.rate === null) row.push('', '', '', '');
        else {
          const digits = currencyDigits(r.currency);
          const held =
            r.status === 'pending' && r.basis === 'billable'
              ? price(r.billable, r.rate, r.currency) - r.amount
              : 0;
          row.push(r.rate, r.currency, decimal(r.amount, digits), decimal(held, digits));
        }
      }
      return row;
    });
  return stringify([header, ...lines], { bom: true, record_delimiter: 'windows', quoted_string: true });
}
