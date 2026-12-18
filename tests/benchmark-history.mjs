// Optional CPU and disk comparison. Use the same script on both revisions.
// The regular desktop performance suite and its latency limits run separately.
import assert from 'node:assert/strict';
import { statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { tempHome, clean } from './desktop-fixture.mjs';

const require = createRequire(import.meta.url);
const { Tracker } = require('../src/store.ts');
const { Service } = require('../src/service.ts');
const { TransferFiles } = require('../src/transfer-files.ts');
const { Backups, readBackup } = require('../src/backups.ts');
const home = await tempHome();
const file = join(home, 'clockstitch.sqlite');
const size = process.argv.includes('--million') ? 1_000_000 : 100_000;
const budget = process.argv.includes('--budget');
const projects = budget ? 1000 : 10;
const day = 86400000;
const now = budget ? Math.floor(Date.now() / day) * day : Date.UTC(2025, 11, 1);
const metrics = {};
function measure(label, fn, count = 31) {
  fn();
  const samples = [];
  let value;
  for (let i = 0; i < count; i++) {
    const start = performance.now();
    value = fn();
    samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  metrics[label] = { samples: count, medianMs: +samples[Math.floor(count / 2)].toFixed(4) };
  return value;
}

function seed() {
  new Tracker(file).close();
  const db = new DatabaseSync(file);
  try {
    db.exec('BEGIN');
    const project = db.prepare('INSERT INTO projects(name,color,icon,pinned) VALUES(?,0,1,0)');
    for (let i = 1; i <= projects; i++) project.run('Project ' + i);
    const row = db.prepare('INSERT INTO sessions(projectId,start,end) VALUES(?,?,?)');
    for (let i = 0; i < size; i++) {
      const start = now - Math.ceil((size - i) / 200) * day + (i % 200) * 180000;
      row.run(1 + (i % projects), start, start + 120000);
    }
    if (budget) {
      const { initialTerms } = require('../src/billing-model.ts');
      const terms = {
        ...initialTerms,
        budget: {
          period: 'lifetime',
          basis: 'tracked',
          minutes: 6000,
          overage: 'warn',
          desktop: false,
          thresholds: [80, 100],
        },
      };
      // The last session belongs to the budgeted project in every time zone.
      db.prepare('INSERT INTO billing_policies(projectId,effective,terms) VALUES(?,?,?)').run(
        projects,
        '2000-01-01',
        JSON.stringify(terms),
      );
    }
    db.exec('COMMIT');
  } finally {
    db.close();
  }
}

// Peak RSS is process-wide. Only time one full-file operation per process,
// and capture its peak before the separate verification reads.
function measurePeak(store, operation) {
  const backups = new Backups(home, store);
  const files = new TransferFiles(store, backups);
  const csv = join(home, 'export.csv');
  const started = performance.now();
  const result = operation === 'backup' ? backups.create('manual') : files.write(csv);
  const ms = performance.now() - started;
  const peakMiB = process.resourceUsage().maxRSS / 1024;
  if (operation === 'backup')
    assert.equal(readBackup(join(backups.folder, result.file)).data.entries.length, size);
  else {
    assert.equal(result.sessions, size);
    assert.ok(statSync(csv).size > 0);
  }
  console.log(JSON.stringify({ size, operation, ms: +ms.toFixed(2), peakMiB: +peakMiB.toFixed(1) }));
}

// Include backup creation in the process peak, but time preview and
// restore separately. Restore into an empty disposable profile.
function measureRestore(store) {
  const backups = new Backups(home, store);
  const saved = backups.create('manual');
  const target = new Tracker(join(home, 'target.sqlite'), () => now);
  try {
    const destination = new Backups(home, target);
    const state = { revision: 1, pending: null };
    const start = performance.now();
    const preview = destination.select(saved.file, state);
    const previewMs = performance.now() - start;
    assert.equal(preview.sessions, size);
    assert.deepEqual(preview.running, []);
    const restoring = performance.now();
    destination.restore(preview.token, true, state);
    const restoreMs = performance.now() - restoring;
    const peakMiB = process.resourceUsage().maxRSS / 1024;
    assert.deepEqual(target.entry(1), store.entry(1));
    assert.deepEqual(target.entry(size), store.entry(size));
    assert.equal(target.snapshot().entries.length, size);
    console.log(
      JSON.stringify({
        size,
        previewMs: +previewMs.toFixed(2),
        restoreMs: +restoreMs.toFixed(2),
        peakMiB: +peakMiB.toFixed(1),
      }),
    );
  } finally {
    target.close();
  }
}

// A lifetime allowance on one project should not load every other project's
// entire history. Include both the SQLite read and the report calculation.
async function measureBudget(store) {
  const { loadPeriod, report } = require('../src/billing-report.ts');
  const { loadMeters } = require('../src/budget.ts');
  const query = { day: store.entry(size).start, period: 'day' };
  let rows;
  const daily = measure(
    'Day report',
    () => {
      const data = loadPeriod(store, query);
      rows = data.entries.length;
      return report(data, query, now);
    },
    3,
  );
  const meters = measure('Budget usage', () => loadMeters(store, now), 3);
  assert.equal(meters.length, 1);
  assert.equal(meters[0].used, (size / projects) * 120000);
  assert.equal(daily.projects.find((p) => p.projectId === projects)?.meter?.used, meters[0].used);
  const expected = store
    .entriesBetween(daily.from, daily.until)
    .reduce((ms, e) => ms + Math.min(e.end, daily.until) - Math.max(e.start, daily.from), 0);
  assert.ok(expected > 0);
  assert.equal(daily.totals.tracked, expected);
  // Include the real worker round trip on an unchanged database, separately
  // from the fresh snapshot and calculation above.
  const { BackupClient } = require('../src/backup-client.ts');
  const client = new BackupClient(home, join(import.meta.dirname, 'backup-worker.mjs'));
  try {
    const samples = [];
    for (let i = 0; i < 6; i++) {
      const start = performance.now();
      const result = await client.run({ kind: 'meters', now });
      if (i) samples.push(performance.now() - start);
      assert.deepEqual(result.meters, meters);
    }
    samples.sort((a, b) => a - b);
    metrics['Worker budget usage'] = { samples: samples.length, medianMs: +samples[2].toFixed(4) };
  } finally {
    await client.terminate();
  }
  console.log(JSON.stringify({ size, projects, rows, tracked: daily.totals.tracked, metrics }));
}

async function measureHistory(store) {
  const entry = store.entry(size / 10 + 1);
  const recent = store.entry(size);
  const { start, end } = entry;
  const bounds = measure('Edit bounds', () => store.editBounds(entry.projectId, entry.id, start, end));
  assert.deepEqual(bounds, {
    earliest: store.entry(entry.id - 10).end,
    latest: store.entry(entry.id + 10).start,
  });
  const found = measure('Older interval', () => store.entriesBetween(start, end));
  assert.deepEqual(
    found.map((e) => e.id),
    [entry.id],
  );
  assert.equal(measure('Older day', () => store.entriesBetween(start, start + day)).length, 200);
  let edits = 0;
  measure('Recent note', () =>
    store.commit({ kind: 'save', ...recent, note: ++edits % 2 ? 'Edit' : 'Edited' }),
  );
  assert.equal(store.entry(size).note, 'Edited');

  const csv = join(home, 'preview.csv');
  const iso = (n) => new Date(n).toISOString();
  writeFileSync(
    csv,
    [
      'Project,Start,End',
      ['Project 1', iso(start), iso(end)].join(','),
      ['Project 1', iso(end), iso(end + 60000)].join(','),
    ].join('\r\n'),
  );
  const backups = new Backups(home, store);
  const files = new TransferFiles(store, backups);
  const preview = measure('Two-row CSV preview', () => files.prepare(csv), 9);
  assert.deepEqual(preview, { projects: 0, sessions: 1, skipped: 1 });
  const distant = store.entry(size - 9);
  writeFileSync(
    csv,
    [
      'Project,Start,End',
      ['Project 1', iso(distant.start), iso(distant.end)].join(','),
      ['Project 1', iso(start), iso(end)].join(','),
    ].join('\r\n'),
  );
  const sparse = measure('Distant CSV preview', () => files.prepare(csv), 9);
  assert.deepEqual(sparse, { projects: 0, sessions: 0, skipped: 2 });
  files.cancel();

  // A million-row export exceeds the supported 64 MB import size.
  if (size === 100_000) {
    const saved = measure('Manual backup', () => backups.create('manual'), 3);
    const copy = measure('Read and validate backup', () => readBackup(join(backups.folder, saved.file)), 3);
    assert.equal(copy.data.entries.length, size);
    const exported = measure('CSV file export', () => files.write(csv), 3);
    assert.equal(exported.sessions, size);
    const whole = measure('Full CSV preview', () => files.prepare(csv), 3);
    assert.deepEqual(whole, { projects: 0, sessions: 0, skipped: size });
    files.cancel();
  }

  store.commit({ kind: 'connect', name: 'Benchmark', access: 'routine' });
  const service = new Service(store, () => {});
  const code = service.connectionCode(1);
  const signal = new AbortController().signal;
  for (let id = 1; id <= 10; id++) {
    await service.tool('Local MCP', { op: 'start', id }, signal, code);
    await service.tool('Local MCP', { op: 'stop', id }, signal, code);
  }
  const activity = measure('Recent activity', () => store.connections.recent());
  assert.equal(activity.length, 20);
  const dispatch = (kind) => service.dispatch(service.snapshot().revision, { kind, id: 1 });
  measure('Start and stop with activity', () => {
    dispatch('start');
    dispatch('stop');
  });
  assert.equal(
    service.snapshot().entries.some((e) => e.end === null),
    false,
  );
  console.log(JSON.stringify({ size, metrics }));
}

let store;
try {
  const modes = ['backup', 'export', 'restore'].filter((mode) => process.argv.includes('--peak-' + mode));
  assert.ok(modes.length + Number(budget) <= 1, 'Choose one file operation or the budget benchmark');
  seed();
  store = new Tracker(file, () => now);
  if (modes[0] === 'restore') measureRestore(store);
  else if (modes.length) measurePeak(store, modes[0]);
  else if (budget) await measureBudget(store);
  else await measureHistory(store);
} finally {
  store?.close();
  await clean(home);
}
