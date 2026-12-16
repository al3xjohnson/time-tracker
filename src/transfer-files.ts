import {
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  openSync,
  lstatSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { randomUUID } from 'node:crypto';
import type { Tracker } from './store';
import type { Backups } from './backups';
import { writeCSV, planImport, type ImportPlan } from './transfers';

function counts(plan: ImportPlan) {
  return { projects: plan.projects.length, sessions: plan.entries.length, skipped: plan.skipped };
}
export class TransferFiles {
  private preview?: ImportPlan;
  constructor(
    private store: Tracker,
    private backups: Backups,
    private move = renameSync,
  ) {}
  write(file: string) {
    const snapshot = this.store.snapshot();
    this.writeCsv(file, (write) => writeCSV(snapshot, Date.now(), write));
    return { projects: snapshot.projects.length, sessions: snapshot.entries.length, skipped: 0 };
  }
  writeCsv(file: string, csv: string | ((write: (block: string) => void) => void)) {
    if (!/\.csv$/i.test(file)) throw Error('Choose a .csv file.');
    const tmp = file + '.' + randomUUID() + '.partial';
    try {
      const fd = openSync(tmp, 'wx', 0o600);
      try {
        const write = (block: string) => writeFileSync(fd, block);
        if (typeof csv === 'string') write(csv);
        else csv(write);
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      this.move(tmp, file);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException)?.code;
      if (code === 'EBUSY' || code === 'EPERM' || code === 'EACCES')
        throw Error('Could not write the CSV file. Close it in other apps and check folder permissions.', {
          cause: error,
        });
      throw error;
    } finally {
      rmSync(tmp, { force: true });
    }
  }
  prepare(file: string) {
    this.cancel();
    const link = lstatSync(file);
    if (!link.isFile() || link.size > 64 * 1024 * 1024) throw Error('Choose a CSV file up to 64 MB.');
    const fd = openSync(file, constants.O_RDONLY | (process.platform === 'win32' ? 0 : constants.O_NOFOLLOW));
    let bytes: Buffer;
    try {
      const stat = fstatSync(fd);
      if (!stat.isFile() || stat.size > 64 * 1024 * 1024) throw Error('Choose a CSV file up to 64 MB.');
      bytes = readFileSync(fd);
    } finally {
      closeSync(fd);
    }
    let text: string;
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      throw Error('Save the CSV as UTF-8 and try again.');
    }
    this.preview = planImport(
      text,
      {
        projects: this.store.projects(),
        entries: (project, first, last) => this.store.importEntries(project, first, last),
      },
      Date.now(),
    );
    return counts(this.preview);
  }
  cancel() {
    this.preview = undefined;
  }
  commit() {
    const preview = this.preview;
    this.cancel();
    if (!preview) throw Error('Choose the CSV again.');
    if (preview.projects.length || preview.entries.length) {
      this.backups.create('import');
      this.store.append(preview);
    }
    return counts(preview);
  }
}
