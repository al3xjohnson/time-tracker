import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync } from 'node:crypto';
import test from 'node:test';
import { signedManifest } from '../scripts/upgrade-policy.mjs';
import { verifyRelease } from '../scripts/verify-release.mjs';

const releases = 'https://github.com/clockstitch/clockstitch/releases';
const latest = releases + '/latest/download/';
const pinned = releases + '/download/v1.2.3/';
const mac = 'Clockstitch.dmg';
const windows = 'Clockstitch-Setup.exe';
const manifest = 'clockstitch-update.json';
const site = 'https://clockstitch.com/';
const day = 86400000;
const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const publicKeys = [publicKey.export({ type: 'spki', format: 'pem' })];
const hash = (value) => createHash('sha256').update(value).digest('hex');

function fixture(t) {
  const offer = signedManifest(
    { version: '1.2.3', mac: hash(mac), windows: hash(windows) },
    privateKey,
    publicKeys,
    1000,
  );
  const page = [mac, windows]
    .map(
      (file, i) =>
        '<a id="' +
        (i ? 'windows' : 'mac') +
        '" href="' +
        latest +
        file +
        '">Installer</a>' +
        '<a href="' +
        latest +
        file +
        '.sha256">Checksum</a>',
    )
    .join('\n');
  const bodies = new Map([
    [site, page],
    [latest + manifest, JSON.stringify(offer)],
  ]);
  const locations = new Map([
    [releases + '/latest', releases + '/tag/v1.2.3'],
    [latest + manifest, pinned + manifest],
  ]);
  for (const file of [mac, windows]) {
    bodies.set(latest + file + '.sha256', hash(file) + '  ' + file + '\n');
    bodies.set(pinned + file, file);
    locations.set(latest + file, pinned + file);
    locations.set(latest + file + '.sha256', pinned + file + '.sha256');
  }
  const requests = [];
  const output = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.match(options.headers['User-Agent'], /^Mozilla\/5\.0 /);
    assert.equal(options.credentials, 'omit');
    if (options.method === 'HEAD') {
      assert.equal(options.redirect, 'manual');
      return locations.has(url)
        ? Response.redirect(locations.get(url), 302)
        : new Response(null, { status: 404 });
    }
    requests.push(url);
    return bodies.has(url) ? new Response(bodies.get(url)) : new Response(null, { status: 404 });
  });
  const run = (options = {}) =>
    verifyRelease({ publicKeys, clock: () => 1000, report: (line) => output.push(line), ...options });
  return { run, bodies, locations, page, offer, requests, output };
}

test('the signed public offer and both installer bodies must agree with the intended release', async (t) => {
  const { run, requests, output } = fixture(t);
  assert.equal(await run({ expectedTag: 'v1.2.3' }), 'v1.2.3');
  assert.deepEqual(requests, [
    latest + manifest,
    site,
    latest + mac + '.sha256',
    pinned + mac,
    latest + windows + '.sha256',
    pinned + windows,
  ]);
  assert.equal(
    output.some((line) => line.includes('::warning::')),
    false,
  );
  await assert.rejects(run({ expectedTag: 'v1.2.4' }), /Expected v1.2.4/);
});

test('daily check warns at 14 days, fails on expiry and skips both installer bodies', async (t) => {
  const { run, requests, output, offer } = fixture(t);
  for (const left of [14 * day + 1, 14 * day, 1]) {
    output.length = 0;
    await run({ metadataOnly: true, clock: () => offer.expires - left });
    assert.equal(
      output.some((line) => line.startsWith('::warning::')),
      left <= 14 * day,
    );
  }
  await assert.rejects(run({ metadataOnly: true, clock: () => offer.expires }), /expired/);
  assert.ok(!requests.some((url) => url.startsWith(pinned)));
});

test('reject altered offers, proofs and rollovers during transfer', async (t) => {
  const { run, bodies, offer } = fixture(t);
  bodies.set(latest + manifest, JSON.stringify({ ...offer, payload: offer.payload + ' ' }));
  await assert.rejects(run(), /signature/);
  bodies.set(latest + manifest, JSON.stringify({ ...offer, expires: offer.expires - 1 }));
  await assert.rejects(run(), /validity/);
  bodies.set(latest + manifest, JSON.stringify(offer));
  let clock = 0;
  await assert.rejects(run({ clock: () => (++clock > 2 ? offer.expires : 1000) }), /expired during/);
});

test('a stale website button, checksum link, redirect or tag fails closed', async (t) => {
  const { run, bodies, locations, page, requests } = fixture(t);
  bodies.set(site, page.replace(latest + mac, 'https://example.invalid/bad') + '<!--' + page + '-->');
  await assert.rejects(run(), /website download/);
  assert.ok(!requests.some((url) => url.includes('example.invalid')));
  bodies.set(site, page.replace(windows + '.sha256', 'missing'));
  await assert.rejects(run(), /checksum link/);
  bodies.set(site, page);
  for (const file of [manifest, mac, windows, mac + '.sha256', windows + '.sha256']) {
    locations.set(latest + file, releases + '/download/v1.2.2/' + file);
    await assert.rejects(run({ metadataOnly: true }), /does not point|Wrong (checksum )?release/);
    locations.set(latest + file, pinned + file);
  }
  locations.set(releases + '/latest', releases + '/tag/v1.2.4');
  await assert.rejects(run(), /latest public release/);
  locations.delete(latest + mac);
  await assert.rejects(run(), /Expected a release redirect/);
});

test('reject altered checksum names and installer bytes, including incomplete downloads', async (t) => {
  const { run, bodies } = fixture(t);
  for (const file of [mac, windows]) {
    const sum = latest + file + '.sha256';
    const value = bodies.get(sum);
    bodies.set(sum, hash(file) + '  wrong-name');
    await assert.rejects(run({ metadataOnly: true }), /Invalid checksum file/);
    bodies.set(sum, value);
    bodies.set(pinned + file, 'truncated');
    await assert.rejects(run(), /Installer hash mismatch/);
    bodies.delete(pinned + file);
    await assert.rejects(run(), /Download unavailable/);
    bodies.set(pinned + file, file);
  }
});

test('only actual page links count, never markup inside comments, attributes or inert content', async (t) => {
  const { run, bodies, page } = fixture(t);
  for (const sample of [
    '<script type="text/plain">' + page + '</script>',
    '<template>' + page + '</template>',
    '<!--' + page + '-->',
    "<div data-example='" + page + "'></div>",
    '<textarea>' + page + '</textarea>',
  ]) {
    bodies.set(site, sample);
    await assert.rejects(run({ metadataOnly: true }), /Wrong website download/);
  }
  bodies.set(site, page.replace('id="mac"', 'ID = "mac"').replace(mac, 'Clockstitch&#46;dmg'));
  assert.equal(await run({ metadataOnly: true }), 'v1.2.3');
});
