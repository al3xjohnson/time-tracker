import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, basename } from 'node:path';
import { mkdtempSync, readFileSync, writeFileSync, rmSync, readdirSync } from 'node:fs';
import { Tracker } from '../src/store';
import { Service } from '../src/service';
import { Backups, readBackup } from '../src/backups';
import { TransferFiles } from '../src/transfer-files';
import { exportCSV, planImport } from '../src/transfers';
import { Updates } from '../src/updates';
import type { Action, UpdateStatus } from '../src/model';

const create = { kind: 'create', color: 2, icon: 3, pinned: true, start: false, name: 'Alpha' } as const;
test('Grok and MCP need one approval for each project or transfer and cannot select file paths', async (t) => {
  const db = new Tracker(':memory:');
  const operations: string[] = [];
  const svc = new Service(
    db,
    () => {},
    1500,
    async (op) => {
      operations.push(op);
      return { sessions: 2 };
    },
  );
  t.after(() => svc.close());
  const action = (a: Action) => svc.dispatch(svc.snapshot().revision, a);
  const request = () => svc.snapshot().pending!.id;
  const signal = new AbortController().signal;
  action({ kind: 'settings', key: 'connector', value: true });
  await assert.rejects(svc.tool('Local MCP', { op: 'create', name: 'First' }, signal), /disabled/);
  action({ kind: 'settings', key: 'control', value: true });
  for (const name of ['   ', 'x'.repeat(65), 'bad\nname'])
    await assert.rejects(svc.tool('Desktop helper', { op: 'create', name }, signal));
  const denied = svc.tool('Desktop helper', { op: 'create', name: 'No' }, signal);
  action({ kind: 'answer', request: request(), decision: 'deny' });
  await assert.rejects(denied);
  assert.equal(svc.snapshot().projects.length, 0);
  const pending = svc.tool('Local MCP', { op: 'create', name: ' Project X ' }, signal);
  const id = request();
  assert.throws(() => action({ kind: 'answer', request: id, decision: 'switch' }));
  action({ kind: 'answer', request: id, decision: 'allow' });
  assert.deepEqual(await pending, { projectId: 1, created: true, running: false });
  assert.equal(svc.snapshot().projects[0].name, 'Project X');
  assert.equal(svc.snapshot().entries.length, 0);
  assert.throws(() => action({ kind: 'answer', request: id, decision: 'allow' }));
  await assert.rejects(svc.tool('Local MCP', { op: 'create', name: 'project x' }, signal), /already/);
  // @ts-expect-error A remote client cannot choose the local file.
  await assert.rejects(svc.tool('Local MCP', { op: 'export', file: 'private.csv' }, signal));
  for (const op of ['import', 'export'] as const) {
    const transfer = svc.tool('Desktop helper', { op }, signal);
    assert.equal(operations.includes(op), false);
    action({ kind: 'answer', request: request(), decision: 'allow' });
    assert.deepEqual(await transfer, { sessions: 2 });
  }
  assert.deepEqual(operations, ['import', 'export']);
});

test('CSV round trips projects, Unicode, multiline notes, quoting and active snapshots safely', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'tandem-csv-'));
  const src = new Tracker(':memory:', () => 5000),
    db = new Tracker(join(dir, 'data.sqlite'));
  t.after(() => {
    src.close();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const copies = new Backups(dir, db);
  const input = new TransferFiles(db, copies);
  const output = new TransferFiles(src, new Backups(dir, src));
  const file = join(dir, 'export.csv');
  src.apply({ ...create, name: '=Test, "À"' });
  src.apply({ kind: 'save', projectId: 1, start: 1000, end: 1500, note: '=A1\n"Résumé", test' });
  src.apply({ ...create, name: "'Other", start: true });
  src.apply({ ...create, name: 'Empty' });
  src.apply({ kind: 'archive', id: 3, archived: true });
  assert.throws(() => output.write(join(dir, 'tandem.sqlite')));
  assert.deepEqual(output.write(file), { projects: 3, sessions: 2, skipped: 0 });
  const text = readFileSync(file, 'utf8');
  assert.ok(text.includes("'=A1"));
  assert.equal(planImport(text, src.snapshot(), Date.now()).skipped, 2);
  assert.deepEqual(input.prepare(file), { projects: 3, sessions: 2, skipped: 0 });
  assert.equal(db.snapshot().projects.length, 0);
  input.cancel();
  assert.throws(() => input.commit(), /again/);
  input.prepare(file);
  writeFileSync(file, 'changed after preview');
  input.commit();
  const data = db.snapshot();
  assert.equal(data.projects.find((p) => p.name === 'Empty')?.archived, true);
  assert.equal(data.projects.find((p) => p.name === "\'Other")?.pinned, true);
  assert.equal(data.entries[1].note, '=A1\n"Résumé", test');
  assert.equal(data.entries[0].start, 5000);
  assert.ok(data.entries[0].end);
  assert.equal(planImport(text, data, Date.now()).skipped, 2);
  const safety = copies.status().items[0];
  assert.equal(safety.kind, 'import');
  assert.equal(readBackup(join(copies.folder, safety.file)).data.projects.length, 0);
  writeFileSync(file, text);
  input.prepare(file);
  input.commit();
  assert.equal(copies.status().items.length, 1);
  assert.throws(() => input.prepare(dir));
  assert.ok(exportCSV(data, Date.now()).includes('Résumé'));
});
test('CSV import rejects malformed, overlapping or future data and rolls back partial writes', (t) => {
  const db = new Tracker(':memory:');
  t.after(() => db.close());
  const data = db.snapshot(),
    now = Date.parse('2026-01-03T00:00:00Z');
  const row = 'A,2026-01-01T01:00:00Z,2026-01-01T01:30:00Z';
  const header = 'Project,Start,End\n';
  const valid = planImport(header + row + '\n' + row, data, now);
  assert.equal(valid.skipped, 1);
  assert.equal(planImport('Project\nOne\nTwo', data, now).projects.length, 2);
  for (const csv of [
    'wrong\nX',
    'Project\n"unclosed',
    header + 'A,1,2',
    header + ' ,a,b',
    header + row.replaceAll('2026', '2027'),
    header + row + '\n' + row.replace('01:00', '01:10'),
    'Project,Pinned\nX,no',
  ]) {
    assert.throws(() => planImport(csv, data, now));
  }
  assert.throws(() => db.append({ ...valid, entries: [{ project: 'missing', start: 1, end: 2, note: '' }] }));
  assert.deepEqual(db.snapshot(), data);
});

test('updates require a newer signed manifest, correct installer and explicit install', async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'tandem-updater-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  for (const windows of [true, false]) {
    const file = windows ? 'Tandem-Setup.exe' : 'Tandem.dmg';
    const hash = createHash('sha256').update(file).digest('hex');
    let version = '0.3.9',
      broken = false,
      tamper = false,
      installed = 0;
    const events: UpdateStatus[] = [];
    const updates = new Updates({
      temp,
      current: '0.4.0',
      windows,
      publicKey: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
      change: (state) => events.push(state),
      install: async (path) => {
        assert.equal(basename(path), file);
        assert.equal(readFileSync(path, 'utf8'), file);
        installed++;
      },
      download: async (url, _limit, consume) => {
        if (url.endsWith('.json')) {
          const payload = JSON.stringify({ version, windows: hash, mac: hash });
          const signature = sign(null, Buffer.from(payload), privateKey).toString('base64');
          await consume(
            Buffer.from(JSON.stringify({ payload: broken ? payload + ' ' : payload, signature })),
          );
        } else {
          assert.ok(url.endsWith('/v0.10.0/' + file));
          await consume(Buffer.from(file.slice(0, 3)));
          await consume(Buffer.from(tamper ? 'broken' : file.slice(3)));
        }
      },
    });
    assert.equal((await updates.run('install')).stage, 'idle');
    assert.equal((await updates.run('check')).stage, 'current');
    version = '0.4.0';
    assert.equal((await updates.run('check')).stage, 'current');
    version = '0.10.0';
    broken = true;
    assert.equal((await updates.run('check')).stage, 'error');
    broken = false;
    const check = updates.run('check');
    assert.equal((await updates.run('install')).stage, 'checking');
    assert.equal((await check).latest, version);
    assert.equal(installed, 0);
    tamper = true;
    assert.equal((await updates.run('install')).stage, 'error');
    assert.equal(readdirSync(temp).length, windows ? 0 : 1);
    tamper = false;
    assert.equal((await updates.run('install')).stage, 'opened');
    assert.equal(installed, 1);
    assert.ok(events.some((s) => s.stage === 'available'));
    assert.equal(updates.status().latest, '0.10.0');
  }
});

test('update transport rejects HTTP errors, empty and oversized manifests and streams verified installers', async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'tandem-stream-'));
  const original = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = original;
    rmSync(temp, { recursive: true, force: true });
  });
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const bytes = Buffer.from('installer');
  const digest = createHash('sha256').update(bytes).digest('hex');
  const payload = JSON.stringify({ version: '1.0.0', windows: digest, mac: digest });
  const signature = sign(null, Buffer.from(payload), privateKey).toString('base64');
  const replies = [
    new Response(null, { status: 404 }),
    new Response(''),
    new Response('X'.repeat(65537)),
    new Response(JSON.stringify({ payload, signature })),
    new Response(bytes),
  ];
  const requests: string[] = [];
  globalThis.fetch = async (url, options) => {
    requests.push(String(url));
    assert.equal(options?.credentials, 'omit');
    assert.match(new Headers(options?.headers).get('user-agent') ?? '', /^Mozilla\/5\.0 /);
    return replies.shift()!;
  };
  let opened = false;
  const updates = new Updates({
    temp,
    current: '0.4.0',
    windows: true,
    publicKey: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    change: () => {},
    install: async (path) => {
      assert.deepEqual(readFileSync(path), bytes);
      opened = true;
    },
  });
  for (let i = 0; i < 3; i++) assert.equal((await updates.run('check')).stage, 'error');
  assert.equal((await updates.run('check')).stage, 'available');
  assert.equal(opened, false);
  assert.equal((await updates.run('install')).stage, 'opened');
  assert.equal(opened, true);
  const releases = 'https://github.com/get-cubed/time-tracker/releases';
  assert.equal(requests[0], releases + '/latest/download/tandem-update.json');
  assert.equal(requests.at(-1), releases + '/download/v1.0.0/Tandem-Setup.exe');
});

test('save and stop uses the store clock, rejects stale requests and keeps manual future times invalid', (t) => {
  let now = 10000;
  const db = new Tracker(':memory:', () => now);
  t.after(() => db.close());
  db.apply({ ...create, start: true });
  now = 12000;
  const edit = { kind: 'save', id: 1, projectId: 1, start: 9000, note: 'edited\nnote', end: 'now' } as const;
  assert.throws(() => db.apply({ ...edit, end: now + 1 }), /future/);
  assert.throws(() => db.apply({ ...edit, id: undefined }), /no longer running/);
  assert.equal(db.snapshot().entries[0].end, null);
  assert.deepEqual(
    { ...db.apply(edit).entries[0] },
    {
      id: 1,
      projectId: 1,
      start: 9000,
      note: edit.note,
      end: now,
    },
  );
  now += 5000;
  assert.throws(() => db.apply(edit), /no longer running/);
  assert.equal(db.snapshot().entries[0].end, 12000);
});
