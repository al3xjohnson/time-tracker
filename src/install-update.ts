import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { access, lstat, mkdtemp, rm, rmdir } from 'node:fs/promises';
import { basename, dirname, join, resolve, win32 } from 'node:path';
import { tmpdir } from 'node:os';
import { promisify } from 'node:util';
import { InstallError, ManualInstallError } from './updates';

const runTool = async (tool: string, args: string[]) =>
  (await promisify(execFile)(tool, args, { timeout: 120000 })).stdout.trim();

type Relaunch = (options: { execPath: string; args: string[] }) => Promise<void>;

export function windowsUpdate(file: string, executable: string, localAppData: string) {
  const installed = win32.join(
    localAppData,
    'Programs',
    'Clockstitch Time Tracker',
    'App',
    'Clockstitch.exe',
  );
  if (!localAppData || installed.toLowerCase() !== executable.toLowerCase())
    throw new ManualInstallError(
      'Run the installed copy of Clockstitch to update. For a portable copy, open releases in Settings.',
    );
  return { execPath: file, args: ['/S', '/CLOCKSTITCHUPDATE'] };
}

// The manifest has already authenticated the entire disk image. Copy to the
// install volume so the helper can exchange both complete bundles atomically.
export async function macUpdate(
  file: string,
  executable: string,
  version: string,
  relaunch: Relaunch,
  { run = runTool, remove = rm }: { run?: typeof runTool; remove?: typeof rm } = {},
) {
  const app = resolve(executable, '../../..');
  const helper = join(app, 'Contents/Helpers/ClockstitchUpdate');
  if (basename(app) !== 'Clockstitch.app' || !(await lstat(app)).isDirectory())
    throw new ManualInstallError('Open Clockstitch from Applications to install updates.');
  await access(helper, constants.X_OK).catch(() => {
    throw new ManualInstallError(
      'The update helper is unavailable. Open releases in Settings to reinstall Clockstitch.',
    );
  });
  const staging = await mkdtemp(join(dirname(app), '.clockstitch-update-')).catch(
    (error: NodeJS.ErrnoException) => {
      if (!['EROFS', 'EACCES', 'EPERM'].includes(error.code ?? '')) throw error;
      throw new ManualInstallError(
        'Clockstitch cannot write to its installation folder. Move it to a writable Applications folder or open releases in Settings.',
      );
    },
  );
  try {
    const next = join(staging, 'Clockstitch.app');
    const volume = await mkdtemp(join(tmpdir(), 'clockstitch-volume-'));
    try {
      await run('/usr/bin/hdiutil', ['attach', '-readonly', '-nobrowse', '-mountpoint', volume, file]);
      try {
        await run('/usr/bin/ditto', [join(volume, 'Clockstitch.app'), next]);
      } finally {
        await run('/usr/bin/hdiutil', ['detach', volume]);
      }
    } finally {
      // Never recursively remove a mount point, even on an attach or detach error.
      await rmdir(volume).catch(() => {});
    }
    await run('/usr/bin/codesign', ['--verify', '--strict', '--deep', next]);
    const info = join(next, 'Contents/Info.plist');
    const field = (key: string) => run('/usr/bin/plutil', ['-extract', key, 'raw', '-o', '-', info]);
    if (
      (await field('CFBundleIdentifier')) !== 'app.clockstitch.timetracker' ||
      (await field('CFBundleShortVersionString')) !== version
    )
      throw new InstallError('The Mac app does not match this update. Your installed version is unchanged.');
    await access(join(next, 'Contents/MacOS/Clockstitch'), constants.X_OK);
    await relaunch({ execPath: helper, args: [basename(staging)] });
  } catch (error) {
    await remove(staging, { recursive: true, force: true });
    throw error;
  }
}
