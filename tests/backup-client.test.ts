import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BackupClient } from '../src/backup-client';

test(
  'Worker exit resolves every pending job and respawns on the next request',
  { timeout: 10000 },
  async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'clockstitch-worker-'));
    const file = join(dir, 'fixture.cjs');
    const client = new BackupClient(dir, file);
    t.after(async () => {
      await client.terminate();
      rmSync(dir, { recursive: true, force: true });
    });
    writeFileSync(
      file,
      "const {parentPort}=require('node:worker_threads');parentPort.once('message',()=>{throw Error('simulated crash')})",
    );
    const logged = t.mock.method(console, 'error', () => {});
    const replies = await Promise.all([client.run({ kind: 'create' }), client.run({ kind: 'automatic' })]);
    assert.deepEqual(logged.mock.calls[0].arguments, ['Backup worker', 'simulated crash']);
    for (const reply of replies) assert.match(reply.error!, /process stopped/);
    writeFileSync(
      file,
      "const {parentPort}=require('node:worker_threads');parentPort.on('message',({id})=>parentPort.postMessage({id,reply:{status:{items:[],warning:''}}}))",
    );
    assert.deepEqual((await client.run({ kind: 'list' })).status, { items: [], warning: '' });
    await assert.rejects(
      client.run({ kind: 'preview', file: (() => {}) as unknown as string, revision: 1 }),
      /cloned/,
    );
  },
);
