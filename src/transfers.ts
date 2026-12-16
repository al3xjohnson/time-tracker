import { projectDefaults } from './project-style';
import { projectFields } from './validation';
import { parse } from 'csv-parse/sync';
import * as z from 'zod';
import { projectKey, type Data, type Project, type Entry } from './model';

type NewProject = Omit<Project, 'id'>;
type Session = Pick<Entry, 'start' | 'note'> & { project: string; end: number };
export type ImportPlan = { projects: NewProject[]; entries: Session[]; skipped: number };
const fields = ['Project', 'Start', 'End', 'Note', 'Color', 'Icon', 'Pinned', 'Archived', 'Running'];
const dangerous = /^(?:['\t\r\n]|\s*[=+@-])/;
const readCell = (text: string) =>
  text.startsWith("'") && dangerous.test(text.slice(1)) ? text.slice(1) : text;
// Match SQLite NOCASE for existing project names.
const key = projectKey;
// This format quotes every string, including empty ones. Escape formulas
// before doubling embedded quotes, as in the original spreadsheet export.
export function quotedCell(text: string) {
  if (!text) return '""';
  const escaped = text.includes('"') ? text.replaceAll('"', '""') : text;
  return '"' + (dangerous.test(text) ? "'" : '') + escaped + '"';
}
export function exportCSV(data: Data, now: number) {
  const blocks: string[] = [];
  writeCSV(data, now, (block) => blocks.push(block));
  return blocks.join('');
}

export function writeCSV(
  data: { projects: Project[]; entries: Iterable<Entry> },
  now: number,
  write: (block: string) => void,
) {
  const projects = new Map(
    data.projects.map((p) => [
      p.id,
      {
        name: quotedCell(p.name),
        settings: [+p.color, +p.icon, +p.pinned, +p.archived].join(','),
        seen: false,
      },
    ]),
  );
  write('\uFEFF' + fields.map(quotedCell).join(',') + '\r\n');
  const lines: string[] = [];
  // Each entry has two timestamps. Reuse the formatter's Date in this export only.
  const timestamp = new Date(0);
  function iso(ms: number) {
    timestamp.setTime(ms);
    return timestamp.toISOString();
  }
  const row = (id: number, e?: Entry) => {
    const p = projects.get(id)!;
    p.seen = true;
    const start = e ? iso(e.start) : '';
    const end = e ? iso(e.end ?? Math.max(now, e.start)) : '';
    lines.push(
      `${p.name},"${start}","${end}",${quotedCell(e?.note ?? '')},${p.settings},${+(e?.end === null)}\r\n`,
    );
    // Bound the output buffer even when exporting the entire history.
    if (lines.length === 512) {
      write(lines.join(''));
      lines.length = 0;
    }
  };
  let sessions = 0;
  for (const entry of data.entries) {
    row(entry.projectId, entry);
    sessions++;
  }
  for (const [id, p] of projects) if (!p.seen) row(id);
  if (lines.length) write(lines.join(''));
  return sessions;
}

const timestamp = z.iso.datetime({ offset: true });
const projectSchema = z.object(projectFields);
type ImportSource = {
  projects: Project[];
  entries: Entry[] | ((project: number, from: number, until: number) => Entry[]);
};
type Interval = { start: number; end: number; note: string; imported: boolean; running: boolean };
// Group nearby CSV records into a single read. A pair of dates years apart
// should not load everything between them. The one-day gap groups reads
// while preserving the exact overlap and duplicate checks below.
function* existingEntries(
  entries: ImportSource['entries'],
  projects: Map<number, string>,
  intervals: Map<string, Interval[]>,
) {
  if (Array.isArray(entries)) {
    yield* entries;
    return;
  }
  for (const [id, name] of projects) {
    const ranges = intervals.get(name);
    if (!ranges) continue;
    ranges.sort((a, b) => a.start - b.start);
    let previousEnd = -Infinity;
    let i = 0;
    // The caller appends existing entries as we yield them. Only imported
    // intervals determine which ranges to read.
    const count = ranges.length;
    while (i < count) {
      const first = ranges[i].start;
      let last = ranges[i++].end;
      while (i < count && ranges[i].start <= last + 86400000) last = Math.max(last, ranges[i++].end);
      for (const e of entries(id, first, last)) {
        // A session spanning the gap was included in the previous window.
        if (e.start > previousEnd) yield e;
      }
      previousEnd = last;
    }
  }
}
const maxImportRows = 250_000;
export function planImport(text: string | Buffer, data: ImportSource, now: number): ImportPlan {
  const plan: ImportPlan = { projects: [], entries: [], skipped: 0 };
  const names = new Map<string, string>();
  const defaults = projectDefaults(data.projects);
  const byId = new Map<number, string>();
  for (const project of data.projects) {
    const k = key(project.name);
    names.set(k, project.name);
    byId.set(project.id, k);
  }
  const intervals = new Map<string, Interval[]>();
  // Exports often repeat the same project on thousands of rows. Reuse
  // only exact input strings that have already passed name validation.
  const keys = new Map<string, string>();

  const formatError =
    'Use a Project column and, for time entries, both Start and End. See the Clockstitch CSV format.';
  let columns: Record<string, number> | undefined;
  let record = 0;
  let problem: Error | undefined;
  function fail(message: string): never {
    problem = Error(message);
    throw problem;
  }
  function bad(): never {
    fail('Invalid CSV record ' + record + '. Check the project, dates, note and project settings.');
  }
  // Consume one row at a time. Abort on the first error, before any
  // database lookups, and release the parser's copy of each valid row.
  function accept(row: string[]): undefined {
    if (!columns) {
      const headers = row.map((s) => s.trim().toLowerCase());
      if (
        !headers.includes('project') ||
        new Set(headers).size !== headers.length ||
        headers.some((h) => !fields.some((f) => f.toLowerCase() === h)) ||
        headers.includes('start') !== headers.includes('end')
      )
        fail(formatError);
      columns = Object.fromEntries(headers.map((name, i) => [name, i]));
      return;
    }
    if (++record > maxImportRows)
      fail('This CSV has too many records. Split imports into files of 250,000 rows or fewer.');
    const index = columns;
    const cell = (name: string) => row[index[name]] ?? '';
    const raw = readCell(cell('project'));
    let k = keys.get(raw);
    if (k === undefined) {
      const name = projectFields.name.safeParse(raw);
      if (!name.success) return bad();
      k = key(name.data);
      keys.set(raw, k);
      if (!names.has(k)) {
        const nextIndex = data.projects.length + plan.projects.length;
        const fallback = defaults.next(nextIndex);
        const colorRaw = cell('color'),
          iconRaw = cell('icon');
        const options = projectSchema.safeParse({
          name: name.data,
          color: colorRaw ? Number(colorRaw) : fallback.color,
          icon: iconRaw ? Number(iconRaw) : fallback.icon,
          pinned: cell('pinned') === '1',
        });
        if (!options.success || !/^[01]?$/.test(cell('pinned')) || !/^[01]?$/.test(cell('archived')))
          return bad();
        const project = { ...options.data, archived: cell('archived') === '1' };
        defaults.record(project);
        plan.projects.push(project);
        names.set(k, name.data);
      }
    }
    const from = cell('start'),
      to = cell('end'),
      note = readCell(cell('note'));
    if (!from && !to && !note) return;
    if (!timestamp.safeParse(from).success || !timestamp.safeParse(to).success || note.length > 500)
      return bad();
    const start = Date.parse(from),
      end = Date.parse(to);
    // The exported Running flag distinguishes timer snapshots (which can be
    // instantaneous) from hand-entered intervals requiring a positive duration.
    const flag = cell('running');
    if (!/^[01]?$/.test(flag) || !(start >= 0 && start <= end && end <= now) || (start === end && !flag))
      return bad();
    const list = intervals.get(k) ?? [];
    list.push({ start, end, note, imported: true, running: flag === '1' });
    intervals.set(k, list);
  }

  try {
    parse(text, { bom: true, skip_empty_lines: true, max_record_size: 8192, on_record: accept });
  } catch {
    if (problem) throw problem;
    throw Error('Malformed CSV. Check quotes and column counts.');
  }
  if (!columns) throw Error(formatError);
  if (!intervals.size) return plan;
  const entries = existingEntries(data.entries, byId, intervals);
  const active = new Map<string, Entry>();
  for (const e of entries) {
    const name = byId.get(e.projectId)!;
    const list = intervals.get(name);
    if (!list) continue;
    list.push({ start: e.start, end: e.end ?? Infinity, note: e.note, imported: false, running: false });
    if (e.end === null) active.set(name, e);
  }
  for (const [name, list] of intervals) {
    const live = active.get(name);
    list.sort((a, b) => a.start - b.start || a.end - b.end || Number(a.imported) - Number(b.imported));
    let prev: Interval | undefined;
    // Several instant stops can share a timestamp. The date index and the
    // full snapshot may return them in different orders, so compare all notes
    // at that instant. A positive-duration entry cannot have such a tie.
    const instantNotes = new Set<string>();
    for (const item of list) {
      if (item.running && live?.start === item.start && live.note === item.note) {
        plan.skipped++;
        continue;
      }
      const instant = item.start === item.end;
      if (instant && prev?.start !== item.start) instantNotes.clear();
      if (
        item.imported &&
        (instant
          ? instantNotes.has(item.note)
          : prev?.start === item.start && prev.end === item.end && prev.note === item.note)
      ) {
        plan.skipped++;
        continue;
      }
      if (prev && item.start < prev.end)
        throw Error(
          'Overlapping time entries in ' + names.get(name) + '. Check running timers and CSV dates.',
        );
      if (instant) instantNotes.add(item.note);
      if (item.imported)
        plan.entries.push({ project: names.get(name)!, start: item.start, end: item.end, note: item.note });
      prev = item;
    }
  }
  return plan;
}
