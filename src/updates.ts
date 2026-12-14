import { createHash, verify } from 'node:crypto';
import { mkdtemp, open, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import type { UpdateStatus } from './model';

export const releases = 'https://github.com/clockstitch/clockstitch/releases';
const expiredMessage = 'Update information expired. Download the latest installer from GitHub Releases.';
const agent =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
const hash = z.string().regex(/^[0-9a-f]{64}$/);
const manifest = z.strictObject({
  version: z.string().regex(/^(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})$/),
  windows: hash,
  mac: hash,
});
type Release = z.infer<typeof manifest> & { expires: number };
export class InstallError extends Error {}
const day = 86400000;
function readManifest(bytes: Buffer, keys: string[], now: number): Release {
  const { payload, signature, issued, expires, proof } = JSON.parse(bytes.toString('utf8'));
  if (typeof payload !== 'string' || typeof signature !== 'string') throw Error('Invalid manifest');
  const key = keys.find((pub) => verify(null, Buffer.from(payload), pub, Buffer.from(signature, 'base64')));
  if (!key) throw Error('Invalid signature');
  const next = manifest.parse(JSON.parse(payload));
  if (
    !Number.isSafeInteger(issued) ||
    !Number.isSafeInteger(expires) ||
    issued > now + 300000 ||
    expires <= issued ||
    expires - issued > 90 * day ||
    typeof proof !== 'string' ||
    !verify(null, Buffer.from(JSON.stringify([payload, issued, expires])), key, Buffer.from(proof, 'base64'))
  )
    throw Error('Invalid validity period');
  return { ...next, expires };
}
function newer(candidate: string, current: string) {
  const old = current.split('.').map(Number);
  for (const [index, value] of candidate.split('.').map(Number).entries()) {
    if (old[index] !== value) return value > old[index];
  }
  return false;
}

async function download(
  url: string,
  limit: number,
  consume: (chunk: Uint8Array, total?: number) => Promise<void>,
) {
  const controller = new AbortController();
  const expire = () => controller.abort();
  let timer = setTimeout(expire, 15000);
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': agent },
      credentials: 'omit',
      signal: controller.signal,
    });
    if (!res.ok || !res.body) throw Error('Download unavailable.');
    const rawLength = Number(res.headers.get('content-length'));
    const total = Number.isFinite(rawLength) && rawLength > 0 && rawLength <= limit ? rawLength : undefined;
    if (rawLength > limit) throw Error('Unexpected download size.');
    if (limit > 65536) {
      clearTimeout(timer);
      timer = setTimeout(expire, 60000);
    }
    let size = 0;
    for await (const bytes of res.body as unknown as AsyncIterable<Uint8Array>) {
      if (limit > 65536) timer.refresh();
      size += bytes.byteLength;
      if (size > limit) throw Error('Unexpected download size.');
      await consume(bytes, total);
    }
    if (!size) throw Error('Empty response.');
  } catch (error) {
    if (controller.signal.aborted)
      throw Error('Download timed out. Check your connection and retry.', { cause: error });
    throw error;
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

export class Updates {
  private release?: Release;
  private state: UpdateStatus;
  constructor(
    private options: {
      current: string;
      restartFailed?: boolean;
      publicKeys: string[];
      clock?: () => number;
      windows: boolean;
      temp: string;
      change: (status: UpdateStatus) => void;
      install: (path: string, version: string, expires: number) => Promise<void>;
      download?: typeof download;
    },
  ) {
    this.state = options.restartFailed
      ? {
          current: options.current,
          stage: 'error',
          restartFailed: true,
          manualDownload: true,
          error: 'Close any open connector sessions and check for updates again.',
        }
      : { current: options.current, stage: 'idle' };
  }
  status() {
    return this.state;
  }
  private send(stage: UpdateStatus['stage'], error?: string, progress?: number) {
    this.state = {
      current: this.options.current,
      latest: this.release?.version,
      stage,
      ...(error ? { error } : {}),
      ...(error && (error.startsWith(expiredMessage) || this.release) ? { manualDownload: true } : {}),
      ...(progress !== undefined ? { progress } : {}),
    };
    this.options.change(this.state);
    return this.state;
  }
  async run(action: 'check' | 'install') {
    if (['checking', 'downloading', 'installing', 'restarting'].includes(this.state.stage)) return this.state;
    const {
      current,
      windows,
      publicKeys,
      temp,
      install,
      clock = Date.now,
      download: get = download,
    } = this.options;
    if (action === 'check') {
      if (this.release && this.release.expires <= clock()) this.release = undefined;
      this.send('checking');
      try {
        const chunks: Uint8Array[] = [];
        await get(releases + '/latest/download/clockstitch-update.json', 65536, async (bytes) => {
          chunks.push(bytes);
        });
        const now = clock();
        const next = readManifest(Buffer.concat(chunks), publicKeys, now);
        // An authenticated, already installed version cannot trigger a download.
        if (next.expires <= now && newer(next.version, current)) {
          // A replayed stale response must not displace a valid cached offer.
          if (this.release && this.release.expires > now && !newer(next.version, this.release.version))
            return this.send('available');
          this.release = undefined;
          return this.send('error', expiredMessage);
        }
        if (
          !this.release ||
          newer(next.version, this.release.version) ||
          next.version === this.release.version
        ) {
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
    if (release.expires <= clock()) {
      this.release = undefined;
      return this.send('error', expiredMessage);
    }
    this.send('downloading');
    let dir: string | undefined;
    try {
      const file = windows ? 'Clockstitch-Setup.exe' : 'Clockstitch.dmg';
      dir = await mkdtemp(join(temp, 'clockstitch-update-'));
      const path = join(dir, file);
      const handle = await open(path, 'wx', 0o600);
      const digest = createHash('sha256');
      let received = 0,
        lastPercent = 0;
      try {
        await get(
          releases + '/download/v' + release.version + '/' + file,
          512 * 1024 * 1024,
          async (bytes, total) => {
            digest.update(bytes);
            await handle.writeFile(bytes);
            received += bytes.byteLength;
            if (total) {
              const percent = Math.min(99, Math.floor((received * 100) / total));
              if (percent > lastPercent) {
                lastPercent = percent;
                this.send('downloading', undefined, percent);
              }
            }
          },
        );
        await handle.sync();
      } finally {
        await handle.close();
      }
      if (digest.digest('hex') !== (windows ? release.windows : release.mac))
        throw Error('Checksum mismatch');
      if (release.expires <= clock()) {
        this.release = undefined;
        throw Error(expiredMessage);
      }
      this.send('installing');
      await install(path, release.version, release.expires);
      return this.send('restarting');
    } catch (error) {
      if (dir) await rm(dir, { recursive: true, force: true }).catch(() => {});
      if (release.expires <= clock()) {
        this.release = undefined;
        return this.send('error', expiredMessage);
      }
      return this.send(
        'error',
        error instanceof InstallError
          ? error.message
          : error instanceof Error &&
              /^(Download timed out|Download unavailable|Unexpected download size|Checksum mismatch|Empty response|Update information expired)/.test(
                error.message,
              )
            ? error.message + ' Your installed version is unchanged.'
            : 'Could not install the update. Your installed version is unchanged. Try again or use Settings to open releases.',
      );
    }
  }
}
