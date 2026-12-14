// Invoke from the trusted publisher's checkout after a successful push build.
import { execFileSync } from 'node:child_process';
import { createHash, createPrivateKey, sign, verify } from 'node:crypto';
import {
  appendFileSync,
  createReadStream,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import {
  checkBuild,
  isNewVersion,
  latestBuildId,
  releaseTagRefs,
  requireAttestationJob,
} from './release-policy.mjs';
import { releaseChanges } from './release-notes.mjs';

// Never pass signing material to git or gh, or write the environment key to disk.
const signingKey = process.env.CLOCKSTITCH_UPDATE_PRIVATE_KEY;
delete process.env.CLOCKSTITCH_UPDATE_PRIVATE_KEY;
const passphrase = process.env.CLOCKSTITCH_PUBLISH_PASSPHRASE;
delete process.env.CLOCKSTITCH_PUBLISH_PASSPHRASE;
const repo = 'clockstitch/clockstitch';
const [source, flag, ...other] = process.argv.slice(2);
const lookup = source === 'main' && (flag === '--check' || flag === '--verify');
if (
  (!lookup && !/^\d+$/.test(source)) ||
  other.length ||
  !['--check', '--verify', '--prepare', '--publish'].includes(flag)
) {
  throw Error('Usage: npm run release:publish -- RUN_ID --check | --verify | --prepare | --publish');
}
const run = (tool, ...args) =>
  execFileSync(tool, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim();
const gh = (...args) => run('gh', ...args);
const api = (path) => JSON.parse(gh('api', 'repos/' + repo + '/' + path));
const head = run('git', 'rev-parse', 'HEAD');
const fromCommit = (file) => JSON.parse(run('git', 'show', 'HEAD:' + file));
const { version } = fromCommit('package.json');
const { publicKeys } = fromCommit('src/update-key.json');
const summary = (text) => {
  console.error(text);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text + '\n\n');
};
const id = lookup
  ? latestBuildId(
      api('actions/workflows/desktop.yml/runs?branch=main&event=push&head_sha=' + head + '&per_page=1')
        .workflow_runs,
      head,
    )
  : source;
const build = api('actions/runs/' + id);
summary('Checking Clockstitch ' + version + ' against [desktop CI](' + build.html_url + ').');
checkBuild(build, head);
function checkTarget() {
  if (api('commits/main').sha !== head) throw Error('The checkout is no longer the head of main.');
  const pages = JSON.parse(gh('api', '--paginate', '--slurp', 'repos/' + repo + '/tags?per_page=100'));
  if (!isNewVersion(version, releaseTagRefs(pages))) {
    if (flag === '--verify') return;
    if (flag === '--check') {
      summary(
        'Version ' +
          version +
          ' is already tagged or superseded. Update the package version and changelog on main before publishing. No approval requested.',
      );
      process.exit(0);
    }
    throw Error('Version already tagged or superseded. Increase the version and run CI again.');
  }
}
checkTarget();
requireAttestationJob(api('actions/runs/' + id + '/jobs?per_page=100').jobs);
const changes = releaseChanges(run('git', 'show', head + ':CHANGELOG.md'), version);
if (flag === '--check') {
  summary(
    'Ready for release approval. Review the tested commit, then choose **Review deployments** and approve **release**.',
  );
  console.log('run_id=' + id);
  console.log('version=' + version);
  process.exit(0);
}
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
  gh(
    'attestation',
    'verify',
    path,
    '--repo',
    repo,
    '--signer-workflow',
    repo + '/.github/workflows/desktop.yml',
    '--source-digest',
    head,
    '--source-ref',
    'refs/heads/main',
    '--deny-self-hosted-runners',
  );
  files.push(path, path + '.sha256');
  return digest;
}
const windows = await artifact('setup', 'Clockstitch-Setup.exe');
const mac = await artifact('disk-image', 'Clockstitch.dmg');
if (flag === '--verify') {
  summary(
    'Verified the release notes, SHA-256 checksums and GitHub provenance of both installers. Verification only. No key used, tag created or release published.',
  );
  process.exit(0);
}
if (process.env.GITHUB_ACTIONS && !signingKey) throw Error('Missing release environment signing key.');
const key = createPrivateKey({
  key: signingKey ?? readFileSync(resolve('.publisher', 'updates-private.pem')),
  passphrase,
});
const payload = JSON.stringify({ version, windows, mac });
const signature = sign(null, Buffer.from(payload), key).toString('base64');
if (!publicKeys.some((pub) => verify(null, Buffer.from(payload), pub, Buffer.from(signature, 'base64'))))
  throw Error('Publisher key mismatch.');
// Bind the verified installer hashes to a signed validity window.
const issued = Date.now();
const expires = issued + 90 * 86400000;
const proof = sign(null, Buffer.from(JSON.stringify([payload, issued, expires])), key).toString('base64');
const manifest = join(dir, 'clockstitch-update.json');
writeFileSync(manifest, JSON.stringify({ payload, signature, issued, expires, proof }) + '\n', {
  flag: 'wx',
});
console.log(payload);
const docs = 'https://github.com/' + repo + '/blob/' + head + '/';
const notes = [
  changes,
  '### Installation',
  'Download **Clockstitch-Setup.exe** for Windows x64 or ARM64. On Intel and Apple silicon Macs, open **Clockstitch.dmg** and drag Clockstitch into Applications.',
  'SQLite, local backups and the connector are included. Quit the app before upgrading.',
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
