import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import test from 'node:test';
import { selectTests, verify } from '../scripts/verify.mjs';

const models = [
  'timer-model.test.ts',
  'restore-model.test.ts',
  'assistant-model.test.ts',
  'updater-model.test.ts',
];
const features = ['timers', 'backups', 'assistants', 'updates'];
test('feature selection includes matching models and only accepts known names', () => {
  for (const [i, feature] of features.entries()) {
    assert.deepEqual(selectTests(feature, [...models, 'helper.mjs', 'desktop.mjs']), ['tests/' + models[i]]);
  }
  assert.deepEqual(selectTests('updates', ['verify-release.test.mjs', 'mac-update-rollback.test.mjs']), [
    'tests/mac-update-rollback.test.mjs',
    'tests/verify-release.test.mjs',
  ]);
  for (const invalid of [undefined, 'all', '__proto__', '../timers', '--test-only'])
    assert.throws(() => selectTests(invalid, []), /Use npm/);
});

const output = '# tests 2\n# pass 2\n# fail 0\n# cancelled 0\n# skipped 0\n# todo 0\n';
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'clockstitch-report-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const desktop = async (feature, dir) => {
    assert.equal(feature, 'timers');
    writeFileSync(join(dir, 'first.png'), 'first');
    writeFileSync(join(dir, 'second.png'), 'second');
  };
  return (options) => verify('timers', { root, run: () => output, desktop, ...options });
}

test('a run keeps its own evidence, timings, counts and logs', async (t) => {
  const run = fixture(t);
  const { dir, report } = await run();
  assert.equal(report.passed, true);
  assert.equal(report.counts.pass, 2);
  assert.ok(report.steps.every((s) => Number.isFinite(s.ms)));
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'report.json'), 'utf8')), report);
  assert.match(readFileSync(join(dir, 'index.html'), 'utf8'), /src="first.png"/);
  assert.equal(readFileSync(join(dir, 'Tests.log'), 'utf8'), output);
  const missing = await run({ desktop: async () => {} });
  assert.notEqual(missing.dir, dir);
  assert.equal(missing.report.passed, false);
  assert.deepEqual(missing.report.screenshots, []);
  assert.match(missing.report.steps.at(-1).error, /Missing desktop screenshots/);
});

test('build failure blocks the desktop, test failure still collects evidence', async (t) => {
  const run = fixture(t);
  const build = await run({
    run: (args) => {
      if (args[0] === 'scripts/build.mjs') throw Error('build failed');
      return output;
    },
  });
  assert.equal(build.report.passed, false);
  assert.deepEqual(
    build.report.steps.map((s) => s.status),
    ['failed', 'passed', 'blocked'],
  );
  for (const result of ['', output.replace('pass 2', 'pass 1').replace('skipped 0', 'skipped 1')]) {
    const tests = await run({ run: () => result });
    assert.equal(tests.report.passed, false);
    assert.deepEqual(
      tests.report.steps.map((s) => s.status),
      ['passed', 'failed', 'passed'],
    );
    assert.equal(tests.report.screenshots.length, 2);
  }
});

test('desktop errors are escaped in HTML, logged and reported with any partial evidence', async (t) => {
  const { dir, report } = await fixture(t)({
    desktop: async (_, dir) => {
      writeFileSync(join(dir, 'failure.png'), 'window');
      throw Error('<bad view>');
    },
  });
  assert.equal(report.passed, false);
  assert.deepEqual(report.screenshots, ['failure.png']);
  assert.match(readFileSync(join(dir, 'Desktop.log'), 'utf8'), /<bad view>/);
  assert.match(readFileSync(join(dir, 'index.html'), 'utf8'), /&lt;bad view&gt;/);
});
