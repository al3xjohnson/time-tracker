import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dayStart, weekStart, addDays, summary } from '../src/model';
import { duration, span, local, readLocal } from '../src/time-format';

test('Calendar boundaries contain each local hour exactly once, even on a midnight transition', () => {
  const before = process.env.TZ;
  try {
    for (const tz of [
      'America/Santiago',
      'America/Havana',
      'Atlantic/Azores',
      'Australia/Lord_Howe',
      'America/Chicago',
    ]) {
      process.env.TZ = tz;
      for (const date of [
        '2026-09-06',
        '2026-03-08',
        '2026-11-01',
        '2026-03-29',
        '2026-10-04',
        '2026-04-05',
        '2026-10-25',
      ]) {
        const noon = Date.parse(date + 'T12:00');
        for (const sunday of [false, true]) {
          const start = weekStart(noon, sunday),
            end = addDays(start, 7);
          assert.equal(new Date(start).getDay(), sunday ? 0 : 1);
          if (!sunday) assert.equal(new Date(start).getHours(), 0);
          assert.equal(dayStart(start), start);
          assert.equal(weekStart(end, sunday), end);
          let sum = 0;
          for (let d = 0; d < 7; d++) {
            const first = addDays(start, d),
              last = addDays(first, 1);
            assert.equal(weekStart(first, sunday), start, tz + date);
            assert.equal(weekStart(last - 1, sunday), start, tz + date);
            assert.equal(dayStart(last), last);
            const rows = [{ id: 1, projectId: 1, start, end, note: '' }];
            sum += summary(rows, first, last, end).elapsed;
          }
          assert.equal(sum, end - start);
        }
      }
    }
    process.env.TZ = 'America/Chicago';
    assert.ok(Number.isNaN(readLocal('2026-03-08T02:35')));
    const repeat = Date.parse('2026-11-01T01:26:00-06:00');
    assert.equal(readLocal('2026-11-01T01:26', repeat), repeat);
    assert.equal(local(readLocal('2026-07-08T08:33')), '2026-07-08T08:33:00');
    assert.equal(local(readLocal('2026-07-08T08:33:47')), '2026-07-08T08:33:47');
    assert.ok(Number.isNaN(readLocal('2026-02-30T08:33:47')));
    assert.equal(span(-400), '0h 00m');
    assert.equal(span(1), '< 1m');
    assert.equal(span(3600000), '1h 00m');
    assert.equal(duration(1001), '00:00:01');
    assert.equal(duration(-40, false), '00:00');
  } finally {
    if (before === undefined) delete process.env.TZ;
    else process.env.TZ = before;
  }
});
