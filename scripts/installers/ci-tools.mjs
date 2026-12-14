// Homebrew macOS 15 ARM bottles. Install in a private build directory.
// Update hashes, paths and linkage together after reviewing a bottle update.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import { mkdir, copyFile, writeFile, rename, symlink, chmod, rm } from 'node:fs/promises';
import { setTimeout as wait } from 'node:timers/promises';
import { join, resolve } from 'node:path';

if (process.platform !== 'darwin' || process.arch !== 'arm64') throw Error('Requires Apple silicon macOS.');
const root = resolve('.cache/tools'),
  bin = join(root, 'bin'),
  bottlesDir = join(root, 'bottles');
await mkdir(bottlesDir, { recursive: true });
const bottles = [
  ['makensis', '02605964f5fb05003331867c10cf89dbfa0bf4eeeca7ee397787a4d8084837ac'],
  ['sevenzip', 'fa89c774500f79f27c4d50c5808f5c71b35343100781a0bceb8229c1f5097398'],
  ['osslsigncode', '4f2440ddd206b5965ac9966a005049ea7fc26b720b8db344bd2a22fd892d77f8'],
  ['openssl/4', '5113ce59c9aa7434c1bc3fd30e0c6d8d37454e345d1dba5fbe2d0492a88fc8b9'],
];
const tools = [
  ['7zz', 'i'],
  ['openssl', 'version'],
  ['osslsigncode', '--version'],
  ['makensis', '-VERSION'],
];
const ua =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
async function sha256File(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}
async function fetchBuffer(url, token) {
  const attempts = 3;
  const idleMs = 30000;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const controller = new AbortController();
    let timer;
    const reset = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const err = Error('Packaging download stalled after ' + idleMs + 'ms');
        err.retryable = true;
        controller.abort(err);
      }, idleMs);
    };
    try {
      reset();
      const response = await fetch(url, {
        headers: { 'User-Agent': ua, ...(token ? { Authorization: 'Bearer ' + token } : {}) },
        credentials: 'omit',
        signal: controller.signal,
      });
      if (!response.ok || !response.body) {
        const err = Error('Packaging dependency unavailable (' + response.status + ')');
        err.retryable = response.status === 429 || response.status >= 500;
        throw err;
      }
      reset();
      const chunks = [];
      for await (const chunk of response.body) {
        reset();
        chunks.push(chunk);
      }
      clearTimeout(timer);
      return Buffer.concat(chunks);
    } catch (err) {
      clearTimeout(timer);
      const retryable = err?.retryable !== false;
      if (!retryable || attempt === attempts) throw err;
      const delay = 2000 * attempt;
      console.warn(`Fetch attempt ${attempt} failed (${err.message}); retrying in ${delay}ms`);
      await wait(delay);
    }
  }
}
// Always rebuild extracted tool directories and binaries from hash-verified bottles.
for (const dir of ['bin', 'makensis', 'sevenzip', 'osslsigncode', 'openssl@4']) {
  await rm(join(root, dir), { recursive: true, force: true });
}
await mkdir(bin, { recursive: true });
for (const [name, checksum] of bottles) {
  const archive = join(bottlesDir, checksum + '.tar.gz');
  let verified = false;
  if (existsSync(archive)) {
    if ((await sha256File(archive)) === checksum) {
      verified = true;
      console.log('Verified cached', name);
    } else {
      console.warn('Cached bottle checksum mismatch for', name, '- refetching.');
      await rm(archive, { force: true });
    }
  }
  if (!verified) {
    const path = 'homebrew/core/' + name;
    const { token } = JSON.parse(
      (
        await fetchBuffer('https://ghcr.io/token?service=ghcr.io&scope=repository:' + path + ':pull')
      ).toString('utf8'),
    );
    const body = await fetchBuffer('https://ghcr.io/v2/' + path + '/blobs/sha256:' + checksum, token);
    if (createHash('sha256').update(body).digest('hex') !== checksum)
      throw Error('Checksum mismatch for ' + name);
    const temp = archive + '.' + process.pid + '.partial';
    await rm(temp, { force: true });
    await writeFile(temp, body, { flag: 'wx' });
    await rename(temp, archive);
    console.log('Verified', name);
  }
  execFileSync('tar', ['-xzf', archive, '-C', root]);
}
await symlink('../sevenzip/26.06_1/libexec/7zz', join(bin, '7zz'));
await symlink('../makensis/3.13/bin/makensis', join(bin, 'makensis'));
for (const path of [
  'openssl@4/4.1.1/lib/libcrypto.4.dylib',
  'openssl@4/4.1.1/lib/libssl.4.dylib',
  'openssl@4/4.1.1/bin/openssl',
  'osslsigncode/2.16/bin/osslsigncode',
]) {
  const file = join(bin, path.split('/').at(-1));
  await copyFile(join(root, path), file);
  await chmod(file, 0o755);
  const args = [];
  const libs = execFileSync('otool', ['-L', file], { encoding: 'utf8' }).split('\n').slice(1);
  for (const line of libs) {
    const reference = line.trim().split(' ')[0];
    if (!reference.startsWith('@@HOMEBREW_')) continue;
    const local = '@loader_path/' + reference.split('/').at(-1);
    if (file.endsWith('/' + reference.split('/').at(-1))) args.push('-id', local);
    else args.push('-change', reference, local);
  }
  if (args.length) execFileSync('install_name_tool', [...args, file]);
  execFileSync('codesign', ['--force', '--sign', '-', file]);
}
for (const [tool, arg] of tools) {
  execFileSync(join(bin, tool), [arg], {
    env: { ...process.env, NSISDIR: join(root, 'makensis/3.13/share/nsis') },
  });
}
