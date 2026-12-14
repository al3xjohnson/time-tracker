// Replace an older app in a temporary Applications directory, keeping the
// database outside the application just as a drag-and-drop install does.
import { openDesktop, tempHome, clean, captureFailure } from './desktop-fixture.mjs';
import { mkdtemp, mkdir, readFile, readdir, rename, rm } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { homedir } from 'node:os';
import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';

if (process.platform !== 'darwin' || process.argv.length !== 4)
  throw Error('Pass the previous and current Clockstitch.app paths on macOS.');
const oldBundle = resolve(process.argv[2]),
  newBundle = resolve(process.argv[3]);
// Install under the same workspace as the successful disk image check. Only
// the user profile belongs in the OS temp directory, outside the app tree.
await mkdir('.cache', { recursive: true });
const root = await mkdtemp(resolve('.cache/check-upgrade-'));
const installed = join(root, 'Applications', 'Clockstitch.app');
// Only a disposable CI user may exercise the actual default profile.
const useProfile = process.env.RUNNER_ENVIRONMENT === 'github-hosted';
const data = useProfile
  ? join(homedir(), 'Library', 'Application Support', 'Clockstitch Time Tracker')
  : await tempHome();
if (useProfile && existsSync(data)) throw Error('Refusing to test over an existing Mac profile.');
let app, page;
async function launch(bundle) {
  console.log('Copying and verifying', bundle);
  execFileSync('ditto', [bundle, installed]);
  execFileSync('codesign', ['--verify', '--strict', '--deep', installed]);
  console.log('Launching', installed);
  const bundleId = execFileSync(
    '/usr/libexec/PlistBuddy',
    ['-c', 'Print :CFBundleIdentifier', join(installed, 'Contents/Info.plist')],
    { encoding: 'utf8' },
  ).trim();
  assert.equal(bundleId, 'app.clockstitch.timetracker');
  ({ app, main: page } = await openDesktop(data, join(installed, 'Contents/MacOS/Clockstitch'), {
    useProfile,
  }));
  assert.ok(existsSync(join(data, 'clockstitch.sqlite')));
  console.log('Opened Clockstitch', await app.evaluate(({ app }) => app.getVersion()));
}
async function replace(name) {
  console.log('Closing Clockstitch before moving it to', name);
  await app.close();
  app = null;
  await rename(installed, join(root, name));
  await launch(newBundle);
}
async function state() {
  const { projects, entries, settings } = await page.evaluate(() => window.clockstitch.get());
  return { projects, entries, settings };
}
async function act(action) {
  const response = await page.evaluate(async (action) => {
    const s = await window.clockstitch.get();
    return window.clockstitch.dispatch(s.revision, action);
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
  const manual = await page.evaluate(() => window.clockstitch.backup({ kind: 'create' }));
  assert.ok(manual.status.items.some((i) => i.kind === 'manual'));
  const folder = join(data, 'Backups');
  const saved = new Map();
  for (const file of await readdir(folder)) saved.set(file, await readFile(join(folder, file)));
  assert.ok(saved.size >= 2);
  await replace('first-install.app');
  assert.deepEqual(await state(), prior);
  for (const [name, bytes] of saved) assert.deepEqual(await readFile(join(folder, name)), bytes);
  console.log(
    oldBundle === newBundle ? 'Same-version replacement' : 'Upgrade',
    'and reinstall retained both timers, historical note, settings and all backup bytes.',
    useProfile ? 'Default profile verified.' : 'Temporary profile.',
  );
} catch (err) {
  await captureFailure('mac-upgrade', app, err);
  throw err;
} finally {
  if (useProfile) await app?.close();
  else await clean(data, app);
  await rm(root, { recursive: true, force: true, maxRetries: 3 });
}
