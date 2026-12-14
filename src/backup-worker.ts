import { databasePath } from './profile';
import { parentPort, workerData } from 'node:worker_threads';
import { Tracker } from './store';
import { Backups } from './backups';
import { TransferFiles } from './transfer-files';
import type { BackupReply, Data } from './model';
import type { BackupJob, Request } from './backup-client';

const dir: string = workerData;
const store = new Tracker(databasePath(dir));
const backups = new Backups(dir, store);
const transfers = new TransferFiles(store, backups);
try {
  backups.clearInterrupted();
} catch {
  /* An inaccessible folder is reported by status and retried by automatic. */
}
let cache: { version: ReturnType<Tracker['version']>; data: Data } | undefined;
function check() {
  const version = store.version();
  // Keep just the live window resident. Full history is only loaded inside
  // an actual snapshot or a hash comparison, then released.
  if (!cache || cache.version !== version) cache = { version, data: store.current() };
  return backups.automatic(cache.data);
}
function execute(job: BackupJob): BackupReply {
  switch (job.kind) {
    case 'csv-write':
      return { transfer: transfers.write(job.file) };
    case 'csv-read':
      return { transfer: transfers.prepare(job.file) };
    case 'csv-commit':
      cache = undefined;
      return { transfer: transfers.commit(), status: backups.status() };
    case 'csv-cancel':
      transfers.cancel();
      return {};
    case 'destination':
      backups.setDestination(job.folder, job.cleanup);
      return { status: backups.status() };
    case 'list':
      return { status: backups.status() };
    case 'automatic':
      return check() ? { status: backups.status() } : {};
    case 'close':
      check();
      return {};
    case 'folder':
      backups.ensure();
      return {};
    case 'create':
      backups.create('manual');
      return { status: backups.status() };
    case 'delete':
      backups.remove(job.file);
      return { status: backups.status() };
    case 'preview':
      return { preview: backups.select(job.file, job) };
    case 'external':
      return { preview: backups.preview(job.file, job) };
    case 'restore':
      // Main prevents all mutations and timer approvals until this completes.
      cache = undefined;
      backups.restore(job.token, job.resume, { revision: job.revision, pending: null });
      return { restored: true, status: backups.status() };
  }
}
const port = parentPort!;
port.on('message', ({ id, job }: Request) => {
  let reply: BackupReply;
  try {
    reply = execute(job);
  } catch (error) {
    reply = { error: error instanceof Error ? error.message : 'Backup failed.', status: backups.status() };
  }
  if (job.kind === 'close') store.close();
  port.postMessage({ id, reply });
  if (job.kind === 'close') port.close();
});
