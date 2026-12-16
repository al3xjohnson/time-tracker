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
const day = 86400000;
const now = Date.UTC(2025, 11, 1);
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
    for (let i = 1; i <= 10; i++) project.run('Project ' + i);
    const row = db.prepare('INSERT INTO sessions(projectId,start,end) VALUES(?,?,?)');
    for (let i = 0; i < size; i++) {
      const start = now - Math.ceil((size - i) / 200) * day + (i % 200) * 180000;
      row.run(1 + (i % 10), start, start + 120000);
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
  const modes = ['backup', 'export'].filter((mode) => process.argv.includes('--peak-' + mode));
  assert.ok(modes.length <= 1, 'Choose one peak measurement per process');
  seed();
  store = new Tracker(file, () => now);
  if (modes.length) measurePeak(store, modes[0]);
  else await measureHistory(store);
} finally {
  store?.close();
  await clean(home);
}
