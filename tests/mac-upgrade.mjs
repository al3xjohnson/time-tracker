// Replace an older app in a temporary Applications directory, keeping the
// database outside the application just as a drag-and-drop install does.
import { _electron as electron } from 'playwright';
import { mkdtemp, mkdir, readFile, readdir, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';

if (process.platform !== 'darwin' || process.argv.length !== 4)
  throw Error('Pass the previous and current Tandem.app paths on macOS.');
const oldBundle = resolve(process.argv[2]),
  newBundle = resolve(process.argv[3]);
const root = await mkdtemp(join(tmpdir(), 'tandem-upgrade-'));
const installed = join(root, 'Applications', 'Tandem.app');
const data = join(root, 'Tandem Time Tracker');
const env = { ...process.env, TANDEM_DATA_DIR: data };
delete env.ELECTRON_RUN_AS_NODE;
let app, page;
async function launch(bundle) {
  execFileSync('ditto', [bundle, installed]);
  execFileSync('codesign', ['--verify', '--strict', '--deep', installed]);
  app = await electron.launch({
    executablePath: join(installed, 'Contents/MacOS/Tandem'),
    env,
    timeout: 18000,
  });
  await app.firstWindow();
  await app.evaluate(async ({ BrowserWindow }) => {
    for (const w of BrowserWindow.getAllWindows()) {
      if (w.webContents.isLoading())
        await new Promise((resolve) => w.webContents.once('did-finish-load', resolve));
    }
  });
  page = app.windows().find((w) => w.url().endsWith('#main'));
  assert.ok(page);
  await page.locator('.td').waitFor({ state: 'attached', timeout: 6000 });
  const setup = await page.evaluate(() => window.tandem.setup());
  assert.equal(setup.path, data);
  console.log('Opened Tandem', await app.evaluate(({ app }) => app.getVersion()));
}
async function replace(name) {
  await app.close();
  app = null;
  await rename(installed, join(root, name));
  await launch(newBundle);
}
async function state() {
  const { projects, entries, settings } = await page.evaluate(() => window.tandem.get());
  return { projects, entries, settings };
}
async function act(action) {
  const response = await page.evaluate(async (action) => {
    const s = await window.tandem.get();
    return window.tandem.dispatch(s.revision, action);
  }, action);
  assert.equal(response.error, undefined);
}
try {
  await mkdir(join(root, 'Applications'));
  await launch(oldBundle);
  const project = { kind: 'create', icon: 1, color: 2, pinned: true, start: true };
  await act({ ...project, name: 'Design' });
  await act({ ...project, name: 'Research', mode: 'parallel' });
  await act({ kind: 'settings', key: 'shortcuts', value: false });
  const now = Date.now();
  await act({
    kind: 'save',
    projectId: 1,
    start: now - 7200000,
    end: now - 3600000,
    note: 'Previous version',
  });
  const prior = await state();
  assert.equal(prior.entries.length, 3);
  await replace('original.app');
  assert.deepEqual(await state(), prior);
  const manual = await page.evaluate(() => window.tandem.backup({ kind: 'create' }));
  assert.ok(manual.status.items.some((i) => i.kind === 'manual'));
  const folder = join(data, 'Backups');
  const saved = new Map();
  for (const file of await readdir(folder)) saved.set(file, await readFile(join(folder, file)));
  assert.ok(saved.size >= 2);
  await replace('first-install.app');
  assert.deepEqual(await state(), prior);
  for (const [name, bytes] of saved) assert.deepEqual(await readFile(join(folder, name)), bytes);
  console.log('Upgrade and reinstall retained both timers, historical note, settings and all backup bytes.');
} finally {
  await app?.close();
  await rm(root, { recursive: true, force: true, maxRetries: 3 });
}
