import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { test } from 'node:test';
import {
  supportedTags,
  sharedUpdateKeys,
  requireUpgradeTests,
  signedManifest,
} from '../scripts/upgrade-policy.mjs';

const tags = ['v0.5.0', 'v0.6.0', 'v0.6.1', 'v0.7.0', 'v0.10.0', 'v1.0.0'];
test('every stable Clockstitch tag must be tested, including future versions', () => {
  assert.deepEqual(supportedTags(['v0.4.0', 'v0.5.0-beta', 'notes', ...tags, 'v1.0.1-rc.1']), tags);
  assert.throws(() => supportedTags([]), /Missing release history/);
  assert.throws(() => supportedTags(['v0.5.0']), /v0.6.0/);
});

test('a user who skipped a key transition must be able to verify the release', () => {
  const key = () => {
    const { privateKey, publicKey } = generateKeyPairSync('ed25519');
    return { privateKey, pem: publicKey.export({ type: 'spki', format: 'pem' }) };
  };
  const old = key(),
    next = key();
  const seen = [];
  const common = sharedUpdateKeys([old.pem, next.pem], tags, (tag) => {
    seen.push(tag);
    return tag === 'v0.5.0' ? [old.pem] : [old.pem, next.pem];
  });
  assert.deepEqual(seen, tags);
  const release = { version: '1.1.0', windows: 'a'.repeat(64), mac: 'b'.repeat(64) };
  signedManifest(release, old.privateKey, common);
  assert.throws(() => signedManifest(release, next.privateKey, common), /not trusted/);
  assert.throws(() => sharedUpdateKeys([next.pem], tags, () => [old.pem]), /common update signer/);
  assert.throws(
    () => sharedUpdateKeys([old.pem, next.pem], tags, (tag) => (tag === 'v0.6.1' ? [next.pem] : [old.pem])),
    /v0.6.1/,
  );
});

test('only tested upgrade paths qualify a push or a reusable release build', () => {
  for (const hosted of [true, false]) {
    const step = { name: 'Test direct upgrades', conclusion: 'success' };
    const job = { name: hosted ? 'desktop / quality' : 'quality', conclusion: 'success', steps: [step] };
    requireUpgradeTests([job], hosted);
    assert.throws(() => requireUpgradeTests([job], !hosted), /upgrade tests/);
    assert.throws(() => requireUpgradeTests([{ ...job, steps: [] }], hosted), /upgrade tests/);
    for (const conclusion of ['skipped', 'cancelled', 'failure', null]) {
      assert.throws(() => requireUpgradeTests([{ ...job, conclusion }], hosted), /upgrade tests/);
      assert.throws(
        () => requireUpgradeTests([{ ...job, steps: [{ ...step, conclusion }] }], hosted),
        /upgrade tests/,
      );
    }
  }
});
