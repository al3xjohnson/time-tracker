// Homebrew macOS 15 ARM bottles. Install in a private build directory.
// Update hashes, paths and linkage together after reviewing a bottle update.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, copyFile, writeFile, symlink, chmod, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';

if (process.platform !== 'darwin' || process.arch !== 'arm64') throw Error('Requires Apple silicon macOS.');
const root = resolve('.cache/tools'),
  bin = join(root, 'bin');
await mkdir(bin, { recursive: true });
const bottles = [
  ['makensis', '02605964f5fb05003331867c10cf89dbfa0bf4eeeca7ee397787a4d8084837ac'],
  ['sevenzip', 'fa89c774500f79f27c4d50c5808f5c71b35343100781a0bceb8229c1f5097398'],
  ['osslsigncode', '4f2440ddd206b5965ac9966a005049ea7fc26b720b8db344bd2a22fd892d77f8'],
  ['openssl/4', '5113ce59c9aa7434c1bc3fd30e0c6d8d37454e345d1dba5fbe2d0492a88fc8b9'],
];
const ua =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
async function get(url, token) {
  const response = await fetch(url, {
    headers: { 'User-Agent': ua, ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    credentials: 'omit',
  });
  if (!response.ok) throw Error('Packaging dependency unavailable (' + response.status + ')');
  return response;
}
for (const [name, checksum] of bottles) {
  const path = 'homebrew/core/' + name;
  const { token } = await (
    await get('https://ghcr.io/token?service=ghcr.io&scope=repository:' + path + ':pull')
  ).json();
  const body = Buffer.from(
    await (await get('https://ghcr.io/v2/' + path + '/blobs/sha256:' + checksum, token)).arrayBuffer(),
  );
  if (createHash('sha256').update(body).digest('hex') !== checksum)
    throw Error('Checksum mismatch for ' + name);
  const archive = join(root, checksum + '.tar.gz');
  await rm(archive, { force: true });
  await writeFile(archive, body, { flag: 'wx' });
  execFileSync('tar', ['-xzf', archive, '-C', root]);
  console.log('Verified', name);
}
for (const name of ['7zz', 'makensis']) await rm(join(bin, name), { force: true });
await symlink('../sevenzip/26.06_1/libexec/7zz', join(bin, '7zz'));
await symlink('../makensis/3.13/bin/makensis', join(bin, 'makensis'));
for (const path of [
  'openssl@4/4.1.1/lib/libcrypto.4.dylib',
  'openssl@4/4.1.1/lib/libssl.4.dylib',
  'openssl@4/4.1.1/bin/openssl',
  'osslsigncode/2.16/bin/osslsigncode',
]) {
  const file = join(bin, path.split('/').at(-1));
  await rm(file, { force: true });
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
for (const [tool, arg] of [
  ['7zz', 'i'],
  ['openssl', 'version'],
  ['osslsigncode', '--version'],
  ['makensis', '-VERSION'],
]) {
  execFileSync(join(bin, tool), [arg], {
    env: { ...process.env, NSISDIR: join(root, 'makensis/3.13/share/nsis') },
  });
}
