import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Tracker } from '../src/store';
import { Service } from '../src/service';
import { Backups, readBackup } from '../src/backups';
import { ordered, type Action } from '../src/model';

const now = Date.parse('2026-12-13T13:00:00Z');
// Close every connection before cleanup: Windows cannot delete an open SQLite file.
function query(file: string, sql: string) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    return db.prepare(sql).all();
  } finally {
    db.close();
  }
}
const schema = (file: string) => query(file, 'PRAGMA user_version')[0].user_version;
function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'clockstitch-order-'));
  const file = join(dir, 'clockstitch.sqlite');
  const store = new Tracker(file, () => now);
  const svc = new Service(store, () => {});
  const b = new Backups(dir, store, () => now);
  const state = () => svc.snapshot();
  const act = (a: Action) => svc.dispatch(state().revision, a);
  const names = () => ordered(state().projects).map((p) => p.name);
  const ids = (...list: string[]) => list.map((name) => state().projects.find((p) => p.name === name)!.id);
  for (const name of ['A', 'B', 'C']) act({ kind: 'create', name, color: 0, icon: 0, start: false });
  t.after(() => {
    svc.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return { b, file, store, svc, state, act, names, ids };
}

test('new projects go to the bottom and a reorder sets the whole active list', (t) => {
  const { act, names, ids, state } = fixture(t);
  assert.deepEqual(names(), ['A', 'B', 'C']);
  // A plain profile exposes no positions, so it keeps the format older builds read.
  assert.ok(state().projects.every((p) => p.position === undefined));
  act({ kind: 'reorder', ids: ids('C', 'A', 'B') });
  assert.deepEqual(names(), ['C', 'A', 'B']);
  act({ kind: 'create', name: 'D', color: 0, icon: 0, start: false });
  assert.deepEqual(names(), ['C', 'A', 'B', 'D']);
  // Moving back to creation order hides positions again.
  act({ kind: 'reorder', ids: ids('A', 'B', 'C', 'D') });
  assert.ok(state().projects.every((p) => p.position === undefined));
});

test('a stale or partial reorder changes nothing', (t) => {
  const { act, names, ids } = fixture(t);
  act({ kind: 'archive', id: ids('B')[0], archived: true });
  for (const list of [ids('C', 'A', 'B'), ids('C'), ids('C', 'C', 'A'), [...ids('C', 'A'), 99]])
    assert.throws(() => act({ kind: 'reorder', ids: list }), /projects changed/);
  assert.deepEqual(names(), ['A', 'C']);
  act({ kind: 'reorder', ids: ids('C', 'A') });
  assert.deepEqual(names(), ['C', 'A']);
});

test('a restored project returns at the bottom of the list', (t) => {
  const { act, names, ids } = fixture(t);
  act({ kind: 'archive', id: ids('A')[0], archived: true });
  assert.deepEqual(names(), ['B', 'C']);
  act({ kind: 'archive', id: ids('A')[0], archived: false });
  assert.deepEqual(names(), ['B', 'C', 'A']);
});

test('editing a project without a pin value keeps its stored pin', (t) => {
  const { act, ids, state, store } = fixture(t);
  const [id] = ids('B');
  store.commit({ kind: 'update', id, name: 'B', color: 0, icon: 0, pinned: true });
  act({ kind: 'update', id, name: 'Bee', color: 3, icon: 2 });
  assert.equal(state().projects.find((p) => p.id === id)!.pinned, true);
});

test('custom order uses backup format 3 and restores; natural order keeps format 1', async (t) => {
  const { act, b, ids, names, svc, state } = fixture(t);
  const plain = b.create('manual');
  const plainData = readBackup(join(b.folder, plain.file)).data;
  assert.ok(plainData.projects.every((p) => p.position === undefined));
  assert.equal(schema(join(b.folder, plain.file)), 1);

  act({ kind: 'reorder', ids: ids('B', 'C', 'A') });
  const custom = b.create('manual');
  const file = join(b.folder, custom.file);
  assert.equal(schema(file), 3);
  assert.deepEqual(readBackup(file).data.projects, state().projects);

  act({ kind: 'reorder', ids: ids('A', 'B', 'C') });
  const preview = b.preview(file, state());
  await svc.restoreWith(async (revision) => {
    b.restore(preview.token, false, { revision, pending: null });
  });
  assert.deepEqual(names(), ['B', 'C', 'A']);
});

test('the upgrade keeps pinned projects first, then creation order', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'clockstitch-order-upgrade-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'clockstitch.sqlite');
  const store = new Tracker(file, () => now);
  for (const [name, pinned] of [
    ['One', false],
    ['Two', true],
    ['Three', false],
    ['Four', true],
  ] as const)
    store.commit({ kind: 'create', name, color: 0, icon: 0, pinned, start: false });
  store.close();
  // Rewind to schema 5, before project order existed.
  const db = new DatabaseSync(file);
  db.exec('ALTER TABLE projects DROP COLUMN position; PRAGMA user_version=5;');
  db.close();
  const upgraded = new Tracker(file, () => now);
  try {
    assert.deepEqual(
      ordered(upgraded.snapshot().projects).map((p) => p.name),
      ['Two', 'Four', 'One', 'Three'],
    );
  } finally {
    upgraded.close();
  }
  const positions = query(file, 'SELECT name FROM projects ORDER BY position').map((row) => row.name);
  assert.deepEqual(positions, ['Two', 'Four', 'One', 'Three']);
});
