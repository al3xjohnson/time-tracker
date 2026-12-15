import type { DatabaseSync } from 'node:sqlite';
import type { Data, Entry, Project, Settings } from './model';

const initial: Settings = {
  seconds: true,
  sundayStart: false,
  shortcuts: true,
};

// Keep existing backup checksums and the shape of unclassified entries.
export function entryRow(row: Record<string, unknown>): Entry {
  if (row.billing === null) delete row.billing;
  if (row.meeting === null) delete row.meeting;
  return row as Entry;
}

export function readData(db: DatabaseSync, since?: number): Data {
  const projects = db
    .prepare('SELECT * FROM projects ORDER BY id')
    .all()
    .map((row) => ({ ...row, pinned: !!row.pinned, archived: !!row.archived })) as Project[];
  const entries = (
    since === undefined
      ? db.prepare('SELECT * FROM sessions ORDER BY start DESC,id DESC').all()
      : db
          .prepare('SELECT * FROM sessions WHERE end IS NULL OR end>=? ORDER BY start DESC,id DESC')
          .all(since)
  ).map(entryRow);
  const settings = { ...initial };
  for (const row of db.prepare('SELECT * FROM preferences').all()) {
    if (typeof row.key === 'string' && Object.hasOwn(initial, row.key))
      settings[row.key as keyof Settings] = !!row.value;
  }
  return { projects, entries, settings, ...(since === undefined ? {} : { since }) };
}
