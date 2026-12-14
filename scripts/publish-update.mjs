// Invoke from the trusted publisher's checkout after a successful push build.
import { execFileSync } from 'node:child_process';
import { createHash, createPrivateKey, sign, verify } from 'node:crypto';
import { copyFileSync, createReadStream, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { releaseChanges } from './release-notes.mjs';

// Keep the optional signing passphrase out of git and gh subprocesses.
const passphrase = process.env.CLOCKSTITCH_PUBLISH_PASSPHRASE ?? process.env.TANDEM_PUBLISH_PASSPHRASE;
delete process.env.TANDEM_PUBLISH_PASSPHRASE;
delete process.env.CLOCKSTITCH_PUBLISH_PASSPHRASE;
const repo = 'clockstitch/clockstitch';
const [id, flag, ...other] = process.argv.slice(2);
if (!/^\d+$/.test(id) || other.length || !['--prepare', '--publish'].includes(flag)) {
  throw Error('Usage: npm run release:publish -- RUN_ID --prepare | --publish');
}
const run = (tool, ...args) =>
  execFileSync(tool, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim();
const gh = (...args) => run('gh', ...args);
const api = (path) => JSON.parse(gh('api', 'repos/' + repo + '/' + path));
const head = run('git', 'rev-parse', 'HEAD');
const fromCommit = (file) => JSON.parse(run('git', 'show', 'HEAD:' + file));
const { version } = fromCommit('package.json');
const { publicKeys } = fromCommit('src/update-key.json');
if (!/^(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})$/.test(version))
  throw Error('Use a numeric release version.');
const build = api('actions/runs/' + id);
if (
  build.head_sha !== head ||
  build.event !== 'push' ||
  build.head_branch !== 'main' ||
  build.path !== '.github/workflows/desktop.yml' ||
  build.status !== 'completed' ||
  build.conclusion !== 'success'
) {
  throw Error('Expected a passing Clockstitch desktop push run for this commit on main.');
}
function checkTarget() {
  if (api('commits/main').sha !== head) throw Error('The checkout is no longer the head of main.');
  if (api('git/matching-refs/tags/v' + version).some((ref) => ref.ref === 'refs/tags/v' + version))
    throw Error('Version already tagged. Increase the version and run CI again.');
}
checkTarget();
const changes = releaseChanges(run('git', 'show', head + ':CHANGELOG.md'), version);
const key = createPrivateKey({
  key: readFileSync(resolve('.publisher', 'updates-private.pem')),
  passphrase,
});
mkdirSync('release', { recursive: true });
const dir = mkdtempSync(join('release', 'CI-' + head.slice(0, 7) + '-'));
console.log('Saving verified release files under', dir);
const files = [];
async function artifact(name, file) {
  const path = join(dir, file);
  gh('run', 'download', id, '--repo', repo, '--name', name, '--dir', dir);
  const hash = createHash('sha256');
  for await (const bytes of createReadStream(path)) hash.update(bytes);
  const digest = hash.digest('hex');
  if (readFileSync(path + '.sha256', 'utf8').trim() !== digest + '  ' + file)
    throw Error('Checksum mismatch for ' + file);
  files.push(path, path + '.sha256');
  return digest;
}
const windows = await artifact('setup', 'Clockstitch-Setup.exe');
const mac = await artifact('disk-image', 'Clockstitch.dmg');
const payload = JSON.stringify({ version, windows, mac });
const signature = sign(null, Buffer.from(payload), key).toString('base64');
if (!publicKeys.some((pub) => verify(null, Buffer.from(payload), pub, Buffer.from(signature, 'base64'))))
  throw Error('Publisher key mismatch.');
// The signed legacy payload remains readable by v0.4.0. New clients also
// require this second signature, binding the same exact bytes to a validity window.
const issued = Date.now();
const expires = issued + 90 * 86400000;
const proof = sign(null, Buffer.from(JSON.stringify([payload, issued, expires])), key).toString('base64');
const manifest = join(dir, 'clockstitch-update.json');
writeFileSync(manifest, JSON.stringify({ payload, signature, issued, expires, proof }) + '\n', {
  flag: 'wx',
});
// v0.4.0 requests these names directly. Publish the exact same signed bytes.
for (const [source, alias] of [
  [manifest, 'tandem-update.json'],
  [join(dir, 'Clockstitch-Setup.exe'), 'Tandem-Setup.exe'],
  [join(dir, 'Clockstitch.dmg'), 'Tandem.dmg'],
]) {
  const target = join(dir, alias);
  copyFileSync(source, target);
  files.push(target);
  if (source !== manifest) {
    const hash = alias.endsWith('.exe') ? windows : mac;
    writeFileSync(target + '.sha256', hash + '  ' + alias + '\n', { flag: 'wx' });
    files.push(target + '.sha256');
  }
}
console.log(payload);
const docs = 'https://github.com/' + repo + '/blob/' + head + '/';
const notes = [
  changes,
  '### Installation',
  'Download **Clockstitch-Setup.exe** for Windows x64 or ARM64. On Intel and Apple silicon Macs, open **Clockstitch.dmg** and drag Clockstitch into Applications.',
  'SQLite, local backups and the connector are included. Quit the app before upgrading. The extra files with legacy names are identical copies for older update clients.',
  '**Test build.** Windows uses a self-signed certificate. The Mac build is ad hoc signed without Apple notarization. Your operating system may warn or block installation.',
  '[Instructions](' +
    docs +
    'README.md) · [Screenshots](' +
    docs +
    'screenshots/README.md) · [Installer and performance tests](' +
    build.html_url +
    ')',
].join('\n\n');
writeFileSync(join(dir, 'release-notes.md'), notes + '\n', { flag: 'wx' });
if (flag === '--publish') {
  checkTarget();
  console.log(
    gh(
      'release',
      'create',
      'v' + version,
      ...files,
      manifest,
      '--repo',
      repo,
      '--target',
      head,
      '--title',
      'Clockstitch ' + version,
      '--notes',
      notes,
    ),
  );
} else console.log('Prepared only. No release created.');
