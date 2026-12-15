import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Updates } from '../src/updates';

const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const hash = (bytes: string) => createHash('sha256').update(bytes).digest('hex');
const files = { mac: 'Clockstitch.dmg', windows: 'Clockstitch-Setup.exe' };
const payload = JSON.stringify({ version: '2.0.0', mac: hash(files.mac), windows: hash(files.windows) });
const signed = (value: string) => sign(null, Buffer.from(value), privateKey).toString('base64');
function manifest(expires: number) {
  return Buffer.from(
    JSON.stringify({
      payload,
      signature: signed(payload),
      issued: 0,
      expires,
      proof: signed(JSON.stringify([payload, 0, expires])),
    }),
  );
}

// A partial file never authorizes installation. A completed download remains
// eligible only until its signed expiry, and only while its bytes still match.
// The final fresh offer must recover from every failure without a second launch.
for (const platform of ['mac', 'windows'] as const) {
  for (const reopen of [false, true]) {
    for (const fault of [
      'expired offer',
      'expired in transit',
      'expired at restart',
      'altered cache',
      'relaunch refused',
    ] as const) {
      test(`${platform} interrupted download, ${fault}, recovery (reopen ${reopen})`, async (t) => {
        const cache = mkdtempSync(join(tmpdir(), 'clockstitch-update-model-'));
        t.after(() => rmSync(cache, { recursive: true, force: true }));
        const file = files[platform];
        const path = join(cache, file);
        let now = 1;
        let expires = 1000;
        let transfers = 0;
        const attempts: { file: string; version: string; expires: number; bytes: string }[] = [];
        const phases: string[] = [];
        const open = () =>
          new Updates({
            windows: platform === 'windows',
            current: '1.0.0',
            publicKeys: [publicKey.export({ type: 'spki', format: 'pem' }).toString()],
            clock: () => now,
            cache,
            change: (state) => phases.push(state.stage),
            download: async (url, _limit, consume) => {
              if (url.endsWith('.json')) return consume(manifest(expires));
              transfers++;
              assert.ok(url.endsWith('/v2.0.0/' + file));
              await consume(Buffer.from(file.slice(0, 4)), file.length);
              if (transfers === 1) throw Error('Download timed out');
              if (transfers === 2 && fault === 'expired in transit') now = expires;
              await consume(Buffer.from(file.slice(4)), file.length);
            },
            install: async (file, version, expires) => {
              attempts.push({ file, version, expires, bytes: readFileSync(file, 'utf8') });
              if (fault === 'relaunch refused' && attempts.length === 1) throw Error('Unable to relaunch');
            },
          });
        let client = open();
        const check = () => client.run('check');
        const install = () => client.run('install');
        assert.match((await check()).error!, /timed out/);
        assert.deepEqual(readdirSync(cache), []);
        assert.equal((await install()).stage, 'error');
        assert.deepEqual(attempts, []);
        if (reopen) {
          // Also exercise a crash that left bytes behind before cleanup.
          writeFileSync(path + '.partial', 'orphan');
          client = open();
          assert.equal((await install()).stage, 'idle');
        }
        if (fault === 'expired offer') now = expires;
        const early = fault === 'expired offer' || fault === 'expired in transit';
        const decision = await check();
        assert.equal(decision.stage, early ? 'error' : 'ready');
        assert.equal(transfers, fault === 'expired offer' ? 1 : 2);
        if (!early) {
          assert.deepEqual(readdirSync(cache), [file]);
          assert.equal(readFileSync(path, 'utf8'), file);
          if (fault === 'altered cache') writeFileSync(path, 'X' + file.slice(1));
          if (fault === 'expired at restart') now = expires;
        }
        const failed = await install();
        assert.equal(failed.stage, 'error');
        assert.match(
          failed.error!,
          fault.startsWith('expired')
            ? /expired/
            : fault === 'altered cache'
              ? /Checksum mismatch/
              : /unchanged/,
        );
        assert.deepEqual(readdirSync(cache), []);
        assert.deepEqual(await install(), failed);
        const attempt = { file: path, version: '2.0.0', expires, bytes: file };
        const expected = fault === 'relaunch refused' ? [attempt] : [];
        assert.deepEqual(attempts, expected);
        assert.ok(!phases.includes('restarting'));

        expires += 1000;
        if (reopen) client = open();
        assert.equal((await check()).stage, 'ready');
        const launch = install();
        assert.equal((await install()).stage, 'installing');
        assert.equal((await launch).stage, 'restarting');
        assert.equal((await check()).stage, 'restarting');
        assert.deepEqual(attempts, [...expected, { ...attempt, expires }]);
        assert.equal(phases.filter((stage) => stage === 'restarting').length, 1);
      });
    }
  }
}
