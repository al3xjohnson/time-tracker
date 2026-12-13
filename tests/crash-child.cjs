// Deliberately stop only this isolated test process at a known commit boundary.
const { Tracker } = require('../src/store.ts');
const { Backups } = require('../src/backups.ts');
const { join } = require('node:path');
const { writeFileSync } = require('node:fs');
const [dir, phase] = process.argv.slice(2);
const db = new Tracker(join(dir, 'tandem.sqlite'));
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
  // replace() reads back the rows inside the transaction immediately before COMMIT.
  const replace = db.replace.bind(db);
  db.replace = (...args) => {
    db.snapshot = interrupt;
    return replace(...args);
  };
  copies.restore(preview.token, false, state);
}
throw Error('Unknown crash phase');
