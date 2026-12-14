import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  checkBuild,
  checkReleaseRun,
  isNewVersion,
  nextVersion,
  requireAttestationJob,
  requireSecurityChecks,
} from '../scripts/release-policy.mjs';

test('only the completed desktop push for the tested main commit can publish', () => {
  const run = {
    id: 789,
    head_sha: 'tested',
    event: 'push',
    head_branch: 'main',
    path: '.github/workflows/desktop.yml',
    status: 'completed',
    conclusion: 'success',
  };
  checkBuild(run, 'tested');
  for (const change of [
    { head_sha: 'old' },
    { event: 'pull_request' },
    { event: 'workflow_dispatch' },
    { head_branch: 'feature' },
    { path: '.github/workflows/other.yml' },
    { status: 'in_progress' },
    { conclusion: 'failure' },
    { conclusion: 'cancelled' },
  ]) {
    assert.throws(() => checkBuild({ ...run, ...change }, 'tested'), /desktop push/);
  }
});

test('only a new stable version prompts for approval', () => {
  const refs = ['v0.9.9', 'v0.5.0', 'v1.0.0-rc1', 'vdocs'].map((name) => ({ ref: 'refs/tags/' + name }));
  assert.equal(isNewVersion('0.5.0', []), true);
  for (const version of ['0.10.0', '1.0.0', '0.9.10']) assert.equal(isNewVersion(version, refs), true);
  for (const version of ['0.5.0', '0.9.9', '0.9.8', '0.8.10'])
    assert.equal(isNewVersion(version, refs), false);
  for (const version of ['1.0', 'v1.0.0', '1.0.0-rc1', '1.00.0', '1.0.0\nx=oops']) {
    assert.throws(() => isNewVersion(version, refs), /numeric/);
  }
});

test('bump the highest stable tag numerically and reset smaller components', () => {
  const tags = ['v0.9.9', 'v1.0.0-beta', 'v0.10.3', 'vdocs', 'v0.1.0'];
  assert.equal(nextVersion(tags, 'patch'), '0.10.4');
  assert.equal(nextVersion(tags, 'minor'), '0.11.0');
  assert.equal(nextVersion(tags, 'major'), '1.0.0');
  assert.equal(nextVersion(['v0.5.0'], 'patch'), '0.5.1');
  assert.throws(() => nextVersion(tags, 'auto'));
  assert.throws(() => nextVersion(['v1.0.0-alpha'], 'patch'));
  assert.throws(() => nextVersion(['v1.0.99999999'], 'patch'));
});

test('manual candidates must come from their own active release run on main', () => {
  const current = {
    id: 123,
    head_sha: 'tested',
    head_branch: 'main',
    event: 'workflow_dispatch',
    path: '.github/workflows/publish.yml',
    status: 'in_progress',
    conclusion: null,
  };
  checkReleaseRun(current, 'tested', '123');
  for (const change of [
    { id: 124 },
    { head_sha: 'older' },
    { head_branch: 'pr' },
    { event: 'pull_request' },
    { path: '.github/workflows/desktop.yml' },
    { status: 'queued' },
    { status: 'completed', conclusion: 'failure' },
  ]) {
    assert.throws(() => checkReleaseRun({ ...current, ...change }, 'tested', '123'));
  }
  assert.throws(() => checkBuild(current, 'tested'));
});

test('require successful attestation for the reusable desktop workflow', () => {
  const attestation = { name: 'desktop / attest', conclusion: 'success' };
  requireAttestationJob([attestation], true);
  assert.throws(() => requireAttestationJob([attestation]));
  for (const conclusion of ['skipped', 'failure', 'cancelled', null])
    assert.throws(() => requireAttestationJob([{ ...attestation, conclusion }], true));
  assert.throws(() => requireAttestationJob([{ ...attestation, name: 'other / attest' }], true));
});

test('publishing requires every security check to pass in the matching quality job', () => {
  const steps = ['Check workflows with zizmor', 'Scan dependencies with OSV', 'Verify npm signatures'].map(
    (name) => ({ name, conclusion: 'success' }),
  );
  for (const hosted of [true, false]) {
    const job = { name: hosted ? 'desktop / quality' : 'quality', conclusion: 'success', steps };
    requireSecurityChecks([job], hosted);
    assert.throws(() => requireSecurityChecks([job], !hosted), /security check/);
    assert.throws(() => requireSecurityChecks([{ ...job, conclusion: 'failure' }], hosted), /security check/);
    for (const step of steps) {
      const others = steps.filter((item) => item !== step);
      assert.throws(() => requireSecurityChecks([{ ...job, steps: others }], hosted), /security check/);
      for (const conclusion of ['skipped', 'cancelled', 'failure', null]) {
        const partial = { ...job, steps: [...others, { ...step, conclusion }] };
        assert.throws(() => requireSecurityChecks([partial], hosted), /security check/);
      }
    }
  }
});
