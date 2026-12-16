import type { DatabaseSync, SQLOutputValue, StatementSync, SQLInputValue } from 'node:sqlite';
import type { Data, Entry, Project, Settings } from './model';

const initial: Settings = {
  seconds: true,
  sundayStart: false,
  shortcuts: true,
};

export function projectRow(row: Record<string, SQLOutputValue>) {
  return { ...row, pinned: !!row.pinned, archived: !!row.archived } as Project;
}

// Full backups validate and serialize every entry. Convert SQLite tuples
// to records with a consistent field order and the same null prototype as
// StatementSync.all(). Keep unfamiliar columns visible to strict validation.
export function readEntries(statement: StatementSync, params: Record<string, SQLInputValue> = {}) {
  const fields = ['id', 'projectId', 'start', 'end', 'note'];
  const columns = statement.columns();
  if (columns.length !== fields.length || columns.some((column, i) => column.name !== fields[i]))
    return statement.all(params) as Entry[];
  statement.setReturnArrays(true);
  const rows = statement.all(params) as unknown as [number, number, number, number | null, string][];
  return rows.map(([id, projectId, start, end, note]) => {
    const row = { id, projectId, start, end, note };
    Object.setPrototypeOf(row, null);
    return row;
  });
}

export function readProjects(db: DatabaseSync) {
  return db.prepare('SELECT * FROM projects ORDER BY id').all().map(projectRow);
}

export function readData(db: DatabaseSync, since?: number): Data {
  const projects = readProjects(db);
  const entries =
    since === undefined
      ? readEntries(db.prepare('SELECT * FROM sessions ORDER BY start DESC,id DESC'))
      : readEntries(
          db.prepare('SELECT * FROM sessions WHERE end IS NULL OR end>=:since ORDER BY start DESC,id DESC'),
          { since },
        );
  const settings = { ...initial };
  for (const row of db.prepare('SELECT * FROM preferences').all()) {
    if (typeof row.key === 'string' && Object.hasOwn(initial, row.key))
      settings[row.key as keyof Settings] = !!row.value;
  }
  return { projects, entries, settings, ...(since === undefined ? {} : { since }) };
}
