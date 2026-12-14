import { addDays, type Entry } from './model';

export const minute = 60000;
export type TimeRange = { start: number; end: number };
export type DurationFields = { hours: string; minutes: string };

export function splitDuration(ms: number): DurationFields {
  return { hours: String(Math.floor(ms / (60 * minute))), minutes: String(Math.floor(ms / minute) % 60) };
}

export function durationMs({ hours, minutes }: DurationFields) {
  const h = hours.trim().replace(',', '.'),
    m = minutes.trim();
  if (h && !/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(h)) return;
  if ((m && !/^\d{1,2}$/.test(m)) || Number(m) > 59) return;
  if (!Number.isInteger(Number(h)) && Number(m)) return;
  const ms = Math.round(Number(h) * 60 + Number(m)) * minute;
  if (Number.isSafeInteger(ms) && ms > 0 && ms <= 8640000000000000) return ms;
}

// Find a continuous gap for a new entry in the selected local day. Other
// projects may run concurrently. Editing an existing session never moves it.
export function suggestRange(
  entries: Entry[],
  projectId: number,
  day: number,
  now: number,
  ms: number,
): TimeRange | undefined {
  const until = addDays(day, 1);
  const limit = Math.min(until, Math.floor(now / minute) * minute);
  if (ms <= 0 || ms > limit - day) return;
  const target = new Date(day);
  target.setHours(9, 0, 0, 0);
  const preferred = until > now ? limit - ms : target.getTime();
  const busy = entries
    .filter((e) => e.projectId === projectId && e.start < limit && (e.end ?? Infinity) > day)
    .sort((a, b) => a.start - b.start);
  let cursor = day,
    best: TimeRange | undefined;
  function consider(end: number) {
    if (end - cursor < ms) return;
    const start = Math.max(cursor, Math.min(end - ms, preferred));
    if (!best || Math.abs(start - preferred) < Math.abs(best.start - preferred))
      best = { start, end: start + ms };
  }
  for (const e of busy) {
    consider(Math.floor(e.start / minute) * minute);
    cursor = Math.max(cursor, Math.ceil((e.end ?? limit) / minute) * minute);
  }
  consider(limit);
  return best;
}
