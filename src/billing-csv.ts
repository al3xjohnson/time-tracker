import { stringify } from 'csv-stringify/sync';
import { currencyDigits, dateKey, hour, price } from './billing';
import { reportRows, type BillingQuery } from './billing-report';
import type { Data } from './model';
import { safeCell } from './transfers';
import { billableHoursMs } from './ledger';

const hours = (ms: number) => Number((ms / hour).toFixed(10));
const decimal = (minor: number, digits: number) => (minor / 10 ** digits).toFixed(digits);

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
