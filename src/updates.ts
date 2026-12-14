import { createHash, verify } from 'node:crypto';
import { mkdtemp, open, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import type { UpdateStatus } from './model';

const releases = 'https://github.com/al3xjohnson/time-tracker/releases';
const agent =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
const hash = z.string().regex(/^[0-9a-f]{64}$/);
const manifest = z.strictObject({
  version: z.string().regex(/^(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})$/),
  windows: hash,
  mac: hash,
});
type Release = z.infer<typeof manifest>;
function newer(candidate: string, current: string) {
  const old = current.split('.').map(Number);
  for (const [index, value] of candidate.split('.').map(Number).entries()) {
    if (old[index] !== value) return value > old[index];
  }
  return false;
}

async function download(url: string, limit: number, consume: (chunk: Uint8Array) => Promise<void>) {
  const res = await fetch(url, {
    headers: { 'User-Agent': agent },
    credentials: 'omit',
    signal: AbortSignal.timeout(limit > 65536 ? 300000 : 15000),
  });
  if (!res.ok || !res.body) throw Error('Download unavailable.');
  let size = 0;
  for await (const bytes of res.body as unknown as AsyncIterable<Uint8Array>) {
    size += bytes.byteLength;
    if (size > limit) throw Error('Unexpected download size.');
    await consume(bytes);
  }
  if (!size) throw Error('Empty response.');
}

export class Updates {
  private release?: Release;
  private state: UpdateStatus;
  constructor(
    private options: {
      current: string;
      publicKey: string;
      windows: boolean;
      temp: string;
      change: (status: UpdateStatus) => void;
      install: (path: string) => Promise<void>;
      download?: typeof download;
    },
  ) {
    this.state = { current: options.current, stage: 'idle' };
  }
  status() {
    return this.state;
  }
  private send(stage: UpdateStatus['stage'], error?: string) {
    this.state = { current: this.options.current, latest: this.release?.version, stage, error };
    this.options.change(this.state);
    return this.state;
  }
  async run(action: 'check' | 'install') {
    if (this.state.stage === 'downloading' || this.state.stage === 'checking') return this.state;
    const { current, windows, publicKey, temp, install, download: get = download } = this.options;
    if (action === 'check') {
      this.send('checking');
      try {
        const chunks: Uint8Array[] = [];
        await get(releases + '/latest/download/tandem-update.json', 65536, async (bytes) => {
          chunks.push(bytes);
        });
        const { payload, signature } = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (
          typeof payload !== 'string' ||
          typeof signature !== 'string' ||
          !verify(null, Buffer.from(payload), publicKey, Buffer.from(signature, 'base64'))
        )
          throw Error('Invalid signature');
        const next = manifest.parse(JSON.parse(payload));
        if (!this.release || newer(next.version, this.release.version)) {
          this.release = newer(next.version, current) ? next : undefined;
        }
        return this.send(this.release ? 'available' : 'current');
      } catch {
        return this.send(
          'error',
          'Could not verify the latest version. Check your connection and try again.',
        );
      }
    }
    const release = this.release;
    if (!release) return this.state;
    this.send('downloading');
    let dir: string | undefined;
    try {
      const file = windows ? 'Tandem-Setup.exe' : 'Tandem.dmg';
      dir = await mkdtemp(join(temp, 'tandem-update-'));
      const path = join(dir, file);
      const handle = await open(path, 'wx', 0o600);
      const digest = createHash('sha256');
      try {
        await get(
          releases + '/download/v' + release.version + '/' + file,
          512 * 1024 * 1024,
          async (bytes) => {
            digest.update(bytes);
            await handle.writeFile(bytes);
          },
        );
        await handle.sync();
      } finally {
        await handle.close();
      }
      if (digest.digest('hex') !== (windows ? release.windows : release.mac))
        throw Error('Checksum mismatch');
      await install(path);
      return this.send('opened');
    } catch {
      if (dir) await rm(dir, { recursive: true, force: true }).catch(() => {});
      return this.send(
        'error',
        'The installer could not be verified or opened. Your installed version is unchanged.',
      );
    }
  }
}
