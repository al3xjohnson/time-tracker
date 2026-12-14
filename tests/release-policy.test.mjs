import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkBuild, isNewVersion, latestBuildId } from '../scripts/release-policy.mjs';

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
  assert.equal(latestBuildId([run], 'tested'), '789');
  assert.throws(() => latestBuildId([], 'tested'), /No desktop push/);
  assert.throws(() => latestBuildId([{ ...run, id: '789\\nversion=bad' }], 'tested'), /No desktop push/);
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
    // A manual run must never fall back to an older success.
    assert.throws(() => latestBuildId([{ ...run, ...change }, run], 'tested'), /desktop push/);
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
