import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { resolve, join } from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
export const version = require('electron/package.json').version;
const checksums = require('electron/checksums.json');
export const cache = resolve('.cache/electron');
export async function digest(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}
export async function runtime(platform, arch) {
  const name = 'electron-v' + version + '-' + platform + '-' + arch + '.zip';
  const file = join(cache, name);
  if (!checksums[name]) throw new Error('Unsupported platform: ' + name);
  await mkdir(cache, { recursive: true });
  if (existsSync(file) && (await digest(file)) === checksums[name]) return file;
  const temp = file + '.' + process.pid + '.partial';
  const url = 'https://github.com/electron/electron/releases/download/v' + version + '/' + name;
  console.log('Getting', name);
  const attempts = 3;
  const idleMs = 30000;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const controller = new AbortController();
    let timer;
    const reset = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const err = new Error('Electron download stalled after ' + idleMs + 'ms');
        err.retryable = true;
        controller.abort(err);
      }, idleMs);
    };
    try {
      await rm(temp, { force: true });
      reset();
      const response = await fetch(url, {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36',
        },
        signal: controller.signal,
      });
      if (!response.ok || !response.body) {
        const err = new Error('Electron download failed: HTTP ' + response.status);
        err.retryable = response.status === 429 || response.status >= 500;
        throw err;
      }
      reset();
      await pipeline(
        (async function* () {
          for await (const chunk of response.body) {
            reset();
            yield chunk;
          }
        })(),
        createWriteStream(temp, { flags: 'wx' }),
      );
      clearTimeout(timer);
      if ((await digest(temp)) !== checksums[name]) {
        const err = new Error('Electron verification failed: ' + name);
        err.retryable = false;
        throw err;
      }
      await rename(temp, file);
      console.log('Verified', name);
      return file;
    } catch (err) {
      clearTimeout(timer);
      await rm(temp, { force: true });
      const retryable = err?.retryable !== false;
      if (!retryable || attempt === attempts) throw err;
      const delay = 2000 * attempt;
      console.warn(`Download attempt ${attempt} failed for ${name} (${err.message}); retrying in ${delay}ms`);
      await wait(delay);
    }
  }
  return file;
}
if (fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const targets = process.argv.slice(2);
  for (const target of targets.length ? targets : [process.platform + '-' + process.arch]) {
    const [platform, arch] = target.split('-');
    const zip = await runtime(platform, arch);
    if (platform === process.platform && arch === process.arch) {
      const root = resolve('node_modules/electron');
      const executable =
        platform === 'darwin'
          ? 'Electron.app/Contents/MacOS/Electron'
          : platform === 'win32'
            ? 'electron.exe'
            : 'electron';
      if (!existsSync(join(root, 'dist', executable))) {
        const { default: extract } = await import('@electron-internal/extract-zip');
        await extract(zip, { dir: join(root, 'dist') });
        await writeFile(join(root, 'path.txt'), executable);
      }
    }
  }
}
