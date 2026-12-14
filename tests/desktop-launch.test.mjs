import { test } from 'node:test';
import assert from 'node:assert/strict';
import { desktopArgs } from './desktop-fixture.mjs';

test('local Mac tests load the background hook before the app, including recovery and renderer fixtures', () => {
  for (const entry of ['.', 'tests/desktop-host.cjs', 'tests/visual-app.cjs', '/tmp/audit app']) {
    const args = desktopArgs([entry], { platform: 'darwin', env: {} });
    assert.equal(args[0], '-r');
    assert.match(args[1], /background\.cjs$/);
    assert.deepEqual(args.slice(2), [entry]);
  }
});

test('CI, explicit headed runs and installed apps keep their native launch arguments', () => {
  for (const options of [
    { env: { CI: 'true' } },
    { env: { CLOCKSTITCH_TEST_HEADED: '1' } },
    { executablePath: '/installed/Clockstitch' },
    { platform: 'win32' },
  ]) {
    const args = options.executablePath ? [] : ['.', '--gallery'];
    assert.deepEqual(desktopArgs(args, { platform: 'darwin', env: {}, ...options }), args);
  }
});
