import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hour } from '../src/billing';
import type { ChartPoint } from '../src/billing-report';
import { minute } from '../src/duration';
import { addDays, summary, type Project } from '../src/model';
import { chartScale, projectSeries, trackedWeek, trendPath, withLiveTime } from '../src/report-graphs';

const projects = new Map<number, Project>();
for (let id = 1; id <= 7; id++) {
  projects.set(id, { id, name: 'Project ' + id, color: id % 3, icon: 1, archived: id === 3, pinned: false });
}
function point(byProject: ChartPoint['byProject']): ChartPoint {
  const p: ChartPoint = { byProject, tracked: 0, billable: 0, earnings: {} };
  for (const c of Object.values(byProject)) {
    p.tracked += c.tracked;
    p.billable += c.billable ?? 0;
    for (const [code, value] of Object.entries(c.earnings))
      p.earnings[code] = (p.earnings[code] ?? 0) + value;
  }
  return p;
}

test('Earnings keep currency changes, gaps and real zeros distinct from unpriced hours', () => {
  const points = [
    point({
      1: { tracked: hour, billable: hour, earnings: { USD: 900, EUR: 4500 } },
      2: { tracked: minute, earnings: {} },
      3: { tracked: hour, billable: hour, earnings: { USD: 1000 } },
    }),
    point({ 1: { tracked: hour, billable: hour, earnings: { EUR: 3100 } } }),
    point({ 1: { tracked: minute, billable: 0, earnings: { USD: 0 } } }),
  ];
  const usd = projectSeries(points, projects, 'earnings', 'USD');
  assert.deepEqual(
    usd.map((s) => [s.project.id, s.total]),
    [
      [3, 1000],
      [1, 900],
    ],
  );
  assert.deepEqual(usd[1].values, [900, undefined, 0]);
  assert.equal(trendPath(usd[1].values, 1800), 'M50 90 M250 180');
  assert.deepEqual(projectSeries(points, projects, 'earnings', 'EUR'), []); // One project matches the total.
  assert.deepEqual(
    projectSeries(points, projects, 'billable', '').map((s) => s.project.id),
    [1, 3],
  );
  assert.deepEqual(
    projectSeries(points, projects, 'tracked', '').map((s) => s.project.id),
    [1, 3, 2],
  );
});

test('The top five span the full range. Visibility never changes totals or project order', () => {
  const first = point(
    Object.fromEntries([...projects.keys()].map((id) => [id, { tracked: id * minute, earnings: {} }])),
  );
  const points = [first, point({ 1: { tracked: 7 * minute, earnings: {} } })];
  const initial = projectSeries(points, projects, 'tracked', '');
  const chosen = projectSeries(points, projects, 'tracked', '', { all: false, projects: { 3: true } });
  assert.deepEqual(
    initial.filter((s) => s.visible).map((s) => s.project.id),
    [1, 7, 6, 5, 4],
  );
  assert.notEqual(initial[0].dash, initial[1].dash);
  assert.deepEqual(
    chosen.filter((s) => s.visible).map((s) => s.project.id),
    [3],
  );
  assert.deepEqual(
    chosen.map((s) => s.total),
    initial.map((s) => s.total),
  );
  assert.equal(
    chosen.reduce((sum, s) => sum + s.total, 0),
    35 * minute,
  );
  assert.ok(projectSeries(points, projects, 'tracked', '', { all: true }).every((s) => s.visible));
});

test('The unpriced week uses local dates, splits overnight time and counts concurrent projects', () => {
  const start = new Date(2026, 2, 7).getTime();
  const midnight = addDays(start, 1);
  const now = midnight + 12 * minute;
  const points = trackedWeek(
    [
      { id: 1, projectId: 1, start: midnight - 5 * minute, end: midnight + 5 * minute, note: '' },
      { id: 2, projectId: 3, start: midnight, end: null, note: '' },
    ],
    start,
    now,
  );
  assert.deepEqual(
    points.map((d) => d.tracked),
    [5 * minute, 17 * minute, 0, 0, 0, 0, 0],
  );
  assert.equal(points[1].byProject[3].tracked, 12 * minute);
  assert.equal(points[2].day, new Date(2026, 2, 9).getTime());
  assert.equal(points[1].billable, 0);
  assert.deepEqual(points[1].earnings, {});
});

test('week buckets match individual local days across clock changes and partial sessions', () => {
  for (const [month, date] of [
    [2, 8],
    [10, 1],
    [8, 6],
    [9, 4],
    [3, 5],
  ]) {
    const from = new Date(2026, month, date - 1).getTime();
    const until = addDays(from, 7);
    const now = until + hour;
    const entries = [
      { id: 1, projectId: 1, start: from - hour, end: until + hour, note: '' },
      { id: 2, projectId: 2, start: addDays(from, 1) - minute, end: null, note: '' },
      { id: 3, projectId: 3, start: until, end: until + hour, note: '' },
      { id: 4, projectId: 3, start: from, end: from, note: '' },
      { id: 5, projectId: 2, start: from, end: from + minute, note: '' },
    ];
    for (const point of trackedWeek(entries, from, now)) {
      const expected = summary(entries, point.day, addDays(point.day, 1), now);
      assert.equal(point.tracked, expected.total);
      assert.deepEqual(
        point.byProject,
        Object.fromEntries([...expected.totals].map(([id, tracked]) => [id, { tracked, earnings: {} }])),
      );
    }
  }
});

test('Live ticks add only tracked time and leave the original report reusable', () => {
  const snapshot = point({ 1: { tracked: hour, billable: hour, earnings: { USD: 7000 } } });
  const running = [1, 2].map((id) => ({ id, projectId: id, start: hour, end: null, note: '' }));
  const tick = (elapsed: number) => withLiveTime(snapshot, summary(running, hour, 2 * hour, hour + elapsed));
  assert.equal(tick(0), snapshot);
  assert.equal(tick(minute).tracked, hour + 2 * minute);
  const current = tick(2 * minute);
  assert.equal(current.tracked, hour + 4 * minute);
  assert.equal(current.byProject[1].tracked, hour + 2 * minute);
  assert.equal(current.byProject[2].tracked, 2 * minute);
  assert.equal(current.billable, hour);
  assert.deepEqual(current.earnings, { USD: 7000 });
  assert.deepEqual(snapshot.byProject, { 1: { tracked: hour, billable: hour, earnings: { USD: 7000 } } });
});

test('Scale labels have distinct steps for an empty chart, short timers and fractional currencies', () => {
  for (const [peak, code] of [
    [0, undefined],
    [20_000, undefined],
    [minute * 4, undefined],
    [hour * 7, undefined],
    [3, 'JPY'],
    [4, 'USD'],
    [2, 'KWD'],
    [3_157_866, 'CHF'],
  ] as const) {
    const scale = chartScale(peak, code, 4);
    assert.ok(scale.top >= peak && scale.top > 0);
    assert.equal(new Set(Array.from({ length: 5 }, (_, i) => scale.axis(i * scale.step))).size, 5);
  }
});
