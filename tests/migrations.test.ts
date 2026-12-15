import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { Backups, readBackup } from '../src/backups';
import { Tracker } from '../src/store';
import { Connections } from '../src/connections';
import { schemaVersion } from '../src/migrations';

function profile(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'clockstitch-migration-'));
  const path = join(dir, 'clockstitch.sqlite');
  const folder = join(dir, 'Backups');
  const old = new DatabaseSync(path);
  old.exec(`
    PRAGMA journal_mode=WAL;
    CREATE TABLE projects(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE COLLATE NOCASE NOT NULL,
      color INTEGER NOT NULL, icon INTEGER NOT NULL, pinned INTEGER NOT NULL, archived INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE sessions(id INTEGER PRIMARY KEY AUTOINCREMENT, projectId INTEGER NOT NULL REFERENCES projects(id),
      start INTEGER NOT NULL, end INTEGER CHECK(end IS NULL OR end>=start), note TEXT NOT NULL DEFAULT '');
    CREATE UNIQUE INDEX one_running ON sessions(projectId) WHERE end IS NULL;
    CREATE TABLE preferences(key TEXT PRIMARY KEY,value INTEGER NOT NULL);
    PRAGMA user_version=1;
    INSERT INTO projects VALUES(13,'Studio',0,1,1,0);
    INSERT INTO sessions VALUES(40,13,1500,5000,'Finished');
    INSERT INTO sessions VALUES(41,13,6000,NULL,'In progress');
    INSERT INTO preferences VALUES('seconds',0),('connector',1),('control',1);
  `);
  const before = Tracker.readData(old);
  const stores: Tracker[] = [];
  const open = () => {
    const next = new Tracker(path);
    stores.push(next);
    return next;
  };
  t.after(() => {
    for (const store of stores) store.close();
    old.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return { path, dir, folder, old, before, open };
}

test('one upgrade preserves committed WAL rows and makes one restorable safety backup', (t) => {
  const { path, dir, folder, old, before, open } = profile(t);
  const store = open();
  assert.deepEqual(store.snapshot(), before);
  assert.equal(old.prepare('PRAGMA user_version').get()!.user_version, schemaVersion);
  const files = readdirSync(folder);
  assert.equal(files.length, 1);
  const saved = readBackup(join(folder, files[0]));
  assert.equal(saved.kind, 'upgrade');
  assert.deepEqual(saved.data, before);
  assert.deepEqual(store.connections.list(), []);
  assert.equal(
    old.prepare("SELECT 1 FROM preferences WHERE key IN ('connector','control')").get(),
    undefined,
  );
  const worker = new Tracker(path);
  worker.close();
  assert.deepEqual(readdirSync(folder), files);
  const backups = new Backups(dir, store);
  const state = { revision: 1, pending: null };
  const preview = backups.select(files[0], state);
  backups.restore(preview.token, true, state);
  assert.deepEqual(store.snapshot(), saved.data);
});

test('a blocked backup directory prevents migration and allows a clean retry', (t) => {
  const { path, folder, old, before } = profile(t);
  writeFileSync(folder, 'occupied');
  assert.throws(() => new Tracker(path), /safety backup/);
  assert.equal(old.prepare('PRAGMA user_version').get()!.user_version, 1);
  assert.deepEqual(Tracker.readData(old), before);
  assert.equal(old.prepare("SELECT name FROM sqlite_schema WHERE name='clients'").get(), undefined);
  rmSync(folder);
  new Tracker(path).close();
  assert.equal(readdirSync(folder).length, 1);
});

test('failure in a later step rolls back all schema changes and leaves a verified backup', (t) => {
  const { path, old, before, folder } = profile(t);
  const exec = DatabaseSync.prototype.exec;
  const hook = t.mock.method(DatabaseSync.prototype, 'exec', function (this: DatabaseSync, sql: string) {
    if (sql.includes('CREATE TABLE IF NOT EXISTS time_requests')) throw Error('injected failure');
    return exec.call(this, sql);
  });
  assert.throws(() => new Tracker(path), /injected failure/);
  hook.mock.restore();
  assert.equal(old.prepare('PRAGMA user_version').get()!.user_version, 1);
  assert.deepEqual(Tracker.readData(old), before);
  assert.equal(old.prepare("SELECT name FROM sqlite_schema WHERE name='clients'").get(), undefined);
  assert.equal(readBackup(join(folder, readdirSync(folder)[0])).kind, 'upgrade');
  new Tracker(path).close();
  assert.equal(old.prepare('PRAGMA user_version').get()!.user_version, schemaVersion);
});

test('a partial upgrade starts at schema 2 and keeps private connection data local', (t) => {
  const { folder, old, open } = profile(t);
  old.exec(`
  CREATE TABLE clients(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, code TEXT, access TEXT);
  INSERT INTO clients VALUES(4,'Test','private-test-code','ask');
  CREATE TABLE activity(id INTEGER PRIMARY KEY, request TEXT);
  INSERT INTO activity VALUES(7,'earlier-request');
  PRAGMA user_version=2;`);
  const store = open();
  assert.equal(store.connections.code(4), 'private-test-code');
  assert.equal(store.connections.list()[0].assistant, 'other');
  assert.equal(old.prepare('select count(*) as n from time_requests').get()!.n, 1);
  const file = join(folder, readdirSync(folder)[0]);
  assert.equal(readBackup(file).kind, 'upgrade');
  const copy = new DatabaseSync(file, { readOnly: true });
  try {
    assert.deepEqual(
      copy
        .prepare("SELECT name FROM sqlite_schema WHERE name IN ('clients','activity','time_requests')")
        .all(),
      [],
    );
  } finally {
    copy.close();
  }
});

test('schema 5 preserves undo for unchanged assistant entries and still detects billing edits', (t) => {
  const { old, open } = profile(t);
  // Recreate the previous release's session shape and record an automatic add.
  open();
  old.exec(`DROP INDEX one_meeting;
    ALTER TABLE sessions DROP COLUMN meeting;
    ALTER TABLE sessions DROP COLUMN billing;
    PRAGMA user_version=4;`);
  const connections = new Connections(old);
  const entry = Tracker.readData(old).entries.find((e) => e.id === 40)!;
  connections.record({ op: 'add', automatic: true, source: 'Assistant' }, 5000, 13, entry);
  assert.equal(connections.recent()[0].canUndo, true);
  const store = open();
  const activity = store.connections.recent()[0];
  assert.equal(activity.canUndo, true);
  old.exec("UPDATE sessions SET billing='billable' WHERE id=40");
  assert.equal(store.connections.recent()[0].canUndo, false);
  assert.throws(() => store.apply({ kind: 'undoAutomatic', id: activity.id }), /no longer/);
  assert.equal(store.entry(40)?.billing, 'billable');
});

test('the calendar preview schema 2 keeps logged meetings while adding named connections', (t) => {
  const { old, open, folder } = profile(t);
  const key = 'a'.repeat(64);
  old.exec(`ALTER TABLE sessions ADD COLUMN billing TEXT;
    ALTER TABLE sessions ADD COLUMN meeting TEXT;
    CREATE UNIQUE INDEX one_meeting ON sessions(meeting) WHERE meeting IS NOT NULL;
    PRAGMA user_version=2;`);
  old.prepare("UPDATE sessions SET billing='billable', meeting=? WHERE id=40").run(key);
  const store = open();
  assert.equal(store.recordedMeeting(key), true);
  assert.equal(store.entry(40)?.billing, 'billable');
  assert.deepEqual(store.connections.list(), []);
  const backup = readBackup(join(folder, readdirSync(folder)[0]));
  assert.equal(backup.data.entries.find((e) => e.id === 40)?.meeting, key);
});

test('invalid or incomplete data cannot advance the version without a verified backup', (t) => {
  const { old, path, folder } = profile(t);
  old.exec("UPDATE sessions SET note=printf('%600d',1) WHERE id=40");
  assert.throws(() => new Tracker(path), /safety backup/);
  assert.equal(old.prepare('PRAGMA user_version').get()!.user_version, 1);
  assert.deepEqual(readdirSync(folder), []);
  old.exec('PRAGMA user_version=-1');
  assert.throws(() => new Tracker(path), /Unsupported Clockstitch/);
});

test('forced shutdown between migrations leaves the original schema ready to retry', (t) => {
  const { dir, old, folder, open, before } = profile(t);
  const child = spawnSync(process.execPath, ['--import', 'tsx', 'tests/crash-child.mjs', dir, 'migration'], {
    encoding: 'utf8',
    timeout: 10000,
  });
  assert.ifError(child.error);
  assert.notEqual(child.status, 0, child.stderr);
  assert.equal(readFileSync(join(dir, 'boundary'), 'utf8'), 'migration');
  assert.equal(old.prepare('PRAGMA user_version').get()!.user_version, 1);
  assert.equal(old.prepare("SELECT name FROM sqlite_schema WHERE name='clients'").get(), undefined);
  assert.deepEqual(Tracker.readData(old), before);
  assert.equal(readBackup(join(folder, readdirSync(folder)[0])).kind, 'upgrade');
  assert.deepEqual(open().snapshot(), before);
});

test('fresh profiles never need a migration backup', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'clockstitch-new-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'data.sqlite');
  mkdirSync(join(dir, 'Backups'));
  new Tracker(path).close();
  new Tracker(path).close();
  assert.deepEqual(readdirSync(join(dir, 'Backups')), []);
});
