import { parentPort, workerData } from 'node:worker_threads';
import { openSync, closeSync, readSync, fstatSync } from 'node:fs';
import { parseInvites } from './invites';

const fd = openSync(workerData.file, 'r');
try {
  const stat = fstatSync(fd);
  if (!stat.isFile() || stat.size > 8 * 1024 * 1024) throw Error('Invalid file');
  const bytes = Buffer.alloc(stat.size);
  if (readSync(fd, bytes) !== stat.size) throw Error('Incomplete file');
  parentPort!.postMessage(
    parseInvites(new TextDecoder('utf8', { fatal: true }).decode(bytes), Date.now(), workerData.email),
  );
} finally {
  closeSync(fd);
}
