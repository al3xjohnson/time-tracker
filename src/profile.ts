import { join, posix, win32 } from 'node:path';

// The desktop and the standalone connector share a single profile.
export function profileDir(root: string, override?: string) {
  return override || join(root, 'Clockstitch Time Tracker');
}

export function databasePath(dir: string) {
  return join(dir, 'clockstitch.sqlite');
}

export function connectorRoot(platform: NodeJS.Platform, env: NodeJS.ProcessEnv, home: string) {
  return platform === 'win32'
    ? env.LOCALAPPDATA || env.APPDATA || win32.join(home, 'AppData', 'Roaming')
    : posix.join(home, 'Library', 'Application Support');
}
