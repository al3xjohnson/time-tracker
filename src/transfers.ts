import { parse } from 'csv-parse/sync';
import { stringify } from 'csv-stringify/sync';
import { z } from 'zod';
import { billing, projectFields, projectKey, type Data, type Project, type Entry } from './model';

type NewProject = Omit<Project, 'id'>;
type Session = Pick<Entry, 'start' | 'note' | 'billing'> & { project: string; end: number };
export type ImportPlan = { projects: NewProject[]; entries: Session[]; skipped: number };
const fields = [
  'Project',
  'Start',
  'End',
  'Note',
  'Color',
  'Icon',
  'Pinned',
  'Archived',
  'Running',
  'Billing',
];
const dangerous = /^(?:['\t\r\n]|\s*[=+@-])/;
const safeCell = (text: string) => (dangerous.test(text) ? "'" + text : text);
const readCell = (text: string) =>
  text.startsWith("'") && dangerous.test(text.slice(1)) ? text.slice(1) : text;
// Match SQLite NOCASE for existing project names.
const key = projectKey;
const iso = (n: number) => new Date(n).toISOString();
export function exportCSV(data: Data, now: number) {
  const projects = new Map(data.projects.map((p) => [p.id, p]));
  const seen = new Set<number>();
  const row = (p: Project, e?: Entry) => [
    safeCell(p.name),
    e ? iso(e.start) : '',
    e ? iso(e.end ?? Math.max(now, e.start)) : '',
    safeCell(e?.note ?? ''),
    p.color,
    p.icon,
    +p.pinned,
    +p.archived,
    +(e?.end === null),
    e?.billing ?? '',
  ];
  const rows = data.entries.map((e) => {
    seen.add(e.projectId);
    return row(projects.get(e.projectId)!, e);
  });
  for (const p of data.projects) if (!seen.has(p.id)) rows.push(row(p));
  return stringify([fields, ...rows], { bom: true, record_delimiter: 'windows', quoted_string: true });
}

const timestamp = z.iso.datetime({ offset: true });
export function planImport(text: string, data: Data, now: number): ImportPlan {
  let rows: string[][];
  try {
    rows = parse(text, { bom: true, skip_empty_lines: true, max_record_size: 8192 });
  } catch {
    throw Error('Malformed CSV. Check quotes and column counts.');
  }
  const headers = rows.shift()?.map((s) => s.trim().toLowerCase()) ?? [];
  if (
    !headers.includes('project') ||
    new Set(headers).size !== headers.length ||
    headers.some((h) => !fields.some((f) => f.toLowerCase() === h)) ||
    headers.includes('start') !== headers.includes('end')
  )
    throw Error(
      'Use a Project column and, for time entries, both Start and End. See the Clockstitch CSV format.',
    );
  const plan: ImportPlan = { projects: [], entries: [], skipped: 0 };
  const names = new Map(data.projects.map((p) => [key(p.name), p.name]));
  const byId = new Map(data.projects.map((p) => [p.id, key(p.name)]));
  const intervals = new Map<
    string,
    { start: number; end: number; note: string; billing?: Entry['billing']; imported: boolean }[]
  >();
  const active = new Map<string, Entry>();
  function add(
    name: string,
    start: number,
    end: number,
    note: string,
    imported: boolean,
    status?: Entry['billing'],
  ) {
    const list = intervals.get(name) ?? [];
    list.push({ start, end, note, imported, billing: status });
    intervals.set(name, list);
  }
  for (const e of data.entries) {
    const name = byId.get(e.projectId)!;
    add(name, e.start, e.end ?? Infinity, e.note, false, e.billing);
    if (e.end === null) active.set(name, e);
  }
  function skipDuplicate(previous: Entry['billing'], incoming: Entry['billing']) {
    if (previous !== incoming)
      throw Error('Conflicting billing labels for the same time entry. Check the CSV before importing.');
    plan.skipped++;
  }
  for (const [i, row] of rows.entries()) {
    const cell = (name: string) => row[headers.indexOf(name)] ?? '';
    const bad = () =>
      Error('Invalid CSV record ' + (i + 1) + '. Check the project, dates, note and project settings.');
    const name = projectFields.name.safeParse(readCell(cell('project')));
    if (!name.success) throw bad();
    const k = key(name.data);
    if (!names.has(k)) {
      const nextIndex = data.projects.length + plan.projects.length;
      const colorRaw = cell('color'),
        iconRaw = cell('icon');
      const options = z.object(projectFields).safeParse({
        name: name.data,
        color: colorRaw ? Number(colorRaw) : nextIndex % 7,
        icon: iconRaw ? Number(iconRaw) : nextIndex % 8,
        pinned: cell('pinned') === '1',
      });
      if (!options.success || !/^[01]?$/.test(cell('pinned')) || !/^[01]?$/.test(cell('archived')))
        throw bad();
      plan.projects.push({ ...options.data, archived: cell('archived') === '1' });
      names.set(k, name.data);
    }
    const from = cell('start'),
      to = cell('end'),
      note = readCell(cell('note'));
    const status = billing.optional().safeParse(cell('billing') || undefined);
    if (!status.success) throw bad();
    if (!from && !to && !note && !status.data) continue;
    if (!timestamp.safeParse(from).success || !timestamp.safeParse(to).success || note.length > 500)
      throw bad();
    const start = Date.parse(from),
      end = Date.parse(to);
    // The exported Running flag distinguishes timer snapshots (which can be
    // instantaneous) from hand-entered intervals requiring a positive duration.
    const flag = cell('running');
    if (!/^[01]?$/.test(flag) || !(start >= 0 && start <= end && end <= now) || (start === end && !flag))
      throw bad();
    const live = active.get(k);
    if (flag === '1' && live?.start === start && live.note === note) {
      skipDuplicate(live.billing, status.data);
      continue;
    }
    add(k, start, end, note, true, status.data);
  }
  for (const [name, list] of intervals) {
    list.sort((a, b) => a.start - b.start || a.end - b.end || Number(a.imported) - Number(b.imported));
    let prev: (typeof list)[number] | undefined;
    for (const item of list) {
      if (
        item.imported &&
        prev &&
        prev.start === item.start &&
        prev.end === item.end &&
        prev.note === item.note
      ) {
        skipDuplicate(prev.billing, item.billing);
        continue;
      }
      if (prev && item.start < prev.end)
        throw Error(
          'Overlapping time entries in ' + names.get(name) + '. Check running timers and CSV dates.',
        );
      if (item.imported)
        plan.entries.push({
          project: names.get(name)!,
          start: item.start,
          end: item.end,
          note: item.note,
          ...(item.billing && { billing: item.billing }),
        });
      prev = item;
    }
  }
  return plan;
}
