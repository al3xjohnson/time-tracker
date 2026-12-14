import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { digest } from '../scripts/runtime.mjs';
import {
  requireLifecycleToken,
  runVerifiedUninstall,
  writeOwnershipState,
} from './windows-lifecycle-ownership.mjs';

test('Windows lifecycle ownership rejects missing or mismatched tokens beside an identical reinstall', async () => {
  const work = await mkdtemp(join(tmpdir(), 'clockstitch-ownership-'));
  try {
    const cache = join(work, '.cache');
    const stateFile = join(cache, 'windows-lifecycle-state.json');
    const exeMarker = join(cache, 'installed-windows-exe');
    const root = join(work, 'Programs', 'Clockstitch Time Tracker');
    const appDir = join(root, 'App');
    const exe = join(appDir, 'Clockstitch.exe');
    const uninstall = join(appDir, 'Uninstall Clockstitch.exe');
    const installIdPath = join(appDir, 'clockstitch-install.id');
    const home = join(work, 'LocalAppData', 'Clockstitch Time Tracker');
    const backupsDir = join(home, 'Backups');
    const backupFile = join(backupsDir, 'manual.sqlite');

    await mkdir(appDir, { recursive: true });
    await mkdir(backupsDir, { recursive: true });
    await writeFile(exe, 'identical-exe-bytes');
    await writeFile(uninstall, 'identical-uninstaller-bytes');
    await writeFile(installIdPath, 'app.clockstitch.timetracker 0.5.0\n');
    await writeFile(join(home, 'clockstitch.sqlite'), 'live-db');
    await writeFile(backupFile, 'backup-bytes');

    // Requiring a caller-supplied token must fail before installation or removal when missing.
    assert.throws(() => requireLifecycleToken({}), /CLOCKSTITCH_LIFECYCLE_TOKEN/);
    assert.throws(() => requireLifecycleToken({ CLOCKSTITCH_LIFECYCLE_TOKEN: 'short' }), /16 chars/);

    const backups = new Map([['manual.sqlite', await digest(backupFile)]]);
    const tokenA = 'run-token-alpha-0123456789';
    const tokenB = 'run-token-bravo-9876543210';

    await writeOwnershipState({
      stateFile,
      exeMarker,
      token: tokenA,
      env: {},
      root,
      exe,
      uninstall,
      home,
      backups,
    });
    // Even if a stale sibling token file exists in .cache, local runs must never read it.
    await writeFile(join(cache, 'installed-windows-token'), tokenA + '\n');

    // Simulate an interrupted run followed by an identical reinstall at the same path.
    await rm(appDir, { recursive: true, force: true });
    await mkdir(appDir, { recursive: true });
    await writeFile(exe, 'identical-exe-bytes');
    await writeFile(uninstall, 'identical-uninstaller-bytes');
    await writeFile(installIdPath, 'app.clockstitch.timetracker 0.5.0\n');

    let uninstallCalls = 0;
    const remove = async () => {
      uninstallCalls++;
    };
    const verifyData = async (copies) => {
      assert.deepEqual(copies, backups);
    };

    // Missing token: zero uninstall calls and markers remain untouched.
    await assert.rejects(
      runVerifiedUninstall({ stateFile, exeMarker, env: {}, root, exe, uninstall, home, remove, verifyData }),
      /CLOCKSTITCH_LIFECYCLE_TOKEN/,
    );
    assert.equal(uninstallCalls, 0);
    assert.ok(existsSync(stateFile) && existsSync(exeMarker));

    // Different caller token: zero uninstall calls.
    await assert.rejects(
      runVerifiedUninstall({
        stateFile,
        exeMarker,
        env: { CLOCKSTITCH_LIFECYCLE_TOKEN: tokenB },
        root,
        exe,
        uninstall,
        home,
        remove,
        verifyData,
      }),
      /does not match/,
    );
    assert.equal(uninstallCalls, 0);
    assert.ok(existsSync(stateFile) && existsSync(exeMarker));

    // Matching caller token: uninstall runs once and clears all ownership markers.
    await runVerifiedUninstall({
      stateFile,
      exeMarker,
      env: { CLOCKSTITCH_LIFECYCLE_TOKEN: tokenA },
      root,
      exe,
      uninstall,
      home,
      remove,
      verifyData,
    });
    assert.equal(uninstallCalls, 1);
    assert.equal(existsSync(stateFile), false);
    assert.equal(existsSync(exeMarker), false);

    // Repeating uninstall after cleanup must fail without invoking the uninstaller again.
    await assert.rejects(
      runVerifiedUninstall({
        stateFile,
        exeMarker,
        env: { CLOCKSTITCH_LIFECYCLE_TOKEN: tokenA },
        root,
        exe,
        uninstall,
        home,
        remove,
        verifyData,
      }),
      /Missing Windows lifecycle ownership marker/,
    );
    assert.equal(uninstallCalls, 1);
  } finally {
    await rm(work, { recursive: true, force: true, maxRetries: 3 });
  }
});
