import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { releaseChanges } from '../scripts/release-notes.mjs';

const stage = fileURLToPath(new URL('../scripts/stage-release.mjs', import.meta.url));

test('two release tags from main preserve notes, exclude stale inputs and never bump main', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'clockstitch-release-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const write = (name, data) => writeFileSync(join(cwd, name), data);
  const read = (name) => readFileSync(join(cwd, name), 'utf8');
  const options = { cwd, encoding: 'utf8', stdio: 'pipe' };
  const git = (...args) => execFileSync('git', args, options).trim();
  const run = (bump, tree) =>
    execFileSync(process.execPath, [stage, ...(tree ? [] : ['--plan'])], {
      ...options,
      env: {
        ...process.env,
        RELEASE_BUMP: bump,
        RELEASE_TREE: tree ?? '',
        GITHUB_OUTPUT: join(cwd, 'plan'),
        GITHUB_STEP_SUMMARY: join(cwd, 'summary'),
      },
    });
  const files = ['CHANGELOG.md', 'package-lock.json', 'package.json'];
  const restore = () => git('restore', '--source=HEAD', '--staged', '--worktree', '--', ...files);
  const version = '0.5.0';
  const history = '## 0.5.0\n\nFirst release.\n';
  const highlights = '- Try the new timer. (#12)';
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 'test@example.com');
  git('config', 'user.name', 'Release Test');
  git('config', 'commit.gpgsign', 'false');
  git('config', 'tag.gpgsign', 'false');
  write('.gitattributes', '* text=auto eol=lf\n');
  write('package.json', JSON.stringify({ version }));
  write('package-lock.json', JSON.stringify({ version, packages: { '': { version } } }));
  write('CHANGELOG.md', '# Changelog\n\n' + history);
  mkdirSync(join(cwd, 'src'));
  write('src/timer', 'before');
  git('add', '.');
  git('commit', '-qm', 'First release');
  git('tag', 'v0.5.0');
  const notes = '# Changelog\n\n## Unreleased\n\n' + highlights;
  write('CHANGELOG.md', notes + '\n\n' + history);
  write('src/timer', 'new timer');
  git('commit', '-qam', 'Implement timer (#12)');
  write('src/timer', 'updated timer');
  git('commit', '-qam', 'Fix <timer> @mention (#13)');
  write('README.md', 'Documentation');
  git('add', 'README.md');
  git('commit', '-qm', 'Internal documentation');

  const main = git('rev-parse', 'HEAD');
  const compare = (from, to) =>
    '\n\n[View all changes on GitHub](https://github.com/clockstitch/clockstitch/compare/' +
    from +
    '...' +
    to +
    ')';
  run('patch');
  const tree = git('write-tree');
  assert.equal(read('plan'), 'version=0.5.1\ntree=' + tree + '\n');
  assert.match(read('summary'), /Clockstitch 0\.5\.1/);
  assert.equal(git('diff', '--cached', '--name-only'), files.join('\n'));
  assert.equal(JSON.parse(read('package.json')).version, '0.5.1');
  const lock = JSON.parse(read('package-lock.json'));
  assert.equal(lock.version, '0.5.1');
  assert.equal(lock.packages[''].version, lock.version);
  const first = read('CHANGELOG.md');
  assert.equal(
    releaseChanges(first, '0.5.1'),
    highlights +
      '\n\n### Other changes\n\n- Fix &#60;timer&#62; &#64;mention (#13)' +
      compare(git('rev-parse', 'v0.5.0'), main),
  );
  assert.doesNotMatch(first, /Unreleased|Internal documentation/);
  restore();
  assert.throws(() => run('minor', tree), /Release inputs changed/);
  restore();
  run('patch', tree);
  const release = git('commit-tree', tree, '-p', main, '-m', 'Release');
  git('tag', 'v0.5.1', release);
  restore();
  assert.equal(git('rev-parse', 'main'), main);
  assert.equal(JSON.parse(read('package.json')).version, version);
  write('CHANGELOG.md', notes + '\n- Updated totals.\n\n' + history);
  write('src/timer', 'totals');
  git('commit', '-qam', 'Show totals (#14)');
  run('minor');
  const second = read('CHANGELOG.md');
  assert.equal(
    releaseChanges(second, '0.6.0'),
    '- Updated totals.\n\n### Other changes\n\n- Show totals (#14)' + compare(main, git('rev-parse', 'HEAD')),
  );
  assert.equal(releaseChanges(second, '0.5.1'), releaseChanges(first, '0.5.1'));
  assert.equal(releaseChanges(second, '0.5.0'), 'First release.');
  assert.equal(JSON.parse(git('show', 'main:package.json')).version, version);

  // Republish the same source tree with different commit metadata, leaving the release tag intact.
  restore();
  const rewritten = git('commit-tree', main + '^{tree}', '-p', 'v0.5.0', '-m', 'Rewritten source (#12)');
  git('switch', '-qc', 'rewritten', rewritten);
  git('cherry-pick', 'main');
  run('minor');
  assert.equal(
    releaseChanges(read('CHANGELOG.md'), '0.6.0'),
    '- Updated totals.\n\n### Other changes\n\n- Show totals (#14)' +
      compare(rewritten, git('rev-parse', 'HEAD')),
  );
});
