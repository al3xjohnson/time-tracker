// Only the disposable build trusts this key. Both offers go through the real verifier.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { cp, readFile, writeFile } from 'node:fs/promises';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';

export async function signedOffers(home) {
  const dir = join(home, 'app');
  await cp('build', dir, { recursive: true });
  const keyFile = JSON.parse(await readFile('src/update-key.json', 'utf8'));
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const pem = publicKey.export({ format: 'pem', type: 'spki' }).toString();
  const main = join(dir, 'main.cjs');
  const source = await readFile(main, 'utf8');
  assert.ok(source.includes(keyFile.publicKeys[0]));
  await writeFile(main, source.replace(keyFile.publicKeys[0], pem));
  const bytes = 'Local inert test installer';
  const hash = createHash('sha256').update(bytes).digest('hex');
  const payload = JSON.stringify({ version: '99.9.9', mac: hash, windows: hash });
  const signed = (s) => sign(null, Buffer.from(s), privateKey).toString('base64');

  const day = 86400000;
  const expires = Date.now() + day;
  function offer(end) {
    const issued = end - day;
    return JSON.stringify({
      payload,
      signature: signed(payload),
      issued,
      expires: end,
      proof: signed(JSON.stringify([payload, issued, end])),
    });
  }
  return { dir, bytes, expires, manifest: offer(expires), pastManifest: offer(expires - 2 * day) };
}
