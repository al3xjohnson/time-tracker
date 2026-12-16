import type { DatabaseSync, SQLOutputValue, StatementSync, SQLInputValue } from 'node:sqlite';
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

export function projectRow(row: Record<string, SQLOutputValue>) {
  return { ...row, pinned: !!row.pinned, archived: !!row.archived } as Project;
}

// Full backups validate and serialize every entry. Convert SQLite tuples
// to records with a consistent field order and the same null prototype as
// StatementSync.all(). Keep unfamiliar columns visible to strict validation.
export function readEntries(statement: StatementSync, params: Record<string, SQLInputValue> = {}) {
  const fields = ['id', 'projectId', 'start', 'end', 'note'];
  const columns = statement.columns();
  const overrides = columns.length === fields.length + 1 && columns.at(-1)?.name === 'billableMinutes';
  if (
    (!overrides && columns.length !== fields.length) ||
    fields.some((name, i) => columns[i]?.name !== name)
  ) {
    const entries = statement.all(params);
    for (const entry of entries) {
      if (entry.billableMinutes === null) delete entry.billableMinutes;
    }
    return entries as Entry[];
  }
  statement.setReturnArrays(true);
  const rows = statement.all(params) as unknown as [
    number,
    number,
    number,
    number | null,
    string,
    (number | null)?,
  ][];
  return rows.map(([id, projectId, start, end, note, minutes]) => {
    const row: Entry = { id, projectId, start, end, note };
    if (minutes != null) row.billableMinutes = minutes;
    Object.setPrototypeOf(row, null);
    return row;
  });
}

export function readProjects(db: DatabaseSync) {
  return db.prepare('SELECT * FROM projects ORDER BY id').all().map(projectRow);
}

export function readData(db: DatabaseSync, since?: number): Data {
  const projects = readProjects(db);
  const hasBilling = hasBillingTables(db);
  const select = hasBilling ? selectEntries : 'SELECT * FROM sessions';
  const entries =
    since === undefined
      ? readEntries(db.prepare(select + ' ORDER BY start DESC,id DESC'))
      : readEntries(db.prepare(select + ' WHERE end IS NULL OR end>=:since ORDER BY start DESC,id DESC'), {
          since,
        });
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
