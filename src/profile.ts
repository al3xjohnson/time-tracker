import { join } from 'node:path';

// The desktop and the standalone connector share a single profile.
export function profileDir(root: string, override?: string) {
  return override || join(root, 'Clockstitch Time Tracker');
}

export function databasePath(dir: string) {
  return join(dir, 'clockstitch.sqlite');
}
