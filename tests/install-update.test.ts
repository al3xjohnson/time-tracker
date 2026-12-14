import test from 'node:test';
import assert from 'node:assert/strict';
import { join, win32 } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { windowsUpdate, macUpdate } from '../src/install-update';
import { ManualInstallError, Updates } from '../src/updates';

test('only the installed Windows executable schedules silent Setup and restart', () => {
  const local = 'C:\\Users\\Test User\\AppData\\Local';
  const exe = win32.join(local, 'Programs', 'Clockstitch Time Tracker', 'App', 'Clockstitch.exe');
  const file = win32.join(local, 'Temp', 'Clockstitch-Setup.exe');
  assert.deepEqual(windowsUpdate(file, exe.toLowerCase(), local), {
    execPath: file,
    args: ['/S', '/CLOCKSTITCHUPDATE'],
  });
  assert.throws(() => windowsUpdate(file, 'D:\\Portable\\Clockstitch.exe', local), /installed copy/);
  assert.throws(() => windowsUpdate(file, exe, ''), ManualInstallError);
});

test('a failed replacement is visible on restart with access to manual recovery', () => {
  const updates = new Updates({
    current: '0.5.0',
    publicKeys: [],
    cache: join(tmpdir(), 'unused'),
    windows: true,
    restartFailed: true,
    change: () => {},
    install: async () => assert.fail(),
  });
  assert.equal(updates.status().stage, 'error');
  assert.ok(updates.status().restartFailed && updates.status().manualDownload);
});

test('Mac stages a verified bundle beside the app and detaches on copy failure', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'clockstitch update test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const contents = join(root, 'Clockstitch.app', 'Contents');
  const exe = join(contents, 'MacOS', 'Clockstitch');
  const helper = join(contents, 'Helpers', 'ClockstitchUpdate');
  await mkdir(join(contents, 'Helpers'), { recursive: true });
  await writeFile(helper, 'fixture', { mode: 0o700 });
  const image = join(root, 'Clockstitch.dmg');
  const tools: string[] = [];
  let fault = '';
  const run = async (tool: string, args: string[]) => {
    tools.push(tool + ' ' + args[0]);
    if (tool === '/usr/bin/hdiutil' && args[0] === 'attach') {
      assert.deepEqual(args.slice(0, 4), ['attach', '-readonly', '-nobrowse', '-mountpoint']);
      assert.equal(args.at(-1), image);
    }
    if (tool === '/usr/bin/ditto') {
      if (fault === 'copy') throw Error('copy failed');
      await mkdir(join(args[1], 'Contents', 'MacOS'), { recursive: true });
      await writeFile(join(args[1], 'Contents', 'MacOS', 'Clockstitch'), 'fixture', { mode: 0o700 });
    }
    if (tool === '/usr/bin/codesign') {
      assert.deepEqual(args.slice(0, 3), ['--verify', '--strict', '--deep']);
      if (fault === 'signature') throw Error('signature failed');
    }
    if (tool === '/usr/bin/plutil')
      return args[1] === 'CFBundleIdentifier'
        ? fault === 'id'
          ? 'other.app'
          : 'app.clockstitch.timetracker'
        : fault === 'version'
          ? '0.4.9'
          : '0.5.1';
    return '';
  };
  for (fault of ['copy', 'signature', 'id', 'version', 'shutdown']) {
    tools.length = 0;
    await assert.rejects(
      macUpdate(
        image,
        exe,
        '0.5.1',
        async () => {
          assert.equal(fault, 'shutdown');
          throw Error('shutdown canceled');
        },
        { run },
      ),
      /copy failed|signature failed|does not match|shutdown canceled/,
    );
    assert.ok(tools.includes('/usr/bin/hdiutil detach'));
    assert.deepEqual(await readdir(root), ['Clockstitch.app']);
  }
  fault = '';
  let staged = '';
  await macUpdate(
    image,
    exe,
    '0.5.1',
    async ({ execPath, args }) => {
      assert.equal(execPath, helper);
      assert.equal(args.length, 1);
      staged = args[0];
    },
    { run },
  );
  assert.match(staged, /^\.clockstitch-update-[a-zA-Z0-9]{6}$/);
  assert.deepEqual(await readdir(join(root, staged)), ['Clockstitch.app']);
  await assert.rejects(
    macUpdate(
      image,
      join(root, 'another.app', 'Contents', 'MacOS', 'Clockstitch'),
      '0.5.1',
      () => assert.fail(),
      { run },
    ),
    /from Applications/,
  );
});
