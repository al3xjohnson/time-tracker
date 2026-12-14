import { execFileSync } from 'node:child_process';
import { cp, copyFile, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { bundleApp } from '../bundle.mjs';
import { wizardArtwork } from './artwork.mjs';
import { updateChecksums } from './checksums.mjs';

const args = new Set(process.argv.slice(2));
const bundle = args.has('--bundle');
const skipChecksums = args.has('--no-checksums');
const out = resolve('release'),
  cache = resolve('.cache/installers');
await mkdir(out, { recursive: true });
await mkdir(cache, { recursive: true });
const stage = await mkdtemp(join(cache, 'windows-'));
const local = (name) =>
  existsSync(resolve('.cache/tools/bin', name)) ? resolve('.cache/tools/bin', name) : name;
const src = resolve('scripts/installers/clockstitch.nsi'),
  signer = resolve('scripts/installers/windows-sign.mjs');
const { version } = JSON.parse(await readFile('build/package.json', 'utf8'));
if (!/^\d+\.\d+\.\d+$/.test(version)) throw Error('Expected a numeric app version.');
const credentials = await mkdtemp(join(cache, 'session-'));
const cert = join(credentials, 'test.pem'),
  key = join(credentials, 'temporary.key');
const custom = process.env.CLOCKSTITCH_WINDOWS_SIGNER;
if (custom && !custom.startsWith('/'))
  throw Error('Set CLOCKSTITCH_WINDOWS_SIGNER to the absolute path of your signing helper.');
const nsis = resolve('.cache/tools/makensis/3.13/share/nsis');
const env = {
  ...process.env,
  ...(existsSync(nsis) && !process.env.MAKENSIS ? { NSISDIR: nsis } : {}),
  CLOCKSTITCH_SIGNTOOL: process.env.CLOCKSTITCH_SIGNTOOL || local('osslsigncode'),
  CLOCKSTITCH_TEST_CERT: cert,
  CLOCKSTITCH_TEST_KEY: key,
};
const run = (cmd, args, extra = {}) =>
  execFileSync(cmd, args, { stdio: 'inherit', env: { ...env, ...extra }, cwd: stage });
async function enumerate(dir, relative = '') {
  const paths = [];
  for (const entry of await readdir(join(dir, relative), { withFileTypes: true })) {
    if (
      !/^[\w .@+-]+$/.test(entry.name) ||
      entry.name.startsWith('.') ||
      /\.sqlite|\.pfx|\.pem|\.key/i.test(entry.name)
    )
      throw Error('Unexpected file in app bundle: ' + entry.name);
    const path = join(relative, entry.name);
    if (entry.isDirectory()) paths.push(...(await enumerate(dir, path)));
    else if (entry.isFile()) paths.push(path);
    else throw Error('Unexpected entry ' + path);
  }
  return paths;
}

try {
  if (!custom) {
    // Single-use local signature. Never install this certificate in a trust store.
    run('openssl', [
      'req',
      '-x509',
      '-newkey',
      'rsa:3072',
      '-nodes',
      '-sha256',
      '-days',
      '365',
      '-keyout',
      key,
      '-out',
      cert,
      '-subj',
      '/CN=Clockstitch Local Test Build',
      '-addext',
      'basicConstraints=critical,CA:FALSE',
      '-addext',
      'keyUsage=critical,digitalSignature',
      '-addext',
      'extendedKeyUsage=codeSigning',
      '-quiet',
    ]);
  }
  await wizardArtwork(stage);
  await copyFile('build/mark.ico', join(stage, 'mark.ico'));
  const paths = new Set();
  for (const arch of ['x64', 'arm64']) {
    if (bundle) await bundleApp('win32', arch, out);
    const app = join(stage, arch);
    await cp(join(out, 'Clockstitch-win32-' + arch), app, { recursive: true });
    const entries = await enumerate(app);
    for (const p of entries) paths.add(p);
    for (const p of [
      'Clockstitch.exe',
      'resources/app.asar',
      'resources/connector.cjs',
      'resources/clockstitch.cmd',
    ])
      if (!entries.includes(p)) throw Error('Missing ' + arch + ' file ' + p);
    run(process.execPath, [signer, join(app, 'Clockstitch.exe')]);
  }
  // Generate exact deletions for our payload. No recursive wildcard removals.
  // The installer handles the executable first, before touching recovery files.
  paths.delete('Clockstitch.exe');
  const lines = ['!macro RemoveRemainingPayload folder'],
    dirs = new Set();
  for (const path of [...paths, 'Uninstall Clockstitch.exe', 'clockstitch-install.id']) {
    const parts = path.split('/');
    lines.push('  Delete "${folder}\\' + parts.join('\\') + '"');
    while (parts.length > 1) {
      parts.pop();
      dirs.add(parts.join('\\'));
    }
  }
  for (const dir of [...dirs].sort((a, b) => b.length - a.length))
    lines.push('  RMDir "${folder}\\' + dir + '"');
  lines.push('  RMDir "${folder}"', '!macroend', '');
  await writeFile(join(stage, 'payload.nsh'), lines.join('\n'));
  await writeFile(join(stage, 'clockstitch-install.id'), 'app.clockstitch.timetracker ' + version + '\n');
  await copyFile(src, join(stage, 'clockstitch.nsi'));
  run(
    process.env.MAKENSIS || local('makensis'),
    ['-WX', '-V3', '-DVERSION=' + version, '-DSIGNER=' + signer, 'clockstitch.nsi'],
    { CLOCKSTITCH_UNINSTALL_COPY: join(stage, 'uninstaller-check.exe') },
  );
  if (!existsSync(join(stage, 'uninstaller-check.exe'))) throw Error('Missing signed uninstaller.');
  const setup = join(stage, 'unsigned-setup.exe');
  run(process.execPath, [signer, setup]);
  if (!custom) await copyFile(cert, join(stage, 'test-public.pem'));
  await rename(setup, join(out, 'Clockstitch-Setup.exe'));
  await writeFile(join(cache, 'latest-windows-stage'), stage + '\n');
  if (!skipChecksums) await updateChecksums(out);
  console.log(
    'Created release/Clockstitch-Setup.exe',
    custom ? 'with the configured signer.' : 'with a local test signature.',
  );
  console.log('Verification files:', stage);
} finally {
  await rm(credentials, { recursive: true, force: true });
}
