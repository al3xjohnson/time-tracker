import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import pkg from '../package.json' with { type: 'json' };
import { requireAttestationJob } from '../scripts/release-policy.mjs';

const plan = (input) =>
  spawnSync(process.execPath, [fileURLToPath(new URL('../scripts/installer-plan.mjs', import.meta.url))], {
    input,
    encoding: 'utf8',
  });

test('only an existing or newer stable tag skips the main installer build', () => {
  for (const [tag, expected] of [
    [pkg.version, false],
    ['99999999.0.0', false],
    ['0.0.0', true],
    [pkg.version + '-rc.1', true],
  ]) {
    const result = plan(JSON.stringify([[{ name: 'v' + tag }]]));
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim(), 'release=' + expected);
  }
});

test('a matching or newer stable tag on a later page prevents a duplicate build', () => {
  const first = Array.from({ length: 100 }, (_, i) => ({ name: 'v0.0.1-rc.' + i }));
  for (const name of ['v' + pkg.version, 'v99999999.0.0']) {
    const result = plan(JSON.stringify([first, [{ name }]]));
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim(), 'release=false');
  }
});

test('an empty tag list builds installers and missing or malformed pages fail the check', () => {
  assert.equal(plan('[[]]').stdout.trim(), 'release=true');
  for (const input of ['', '""', '[]', '{"message":"API error"}', '[{},[]]', '[[],[{}]]']) {
    const result = plan(input);
    assert.notEqual(result.status, 0);
    assert.equal(result.stdout, '');
  }
});

test('a successful lightweight run cannot qualify as a release build', () => {
  const quality = { name: 'quality', conclusion: 'success' };
  const attest = { name: 'attest', conclusion: 'success' };
  requireAttestationJob([quality, attest]);
  assert.throws(() => requireAttestationJob([quality]), /attest/);
  for (const conclusion of ['skipped', 'cancelled', 'failure', null]) {
    assert.throws(() => requireAttestationJob([quality, { ...attest, conclusion }]), /attest/);
  }
});
