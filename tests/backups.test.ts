import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import {
  copyFileSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { recoverDatabase, isDamagedDatabase } from '../src/recovery';
import { Tracker } from '../src/store';
import { Backups, expiredAutos, readBackup } from '../src/backups';
import { Service } from '../src/service';
import { dayStart, type Action, type BackupItem } from '../src/model';

const restore = (svc: Service, b: Backups, token: string, resume: boolean) =>
  svc.restoreWith(async (revision) => {
    b.restore(token, resume, { revision, pending: null });
  });
const startTime = Date.parse('2026-12-13T13:00:00Z');
const hour = 3600000;
function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'tandem-backup-'));
  const file = join(dir, 'tandem.sqlite');
  let now = startTime;
  const clock = () => now;
  const store = new Tracker(file, clock);
  const svc = new Service(store, () => {});
  const b = new Backups(dir, store, clock);
  const state = () => svc.snapshot();
  const act = (a: Action) => svc.dispatch(state().revision, a);
  const project = (name: string, start = false) =>
    act({ kind: 'create', name, start, icon: 2, color: 1, pinned: true, mode: 'parallel' });
  const auto = () => b.automatic(state());
  const advance = (ms: number) => (now += ms);
  t.after(() => {
    svc.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return { b, store, svc, state, dir, file, auto, act, project, clock, advance };
}

test('automatic snapshots include committed WAL data and suppress idle duplicates across launches', (t) => {
  const { b, auto, state, project, advance, act, dir, store, clock } = fixture(t);
  assert.equal(auto(), false);
  project('Project A');
  act({ kind: 'archive', id: 1, archived: true });
  project('Project B', true);
  act({ kind: 'save', id: 1, projectId: 2, start: clock(), end: null, note: 'A private note' });
  act({ kind: 'settings', key: 'seconds', value: false });
  assert.equal(auto(), true);
  const first = b.status().items[0];
  const path = join(b.folder, first.file);
  assert.deepEqual(readdirSync(b.folder), [first.file]);
  const backup = readBackup(path);
  assert.deepEqual(backup.data, store.snapshot());
  assert.equal(backup.data.entries[0].note, 'A private note');
  assert.equal(backup.data.projects[0].archived, true);
  assert.equal(backup.data.settings.seconds, false);
  act({ kind: 'settings', key: 'connector', value: true });
  act({ kind: 'settings', key: 'control', value: true });
  advance(hour - 1);
  assert.equal(auto(), false);
  assert.equal(new Backups(dir, store, clock).automatic(state()), false);
  advance(1);
  assert.equal(auto(), true);
  const second = join(b.folder, b.status().items[0].file);
  const db = new DatabaseSync(second, { readOnly: true });
  try {
    assert.equal(
      db.prepare("SELECT count(*) AS n FROM preferences WHERE key IN ('connector','control')").get()?.n,
      0,
    );
  } finally {
    db.close();
  }
  advance(5);
  act({ kind: 'stopAll' });
  assert.equal(auto(), true);
  advance(36 * hour);
  assert.equal(auto(), false);
  assert.equal(b.status().items.length, 3);
  rmSync(join(b.folder, b.status().items[0].file));
  assert.equal(auto(), true);
  assert.equal(b.status().items.length, 3);
});

test('restore stops captured timers at copy time, revokes access, and leaves a reversible safety copy', async (t) => {
  const { b, project, svc, state, advance, act, file, store } = fixture(t);
  project('First', true);
  act({ kind: 'settings', key: 'shortcuts', value: false });
  act({ kind: 'settings', key: 'connector', value: true });
  act({ kind: 'settings', key: 'control', value: true });
  advance(45000);
  const saved = b.create('manual');
  advance(2 * hour);
  project('Second', true);
  act({ kind: 'settings', key: 'shortcuts', value: true });
  const before = store.snapshot();
  const preview = b.select(saved.file, state());
  assert.deepEqual(preview.running, ['First']);
  assert.equal(preview.projects, 1);
  assert.equal(preview.sessions, 1);
  await restore(svc, b, preview.token, false);
  assert.equal(state().entries[0].end, saved.created);
  assert.equal(state().projects.length, 1);
  assert.deepEqual(state().settings, { seconds: true, shortcuts: false, connector: false, control: false });
  await assert.rejects(restore(svc, b, preview.token, false), /Review/);
  const safety = b.status().items[0];
  assert.equal(safety.kind, 'safety');
  advance(30000);
  const undo = b.select(safety.file, state());
  assert.deepEqual(undo.running, ['First', 'Second']);
  await restore(svc, b, undo.token, true);
  assert.deepEqual(state().entries, before.entries);
  assert.deepEqual(state().projects, before.projects);
  assert.equal(state().settings.shortcuts, true);
  assert.equal(state().settings.connector, false);
  const connection = new Tracker(file);
  try {
    assert.deepEqual(connection.snapshot(), store.snapshot());
  } finally {
    connection.close();
  }
});

test('rejects invalid files, path traversal, tampering and file replacement without changing live data', async (t) => {
  const { b, dir, file, project, state, svc, store, advance } = fixture(t);
  project('Original');
  const saved = b.create('manual');
  const path = join(b.folder, saved.file);
  const external = join(dir, 'external.sqlite');
  copyFileSync(path, external);
  advance(hour);
  project('Another');
  const unchanged = store.snapshot();
  assert.throws(() => b.select('../' + saved.file, state()), /intact/);
  assert.throws(() => b.preview(file, state()), /intact/);
  const preview = b.preview(external, state());
  const alternate = b.create('manual');
  copyFileSync(join(b.folder, alternate.file), external);
  await assert.rejects(restore(svc, b, preview.token, false), /file changed/);
  const copy = new DatabaseSync(path);
  try {
    copy.exec("UPDATE projects SET name='Altered'");
  } finally {
    copy.close();
  }
  assert.throws(() => b.preview(path, state()), /intact/);
  writeFileSync(external, 'not a database');
  assert.throws(() => b.preview(external, state()), /intact/);
  assert.deepEqual(unchanged, store.snapshot());
  assert.equal(
    b.status().items.some((i) => i.kind === 'safety'),
    false,
  );
});

test('refuses a stale preview or a pending timer approval', async (t) => {
  const { b, state, svc, project, act } = fixture(t);
  project('First');
  const saved = b.create('manual');
  const old = b.select(saved.file, state());
  act({ kind: 'settings', key: 'connector', value: true });
  act({ kind: 'settings', key: 'control', value: true });
  await assert.rejects(restore(svc, b, old.token, false), /Review/);
  const request = svc.tool('Desktop helper', { op: 'start', id: 1 }, new AbortController().signal);
  const pending = state().pending!;
  const current = b.select(saved.file, state());
  await assert.rejects(restore(svc, b, current.token, false), /Review/);
  act({ kind: 'answer', request: pending.id, decision: 'deny' });
  await assert.rejects(request, /denied/);
  assert.equal(state().entries.length, 0);
  assert.equal(b.status().items.length, 1);
});

test('blocked safety backup and failed transaction leave current data intact, automatic backups retry', async (t) => {
  const { b, dir, store, project, svc, state, auto } = fixture(t);
  project('First');
  const saved = b.create('manual');
  const external = join(dir, 'external.sqlite');
  copyFileSync(join(b.folder, saved.file), external);
  project('Second');
  const current = store.snapshot();
  const preview = b.preview(external, state());
  renameSync(b.folder, join(dir, 'old'));
  writeFileSync(b.folder, 'cannot create directory');
  await assert.rejects(restore(svc, b, preview.token, false), /safety copy/);
  assert.deepEqual(store.snapshot(), current);
  assert.equal(auto(), true);
  assert.ok(b.status().warning);
  rmSync(b.folder);
  assert.equal(auto(), true);
  assert.equal(b.status().warning, '');
  assert.equal(b.status().items.length, 1);
  assert.throws(
    () =>
      store.replace({ ...current, projects: [current.projects[0], current.projects[0]] }, startTime, false),
    /UNIQUE/,
  );
  assert.deepEqual(store.snapshot(), current);
});

test('retention covers the latest ten plus a daily snapshot on each of thirty active days', () => {
  const items: BackupItem[] = [];
  for (let day = 0; day < 35; day++)
    for (let n = 0; n < 15; n++) {
      items.push({
        file: day + '-' + n,
        created: startTime - 48 * hour * day - 60000 * n,
        kind: 'auto',
        size: 10,
      });
    }
  items.push(
    { file: 'manual', created: 0, kind: 'manual', size: 10 },
    { file: 'safety', created: 0, kind: 'safety', size: 10 },
  );
  const expired = new Set(expiredAutos([...items].reverse()));
  const kept = items.filter((i) => !expired.has(i));
  assert.deepEqual(kept.slice(0, 10), items.slice(0, 10));
  assert.equal(new Set(kept.filter((i) => i.kind === 'auto').map((i) => dayStart(i.created))).size, 30);
  assert.deepEqual(
    kept.slice(10, 39).map((i) => i.file),
    Array.from({ length: 29 }, (_, i) => i + 1 + '-0'),
  );
  assert.deepEqual(
    kept.slice(39).map((i) => i.kind),
    ['manual', 'safety'],
  );
});

test('real cleanup leaves unrecognized files, manual copies, safety copies and damaged files alone', (t) => {
  const { b, project, advance, act, auto } = fixture(t);
  project('First');
  b.create('manual');
  b.create('safety');
  writeFileSync(join(b.folder, 'extra.sqlite'), 'unrelated');
  const damaged = 'Tandem-1000000000000-auto-00000000.sqlite';
  writeFileSync(join(b.folder, damaged), 'corrupt');
  for (let i = 0; i < 13; i++) {
    advance(60000);
    act({ kind: 'settings', key: 'seconds', value: i % 2 === 0 });
    auto();
  }
  const files = readdirSync(b.folder);
  assert.equal(files.length, 14);
  assert.ok(files.includes('extra.sqlite') && files.includes(damaged));
  assert.equal(b.status().items.filter((i) => i.kind !== 'auto').length, 2);
});

test('startup recovery preserves damaged SQLite files and ignores other startup errors', (t) => {
  const { b, project, dir, act, advance } = fixture(t);
  project('Restored timer', true);
  act({ kind: 'settings', key: 'connector', value: true });
  advance(15000);
  const saved = b.create('auto');
  const backup = join(b.folder, saved.file);
  const destination = mkdtempSync(join(dir, 'fresh-'));
  const live = join(destination, 'tandem.sqlite');
  writeFileSync(live, 'damaged data');
  assert.throws(() => new Tracker(live), isDamagedDatabase);
  assert.equal(isDamagedDatabase(Object.assign(Error('busy'), { errcode: 5 })), false);
  assert.equal(isDamagedDatabase(Error('failed')), false);
  assert.equal(
    recoverDatabase(destination, backup, () => 'cancel'),
    false,
  );
  assert.throws(() => recoverDatabase(destination, live, () => 'stop'), /intact/);
  assert.equal(readFileSync(live, 'utf8'), 'damaged data');
  writeFileSync(live + '-wal', 'preserve wal');
  writeFileSync(live + '-shm', 'preserve shm');
  assert.equal(
    recoverDatabase(destination, backup, (source) => {
      assert.equal(source.data.projects[0].name, 'Restored timer');
      return 'stop';
    }),
    true,
  );
  const original = join(
    destination,
    readdirSync(destination).find((f) => f.startsWith('Recovery-'))!,
    'tandem.sqlite',
  );
  assert.equal(readFileSync(original, 'utf8'), 'damaged data');
  assert.equal(readFileSync(original + '-wal', 'utf8'), 'preserve wal');
  assert.equal(readFileSync(original + '-shm', 'utf8'), 'preserve shm');
  const reopened = new Tracker(live);
  try {
    const result = reopened.snapshot();
    assert.equal(result.projects[0].name, 'Restored timer');
    assert.equal(result.entries[0].end, saved.created);
    assert.equal(result.settings.connector, false);
  } finally {
    reopened.close();
  }
});

test('a new installation can restore a copied backup, including its notes and archived projects', async (t) => {
  const { b, project, dir, act, advance } = fixture(t);
  project('Past work');
  act({ kind: 'save', projectId: 1, start: startTime - 120000, end: startTime, note: 'Work log' });
  act({ kind: 'archive', id: 1, archived: true });
  advance(5000);
  const destination = mkdtempSync(join(dir, 'second-computer-'));
  const live = join(destination, 'tandem.sqlite');
  const file = join(destination, 'my backup.sqlite');
  copyFileSync(join(b.folder, b.create('manual').file), file);
  const store = new Tracker(live);
  const backups = new Backups(destination, store);
  const svc = new Service(store, () => {});
  try {
    const preview = backups.preview(file, svc.snapshot());
    await restore(svc, backups, preview.token, false);
    assert.equal(svc.snapshot().projects[0].archived, true);
    assert.equal(store.snapshot().entries[0].note, 'Work log');
    const restored = svc.snapshot();
    const entries = [...restored.entries, ...svc.history(startTime, restored.revision)];
    assert.equal(entries[0].note, 'Work log');
    const undo = backups.status().items[0];
    assert.equal(undo.kind, 'safety');
    await restore(svc, backups, backups.select(undo.file, svc.snapshot()).token, false);
    assert.equal(svc.snapshot().entries.length, 0);
    assert.equal(svc.snapshot().projects.length, 0);
  } finally {
    svc.close();
  }
});
