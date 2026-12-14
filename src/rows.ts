import type { DatabaseSync, StatementSync } from 'node:sqlite';
import { hasBillingTables, readBilling } from './billing-store';
import type { Data, Entry, Project, Settings } from './model';

const initial: Settings = {
  seconds: true,
  sundayStart: false,
  shortcuts: true,
};

const withOverrides = `, billing_overrides.minutes AS billableMinutes
  FROM sessions LEFT JOIN billing_overrides ON billing_overrides.entryId=sessions.id`;
export const selectEntries = 'SELECT sessions.*' + withOverrides;
export const selectTimes = "SELECT id, projectId, start, end, '' AS note" + withOverrides;

export function entryRows(rows: ReturnType<StatementSync['all']>) {
  for (const row of rows) {
    if (row.billableMinutes === null) delete row.billableMinutes;
  }
  return rows as Entry[];
}

export function readData(db: DatabaseSync, since?: number): Data {
  const projects = db
    .prepare('SELECT * FROM projects ORDER BY id')
    .all()
    .map((row) => ({ ...row, pinned: !!row.pinned, archived: !!row.archived })) as Project[];
  const hasBilling = hasBillingTables(db);
  const select = hasBilling ? selectEntries : 'SELECT * FROM sessions';
  const entries = entryRows(
    since === undefined
      ? db.prepare(select + ' ORDER BY start DESC,id DESC').all()
      : db.prepare(select + ' WHERE end IS NULL OR end>=? ORDER BY start DESC,id DESC').all(since),
  );
  const settings = { ...initial };
  let hideAmounts = false;
  for (const row of db.prepare('SELECT * FROM preferences').all()) {
    if (row.key === 'hideAmounts') {
      if (!hasBilling || (row.value !== 0 && row.value !== 1)) throw Error('Invalid billing preference.');
      hideAmounts = !!row.value;
    }
    if (typeof row.key === 'string' && Object.hasOwn(initial, row.key))
      settings[row.key as keyof Settings] = !!row.value;
  }
  const billing = hasBilling && readBilling(db, hideAmounts);
  return {
    projects,
    entries,
    settings,
    ...(billing && { billing }),
    ...(since === undefined ? {} : { since }),
  };
}
