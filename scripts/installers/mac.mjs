import { bundleApp } from '../bundle.mjs';
import { sign } from '@electron/osx-sign';
import { execFileSync } from 'node:child_process';
import { mkdir, rename } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { finderArtwork } from './artwork.mjs';
import { updateChecksums } from './checksums.mjs';
import { version } from '../runtime.mjs';

if (process.platform !== 'darwin') throw Error('Build the disk image on macOS.');
const root = resolve('.cache/installers/mac'),
  release = resolve('release');
const app = join(root, 'Clockstitch-darwin-universal/Clockstitch.app'),
  image = join(root, 'Clockstitch.dmg');
const identity = process.env.CLOCKSTITCH_MAC_IDENTITY ?? process.env.TANDEM_MAC_IDENTITY;
const run = (bin, ...args) => execFileSync(bin, args, { stdio: 'inherit' });
const verify = (path) => run('codesign', '--verify', '--verbose=1', '--strict', '--deep', path);
await mkdir(root, { recursive: true });
if (!process.argv.includes('--image-only')) {
  await bundleApp('darwin', 'universal', root);

  await finderArtwork(root);
  if (!identity) run('codesign', '--force', '--deep', '--sign', '-', app);
}
if (identity)
  await sign({
    app,
    identity,
    platform: 'darwin',
    version,
    optionsForFile: () => ({
      hardenedRuntime: true,
      entitlements: resolve('scripts/installers/entitlements.mac.plist'),
    }),
    preAutoEntitlements: false,
  });
verify(app);
run('lipo', join(app, 'Contents/MacOS/Clockstitch'), '-verify_arch', 'arm64', 'x86_64');
if (process.argv.includes('--stage-only')) process.exit(0);
const local = resolve('.cache/tools/pylib');
execFileSync(process.env.PYTHON || 'python3', ['scripts/installers/disk-image.py', root], {
  stdio: 'inherit',
  env: { ...process.env, ...(existsSync(local) ? { PYTHONPATH: local } : {}) },
});
run('hdiutil', 'verify', '-quiet', image);
run('codesign', '--force', '--sign', identity || '-', ...(identity ? ['--timestamp'] : []), image);
run('codesign', '--verify', '--strict', image);
await rename(image, join(release, 'Clockstitch.dmg'));
await updateChecksums(release);
console.log(
  'Created release/Clockstitch.dmg',
  identity ? 'with Developer ID' : 'with an ad hoc signature',
  '(no notarization submission).',
);
