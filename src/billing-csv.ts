import { currencyDigits, dateKey, hasBillableProject, hour, interval, price } from './billing';
import { reportRows, type BillingQuery } from './billing-report';
import { addDays, summary, type Data } from './model';
import { quotedCell } from './transfers';
import { billableHoursMs } from './ledger';

const hours = (ms: number) => Number((ms / hour).toFixed(10));
const decimal = (minor: number, digits: number) => (minor / 10 ** digits).toFixed(digits);

// Use the same string escaping as the history export. Keep numbers unquoted,
// include the BOM only once and release rows after each block.
function* blocks(rows: Iterable<(string | number | undefined)[]>) {
  const lines: string[] = [];
  let prefix = '\uFEFF';
  for (const row of rows) {
    lines.push(row.map((cell) => (typeof cell === 'string' ? quotedCell(cell) : cell)).join(',') + '\r\n');
    if (lines.length === 512) {
      yield prefix + lines.join('');
      lines.length = 0;
      prefix = '';
    }
  }
  if (lines.length) yield prefix + lines.join('');
}

export function reportCsv(
  data: Data,
  query: BillingQuery,
  now: number,
  hidden: boolean,
  trackingOnly = false,
) {
  return [...reportCsvBlocks(data, query, now, hidden, trackingOnly)].join('');
}
export function billingCsv(data: Data, query: BillingQuery, now: number, hidden = false) {
  return [...blocks(billingRows(data, query, now, hidden))].join('');
}

// A time-only report uses the same project-day totals as the on-screen
// breakdown. Preserve that choice if a policy starts while a save dialog is open.
export function reportCsvBlocks(
  data: Data,
  query: BillingQuery,
  now: number,
  hidden: boolean,
  trackingOnly = false,
) {
  return blocks(
    !trackingOnly && hasBillableProject(data, now)
      ? billingRows(data, query, now, hidden)
      : trackedRows(data, query, now),
  );
}
function* trackedRows(data: Data, query: BillingQuery, now: number) {
  const { from, until } = interval(query.day, query.period, data.settings.sundayStart);
  const names = new Map(data.projects.map((p) => [p.id, p.name]));
  yield ['Project', 'Local date', 'Tracked hours'];
  // Match Reports' descending time order without calculating fees, reviews
  // or projections. Use local days so the split also follows DST changes.
  const days = [];
  for (let date = from; date < until;) {
    const next = addDays(date, 1);
    days.push({ date: dateKey(date), totals: summary(data.entries, date, next, now).totals });
    date = next;
  }
  const totals = summary(data.entries, from, until, now).totals;
  for (const [id] of [...totals].sort(([a, x], [b, y]) => y - x || a - b))
    for (const day of days) {
      const time = day.totals.get(id);
      if (time) yield [names.get(id), day.date, hours(time)];
    }
}

// Intentionally separate from the round-trip transfer format. Use exactly
// the rows that Reports adds up, and never export notes or review keys.
function* billingRows(data: Data, query: BillingQuery, now: number, hidden: boolean) {
  const { rows } = reportRows(data, query, now, 'export');
  const priced = !hidden && !data.billing?.hideAmounts;
  const projects = new Map(data.projects.map((p) => [p.id, p.name]));
  yield [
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
  for (const r of rows) {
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
    yield row;
  }
}
