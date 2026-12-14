// Run against a disposable Windows profile only. The installer writes real
// per-user shortcuts and registry values and the test refuses existing installs.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { openDesktop, getState, click, captureFailure } from './desktop-fixture.mjs';
import { digest } from '../scripts/runtime.mjs';

const keepInstalled = process.argv.includes('--keep-installed');
const uninstallOnly = process.argv.includes('--uninstall-only');
const stateFile = resolve('.cache/windows-lifecycle-state.json');
const exeMarker = resolve('.cache/installed-windows-exe');
const tokenMarker = resolve('.cache/installed-windows-token');

if (
  process.platform !== 'win32' ||
  (process.env.RUNNER_ENVIRONMENT !== 'github-hosted' && !process.argv.includes('--disposable-profile'))
)
  throw Error('Use a disposable Windows profile with --disposable-profile.');
const setup = resolve('release/Clockstitch-Setup.exe');
if (process.env.RUNNER_ARCH) assert.equal(process.arch, process.env.RUNNER_ARCH.toLowerCase());
const name = 'Clockstitch Time Tracker';
const root = join(process.env.LOCALAPPDATA, 'Programs', name);
const exe = join(root, 'App', 'Clockstitch.exe'),
  uninstall = join(root, 'App', 'Uninstall Clockstitch.exe');
const home = join(process.env.LOCALAPPDATA, name);
const registry = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\ClockstitchTimeTracker';
const shell = (script) =>
  execFileSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', "$ErrorActionPreference='Stop';" + script],
    { encoding: 'utf8', timeout: 30000 },
  ).trim();
const shortcuts = ['DesktopDirectory', 'Programs'].map((n) =>
  join(shell("[Environment]::GetFolderPath('" + n + "')"), 'Clockstitch.lnk'),
);
const keyExists = () => shell("Test-Path -LiteralPath '" + registry + "'") === 'True';
const run = (file, args) => execFileSync(file, args, { timeout: 120000, stdio: 'inherit' });
async function remove() {
  run(uninstall, ['/S']);
  // NSIS may hand off to its temporary uninstaller.
  for (
    let i = 0;
    i < 100 &&
    (existsSync(exe) || existsSync(uninstall) || keyExists() || shortcuts.some((p) => existsSync(p)));
    i++
  )
    await wait(100);
  assert.ok(!existsSync(exe) && !existsSync(uninstall) && !keyExists());
  for (const path of shortcuts) assert.ok(!existsSync(path));
}
async function verifyData(copies) {
  assert.ok(existsSync(join(home, 'clockstitch.sqlite')));
  for (const [fileName, hash] of copies) assert.equal(await digest(join(home, 'Backups', fileName)), hash);
}

if (uninstallOnly) {
  assert.ok(existsSync(stateFile), 'Missing Windows lifecycle ownership marker: ' + stateFile);
  const state = JSON.parse(await readFile(stateFile, 'utf8'));
  const expectedToken = process.env.GITHUB_ACTIONS
    ? process.env.CLOCKSTITCH_LIFECYCLE_TOKEN || ''
    : process.env.CLOCKSTITCH_LIFECYCLE_TOKEN ||
      (existsSync(tokenMarker) ? (await readFile(tokenMarker, 'utf8')).trim() : '');
  assert.ok(
    typeof state.token === 'string' && state.token.length >= 16 && state.token === expectedToken,
    'Refusing to uninstall: lifecycle run token is missing or does not match.',
  );
  if (process.env.GITHUB_RUN_ID) {
    assert.equal(state.runId, process.env.GITHUB_RUN_ID, 'Lifecycle state belongs to a different CI run.');
    assert.equal(
      state.runAttempt,
      process.env.GITHUB_RUN_ATTEMPT || '',
      'Lifecycle state belongs to a different CI attempt.',
    );
  }
  assert.equal(state.root, root, 'Lifecycle state install root mismatch.');
  assert.equal(state.exe, exe, 'Lifecycle state executable path mismatch.');
  assert.equal(state.uninstall, uninstall, 'Lifecycle state uninstaller path mismatch.');
  assert.equal(state.home, home, 'Lifecycle state profile path mismatch.');
  const installIdFile = join(root, 'App', 'clockstitch-install.id');
  assert.ok(
    existsSync(exe) && existsSync(uninstall) && existsSync(installIdFile),
    'Installed app files missing before verified uninstall.',
  );
  assert.equal(
    (await readFile(installIdFile, 'utf8')).trim(),
    state.installId,
    'Installed app identity does not match the version installed by this run.',
  );
  assert.equal(
    await digest(uninstall),
    state.uninstallerSha256,
    'Uninstaller digest does not match the installation created by this run.',
  );
  assert.equal(
    await digest(exe),
    state.exeSha256,
    'Executable digest does not match the installation created by this run.',
  );
  const copies = new Map(Object.entries(state.backups));
  await remove();
  await verifyData(copies);
  await Promise.all([stateFile, exeMarker, tokenMarker].map((marker) => rm(marker, { force: true })));
  console.log('Windows removal passed and preserved local database and backup hashes.');
  process.exit(0);
}

const expected = (await readFile(setup + '.sha256', 'utf8')).split(' ')[0];
assert.equal(await digest(setup), expected);
const seed = process.env.CLOCKSTITCH_PREVIOUS_SETUP ? resolve(process.env.CLOCKSTITCH_PREVIOUS_SETUP) : setup;
assert.equal(keyExists(), false);
for (const path of [...shortcuts, home, join(process.env.APPDATA, name), root])
  assert.ok(!existsSync(path), 'Refusing to touch existing ' + path);
const version = JSON.parse(await readFile('package.json', 'utf8')).version;
async function verify(desktopShortcut = true) {
  assert.ok(existsSync(exe) && existsSync(uninstall));
  assert.ok(keyExists());
  const meta = JSON.parse(
    shell(
      "Get-ItemProperty -LiteralPath '" +
        registry +
        "' | Select-Object DisplayVersion,UninstallString,URLInfoAbout,EstimatedSize,Publisher | ConvertTo-Json",
    ),
  );
  assert.equal(meta.DisplayVersion, version);
  assert.equal(meta.Publisher, 'Clockstitch');
  assert.equal(meta.URLInfoAbout, 'https://github.com/clockstitch/clockstitch');
  assert.ok(meta.EstimatedSize > 100000);
  assert.equal(meta.UninstallString, '"' + uninstall + '"');
  assert.equal(existsSync(shortcuts[0]), desktopShortcut);
  for (const path of desktopShortcut ? shortcuts : shortcuts.slice(1)) {
    assert.ok(existsSync(path));
    const target = shell(
      "(New-Object -ComObject WScript.Shell).CreateShortcut('" + path.replaceAll("'", "''") + "').TargetPath",
    );
    assert.equal(target.toLowerCase(), exe.toLowerCase());
    // Verify Setup itself, before opening the application can repair the link.
    const appId = shell(
      "$link=Get-Item -LiteralPath '" +
        path.replaceAll("'", "''") +
        "';" +
        "(New-Object -ComObject Shell.Application).Namespace($link.DirectoryName).ParseName($link.Name).ExtendedProperty('System.AppUserModel.ID')",
    );
    assert.equal(appId, 'app.clockstitch.timetracker', path);
  }
  const bytes = await readFile(exe);
  assert.equal(bytes.readUInt16LE(bytes.readUInt32LE(60) + 4), process.arch === 'arm64' ? 0xaa64 : 0x8664);
}
run(seed, ['/S']);
if (seed === setup) await verify();
console.log('Installed Windows build on', process.arch);
const { app, main } = await openDesktop(home, exe, { useProfile: true });
let expectedState;
try {
  await click(main, 'Create your first project');
  await main.getByLabel('Project name').fill('Install test');
  await main.getByLabel('Start timer now').check();
  await click(main, 'Create project');
  await main.getByRole('button', { name: 'Stop Install test' }).waitFor();
  expectedState = await getState(main);
  const copy = await main.evaluate(() => window.clockstitch.backup({ kind: 'create' }));
  assert.ok(copy.status.items.some((i) => i.kind === 'manual'));
} catch (err) {
  await captureFailure('windows-lifecycle-seed', app, err);
  throw err;
} finally {
  await app.close();
}
const copies = new Map();
for (const file of await readdir(join(home, 'Backups')))
  copies.set(file, await digest(join(home, 'Backups', file)));
async function reopen() {
  const { app, main } = await openDesktop(home, exe, { useProfile: true });
  try {
    const appId = await app.evaluate(
      ({ shell }, path) => shell.readShortcutLink(path).appUserModelId,
      shortcuts[1],
    );
    assert.equal(appId, 'app.clockstitch.timetracker');
    const after = await getState(main);
    assert.deepEqual(after.projects, expectedState.projects);
    assert.deepEqual(after.entries, expectedState.entries);
  } catch (err) {
    await captureFailure('windows-lifecycle-reopen', app, err);
    throw err;
  } finally {
    await app.close();
  }
}
await verifyData(copies);
// Windows may still hold the newly inspected .lnk open. Only wait for a
// sharing violation on this fixture move. Never retry Setup or verification.
const savedLink = join(root, 'saved-desktop.lnk');
for (let delay = 100; ; delay *= 2) {
  try {
    await rename(shortcuts[0], savedLink);
    break;
  } catch (error) {
    if (error.code !== 'EBUSY' || delay > 1600) throw error;
    console.log('Desktop shortcut still locked. Checking again in', delay, 'ms.');
    await wait(delay);
  }
}
// Repair must respect a user's choice to remove the desktop shortcut.
assert.ok(existsSync(savedLink) && !existsSync(shortcuts[0]));
// Exercise the real replacement/repair path, including replacing a missing resource.
await rename(join(root, 'App', 'resources', 'NOTICES.txt'), join(root, 'saved-notices.txt'));
run(setup, ['/S']);
assert.ok(existsSync(join(root, 'App', 'resources', 'NOTICES.txt')));
await verify(false);
await verifyData(copies);
await reopen();
console.log('Repair restored missing resources and preserved the timer and backups.');
await remove();
await verifyData(copies);
run(setup, ['/S']);
await verify();
await reopen();
await verifyData(copies);
console.log('Reinstalled and verified shortcuts, uninstall registration, timer and backup hashes.');
if (keepInstalled) {
  const token = process.env.CLOCKSTITCH_LIFECYCLE_TOKEN || randomBytes(16).toString('hex');
  const installId = (await readFile(join(root, 'App', 'clockstitch-install.id'), 'utf8')).trim();
  const state = {
    token,
    runId: process.env.GITHUB_RUN_ID || '',
    runAttempt: process.env.GITHUB_RUN_ATTEMPT || '',
    root,
    exe,
    uninstall,
    home,
    installId,
    exeSha256: await digest(exe),
    uninstallerSha256: await digest(uninstall),
    backups: Object.fromEntries(copies),
  };
  await mkdir(resolve('.cache'), { recursive: true });
  await writeFile(stateFile, JSON.stringify(state) + '\n');
  await writeFile(exeMarker, exe + '\n');
  await writeFile(tokenMarker, token + '\n');
  process.exit(0);
}
for (const [test, args] of [
  ['desktop', []],
  ['desktop-crash', []],
  ['performance', ['--import', 'tsx']],
]) {
  run(process.execPath, [...args, 'tests/' + test + '.mjs', exe]);
}
await remove();
await verifyData(copies);
console.log(
  'Windows install, shortcuts, architecture, replacement, reinstall, desktop, performance and removal passed.',
);
