// Cross-platform inspection of an actual compiled NSIS installer. Native
// shortcut, uninstall and registry behavior still needs a Windows machine.
import { getCurrentFuseWire, FuseV1Options as F, FuseState } from '@electron/fuses';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, rm, readFile, open } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { tmpdir } from 'node:os';
import { digest } from '../scripts/runtime.mjs';
const tool = (name) =>
  existsSync(resolve('.cache/tools/bin', name)) ? resolve('.cache/tools/bin', name) : name;
const marker = resolve('.cache/installers/latest-windows-stage');
const stageArg = process.argv[2] || (existsSync(marker) ? (await readFile(marker, 'utf8')).trim() : '');
if (!stageArg) throw Error('Pass the verification directory printed by the Windows installer build.');
const stage = resolve(stageArg),
  installer = resolve('release/Clockstitch-Setup.exe');
const check = await mkdtemp(join(tmpdir(), 'clockstitch-setup-'));
const cert = join(stage, 'test-public.pem');
const verify = (file) => {
  const output = execFileSync(
    process.env.CLOCKSTITCH_SIGNTOOL || tool('osslsigncode'),
    ['verify', '-ignore-crl', ...(existsSync(cert) ? ['-CAfile', cert] : []), '-in', file],
    { encoding: 'utf8' },
  );
  assert.match(output, /Signature verification: ok/);
};
const entries = async (folder) =>
  (await readdir(folder, { recursive: true, withFileTypes: true }))
    .filter((f) => f.isFile())
    .map((f) => join(f.parentPath, f.name).slice(folder.length + 1))
    .sort();
try {
  verify(installer);
  execFileSync(process.env.SEVENZIP || tool('7zz'), ['x', '-y', '-o' + check, installer]);
  const staging = join(check, 'Staging');
  const uninstaller = (await entries(staging)).filter((p) => p.endsWith('Uninstall Clockstitch.exe'));
  assert.equal(uninstaller.length, 1);
  const un = join(staging, uninstaller[0]);
  verify(un);
  assert.equal(await digest(un), await digest(join(stage, 'uninstaller-check.exe')));
  for (const [arch, cpu] of [
    ['arm64', 0xaa64],
    ['x64', 0x8664],
  ]) {
    const extracted = join(staging, arch),
      reference = join(stage, arch);
    const files = await entries(reference);
    assert.deepEqual(await entries(extracted), [...files, 'clockstitch-install.id'].sort());
    for (const f of files) {
      assert.doesNotMatch(f, /\.sqlite|\.pfx|\.pem|\.key/i);
      assert.equal(await digest(join(extracted, f)), await digest(join(reference, f)), f);
    }
    const exe = join(extracted, 'Clockstitch.exe');
    const fuses = await getCurrentFuseWire(exe);
    for (const key of [
      F.RunAsNode,
      F.EnableCookieEncryption,
      F.EnableEmbeddedAsarIntegrityValidation,
      F.OnlyLoadAppFromAsar,
    ])
      assert.equal(fuses[key], FuseState.ENABLE);
    for (const key of [F.EnableNodeOptionsEnvironmentVariable, F.GrantFileProtocolExtraPrivileges])
      assert.equal(fuses[key], FuseState.DISABLE);
    const archive = await readFile(join(extracted, 'resources', 'app.asar'));
    for (const item of [
      'main.cjs',
      'backup-worker.cjs',
      'ui.js',
      'preload.cjs',
      'style.css',
      'mark.svg',
      'mark.ico',
      ...Array.from({ length: 11 }, (_, i) => 'tray-' + i + '.ico'),
      'package.json',
    ]) {
      // The packager pretty-prints package.json inside app.asar.
      if (item === 'package.json') {
        assert.ok(
          archive.includes(
            Buffer.from('"version": "' + JSON.parse(await readFile('package.json', 'utf8')).version + '"'),
          ),
        );
      } else {
        assert.ok(archive.includes(await readFile(join('build', item))), arch + ' has stale ' + item);
      }
    }
    verify(exe);
    const handle = await open(exe, 'r');
    try {
      const { buffer } = await handle.read({ length: 4096 });
      const pe = buffer.readUInt32LE(60);
      assert.equal(buffer.readUInt32LE(pe), 0x4550);
      assert.equal(buffer.readUInt16LE(pe + 4), cpu);
    } finally {
      await handle.close();
    }
    const { version } = JSON.parse(await readFile('build/package.json', 'utf8'));
    assert.equal(
      (await readFile(join(extracted, 'clockstitch-install.id'), 'utf8')).trim(),
      'app.clockstitch.timetracker ' + version,
    );
    console.log(arch, files.length, 'app files match the signed build.');
  }
  console.log('Windows installer, uninstaller and both executable signatures verified.');
} finally {
  await rm(check, { recursive: true, force: true, maxRetries: 3 });
}
