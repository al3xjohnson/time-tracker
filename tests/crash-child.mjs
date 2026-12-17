// Deliberately stop only this isolated test process at a known commit boundary.
import { DatabaseSync } from 'node:sqlite';
import { Tracker } from '../src/store.ts';
import { Backups } from '../src/backups.ts';
import { join } from 'node:path';
import { writeFileSync } from 'node:fs';
const [dir, phase] = process.argv.slice(2);
if (phase === 'migration') {
  const exec = DatabaseSync.prototype.exec;
  DatabaseSync.prototype.exec = function (sql) {
    exec.call(this, sql);
    if (sql === 'PRAGMA user_version=2') interrupt();
  };
}
const db = new Tracker(join(dir, 'clockstitch.sqlite'));
const copies = new Backups(dir, db);
function interrupt() {
  writeFileSync(join(dir, 'boundary'), phase);
  process.kill(process.pid, 'SIGKILL');
  throw Error('Child unexpectedly survived the simulated crash.');
}
if (phase === 'timer') {
  db.apply({ kind: 'start', id: 1 });
  interrupt();
}
if (phase === 'backup') {
  const snapshot = db.writeSnapshot.bind(db);
  db.writeSnapshot = (file) => {
    snapshot(file);
    interrupt();
  };
  copies.create('manual');
}
if (phase === 'restore') {
  const saved = copies.status().items.find((i) => i.kind === 'manual');
  const state = { revision: 1, pending: null };
  const preview = copies.select(saved.file, state);
  // Kill the child after the last streamed insert and readback, before
  // SQLite commits the replacement. The safety copy is already durable.
  const replace = db.replace.bind(db);
  db.replace = (...args) => {
    const exec = DatabaseSync.prototype.exec;
    DatabaseSync.prototype.exec = function (sql) {
      if (sql === 'COMMIT') interrupt();
      return exec.call(this, sql);
    };
    return replace(...args);
  };
  copies.restore(preview.token, false, state);
}
throw Error('Unknown crash phase');
