import { bundleApp } from './bundle.mjs';
import { resolve, join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { mkdir, writeFile, rename, rm } from 'node:fs/promises';
import { digest } from './runtime.mjs';
import { updateChecksums } from './installers/checksums.mjs';
const out = resolve('release');
await mkdir(out, { recursive: true });
const targets = process.argv.slice(2);
for (const target of targets.length ? targets : [process.platform + '-' + process.arch]) {
  const [platform, arch] = target.split('-'),
    mac = platform === 'darwin';
  if (!['win32', 'darwin'].includes(platform) || !['arm64', 'x64'].includes(arch))
    throw Error('Unknown target ' + target);
  const dir = await bundleApp(platform, arch, out);
  const name = `Clockstitch-${mac ? 'macOS' : 'Windows'}-${arch}`;
  const path = join(out, name + '.zip'),
    tmp = join(out, name + '.tmp.zip');
  await rm(tmp, { force: true });
  if (mac) {
    const bundle = join(dir, 'Clockstitch.app');
    execFileSync('codesign', ['--force', '--deep', '--sign', '-', bundle]);
    execFileSync('codesign', ['--verify', '--deep', '--strict', bundle]);
    execFileSync('ditto', ['-c', '-k', '--keepParent', bundle, tmp]);
  } else if (process.platform === 'win32') {
    execFileSync('tar.exe', ['-a', '-c', '-f', tmp, '-C', dir, '.']);
  } else {
    execFileSync('zip', ['-q', '-r', '-1', tmp, 'Clockstitch-' + target], { cwd: out });
  }
  await rename(tmp, path);
  const hash = await digest(path);
  await writeFile(path + '.sha256', hash + '  ' + name + '.zip\n');
  console.log('Created', path, hash);
}
await updateChecksums(out);
