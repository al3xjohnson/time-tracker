import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { Backups, readBackup } from '../src/backups';
import type { Action, Data } from '../src/model';
import { Service } from '../src/service';
import { Tracker } from '../src/store';

// A rejection keeps the live state. Only a failure inside replacement can leave
// a verified safety copy. Every successful restore adds the previous state to
// the recovery history, including when the source is itself a safety copy.
const failures = {
  'edit after preview': /Review the backup/,
  'different selection': /Review the backup/,
  'file swapped': /file changed/,
  'safety write failed': /safety copy/,
  'transaction aborted': /injected rollback/,
};

for (const [fault, message] of Object.entries(failures)) {
  for (const resume of [false, true]) {
    test(`restore, retry and undo with ${fault} (resume ${resume})`, async (t) => {
      const dir = mkdtempSync(join(tmpdir(), 'clockstitch-restore-model-'));
      const file = join(dir, 'clockstitch.sqlite');
      let now = Date.UTC(2026, 5, 1, 12);
      const clock = () => now;
      const open = () => {
        const store = new Tracker(file, clock);
        return { store, service: new Service(store, () => {}), backups: new Backups(dir, store, clock) };
      };
      let live = open();
      t.after(() => {
        live.service.close();
        rmSync(dir, { recursive: true, force: true });
      });
      const restart = () => {
        live.service.close();
        live = open();
      };
      const act = (a: Action) => live.service.dispatch(live.service.snapshot().revision, a);
      const project = (name: string) =>
        act({ kind: 'create', name, icon: 2, color: 1, pinned: true, start: true, mode: 'parallel' });
      const preview = (name: string) => live.backups.select(name, live.service.snapshot()).token;
      const restore = (token: string, running: boolean) =>
        live.service.restoreWith(async (revision) => {
          live.backups.restore(token, running, { revision, pending: null });
        });
      const safety: Data[] = [];
      function check(expected: Data, connected: boolean) {
        assert.deepEqual(live.store.snapshot(), expected);
        assert.deepEqual(live.service.snapshot().entries, expected.entries);
        assert.equal(live.service.snapshot().clients?.length ?? 0, connected ? 1 : 0);
        const copies = live.backups
          .status()
          .items.filter((item) => item.kind === 'safety')
          .sort((a, b) => a.created - b.created);
        assert.deepEqual(
          copies.map((item) => readBackup(join(live.backups.folder, item.file)).data),
          safety,
        );
        return copies;
      }
      function sql(statement: string) {
        const db = new DatabaseSync(file);
        try {
          db.exec(statement);
        } finally {
          db.close();
        }
      }

      project('Completed');
      now += 60_000;
      act({ kind: 'stopAll' });
      project('Running');
      project('Parallel');
      now += 60_000;
      const captured = live.store.snapshot();
      const saved = live.backups.create('manual');
      const external = join(dir, 'restore.sqlite');
      copyFileSync(join(live.backups.folder, saved.file), external);
      now += 60_000;
      project('Newer work');
      act({ kind: 'connect', name: 'Local helper' });
      const token = live.backups.preview(external, live.service.snapshot()).token;
      switch (fault) {
        case 'edit after preview':
          act({ kind: 'settings', key: 'shortcuts', value: false });
          break;
        case 'different selection':
          preview(live.backups.create('manual').file);
          break;
        case 'file swapped':
          copyFileSync(join(live.backups.folder, live.backups.create('manual').file), external);
          break;
        case 'safety write failed':
          t.mock.method(
            live.store,
            'writeSnapshot',
            () => {
              throw Error('disk full');
            },
            { times: 1 },
          );
          break;
        case 'transaction aborted':
          // Clients are stripped from portable copies. Abort on the live connection
          // only, after the sessions and projects were deleted inside the transaction.
          sql(
            "CREATE TRIGGER fail_restore BEFORE DELETE ON clients BEGIN SELECT RAISE(ABORT,'injected rollback'); END",
          );
          break;
      }
      const before = live.store.snapshot();
      if (fault === 'transaction aborted') safety.push(before);
      await assert.rejects(restore(token, resume), message);
      if (fault === 'transaction aborted') sql('DROP TRIGGER fail_restore');
      await assert.rejects(restore(token, !resume), /Review the backup/);
      check(before, true);
      restart();
      check(before, true);

      now += 60_000;
      const retry = preview(saved.file);
      await restore(retry, resume);
      safety.push(before);
      if (!resume) for (const entry of captured.entries) entry.end ??= saved.created;
      await assert.rejects(restore(retry, !resume), /Review the backup/);
      check(captured, false);
      restart();
      const copies = check(captured, false);
      now += 60_000;
      await restore(preview(copies.at(-1)!.file), true);
      safety.push(captured);
      restart();
      check(before, false);
    });
  }
}
