import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import test from 'node:test';

// Keep the native helper's real bundle exchange and rollback. Substitute only
// Launch Services in a temporary build so a failed start is deterministic and
// no application or dialog can open on the developer's desktop.
if (process.platform === 'darwin') {
  test('native update helper exchanges bundles, rolls back a refused launch and accepts a later retry', (t) => {
    const root = mkdtempSync(join(tmpdir(), 'clockstitch-swap-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const app = join(root, 'Clockstitch.app');
    const target = join(app, 'Contents', 'Helpers', 'ClockstitchUpdate');
    const open = join(root, 'launch');
    const attempts = join(root, 'attempts');
    mkdirSync(join(app, 'Contents', 'Helpers'), { recursive: true });
    writeFileSync(join(app, 'version'), 'old');
    writeFileSync(
      open,
      `#!/bin/sh
set -eu
test "$1" = -n
printf '%s %s\\n' "$(cat "$2/version")" "\${4:-normal}" >> "$ATTEMPTS"
if [ "$#" -eq 2 ]; then test "$ACCEPT" = yes; else test "$3" = --args && test "$4" = --update-failed; fi
`,
      { mode: 0o700 },
    );
    const source = readFileSync('scripts/installers/mac-update.m', 'utf8');
    const launcher = '@"/usr/bin/open"';
    assert.equal(source.split(launcher).length, 2);
    execFileSync(
      '/usr/bin/clang',
      ['-fobjc-arc', '-framework', 'Foundation', '-x', 'objective-c', '-', '-o', target],
      { input: source.replace(launcher, () => '@' + JSON.stringify(open)) },
    );
    for (const accept of ['no', 'yes']) {
      const stage = mkdtempSync(join(root, '.clockstitch-update-'));
      const next = join(stage, 'Clockstitch.app');
      mkdirSync(join(next, 'Contents', 'Helpers'), { recursive: true });
      copyFileSync(target, join(next, 'Contents', 'Helpers', 'ClockstitchUpdate'));
      writeFileSync(join(next, 'version'), 'new');
      const result = spawnSync(target, [basename(stage)], {
        env: { ...process.env, ATTEMPTS: attempts, ACCEPT: accept },
        encoding: 'utf8',
        timeout: 15000,
      });
      assert.ifError(result.error);
      assert.equal(result.status, accept === 'yes' ? 0 : 1, result.stderr);
      assert.equal(readFileSync(join(app, 'version'), 'utf8'), accept === 'yes' ? 'new' : 'old');
      assert.ok(!existsSync(stage));
    }
    assert.equal(readFileSync(attempts, 'utf8'), 'new normal\nold --update-failed\nnew normal\n');
  });
}
