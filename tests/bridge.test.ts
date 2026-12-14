import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createConnection } from 'node:net';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { LocalBridge } from '../src/bridge';
import { Tracker } from '../src/store';
import { Service } from '../src/service';
import { parseCommand, validAddress } from '../src/commands';

test('CLI validates addresses and exact arguments before connecting', () => {
  const suffix = 'a'.repeat(36);
  assert.ok(validAddress('/tmp/clockstitch-' + suffix + '.sock'));
  assert.ok(validAddress('\\\\.\\pipe\\Clockstitch-' + suffix));
  for (const addr of [
    true,
    'a.sock',
    '/tmp/foo',
    '/tmp/clockstitch-' + suffix + '.sock.extra',
    '/tmp/clockstitch-' + suffix.slice(2) + '.sock',
  ])
    assert.equal(validAddress(addr), false);
  assert.deepEqual(parseCommand(['create', 'Project A']), { op: 'create', name: 'Project A' });
  assert.deepEqual(parseCommand(['start', '42']), { op: 'start', id: 42 });
  assert.deepEqual(parseCommand(['report', 'week']), { op: 'report', period: 'week' });
  assert.deepEqual(parseCommand(['export']), { op: 'export' });
  assert.equal(parseCommand(['mcp']), 'mcp');
  for (const args of [
    ['start', '01'],
    ['start', '1e3'],
    ['stop', '0'],
    ['import', 'file'],
    ['mcp', 'extra'],
    ['report', 'year'],
  ])
    assert.throws(() => parseCommand(args), /Usage/);
  assert.throws(() => parseCommand(['start', '1', 'extra']), /Unexpected arguments/);
  assert.throws(() => parseCommand(['create', 'hello\nworld']), /Invalid input/);
});

test(
  'Local bridge rejects unauthorized, malformed, oversized and idle messages and aborts disconnected approval',
  { timeout: 16000 },
  async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'clockstitch-socket-'));
    const db = new Tracker(':memory:');
    db.apply({ kind: 'connect', name: 'Test' });
    const svc = new Service(db, () => {});
    const errors: Error[] = [];
    const bridge = new LocalBridge(dir, svc, (e) => errors.push(e));
    t.after(() => {
      bridge.stop();
      svc.close();
      rmSync(dir, { recursive: true, force: true });
    });
    bridge.sync(true);
    bridge.sync(true);
    const path = join(dir, 'local-access.json');
    for (let i = 0; i < 200 && !existsSync(path); i++) await wait(10);
    const { address, token } = JSON.parse(readFileSync(path, 'utf8'));
    const message = {
      token,
      source: 'Local MCP',
      input: { op: 'status' },
      connection: svc.connectionCode(1),
    };
    async function send(text: string) {
      const socket = createConnection(address);
      const done = once(socket, 'close');
      let data = '';
      socket.on('data', (b) => (data += b));
      if (text) socket.write(text);
      await done;
      return data ? JSON.parse(data) : null;
    }
    const idle = send('');
    for (const bad of [
      { token: undefined },
      { token: '0'.repeat(64) },
      { token: 'ø'.repeat(64) },
      { source: 'other' },
    ])
      assert.match((await send(JSON.stringify({ ...message, ...bad }) + '\n')).error, /Unauthorized/);
    assert.match((await send(JSON.stringify(message) + '\n{}\n')).error, /trailing/);
    assert.ok((await send('{bad\n')).error);
    for (const source of ['Local MCP', 'Desktop helper']) {
      const unpaired = await send(JSON.stringify({ ...message, connection: undefined, source }) + '\n');
      assert.match(unpaired.error, /Connect an assistant/);
      assert.equal(unpaired.result, undefined);
    }
    assert.deepEqual((await send(JSON.stringify(message) + '\n')).result, { running: [] });
    for (const op of ['import', 'export'])
      assert.match((await send(JSON.stringify({ ...message, input: { op } }) + '\n')).error, /unavailable/);
    for (const payload of ['x'.repeat(4097), 'ø'.repeat(2100)]) {
      const start = performance.now();
      assert.equal(await send(payload), null);
      assert.ok(performance.now() - start < 1000, 'Oversized input must close before the idle timeout');
    }
    const socket = createConnection(address);
    socket.write(JSON.stringify({ ...message, input: { op: 'create', name: 'Discard' } }) + '\n');
    for (let i = 0; i < 200 && !svc.snapshot().pending; i++) await wait(10);
    assert.equal(svc.snapshot().pending?.op, 'create');
    socket.destroy();
    for (let i = 0; i < 200 && svc.snapshot().pending; i++) await wait(10);
    assert.equal(svc.snapshot().pending, null);
    assert.equal(svc.snapshot().projects.length, 0);
    assert.equal(await idle, null);
    bridge.sync(false);
    assert.equal(existsSync(path), false);
    assert.deepEqual(errors, []);
  },
);
test('Bridge reports an unavailable descriptor directory and cleans up', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'clockstitch-descriptor-'));
  const service = new Service(new Tracker(':memory:'), () => {});
  let report!: (e: Error) => void;
  const result = {
    promise: new Promise<Error>((resolve) => {
      report = resolve;
    }),
  };
  const bridge = new LocalBridge(dir, service, report);
  rmSync(dir, { recursive: true });
  bridge.sync(true);
  assert.match((await result.promise).message, /ENOENT/);
  bridge.stop();
  service.close();
});
