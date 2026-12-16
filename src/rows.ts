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
const sessionColumns = ['id', 'projectId', 'start', 'end', 'note'];
export const sessionFields = sessionColumns.join(', ');
export const selectEntries = 'SELECT ' + sessionFields + withOverrides;
const selectSnapshotEntries = 'SELECT sessions.*' + withOverrides;
export const selectTimes = "SELECT id, projectId, start, end, '' AS note" + withOverrides;

export function projectRow(row: Record<string, SQLOutputValue>) {
  return { ...row, pinned: !!row.pinned, archived: !!row.archived } as Project;
}

// Full backups validate and serialize every entry. Convert SQLite tuples
// to records with a consistent field order and the same null prototype as
// StatementSync.all(). Keep unfamiliar columns visible to strict validation.
type Fields = [number, number, number, number | null, string, (number | null)?];
function hasFields(statement: StatementSync) {
  const columns = statement.columns();
  const count = sessionColumns.length;
  const overrides = columns.length === count + 1 && columns.at(-1)?.name === 'billableMinutes';
  return (
    (columns.length === count || overrides) && sessionColumns.every((name, i) => columns[i].name === name)
  );
}
function asEntry([id, projectId, start, end, note, minutes]: Fields) {
  const row: Entry = { id, projectId, start, end, note };
  if (minutes != null) row.billableMinutes = minutes;
  return row;
}
// Report queries specify the exact fields and omit notes. These objects
// stay in the calculation, so they can keep their ordinary JS prototype.
export function readTimes(statement: StatementSync, params: Record<string, SQLInputValue>) {
  statement.setReturnArrays(true);
  return (statement.all(params) as unknown as Fields[]).map(asEntry);
}
function readSnapshotEntries(statement: StatementSync, params: Record<string, SQLInputValue> = {}) {
  if (!hasFields(statement)) {
    const entries = statement.all(params);
    for (const entry of entries) {
      if (entry.billableMinutes === null) delete entry.billableMinutes;
    }
    return entries as Entry[];
  }
  return readEntries(statement, params);
}

// Live queries name the fields in tuple order. Only snapshot reads need
// to inspect the columns before choosing the decoder.
export function readEntries(statement: StatementSync, params: Record<string, SQLInputValue>) {
  statement.setReturnArrays(true);
  return (statement.all(params) as unknown as Fields[]).map(
    (fields) => Object.setPrototypeOf(asEntry(fields), null) as Entry,
  );
}

export function* streamEntries(statement: StatementSync): Iterable<Entry> {
  if (!hasFields(statement)) {
    for (const row of statement.iterate()) {
      if (row.billableMinutes === null) delete row.billableMinutes;
      yield row as Entry;
    }
    return;
  }
  statement.setReturnArrays(true);
  for (const fields of statement.iterate() as unknown as Iterable<Fields>) yield asEntry(fields);
}

export function readProjects(db: DatabaseSync) {
  const statement = db.prepare('SELECT * FROM projects ORDER BY id');
  const fields = ['id', 'name', 'color', 'icon', 'pinned', 'archived'];
  const columns = statement.columns();
  if (columns.length !== fields.length || fields.some((name, i) => columns[i]?.name !== name))
    return statement.all().map(projectRow);
  statement.setReturnArrays(true);
  const rows = statement.all() as unknown as [number, string, number, number, number, number][];
  return rows.map(([id, name, color, icon, pinned, archived]) => ({
    id,
    name,
    color,
    icon,
    pinned: !!pinned,
    archived: !!archived,
  }));
}

function profile(db: DatabaseSync) {
  const projects = readProjects(db);
  const hasBilling = hasBillingTables(db);
  const select = hasBilling ? selectSnapshotEntries : 'SELECT * FROM sessions';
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
  return { data: { projects, settings, ...(billing && { billing }) }, select, hasBilling };
}
export function snapshotRows(db: DatabaseSync, order: 'history' | 'id' = 'history') {
  const { data, hasBilling } = profile(db);
  const hasOverrides = hasBilling && !!db.prepare('SELECT 1 FROM billing_overrides LIMIT 1').get();
  const select = hasOverrides ? selectSnapshotEntries : 'SELECT * FROM sessions';
  const by = order === 'id' ? 'id' : 'start DESC,id DESC';
  return { data, entries: streamEntries(db.prepare(select + ' ORDER BY ' + by)), hasOverrides };
}
export function readData(db: DatabaseSync, since?: number): Data {
  const { data, select } = profile(db);
  const entries =
    since === undefined
      ? readSnapshotEntries(db.prepare(select + ' ORDER BY start DESC,id DESC'))
      : readSnapshotEntries(
          db.prepare(select + ' WHERE end IS NULL OR end>=:since ORDER BY start DESC,id DESC'),
          { since },
        );
  return { ...data, entries, ...(since === undefined ? {} : { since }) };
}
