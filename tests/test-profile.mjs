import { lstatSync, realpathSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const roots = new Set();
export async function tempHome() {
  const home = await mkdtemp(join(tmpdir(), 'clockstitch-test-'));
  roots.add(realpathSync(home));
  return home;
}

// Validate before launch, including on the recovery path where there may
// never be a window. A prefix alone does not establish ownership. Resolve
// existing ancestors so a link cannot redirect an as-yet absent profile.
export function requireTestHome(home) {
  if (home && isAbsolute(home) && resolve(home) === home) {
    let parent = home;
    while (!lstatSync(parent, { throwIfNoEntry: false }) && dirname(parent) !== parent)
      parent = dirname(parent);
    const path = realpathSync(parent);
    for (const root of roots) if (path === root || path.startsWith(root + sep)) return;
  }
  throw Error('Use a temporary profile created by tempHome() in this process.');
}

// These two suites separately refuse pre-existing installations or data
// before seeding the default profile. Reopening that data is part of the test.
export function requireInstalledProfile(home, exe, { platform, argv, env } = process) {
  const win = platform === 'win32';
  const suite = win ? 'windows-lifecycle.mjs' : 'mac-upgrade.mjs';
  const root = win ? env.LOCALAPPDATA : join(homedir(), 'Library', 'Application Support');
  if (
    !exe ||
    !root ||
    (!win && platform !== 'darwin') ||
    resolve(argv[1] ?? '') !== fileURLToPath(new URL(suite, import.meta.url)) ||
    home !== join(root, 'Clockstitch Time Tracker') ||
    !(env.RUNNER_ENVIRONMENT === 'github-hosted' || (win && argv.includes('--disposable-profile')))
  )
    throw Error('The default profile is reserved for disposable native installer tests.');
}
