import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { Linter } from 'eslint';
import { tempHome, clean } from './desktop-fixture.mjs';
import { requireTestHome, requireInstalledProfile } from './test-profile.mjs';
import { testSafety } from '../scripts/test-safety.mjs';

test('launch and cleanup require a temporary profile owned by this test process', async (t) => {
  const home = await tempHome();
  const other = mkdtempSync(join(tmpdir(), 'clockstitch-test-'));
  t.after(async () => {
    await clean(home);
    rmSync(other, { force: true, recursive: true });
  });
  requireTestHome(home);
  requireTestHome(join(home, 'nested', 'new'));
  for (const profile of [undefined, '', 'relative', tmpdir(), other, home + '-suffix'])
    assert.throws(() => requireTestHome(profile), /temporary profile/);
  const link = join(home, 'escape');
  symlinkSync(other, link, 'junction');
  assert.throws(() => requireTestHome(join(link, 'new')), /temporary profile/);
  await assert.rejects(clean(other), /temporary profile/);
});

test('only the existing disposable installer suites can request their platform default', () => {
  const root = tmpdir();
  const home = join(root, 'Clockstitch Time Tracker');
  const exe = join(root, 'Clockstitch.exe');
  const argv = ['node', resolve('tests/windows-lifecycle.mjs')];
  const env = { LOCALAPPDATA: root };
  const options = { platform: 'win32', argv, env };
  assert.throws(() => requireInstalledProfile(home, exe, options), /disposable/);
  argv.push('--disposable-profile');
  requireInstalledProfile(home, exe, options);
  assert.throws(() => requireInstalledProfile(root, exe, options), /disposable/);
  assert.throws(() => requireInstalledProfile(home, undefined, options), /disposable/);
  argv[1] = resolve('tests/other.mjs');
  assert.throws(() => requireInstalledProfile(home, exe, options), /disposable/);
});

const lint = (source) =>
  new Linter()
    .verify(source, testSafety, { filename: 'tests/sample.mjs' })
    .filter((issue) => issue.severity === 2);
const fixture = "import {launchElectron as boot,captureFailure as capture} from './desktop-fixture.mjs';";
test('desktop suites use the shared launcher and await evidence before rethrowing', () => {
  for (const source of [
    "import {_electron as raw} from 'playwright';raw.launch({});",
    "const {_electron:raw}=require('playwright');",
    "const raw=(await import('playwright-core'))['_electron'];",
    "import exe from 'electron';execFile(exe,[]);",
    "spawn('electron',['.']);",
    'electron.launch({});',
    "const {openDesktop: open}=require('./desktop-fixture.mjs');await open();",
    "try{await openDesktop(home)}catch(e){await captureFailure('case',app,e);throw e;}",
    fixture + 'await boot({env});',
    fixture + "try{await boot({env})}catch(e){capture('suite',app,e);throw e;}",
    fixture + "try{await boot({env})}catch(e){await capture('suite',app,e);}",
    fixture + "try{await boot({env})}catch(e){await capture('case',app,unrelated);throw e;}",
  ])
    assert.ok(
      lint(source).some((i) => i.ruleId === 'clockstitch/test-safety'),
      source,
    );
  assert.deepEqual(
    lint(fixture + "try{await boot({env})}catch(e){await capture('suite',app,e);throw e;}"),
    [],
  );
});

test('reject fixed sleeps, focused tests and unexplained suppressions while keeping conditional polling and deadlines', () => {
  for (const source of [
    'await page.waitForTimeout(250);',
    'while (busy && waiting) await page.waitForTimeout(250);',
    'await wait(250);',
    "const {setTimeout: pause}=require('node:timers/promises'); await pause(100);",
    'await new Promise(resolve=>setTimeout(resolve,100));',
    "import {setTimeout as pause} from 'node:timers/promises'; await pause(100);",
    "test.skip('works',fn);",
    "test('works',{skip:true},fn);",
    "test('works',{todo:''},fn);",
    "test.only('works',fn);",
    't.skip();',
    '// eslint-disable-next-line no-undef\nbad();',
    '/* c8 ignore next */\nbad();',
  ])
    assert.ok(
      lint(source).some((i) => i.ruleId === 'clockstitch/test-safety'),
      source,
    );
  assert.deepEqual(lint('while (!ready && Date.now()<deadline) await page.waitForTimeout(10);'), []);
  assert.deepEqual(lint("const timer=setTimeout(()=>reject(Error('deadline')),5000);"), []);
  assert.deepEqual(lint("test('platform',{skip:'Requires the Windows installer'},fn);"), []);
  assert.deepEqual(lint("const example='await page.waitForTimeout(5)';"), []);
});
