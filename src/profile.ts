import { existsSync } from 'node:fs';
import { join } from 'node:path';

// Never move an active SQLite database or separate it from its WAL, backups or lock.
// The desktop and the standalone connector must pick exactly the same directory.
export function profileDir(roaming: string, local = roaming, override?: string) {
  if (override) return override;
  const fresh = join(local, 'Clockstitch Time Tracker');
  const previous = [local, roaming].map((root) => join(root, 'Tandem Time Tracker'));
  const candidates = [fresh, ...previous];
  return (
    candidates.find((dir) => existsSync(databasePath(dir))) ??
    previous.find((dir) => existsSync(join(dir, 'Backups'))) ??
    fresh
  );
}

export function databasePath(dir: string) {
  const legacy = join(dir, 'tandem.sqlite');
  const current = join(dir, 'clockstitch.sqlite');
  return existsSync(current) || !existsSync(legacy) ? current : legacy;
}
