// Run against a disposable Windows profile only. The installer writes real
// per-user shortcuts and registry values and the test refuses existing installs.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  rmdir,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { openDesktop, getState, click, captureFailure } from './desktop-fixture.mjs';
import {
  requireLifecycleToken,
  runVerifiedUninstall,
  writeOwnershipState,
} from './windows-lifecycle-ownership.mjs';
import { digest } from '../scripts/runtime.mjs';

const keepInstalled = process.argv.includes('--keep-installed');
const uninstallOnly = process.argv.includes('--uninstall-only');
const stateFile = resolve('.cache/windows-lifecycle-state.json');
const exeMarker = resolve('.cache/installed-windows-exe');

if (
  process.platform !== 'win32' ||
  (process.env.RUNNER_ENVIRONMENT !== 'github-hosted' && !process.argv.includes('--disposable-profile'))
)
  throw Error('Use a disposable Windows profile with --disposable-profile.');
// Require a caller-supplied per-run token before installing or removing split lifecycle phases.
const lifecycleToken = keepInstalled || uninstallOnly ? requireLifecycleToken(process.env) : '';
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
const appFiles = [
  exe,
  uninstall,
  join(root, 'App', 'clockstitch-install.id'),
  join(root, 'App', 'resources', 'app.asar'),
];

// Allow reads and writes, including Setup's closed-app probe, but deny deletion.
// Use a copy and NSIS's _?= mode to wait for the actual removal code and read
// its exit status instead of the temporary worker's launcher status.
async function checkBlockedRemoval() {
  const dir = await mkdtemp(join(root, 'uninstall-test-'));
  const worker = join(dir, 'remove.exe');
  try {
    await copyFile(uninstall, worker);
    const code = shell(`
      $handle = [IO.File]::Open('${exe.replaceAll("'", "''")}', 'Open', 'Read', 'ReadWrite')
      try {
        $worker = [Diagnostics.Process]::Start('${worker.replaceAll("'", "''")}', '/S _?=${join(root, 'App').replaceAll("'", "''")}')
        if (-not $worker.WaitForExit(20000)) { throw 'Blocked uninstall did not finish' }
        $worker.ExitCode
      } finally { $handle.Dispose() }
    `);
    const required = [...appFiles, shortcuts[1]];
    const missing = required.filter((path) => !existsSync(path));
    if (!keyExists()) missing.push(registry);
    console.log('Delete blocked. Worker exit', code, 'missing files or registration', missing);
    assert.deepEqual(missing, [], 'A blocked uninstall must leave the app intact');
    assert.equal(code, '32', 'Expected ERROR_SHARING_VIOLATION');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

// Release the same lock during a normal silent uninstall. Wait for the NSIS
// worker to start before releasing it, even on a slow runner.
function removeWithTemporaryLock() {
  shell(`
    $handle = [IO.File]::Open('${exe.replaceAll("'", "''")}', 'Open', 'Read', 'ReadWrite')
    try {
      $launcher = Start-Process -FilePath '${uninstall.replaceAll("'", "''")}' -ArgumentList '/S' -PassThru
      $watch = [Diagnostics.Stopwatch]::StartNew()
      $mutex = $null
      while (-not [Threading.Mutex]::TryOpenExisting('Local\\ClockstitchTimeTrackerSetup', [ref]$mutex)) {
        if ($watch.ElapsedMilliseconds -gt 20000) { throw 'Uninstaller did not start' }
        Start-Sleep -Milliseconds 20
      }
      $mutex.Dispose()
      Start-Sleep -Milliseconds 400
    } finally { $handle.Dispose() }
    if (-not $launcher.WaitForExit(5000) -or $launcher.ExitCode -ne 0) { throw 'Uninstaller launch failed' }
  `);
}

async function remove({ temporaryLock = false } = {}) {
  if (temporaryLock) removeWithTemporaryLock();
  else run(uninstall, ['/S']);
  // NSIS hands off to its temporary uninstaller, which can still be deleting
  // files for well over ten seconds on a busy Windows ARM runner.
  const left = () => [
    ...[...appFiles, ...shortcuts].filter((p) => existsSync(p)),
    ...(keyExists() ? [registry] : []),
  ];
  const deadline = Date.now() + 60000;
  while (left().length && Date.now() < deadline) await wait(250);
  assert.deepEqual(left(), [], 'Uninstall left files, shortcuts or registration behind');
}
async function verifyData(copies) {
  assert.ok(existsSync(join(home, 'clockstitch.sqlite')));
  for (const [fileName, hash] of copies) assert.equal(await digest(join(home, 'Backups', fileName)), hash);
}

if (uninstallOnly) {
  await runVerifiedUninstall({
    stateFile,
    exeMarker,
    env: process.env,
    root,
    exe,
    uninstall,
    home,
    remove,
    verifyData,
  });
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
    let permission = await main.evaluate(() => window.clockstitch.checkAlertPermission());
    if (permission === 'first-use') {
      const result = await main.evaluate(() => window.clockstitch.testBudgetAlert());
      console.log('First Windows test alert', process.arch, result);
      permission = await main.evaluate(() => window.clockstitch.checkAlertPermission());
      assert.equal(result, permission === 'allowed' ? 'sent' : 'disabled');
    }
    assert.ok(['allowed', 'disabled'].includes(permission), 'Windows toast setting: ' + permission);
    console.log('Verified native Windows notification permission', process.arch, permission);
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
// Check the database before either replacement can touch it. Open the repaired
// app only after recovery. On Windows, an executable that has just run can keep
// its directory locked after the last window closes.
const database = join(home, 'clockstitch.sqlite');
const original = await digest(database);
// Exercise the real replacement/repair path, including replacing a missing resource.
await rename(join(root, 'App', 'resources', 'NOTICES.txt'), join(root, 'saved-notices.txt'));
run(setup, ['/S']);
assert.ok(existsSync(join(root, 'App', 'resources', 'NOTICES.txt')));
const installed = await Promise.all(appFiles.map((file) => digest(file)));
await verify(false);
await verifyData(copies);
assert.equal(await digest(database), original);
console.log('Repair restored missing resources and preserved the database and backups.');
// Model an interruption after moving App aside. Setup must recover Previous
// even if staging is then blocked by a file it doesn't own. Ordinary silent
// mode exercises the same replacement path without scheduling a relaunch.
const staging = join(root, 'Staging', process.arch);
const blocker = join(staging, 'keep.txt');
await mkdir(join(root, 'Staging'), { recursive: true });
await mkdir(staging);
await writeFile(blocker, 'keep', { flag: 'wx' });
await rename(join(root, 'App'), join(root, 'Previous'));
assert.throws(() => run(setup, ['/S']), { status: 1 });
assert.equal(await readFile(blocker, 'utf8'), 'keep');
assert.ok(!existsSync(join(root, 'Previous')));
assert.equal(await digest(database), original);
assert.deepEqual(await Promise.all(appFiles.map((file) => digest(file))), installed);
await verify(false);
await verifyData(copies);
await reopen();
// Setup deliberately refuses an unowned staging directory even when empty.
// Remove only this fixture's file and empty directory before the next update.
await unlink(blocker);
await rmdir(staging);
assert.ok(!existsSync(staging));
console.log('Interrupted replacement recovered the working app and preserved the timer and backups.');

// The new switch must reopen the installed executable, unlike ordinary /S.
// Limit the check and cleanup to the child of this specific Setup invocation
// inside the disposable test account. Reopen normally to check persisted data.
execFileSync(
  'powershell.exe',
  [
    '-NoProfile',
    '-NonInteractive',
    '-Command',
    `
    $ErrorActionPreference = 'Stop'
    $installer = Start-Process -FilePath '${setup.replaceAll("'", "''")}' -ArgumentList '/S','/CLOCKSTITCHUPDATE' -PassThru
    if (-not $installer.WaitForExit(120000)) { throw 'Silent update timed out' }
    if ($installer.ExitCode -ne 0) { throw "Silent update failed with exit code $($installer.ExitCode)" }
    $child = Get-CimInstance Win32_Process -Filter "ParentProcessId = $($installer.Id)" |
      Where-Object { $_.ExecutablePath -eq '${exe.replaceAll("'", "''")}' }
    if (@($child).Count -ne 1 -or $child.CommandLine -match '--update-failed') { throw 'Setup did not restart Clockstitch' }
    $window = Get-Process -Id $child.ProcessId
    try {
      if (-not $window.WaitForInputIdle(20000)) { throw 'Clockstitch did not reopen' }
    } finally {
      if (-not $window.HasExited) { $window.Kill(); $window.WaitForExit() }
    }
  `,
  ],
  { timeout: 155000, stdio: 'inherit' },
);
await verify(false);
await reopen();
await verifyData(copies);
console.log('Silent update relaunched Clockstitch and preserved the shortcut preference and data.');
await checkBlockedRemoval();
await verify(false);
await reopen();
await verifyData(copies);
console.log('Blocked uninstall preserved the working app, registration, timer and backups.');
await remove({ temporaryLock: true });
await verifyData(copies);
console.log('Uninstalled after a temporary delete lock and preserved the timer and backups.');
run(setup, ['/S']);
await verify();
await reopen();
await verifyData(copies);
console.log('Reinstalled and verified shortcuts, uninstall registration, timer and backup hashes.');
if (keepInstalled) {
  await writeOwnershipState({
    stateFile,
    exeMarker,
    token: lifecycleToken,
    env: process.env,
    root,
    exe,
    uninstall,
    home,
    backups: copies,
  });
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
