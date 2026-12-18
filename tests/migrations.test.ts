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

test('the meeting upgrade preserves undo for unchanged assistant entries', (t) => {
  const { old, open } = profile(t);
  // Recreate the previous schema and record an automatic add.
  open();
  old.exec('DROP TABLE meeting_links; PRAGMA user_version=6;');
  const connections = new Connections(old, (sql) => old.prepare(sql));
  const entry = Tracker.readData(old).entries.find((e) => e.id === 40)!;
  connections.record({ op: 'add', automatic: true, source: 'Assistant' }, 5000, 13, entry);
  const store = open();
  assert.equal(old.prepare('PRAGMA user_version').get()!.user_version, schemaVersion);
  const activity = store.connections.recent()[0];
  assert.equal(activity.canUndo, true);
  old.exec('INSERT INTO billing_overrides VALUES(40,0)');
  assert.equal(store.connections.recent()[0].canUndo, false);
  assert.throws(() => store.apply({ kind: 'undoAutomatic', id: activity.id }), /no longer/);
  assert.equal(store.entry(40)?.billableMinutes, 0);
});

// Schema 2 was the first calendar preview and 5 the last. Either can already have
// been stamped 6 by a newer development build that skipped the billing tables.
for (const version of [2, 5, 6]) {
  test(`calendar preview schema ${version} keeps meetings and converts billing labels`, (t) => {
    const { old, open, folder } = profile(t);
    const [billable, excluded] = ['a'.repeat(64), 'b'.repeat(64)];
    if (version > 2) {
      open();
      old.exec(`DROP TABLE meeting_links; DROP TABLE billing_overrides; DROP TABLE billing_defaults;
        DROP TABLE billing_policies; DROP TABLE billing_reviews; DROP TABLE budget_alerts;`);
      if (version === 5) old.exec('ALTER TABLE projects DROP COLUMN position');
      for (const file of readdirSync(folder)) rmSync(join(folder, file));
    }
    old.exec(`
      ALTER TABLE sessions ADD COLUMN billing TEXT CHECK(billing IN ('billable','non-billable'));
      ALTER TABLE sessions ADD COLUMN meeting TEXT;
      CREATE UNIQUE INDEX one_meeting ON sessions(meeting) WHERE meeting IS NOT NULL;
      INSERT INTO sessions(id,projectId,start,end,note) VALUES(39,13,100,900,'Unlabeled');
      INSERT INTO sessions(id,projectId,start,end,note) VALUES(42,13,1000,1400,'Not charged');
      PRAGMA user_version=${version};`);
    const label = old.prepare('UPDATE sessions SET billing=?, meeting=? WHERE id=?');
    label.run('billable', billable, 40);
    label.run('non-billable', excluded, 42);
    const store = open();
    const links = (entries: { id: number; meeting?: string; billableMinutes?: number }[]) =>
      entries.map((e) => [e.id, e.meeting, e.billableMinutes]);
    const expected = [
      [41, undefined, undefined],
      [40, billable, undefined],
      [42, excluded, 0],
      [39, undefined, undefined],
    ];
    assert.deepEqual(links(store.snapshot().entries), expected);
    assert.equal(store.recordedMeeting(excluded), true);
    assert.deepEqual(store.connections.list(), []);
    assert.deepEqual(
      old
        .prepare("SELECT name FROM pragma_table_info('sessions')")
        .all()
        .map((row) => row.name),
      ['id', 'projectId', 'start', 'end', 'note'],
    );
    const files = readdirSync(folder);
    assert.equal(files.length, 1);
    assert.deepEqual(links(readBackup(join(folder, files[0])).data.entries), expected);
  });
}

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
