import { databasePath } from './profile';
import { closeSync, fsyncSync, lstatSync, mkdtempSync, openSync, renameSync } from 'node:fs';
import { join, basename } from 'node:path';
import { readBackup, type Snapshot } from './backups';
import { Tracker } from './store';

// Only attempt startup recovery for SQLITE_CORRUPT or SQLITE_NOTADB. A busy
// database, permissions problem or full disk must never trigger replacement.
export function isDamagedDatabase(error: unknown) {
  if (!(error instanceof Error) || !('errcode' in error) || typeof error.errcode !== 'number') return false;
  return [11, 26].includes(error.errcode & 255);
}

export function recoverDatabase(
  dir: string,
  file: string,
  confirm: (source: Snapshot) => 'stop' | 'resume' | 'cancel',
  move = renameSync,
) {
  const source = readBackup(file);
  const decision = confirm(source);
  if (decision === 'cancel') return false;
  const database = databasePath(dir);
  const files = ['', '-journal', '-wal', '-shm'].filter((suffix) => {
    const stat = lstatSync(database + suffix, { throwIfNoEntry: false });
    if (stat && !stat.isFile()) throw Error('Cannot safely set aside the damaged database.');
    return !!stat;
  });
  if (!files.includes('')) throw Error('The original database is missing. Reopen Clockstitch.');

  // Build a complete, self-contained replacement on the same filesystem
  // before moving anything. Never execute schema from the selected file.
  const saved = mkdtempSync(join(dir, 'Recovery-'));
  const staged = join(saved, 'recovered.sqlite');
  const clean = new Tracker(':memory:');
  try {
    clean.replace(source.data, source.created, decision === 'resume');
    clean.writeSnapshot(staged);
  } finally {
    clean.close();
  }
  const fd = openSync(staged, 'r+');
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  const moved: string[] = [];
  try {
    for (const suffix of files) {
      move(database + suffix, join(saved, basename(database) + suffix));
      moved.push(suffix);
    }
    move(staged, database);
  } catch {
    for (const suffix of moved.reverse()) {
      try {
        move(join(saved, basename(database) + suffix), database + suffix);
      } catch {
        throw Error('Recovery was interrupted. Keep all files in the data folder and in ' + saved);
      }
    }
    throw Error('Could not install the restored copy. The original database files are unchanged.');
  }
  return true;
}
