import { isUtf8 } from 'node:buffer';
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

const bom = Buffer.from('\uFEFF');

// Validate UTF-8 without decoding and re-encoding the entire file. Strip
// the same initial byte order mark as TextDecoder before parsing.
function csvBytes(file: string) {
  const limit = 64 * 1024 * 1024;
  const link = lstatSync(file);
  if (!link.isFile() || link.size > limit) throw Error('Choose a CSV file up to 64 MB.');
  const fd = openSync(file, constants.O_RDONLY | (process.platform === 'win32' ? 0 : constants.O_NOFOLLOW));
  let bytes: Buffer;
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > limit) throw Error('Choose a CSV file up to 64 MB.');
    bytes = readFileSync(fd);
  } finally {
    closeSync(fd);
  }
  if (bytes.length > limit) throw Error('Choose a CSV file up to 64 MB.');
  if (!isUtf8(bytes)) throw Error('Save the CSV as UTF-8 and try again.');
  return bytes.subarray(0, bom.length).equals(bom) ? bytes.subarray(bom.length) : bytes;
}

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
    const result = { projects: 0, sessions: 0, skipped: 0 };
    this.writeCsv(file, (write) =>
      this.store.readExport((data) => {
        result.projects = data.projects.length;
        result.sessions = writeCSV(data, Date.now(), write);
      }),
    );
    return result;
  }
  writeCsv(file: string, csv: IterableIterator<string> | ((write: (block: string) => void) => void)) {
    if (!/\.csv$/i.test(file)) throw Error('Choose a .csv file.');
    const tmp = file + '.' + randomUUID() + '.partial';
    try {
      const fd = openSync(tmp, 'wx', 0o600);
      try {
        const write = (block: string) => writeFileSync(fd, block);
        if (typeof csv === 'function') csv(write);
        else for (const block of csv) write(block);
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
    this.preview = planImport(
      csvBytes(file),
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
