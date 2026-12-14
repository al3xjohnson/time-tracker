import { test } from 'node:test';
import assert from 'node:assert/strict';
import { durationMs, minute, splitDuration, suggestRange } from '../src/duration';
import { addDays, type Entry } from '../src/model';
const hour = 60 * minute;
const day = new Date(2026, 0, 8).getTime();
const tomorrow = addDays(day, 1);
test('duration entry accepts decimal hours or whole hours and minutes and rejects ambiguous values', () => {
  const read = (hours: string, minutes = '') => durationMs({ hours, minutes });
  assert.equal(read('1.5'), 90 * minute);
  assert.equal(read('1,75'), 105 * minute);
  assert.equal(read('1', '45'), 105 * minute);
  assert.equal(read('', '5'), 5 * minute);
  assert.equal(read('.25'), 15 * minute);
  assert.equal(read('1.3333'), 80 * minute);
  for (const [h, m] of [
    ['', ''],
    ['-1', ''],
    ['1', '60'],
    ['', '1.5'],
    ['1.5', '30'],
    ['1:30', ''],
    ['0', '0'],
    ['1e7', ''],
    ['99999999999', ''],
  ])
    assert.equal(read(h, m), undefined);
  assert.deepEqual(splitDuration(28 * hour + 4 * minute + 554), { hours: '28', minutes: '4' });
});
test('new hours use a free interval on the chosen local day without changing another session', () => {
  const record = (from: number, until: number | null, projectId = 1): Entry => ({
    id: 1,
    projectId,
    start: day + from * hour,
    end: until === null ? null : day + until * hour,
    note: '',
  });
  const range = (start: number, end: number) => ({ start: day + start * hour, end: day + end * hour });
  assert.deepEqual(suggestRange([], 1, day, tomorrow, 2 * hour), range(9, 11));
  assert.deepEqual(suggestRange([], 1, day, day + 12 * hour + 1234, 2 * hour), range(10, 12));
  assert.deepEqual(
    suggestRange([record(9, 10), record(7, 9), record(10, null, 2)], 1, day, tomorrow, hour),
    range(10, 11),
  );
  assert.deepEqual(suggestRange([record(10, null)], 1, day, tomorrow, 2 * hour), range(8, 10));
  assert.deepEqual(suggestRange([record(7, 8), record(15, 16)], 1, day, tomorrow, hour), range(9, 10));
  assert.equal(suggestRange([record(-2, null)], 1, day, tomorrow, hour), undefined);
  assert.equal(suggestRange([], 1, day, day + hour, 2 * hour), undefined);
  assert.equal(suggestRange([], 1, day, tomorrow, 0), undefined);
  assert.equal(suggestRange([], 1, day, tomorrow, 25 * hour), undefined);
});
test('duration suggestions use the midnight boundary on short and long DST days', () => {
  const tz = process.env.TZ;
  try {
    process.env.TZ = 'America/Chicago';
    for (const date of [new Date(2026, 2, 8), new Date(2026, 10, 1)]) {
      const start = date.getTime(),
        end = addDays(start, 1);
      assert.deepEqual(suggestRange([], 1, start, end, end - start), { start, end });
      assert.equal(suggestRange([], 1, start, end, end - start + minute), undefined);
    }
  } finally {
    if (tz === undefined) delete process.env.TZ;
    else process.env.TZ = tz;
  }
});
