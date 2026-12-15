import { Worker } from 'node:worker_threads';
import { join } from 'node:path';
import type { BackupReply } from './model';
import type { BillingQuery, BillingReport } from './billing-report';
import type { LiveMeter } from './budget';

export type WorkerReply = BackupReply & { report?: BillingReport; meters?: LiveMeter[] };

export type BackupJob =
  | { kind: 'billing-report'; query: BillingQuery }
  | { kind: 'billing-csv'; query: BillingQuery; file: string; hidden: boolean; trackingOnly?: boolean }
  | { kind: 'meters'; now: number }
  | { kind: 'csv-read' | 'csv-write'; file: string }
  | { kind: 'csv-commit' | 'csv-cancel' }
  | { kind: 'automatic' | 'close' | 'list' | 'create' | 'folder' }
  | { kind: 'destination'; folder: string | null; cleanup: boolean }
  | { kind: 'delete'; file: string }
  | { kind: 'preview' | 'external'; file: string; revision: number }
  | { kind: 'restore'; token: string; resume: boolean; revision: number };
export type Request = { id: number; job: BackupJob };
type Response = { id: number; reply: WorkerReply };
export class BackupClient {
  readonly folder: string;
  private worker?: Worker;
  private next = 0;
  private pending = new Map<number, (r: WorkerReply) => void>();
  constructor(
    private dir: string,
    private workerPath = join(__dirname, 'backup-worker.cjs'),
  ) {
    this.folder = join(dir, 'Backups');
  }
  private launch() {
    const worker = new Worker(this.workerPath, { workerData: this.dir });
    this.worker = worker;
    worker.on('message', ({ id, reply }: Response) => {
      this.pending.get(id)?.(reply);
      this.pending.delete(id);
    });
    worker.on('error', (err) => console.error('Backup worker', err.message));
    worker.on('exit', () => {
      if (this.worker !== worker) return;
      this.worker = undefined;
      const error = 'The backup process stopped. Check your backups and try again.';
      for (const finish of this.pending.values()) finish({ error, status: { items: [], warning: error } });
      this.pending.clear();
    });
    return worker;
  }
  async terminate() {
    if (this.worker) await this.worker.terminate();
  }
  run(job: BackupJob): Promise<WorkerReply> {
    const worker = this.worker ?? this.launch();
    const id = ++this.next;
    return new Promise((resolve, reject) => {
      this.pending.set(id, resolve);
      try {
        worker.postMessage({ id, job } satisfies Request);
      } catch (e) {
        this.pending.delete(id);
        reject(e);
      }
    });
  }
}
