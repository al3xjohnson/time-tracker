import { openDesktop, click, clean, tempHome, getState, captureFailure } from './desktop-fixture.mjs';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const home = await tempHome();
let app;
try {
  const first = await openDesktop(home);
  app = first.app;
  await click(first.main, 'Create your first project');
  await first.main.getByLabel('Project name').fill('Recovery');
  await first.main.getByLabel('Start timer now').check();
  await click(first.main, 'Create project');
  await first.main.getByRole('button', { name: 'Stop Recovery' }).waitFor();
  const initial = await getState(first.main);
  const saved = await first.main.evaluate(() => window.clockstitch.backup({ kind: 'create' }));
  const file = saved.status.items.find((i) => i.kind === 'manual').file;
  const path = join(home, 'Backups', file);
  const bytes = await readFile(path);
  await click(first.main, 'New project');
  await first.main.getByLabel('Project name').fill('Committed after backup');
  await click(first.main, 'Create project');
  await first.main.getByRole('button', { name: 'Start Committed after backup' }).waitFor();
  const child = app.process();
  // On Windows Playwright launches through cmd.exe. Killing that wrapper
  // leaves Electron alive with the test profile locked.
  const electronPid = await app.evaluate(() => process.pid);
  assert.ok(Number.isSafeInteger(electronPid) && electronPid > 0 && electronPid !== process.pid);
  const exited = once(child, 'exit');
  process.kill(electronPid, 'SIGKILL');
  await exited;
  app = undefined;
  const second = await openDesktop(home);
  app = second.app;
  const current = await getState(second.main);
  assert.deepEqual(current.entries, initial.entries);
  assert.equal(current.projects[1].name, 'Committed after backup');
  assert.deepEqual(await readFile(path), bytes);
  await click(second.main, 'Stop Recovery');
  await second.main.getByRole('button', { name: 'Start Recovery' }).waitFor();
  assert.ok((await getState(second.main)).entries[0].end);
  console.log('Forced app exit recovered the running timer, newer project and existing backup.');
} catch (err) {
  await captureFailure('desktop-crash', app, err);
  throw err;
} finally {
  await clean(home, app);
}
