import { test } from 'node:test';
import assert from 'node:assert/strict';
import { editBounds, minute, planDurationEdit } from '../src/duration';
import type { Entry } from '../src/model';
import { Tracker } from '../src/store';

const now = new Date(2026, 6, 15, 10, 0, 0, 123).getTime();
const at = (minutes: number) => now + minutes * minute;
const range = (from: number, to: number) => ({ start: at(from), end: at(to) });
const fixed = range(-15, 0);
const entry = (id: number, start: number, end: number | null, projectId = 1): Entry => ({
  id,
  projectId,
  start: at(start),
  end: end === null ? null : at(end),
  note: '',
});
const open = editBounds([], 1, 1, fixed);

test('duration corrections keep the start whenever possible and otherwise keep the exact stop', () => {
  assert.deepEqual(planDurationEdit(fixed, 5 * minute, now, open), { range: range(-15, -10) });
  assert.deepEqual(planDurationEdit(fixed, 15 * minute, now, open), { range: fixed });
  assert.deepEqual(planDurationEdit(fixed, 30 * minute, at(15), open), { range: range(-15, 15) });
  assert.deepEqual(planDurationEdit(fixed, 30 * minute, now, open), {
    range: range(-30, 0),
    blockedBy: 'future',
  });
  assert.deepEqual(planDurationEdit(range(0, 0), minute, now, open).range, range(-1, 0));
});

test('ignore self and other projects, allow adjacency, respect running timers and subsecond gaps', () => {
  const rows = [entry(1, -15, 0), entry(2, -40, -30), entry(3, 5, null), entry(4, -90, null, 2)];
  const bounds = editBounds(rows, 1, 1, fixed);
  assert.deepEqual(bounds, { earliest: at(-30), latest: at(5) });
  assert.deepEqual(planDurationEdit(fixed, 20 * minute, at(30), bounds), { range: range(-15, 5) });
  assert.deepEqual(planDurationEdit(fixed, 30 * minute, at(30), bounds), {
    range: range(-30, 0),
    blockedBy: 'overlap',
  });
  const tight = editBounds([...rows, { ...rows[1], id: 5, end: at(-30) + 1 }], 1, 1, fixed);
  assert.deepEqual(planDurationEdit(fixed, 30 * minute, at(30), tight), {
    blockedBy: 'overlap',
    maximum: 29 * minute,
  });
  assert.deepEqual(planDurationEdit(fixed, 29 * minute, at(30), tight).range, range(-29, 0));
});

test('offer the longest duration at either endpoint, never move both to fill a gap', () => {
  const bounds = { earliest: at(-20), latest: at(10) };
  assert.deepEqual(planDurationEdit(fixed, 30 * minute, now, bounds), {
    blockedBy: 'future',
    maximum: 20 * minute,
  });
  assert.deepEqual(planDurationEdit(fixed, 30 * minute, at(15), bounds), {
    blockedBy: 'overlap',
    maximum: 25 * minute,
  });
  assert.deepEqual(planDurationEdit(fixed, 25 * minute, at(15), bounds).range, range(-15, 10));
  // An entry on a different destination project can cover one or both anchors.
  const rows = [entry(3, -14, -9, 2), entry(4, -20, null, 3)];
  assert.equal(planDurationEdit(fixed, 30 * minute, now, editBounds(rows, 2, 1, fixed)).maximum, 9 * minute);
  assert.equal(planDurationEdit(fixed, 30 * minute, now, editBounds(rows, 3, 1, fixed)).maximum, 0);
});

test('cross date and DST boundaries using elapsed milliseconds without rounding either anchor', () => {
  for (const end of [
    '2026-05-18T00:05:00.123-05:00',
    '2026-03-08T03:10:00.123-05:00',
    '2026-11-01T01:10:00.123-06:00',
  ]) {
    const stop = Date.parse(end);
    const original = { start: stop - 15 * minute - 579, end: stop };
    assert.deepEqual(planDurationEdit(original, 30 * minute, stop, open).range, {
      start: stop - 30 * minute,
      end: stop,
    });
  }
});

test('a clock correction or extreme duration cannot produce future or negative timestamps', () => {
  assert.deepEqual(planDurationEdit(fixed, 20 * minute, at(-1), open), {
    blockedBy: 'future',
    maximum: 14 * minute,
  });
  assert.equal(planDurationEdit(fixed, 8640000000000000, now, open).range, undefined);
});

test('historical bounds include a hidden Sunday entry and the offered maximum saves exactly', (t) => {
  const db = new Tracker(':memory:', () => now);
  t.after(() => db.close());
  db.commit({ kind: 'create', name: 'Studio', color: 1, icon: 0, pinned: false, start: false });
  const monday = new Date(2024, 0, 15, 0, 0, 0, 250).getTime();
  const save = (from: number, to: number, note: string) =>
    db.commit({
      kind: 'save',
      projectId: 1,
      start: monday + from * minute,
      end: monday + to * minute,
      note,
    });
  save(-60, -30, 'Sunday');
  save(-1, 1, 'Overnight');
  save(1, 2, 'Monday');
  const week = db.history(monday, db.currentSince());
  assert.deepEqual(
    week.map((e) => e.note),
    ['Monday', 'Overnight'],
  );
  const { id, start, end } = week[1];
  assert.ok(end);
  const bounds = db.editBounds(1, id, start, end);
  assert.deepEqual(bounds, editBounds(db.snapshot().entries, 1, id, { start, end }));
  const { maximum } = planDurationEdit({ start, end }, 90 * minute, now, bounds);
  assert.equal(maximum, 31 * minute);
  const { range } = planDurationEdit({ start, end }, maximum, now, bounds);
  assert.ok(range);
  db.commit({ kind: 'save', id, projectId: 1, ...range, note: 'Overnight' });
  assert.deepEqual({ ...db.entry(id) }, { ...week[1], start: monday - 30 * minute });
});
