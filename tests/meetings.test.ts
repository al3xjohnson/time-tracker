import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { Calendar } from '../src/calendar';
import { authorize, fetchCalendar, renew, meeting, occurrence } from '../src/providers';
import { parseInvites } from '../src/invites';
import { Tracker } from '../src/store';
import { Service } from '../src/service';
import { Backups, readBackup } from '../src/backups';
import { exportCSV, planImport } from '../src/transfers';
import { summary } from '../src/model';
import type { CalendarStatus, ImportBatch, Meeting } from '../src/meetings';

const minute = 60000;
const noon = new Date(2026, 11, 14, 12).getTime();
const a = meeting('series', 'Check-in', noon - 30 * minute, noon, noon - 30 * minute);
const b = meeting('series', 'Follow-up', noon + 30 * minute, noon + 60 * minute, noon + 30 * minute);
const ref = ({ key, start, end }: Meeting) => ({ key, start, end });
const makeProject = (name: string) => ({
  kind: 'create' as const,
  name,
  start: false,
  pinned: false,
  color: 0,
  icon: 1,
});
function setup(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'cs-calendar-'));
  const clock = { now: noon },
    time = () => clock.now;
  const db = new Tracker(join(dir, 'clockstitch.sqlite'), time);
  db.apply(makeProject('Studio'));
  db.apply(makeProject('Design'));
  const service = new Service(db, () => {}, 1000, undefined, time);
  const publications: CalendarStatus[] = [];
  const source: { batch?: ImportBatch; fail?: boolean } = {
    batch: { events: [a, b], replaceSeries: [a.series], remove: [] },
  };
  const open = () =>
    new Calendar(
      join(dir, 'calendar.sqlite'),
      db,
      service,
      {
        publish: (s) => publications.push(s),
        encrypt: async (x) => Buffer.from(Buffer.from(x).toString('base64')),
        decrypt: async (x) => Buffer.from(x.toString(), 'base64').toString(),
        login: async () => ({ access: 'test-access', refresh: 'sensitive-token' }),
        readFile: async () => {
          if (source.fail) throw Error('file');
          return source.batch;
        },
      },
      time,
    );
  let calendar = open();
  t.after(() => {
    calendar.close();
    service.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return {
    clock,
    db,
    dir,
    service,
    publications,
    source,
    calendar,
    run: (task: unknown) => calendar.handle(task),
    restart: () => {
      calendar.close();
      calendar = open();
      return calendar;
    },
  };
}
test('Invitations respect DST, recurrence exceptions, cancellation and attendee identity', () => {
  const event = (body: string) => 'BEGIN:VEVENT\n' + body + '\nEND:VEVENT\n';
  const file = (events: string) => 'BEGIN:VCALENDAR\nVERSION:2.0\n' + events + 'END:VCALENDAR';
  const times = '\nDTSTART:20260304T150000Z\nDTEND:20260304T154500Z';
  const attendee = 'ATTENDEE;PARTSTAT=DECLINED:mailto:a@example.test';
  const calendar = file(
    event('UID:team\nRECURRENCE-ID;TZID=America/Chicago:20260318T110000\nSTATUS:CANCELLED') +
      event(
        'UID:team\nSUMMARY:Weekly\\, planning\nDTSTART;TZID=America/Chicago:20260304T110000\nDTEND;TZID=America/Chicago:20260304T113000\nRRULE:FREQ=WEEKLY;COUNT=4\nEXDATE;TZID=America/Chicago:20260325T110000',
      ) +
      event('UID:holiday\nDTSTART;VALUE=DATE:20260304\nDTEND;VALUE=DATE:20260305') +
      event('UID:skipped\n' + attendee + '\nATTENDEE:mailto:b@example.test' + times) +
      event('UID:cancelled\nSTATUS:CANCELLED') +
      event('UID:moved\nRECURRENCE-ID:20260304T130000Z' + times),
  );
  const batch = parseInvites(calendar, Date.parse('2026-03-01'), 'A@example.test');
  assert.equal(batch.events.length, 3);
  assert.equal(batch.events[0].title, 'Weekly, planning');
  assert.deepEqual(
    batch.events.map((e) => new Date(e.start).getUTCHours()),
    [17, 16, 15],
  );
  assert.equal(batch.events[2].key, occurrence('moved', Date.parse('2026-03-04T13:00Z')));
  assert.equal(batch.remove.length, 2);
  assert.equal(parseInvites(file(event('UID:one\n' + attendee + times)), noon).events.length, 0);
  assert.equal(
    parseInvites(file(event('UID:one\nDTSTART:20261203T120000\nDURATION:PT20M')), noon).events[0].end,
    new Date(2026, 11, 3, 12, 20).getTime(),
  );
  assert.throws(() => parseInvites(file(''), noon));
  assert.throws(() => parseInvites(file(event('SUMMARY:none' + times)), noon));
  assert.throws(() =>
    parseInvites(file(event('UID:one\nDTSTART;TZID=Invalid/Zone:20261203T120000\nDURATION:PT20M')), noon),
  );
});
test('Pending meetings never log automatically, daily review and snooze survive restarts', async (t) => {
  const { run, service, clock, publications, restart, calendar, source } = setup(t);
  const task = { op: 'import' };
  assert.equal((await run(task)).status?.prompt, 'after');
  assert.equal((await run(task)).status?.prompt, undefined);
  assert.equal((await run({ op: 'status' })).status!.upcoming, 1);
  assert.ok((await run({ op: 'skip', ...ref(b) })).error);
  assert.ok((await run({ op: 'settings', after: true, daily: true, time: '24:50' })).error);
  assert.equal((await run({ op: 'later', ...ref(a) })).status?.pending[0].later, noon + 15 * minute);
  calendar.tick();
  const reopened = restart();
  clock.now += 14 * minute;
  reopened.tick();
  assert.equal(publications.at(-1)?.prompt, undefined);
  clock.now += minute;
  reopened.tick();
  assert.equal(publications.at(-1)?.prompt, 'after');
  await run({ op: 'settings', daily: true, after: false, time: '15:00' });
  clock.now = noon + 60 * minute;
  reopened.tick();
  assert.equal(publications.at(-1)?.pending.length, 2);
  assert.equal(publications.at(-1)?.prompt, undefined);
  clock.now = noon + 180 * minute;
  reopened.tick();
  assert.equal(publications.at(-1)?.prompt, 'daily');
  restart().tick();
  assert.equal(publications.at(-1)?.prompt, undefined);
  assert.equal(service.snapshot().entries.length, 0);
  assert.equal((await run({ op: 'skip', ...ref(a) })).status?.pending.length, 1);
  assert.equal((await run(task)).status?.pending.length, 1);
  source.batch = { events: [], remove: [b.key], replaceSeries: [] };
  assert.equal((await run(task)).status?.pending.length, 0);
  assert.equal((await run({ op: 'clearFiles' })).status?.files, 0);
  source.batch = undefined;
  assert.deepEqual(await run(task), {});
  source.fail = true;
  assert.match((await run(task)).error!, /\.ics/);
});
test('Meeting decisions revalidate overlaps, stale time, project, billing and duplicate occurrence', async (t) => {
  const { db, clock, calendar, run, service, dir } = setup(t);
  const log = {
    op: 'log',
    ...ref(a),
    projectId: 1,
    from: a.start,
    to: a.end,
    note: 'Design sync',
    revision: 0,
    billing: 'billable',
    confirmOverlap: false,
  };
  await run({ op: 'import' });
  assert.ok((await run({ ...log, start: a.start + 1 })).error);
  service.dispatch(0, { kind: 'save', projectId: 1, start: a.start, end: a.end, note: 'Already tracked' });
  assert.deepEqual((await run({ op: 'check', from: a.start, to: a.end })).overlaps, [1]);
  assert.match((await run(log)).error!, /already tracked/);
  const other = { ...log, projectId: 2, revision: 1 };
  assert.match((await run(other)).error!, /Confirm/);
  assert.match((await run({ ...other, revision: 0, confirmOverlap: true })).error!, /changed/);
  assert.equal((await run({ ...other, confirmOverlap: true })).error, undefined);
  assert.ok((await run({ ...other, confirmOverlap: true })).error);
  assert.throws(
    () =>
      db.apply({
        kind: 'save',
        projectId: 1,
        start: noon - 120 * minute,
        end: noon - 60 * minute,
        note: '',
        meeting: a.key,
        billing: 'billable',
      }),
    /already logged/,
  );
  clock.now = b.end;
  calendar.tick();
  assert.equal(calendar.status().pending[0].projectId, 2);
  assert.equal(
    (
      await run({
        ...log,
        ...ref(b),
        from: b.start,
        to: b.end,
        billing: 'non-billable',
        projectId: 2,
        revision: 2,
      })
    ).status?.pending.length,
    0,
  );
  const data = db.snapshot();
  const billed = summary(data.entries, a.start + 5 * minute, b.end, clock.now).billed;
  assert.deepEqual(billed, { billable: 25 * minute, 'non-billable': 30 * minute });
  const file = new Backups(dir, db, () => clock.now).create('manual');
  const backup = readBackup(join(dir, 'Backups', file.file));
  assert.deepEqual(backup.data.entries, data.entries);
  const destination = new Tracker(':memory:', () => clock.now);
  t.after(() => destination.close());
  destination.replace(backup.data, clock.now, false);
  assert.equal(destination.recordedMeeting(a.key), true);
  assert.equal(destination.snapshot().entries[0].billing, 'non-billable');
  const csv = exportCSV(data, clock.now);
  assert.ok(!csv.includes(a.key));
  const imported = new Tracker(':memory:', () => clock.now);
  t.after(() => imported.close());
  imported.append(planImport(csv, imported.snapshot(), clock.now));
  assert.deepEqual(
    summary(imported.snapshot().entries, a.start + 5 * minute, b.end, clock.now).billed,
    billed,
  );
  assert.throws(() => planImport(csv.replace('non-billable', 'wrong'), data, clock.now));
});
test('Version one databases preserve prior unclassified sessions', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'cs-v1-'));
  const file = join(dir, 'before.sqlite');
  const old = new DatabaseSync(file);
  old.exec(`CREATE TABLE sessions(id INTEGER PRIMARY KEY,projectId INTEGER,start INTEGER,end INTEGER,note TEXT);
 INSERT INTO sessions VALUES(1,1,1,2,'Original');PRAGMA user_version=1;`);
  old.close();
  const tracker = new Tracker(file);
  t.after(() => {
    tracker.close();
    rmSync(dir, { recursive: true, force: true });
  });
  assert.deepEqual(
    { ...tracker.snapshot().entries[0] },
    { id: 1, projectId: 1, start: 1, end: 2, note: 'Original' },
  );
});
const google = {
  iCalUID: 'id',
  start: { dateTime: '2026-12-14T09:00:00-06:00' },
  end: { dateTime: '2026-12-14T09:30:00-06:00' },
  summary: 'Daily',
};
const outlook = {
  iCalUId: 'id',
  subject: 'Daily',
  start: { dateTime: '2026-12-14T15:00:00.0000000' },
  end: { dateTime: '2026-12-14T15:30:00.0000000' },
  isAllDay: false,
  isCancelled: false,
  responseStatus: { response: 'accepted' },
};
test('Calendar API pages normalize occurrence times, skip non-meetings and restrict bearer tokens', async (t) => {
  const next = 'https://graph.microsoft.com/v1.0/me/calendarView?$skip=1';
  const replies = [
    {
      items: [
        google,
        { status: 'cancelled' },
        { ...google, start: {} },
        { ...google, attendees: [{ self: true, responseStatus: 'declined' }] },
      ],
      nextPageToken: 'second',
    },
    { items: [{ ...google, originalStartTime: google.start }] },
    {
      value: [
        outlook,
        { ...outlook, isAllDay: true },
        { ...outlook, isCancelled: true },
        { ...outlook, responseStatus: { response: 'declined' } },
      ],
      '@odata.nextLink': next,
    },
    { value: [{ ...outlook, iCalUId: 'two', seriesMasterId: 'master', subject: null }] },
    { value: [], '@odata.nextLink': 'https://example.test/forbidden' },
  ];
  const requests: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: URL, options: RequestInit) => {
    assert.equal(options.redirect, 'error');
    assert.equal(new Headers(options.headers).get('authorization'), 'Bearer fake');
    requests.push(String(url));
    return Response.json(replies.shift());
  });
  const g = await fetchCalendar('google', 'fake', noon - 1, noon + 1);
  const m = await fetchCalendar('outlook', 'fake', noon - 1, noon + 1);
  assert.equal(g.length, 2);
  assert.equal(m.length, 2);
  assert.deepEqual(g[0], m[0]);
  assert.notEqual(g[0].key, g[1].key);
  assert.equal(m[1].title, 'Untitled meeting');
  assert.match(requests[1], /pageToken=second/);
  assert.equal(requests[3], next);
  await assert.rejects(fetchCalendar('outlook', 'fake', 0, 1));
  assert.equal(requests.length, 5);
  assert.throws(() => meeting('', '', 0, 1));
});
test('OAuth in the system browser uses loopback, state and PKCE for both providers', async (t) => {
  const request = globalThis.fetch;
  let challenge = '';
  t.mock.method(globalThis, 'fetch', async (_: string, options: RequestInit) => {
    const body = options.body as URLSearchParams;
    assert.equal(body.get('code'), 'sample');
    assert.equal(createHash('sha256').update(body.get('code_verifier')!).digest('base64url'), challenge);
    return Response.json({ access_token: 'access', refresh_token: 'refresh' });
  });
  const browser = async (url: string) => {
    const p = new URL(url).searchParams;
    assert.equal(p.get('code_challenge_method'), 'S256');
    challenge = p.get('code_challenge')!;
    const target = p.get('redirect_uri')!;
    assert.match(target, /^http:\/\/(127\.0\.0\.1|localhost):\d+\/$/);
    assert.equal((await request(target + '?state=wrong')).status, 400);
    await request(target + '?state=' + p.get('state') + '&code=sample');
  };
  for (const provider of ['google', 'outlook'] as const) {
    const reply = await authorize(
      { provider, clientId: 'fake-id', secret: 'sample' },
      browser,
      new AbortController().signal,
    );
    assert.deepEqual(reply, { access: 'access', refresh: 'refresh' });
  }
  await assert.rejects(authorize({ provider: 'google', clientId: 'fake-id' }, browser, AbortSignal.abort()));
});
test('Account refresh persists rotations, rejects partial failures and disconnects without modifying tracked time', async (t) => {
  const { run, clock, calendar, publications } = setup(t);
  let failure = false,
    rotated = false;
  const bodies: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string | URL, options: RequestInit) => {
    if (String(url).includes('/token')) {
      bodies.push(String(options.body));
      if (failure) return new Response('', { status: 401 });
      return Response.json({
        access_token: 'test-access',
        ...(!rotated ? { refresh_token: 'rotated' } : {}),
      });
    }
    return Response.json({ items: rotated ? [] : [google] });
  });
  clock.now = Date.parse('2026-12-14T15:35Z');
  const task = { op: 'connect', provider: 'google', clientId: 'test-id', secret: 'desktop-secret' };
  const started = run(task);
  assert.match((await run({ op: 'disconnect', provider: 'google' })).error!, /Wait/);
  assert.match((await run(task)).error!, /busy/);
  const result = await started;
  assert.equal(result.status?.pending.length, 1);
  assert.doesNotMatch(JSON.stringify(result), /sensitive-token|test-access|desktop-secret/);
  const sync = { op: 'sync', provider: 'google' };
  await run(sync);
  rotated = true;
  failure = true;
  assert.match((await run(sync)).error!, /unavailable/);
  assert.equal(calendar.status().pending.length, 1);
  assert.match(bodies[1], /refresh_token=rotated/);
  await assert.rejects(renew({ clientId: '12345', provider: 'outlook', refresh: 'bad' }));
  failure = false;
  calendar.tick();
  await new Promise((r) => setImmediate(r));
  assert.equal(publications.at(-1)?.pending.length, 0);
  const before = bodies.length;
  clock.now += 5 * minute - 1;
  calendar.tick();
  await new Promise((r) => setImmediate(r));
  assert.equal(bodies.length, before);
  clock.now++;
  calendar.tick();
  await new Promise((r) => setImmediate(r));
  assert.equal(bodies.length, before + 1);
  assert.deepEqual((await run({ op: 'disconnect', provider: 'google' })).status?.accounts, {});
  assert.ok((await run(sync)).error);
});

test('Synced backup copies keep billing labels and exclude pending invitations and credentials', async (t) => {
  const { dir, db, run, clock, source } = setup(t);
  const external = mkdtempSync(join(tmpdir(), 'cs-calendar-copy-'));
  t.after(() => rmSync(external, { recursive: true, force: true }));
  const title = 'Pending meeting not approved';
  source.batch = { events: [a, meeting('private', title, a.start, a.end)], remove: [], replaceSeries: [] };
  await run({ op: 'import' });
  t.mock.method(globalThis, 'fetch', async () => Response.json({ items: [] }));
  assert.equal(
    (await run({ op: 'connect', provider: 'google', clientId: 'sample-id', secret: 'example-secret' })).error,
    undefined,
  );
  assert.equal(
    (
      await run({
        op: 'log',
        ...ref(a),
        from: a.start,
        to: a.end,
        projectId: 1,
        billing: 'billable',
        revision: 0,
        note: 'Approved note',
        confirmOverlap: false,
      })
    ).error,
    undefined,
  );
  const backups = new Backups(dir, db, () => clock.now);
  backups.setDestination(external);
  const files = readdirSync(external);
  assert.equal(files.length, 1);
  const path = join(external, files[0]);
  const data = readBackup(path).data;
  assert.equal(data.entries.length, 1);
  assert.equal(data.entries[0].billing, 'billable');
  const raw = readFileSync(path);
  assert.ok(!raw.includes(title));
  const privateCache = new DatabaseSync(join(dir, 'calendar.sqlite'), { readOnly: true });
  const credential = privateCache.prepare('SELECT credentials FROM accounts').get()!
    .credentials as Uint8Array;
  privateCache.close();
  assert.ok(credential.length > 0);
  assert.ok(!raw.includes(Buffer.from(credential)));
});
