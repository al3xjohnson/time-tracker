import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { Calendar } from '../src/calendar';
import { CalendarStorage } from '../src/calendar-storage';
import {
  authorize,
  fetchCalendar,
  listCalendars,
  renew,
  meeting,
  occurrence,
  type Client,
} from '../src/providers';
import { parseInvites } from '../src/invites';
import { Tracker } from '../src/store';
import { Service } from '../src/service';
import { Backups, readBackup } from '../src/backups';
import { exportCSV, planImport } from '../src/transfers';
import type { CalendarAccount, CalendarStatus, ImportBatch, Meeting } from '../src/meetings';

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
async function setup(t: TestContext, clientIds: { google?: string; outlook?: string } = {}) {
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
  const auth = {
    login: async (client: Client) => {
      assert.ok(client.clientId);
      return { access: 'test-access', refresh: 'sensitive-token' };
    },
    decrypt: async (x: Buffer) => ({
      result: Buffer.from(x.toString(), 'base64').toString(),
      shouldReEncrypt: false,
    }),
    encrypt: async (x: string) => Buffer.from(Buffer.from(x).toString('base64')),
  };
  const open = () =>
    Calendar.open(
      join(dir, 'calendar.sqlite'),
      db,
      service,
      {
        clientIds,
        publish: (s) => publications.push(s),
        encrypt: (data) => auth.encrypt(data),
        decrypt: (data) => auth.decrypt(data),
        login: (client) => auth.login(client),
        readFile: async () => {
          if (source.fail) throw Error('file');
          return source.batch;
        },
      },
      time,
    );
  let calendar = await open();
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
    auth,
    source,
    calendar,
    run: (task: unknown) => calendar.handle(task),
    restart: async () => {
      calendar.close();
      calendar = await open();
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
  const { run, service, clock, publications, restart, calendar, source } = await setup(t);
  const task = { op: 'import' };
  assert.deepEqual((await run(task)).status?.prompt, { kind: 'after', key: a.key });
  assert.equal((await run(task)).status?.prompt, undefined);
  assert.equal((await run({ op: 'status' })).status!.upcoming, 1);
  assert.ok((await run({ op: 'skip', ...ref(b) })).error);
  assert.ok((await run({ op: 'settings', after: true, daily: true, time: '24:50' })).error);
  assert.equal((await run({ op: 'later', ...ref(a) })).status?.pending[0].later, noon + 15 * minute);
  calendar.tick();
  const reopened = await restart();
  clock.now += 14 * minute;
  reopened.tick();
  assert.equal(publications.at(-1)?.prompt, undefined);
  clock.now += minute;
  reopened.tick();
  assert.deepEqual(publications.at(-1)?.prompt, { kind: 'after', key: a.key });
  await run({ op: 'settings', daily: true, after: false, time: '15:00' });
  clock.now = noon + 60 * minute;
  reopened.tick();
  assert.equal(publications.at(-1)?.pending.length, 2);
  assert.equal(publications.at(-1)?.prompt, undefined);
  clock.now = noon + 180 * minute;
  reopened.tick();
  assert.deepEqual(publications.at(-1)?.prompt, { kind: 'daily' });
  (await restart()).tick();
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
  const { db, clock, calendar, run, service, dir } = await setup(t);
  const log = {
    op: 'log',
    ...ref(a),
    projectId: 1,
    from: a.start,
    to: a.end,
    note: 'Design sync',
    revision: 0,
    billable: true,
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
        billable: false,
        projectId: 2,
        revision: 2,
      })
    ).status?.pending.length,
    0,
  );
  const data = db.snapshot();
  // Newest first. Only the meeting logged as non-billable carries an override.
  assert.deepEqual(
    data.entries.slice(0, 2).map((e) => [e.meeting, e.billableMinutes]),
    [
      [b.key, 0],
      [a.key, undefined],
    ],
  );
  const file = new Backups(dir, db, () => clock.now).create('manual');
  const backup = readBackup(join(dir, 'Backups', file.file));
  assert.deepEqual(backup.data.entries, data.entries);
  const destination = new Tracker(':memory:', () => clock.now);
  t.after(() => destination.close());
  destination.replace(backup.data, clock.now, false);
  assert.equal(destination.recordedMeeting(a.key), true);
  assert.deepEqual(destination.snapshot().entries, data.entries);
  const csv = exportCSV(data, clock.now);
  assert.ok(!csv.includes(a.key));
  const imported = new Tracker(':memory:', () => clock.now);
  t.after(() => imported.close());
  imported.append(planImport(csv, imported.snapshot(), clock.now));
  assert.equal(imported.snapshot().entries.length, data.entries.length);
  assert.ok(imported.snapshot().entries.every((e) => e.meeting === undefined));
});
test('Restoring another tracker clears stale series choices and refreshes pending meetings', async (t) => {
  const { calendar, clock, db, run, service, publications, restart } = await setup(t);
  clock.now = b.end;
  await run({ op: 'import' });
  const logged = await run({
    op: 'log',
    ...ref(a),
    projectId: 1,
    from: a.start,
    to: a.end,
    note: '',
    revision: 0,
    billable: true,
    confirmOverlap: false,
  });
  assert.equal(logged.status?.pending[0].projectId, 1);
  const previous = service.snapshot().projects;
  calendar.trackerRestored(previous);
  assert.equal(publications.at(-1)?.pending[0].projectId, 1);
  const data = db.snapshot();
  data.projects[0].name = 'Another client';
  await service.restoreWith(async () => {
    db.replace(data, clock.now, false);
  });
  calendar.trackerRestored(previous);
  assert.equal(publications.at(-1)?.pending[0].key, b.key);
  assert.equal(publications.at(-1)?.pending[0].projectId, undefined);
  assert.equal((await restart()).status().pending[0].projectId, undefined);
});

test('Version one databases preserve prior unclassified sessions', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'cs-v1-'));
  const file = join(dir, 'before.sqlite');
  const old = new DatabaseSync(file);
  old.exec(`CREATE TABLE projects(id INTEGER PRIMARY KEY,name TEXT,color INTEGER,icon INTEGER,pinned INTEGER,archived INTEGER);
 CREATE TABLE preferences(key TEXT PRIMARY KEY,value INTEGER);
 INSERT INTO projects VALUES(1,'Studio',0,1,0,0);
 CREATE TABLE sessions(id INTEGER PRIMARY KEY,projectId INTEGER,start INTEGER,end INTEGER,note TEXT);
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
        { ...google, end: google.start },
        { ...google, attendees: [{ self: true, responseStatus: 'declined' }] },
      ],
      nextPageToken: 'second',
    },
    { items: [{ ...google, originalStartTime: google.start }] },
    {
      value: [
        outlook,
        { ...outlook, isAllDay: true },
        { ...outlook, end: outlook.start },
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
    if (body.has('scope')) assert.match(body.get('scope')!, /Calendars\.ReadBasic$/);
    assert.equal(createHash('sha256').update(body.get('code_verifier')!).digest('base64url'), challenge);
    return Response.json({ access_token: 'access', refresh_token: 'refresh' });
  });
  const browser = async (url: string) => {
    const p = new URL(url).searchParams;
    assert.equal(p.get('code_challenge_method'), 'S256');
    assert.match(p.get('prompt')!, /select_account/);
    const scopes = p.get('scope')!;
    if (new URL(url).hostname === 'accounts.google.com') {
      assert.match(scopes, /calendar\.calendarlist\.readonly/);
      assert.match(scopes, /calendar\.events\.readonly/);
    } else assert.match(scopes, /Calendars\.ReadBasic$/);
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
const googleList = { items: [{ id: 'work@example.test', summary: 'Work', primary: true }] };
const choose = (account: CalendarAccount, ...projects: (number | undefined | false)[]) => ({
  op: 'select',
  accountId: account.id,
  calendars: account.calendars.map(({ id }, i) => ({
    id,
    enabled: projects[i] !== false,
    projectId: projects[i] || undefined,
  })),
});
test('Built-in sign-in uses only configured IDs and pins the grant across build changes', async (t) => {
  const clientIds = { outlook: 'clockstitch-ms', google: 'clockstitch-google' };
  const { run, auth, restart } = await setup(t, clientIds);
  const signIns: Client[] = [];
  auth.login = async (client) => {
    signIns.push(client);
    return { access: 'access', refresh: 'private-refresh' };
  };
  const renewed: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: URL | string, options: RequestInit) => {
    const path = new URL(url).pathname;
    if (path.endsWith('/token')) {
      const body = options.body as URLSearchParams;
      renewed.push(body.get('client_id')!);
      assert.equal(body.has('client_secret'), false);
      return Response.json({ access_token: 'access' });
    }
    if (path.endsWith('/calendarList')) return Response.json(googleList);
    return Response.json({ value: [{ id: 'office', name: 'Office', isDefaultCalendar: true }] });
  });
  const status = (await run({ op: 'status' })).status!;
  assert.deepEqual(status.configured, ['google', 'outlook']);
  for (const override of [{ clientId: 'other-app' }, { secret: 'wrong' }])
    assert.ok((await run({ op: 'signIn', provider: 'google', ...override })).error);
  const google = await run({ op: 'signIn', provider: 'google' });
  const outlook = await run({ op: 'signIn', provider: 'outlook', shared: true });
  assert.ifError(google.error);
  assert.ifError(outlook.error);
  assert.deepEqual(signIns, [
    { provider: 'google', clientId: clientIds.google, secret: undefined, shared: false },
    { provider: 'outlook', clientId: clientIds.outlook, secret: undefined, shared: true },
  ]);
  assert.doesNotMatch(
    JSON.stringify([status, google, outlook]),
    /clockstitch-ms|clockstitch-google|private-refresh/,
  );
  clientIds.outlook = 'replacement-id';
  clientIds.google = '';
  await restart();
  for (const accountId of [google.accountId, outlook.accountId]) {
    assert.ifError((await run({ op: 'sync', accountId })).error);
    assert.ifError(
      (await run({ op: 'reconnect', accountId, shared: accountId === outlook.accountId })).error,
    );
  }
  assert.deepEqual(renewed, ['clockstitch-google', 'clockstitch-ms']);
  assert.deepEqual(signIns.slice(2), signIns.slice(0, 2));
});

test('Missing built-in registration stops before secure storage or sign-in and permits custom setup', async (t) => {
  const { run, auth } = await setup(t, { outlook: 'desktop-id' });
  const encrypt = t.mock.method(auth, 'encrypt');
  const login = t.mock.method(auth, 'login');
  assert.deepEqual((await run({ op: 'status' })).status?.configured, ['outlook']);
  assert.match((await run({ op: 'signIn', provider: 'google' })).error!, /Advanced/);
  assert.equal(encrypt.mock.callCount(), 0);
  assert.equal(login.mock.callCount(), 0);
  t.mock.method(globalThis, 'fetch', async () => Response.json(googleList));
  const connected = await run({
    op: 'connect',
    provider: 'google',
    clientId: 'custom-id',
    secret: 'custom-secret',
  });
  assert.ifError(connected.error);
  assert.equal(login.mock.calls[0].arguments[0].clientId, 'custom-id');
  assert.equal(login.mock.calls[0].arguments[0].secret, 'custom-secret');
});

test('Account refresh persists rotations, rejects partial failures and disconnects without modifying tracked time', async (t) => {
  const { run, clock, calendar, publications } = await setup(t);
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
    if (String(url).includes('/calendarList')) return Response.json(googleList);
    return Response.json({ items: rotated ? [] : [google] });
  });
  clock.now = Date.parse('2026-12-14T15:35Z');
  const task = { op: 'connect', provider: 'google', clientId: 'test-id', secret: 'desktop-secret' };
  const started = run(task);
  assert.match((await run(task)).error!, /busy/);
  const result = await started;
  assert.equal(result.status?.pending.length, 0);
  assert.doesNotMatch(JSON.stringify(result), /sensitive-token|test-access|desktop-secret/);
  const account = result.status!.accounts[0],
    accountId = account.id;
  const sync = { op: 'sync', accountId };
  const selecting = run(choose(account));
  assert.match((await run({ op: 'disconnect', accountId })).error!, /Wait/);
  assert.match((await run(sync)).error!, /busy/);
  assert.equal((await selecting).status?.pending.length, 1);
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
  assert.deepEqual((await run({ op: 'disconnect', accountId })).status?.accounts, []);
  assert.ok((await run(sync)).error);
});

test('Retrying a calendar selection after a failed first sync fetches meetings again', async (t) => {
  const { clock, run } = await setup(t);
  clock.now = Date.parse('2026-12-14T15:35Z');
  let offline = true;
  t.mock.method(globalThis, 'fetch', async (url: string | URL) => {
    if (String(url).includes('/calendarList')) return Response.json(googleList);
    if (offline) return new Response(null, { status: 503 });
    if (String(url).includes('/token')) return Response.json({ access_token: 'access' });
    return Response.json({ items: [google] });
  });
  const connected = await run({ op: 'connect', provider: 'google', clientId: 'work-app' });
  const selection = choose(connected.status!.accounts[0], 1);
  assert.match((await run(selection)).error!, /unavailable/);
  offline = false;
  const retry = await run(selection);
  assert.ifError(retry.error);
  assert.equal(retry.status?.pending[0]?.title, google.summary);
  assert.equal(retry.status?.accounts[0].error, undefined);
});

test('Calendar key creation is lazy, shared by concurrent writes and retryable after an OS failure', async (t) => {
  const { dir, auth, run, restart } = await setup(t);
  using cache = new DatabaseSync(join(dir, 'calendar.sqlite'));
  const keyCount = () => cache.prepare('SELECT count(*) AS n FROM calendar_key').get()!.n;
  assert.equal(keyCount(), 0);
  const seal = auth.encrypt;
  auth.encrypt = async () => {
    throw Error('sensitive diagnostic');
  };
  assert.match((await run({ op: 'import' })).error!, /secure storage/);
  assert.equal(keyCount(), 0);
  assert.equal(cache.prepare('SELECT count(*) AS n FROM events').get()!.n, 0);
  const spy = t.mock.fn(seal);
  auth.encrypt = spy;
  for (const reply of await Promise.all([run({ op: 'import' }), run({ op: 'import' })]))
    assert.equal(reply.status?.pending[0].title, a.title);
  assert.equal(spy.mock.callCount(), 1);
  assert.equal(keyCount(), 1);
  assert.equal((await restart()).status().upcoming, 1);
});

test('Rewrap the metadata key and account grant when requested even without provider rotation', async (t) => {
  const { run, auth, dir, restart } = await setup(t);
  t.mock.method(globalThis, 'fetch', async (url: string | URL) =>
    Response.json(String(url).endsWith('/token') ? { access_token: 'transient' } : googleList),
  );
  const { accountId } = await run({ op: 'connect', provider: 'google', clientId: 'test-app' });
  assert.ok(accountId);
  await run({ op: 'import' });
  using cache = new DatabaseSync(join(dir, 'calendar.sqlite'), { readOnly: true });
  const encrypted = () => cache.prepare('SELECT wrapped, credentials FROM calendar_key, connections').get()!;
  const original = encrypted();
  const seal = auth.encrypt,
    open = auth.decrypt;
  auth.decrypt = async (bytes) => {
    const rotated = bytes[0] === 0;
    return { ...(await open(rotated ? bytes.subarray(1) : bytes)), shouldReEncrypt: !rotated };
  };
  auth.encrypt = async (data) => Buffer.concat([Buffer.of(0), await seal(data)]);
  assert.equal((await restart()).status().pending[0].title, a.title);
  assert.notDeepEqual(encrypted().wrapped, original.wrapped);
  assert.deepEqual(encrypted().credentials, original.credentials);
  const newSeal = auth.encrypt;
  auth.encrypt = async () => {
    throw Error('private OS error');
  };
  assert.match((await run({ op: 'sync', accountId })).error!, /unavailable/);
  assert.deepEqual(encrypted().credentials, original.credentials);
  auth.encrypt = newSeal;
  assert.equal((await run({ op: 'sync', accountId })).error, undefined);
  assert.notDeepEqual(encrypted().credentials, original.credentials);
  const rotated = encrypted();
  assert.equal((await restart()).status().accounts[0].label, 'work@example.test');
  assert.equal((await run({ op: 'sync', accountId })).error, undefined);
  assert.deepEqual(encrypted(), rotated);
});

test('Missing keys and swapped meeting ciphertext are rejected without exposing or replacing the cache', async (t) => {
  const { dir, auth, run } = await setup(t);
  await run({ op: 'import' });
  const file = join(dir, 'calendar.sqlite');
  using cache = new DatabaseSync(file);
  const locked = async () => {
    throw Error('private OS error');
  };
  await assert.rejects(CalendarStorage.open(file, { ...auth, decrypt: locked }), /Could not unlock/);
  await assert.rejects(
    CalendarStorage.open(file, {
      ...auth,
      decrypt: async () => ({ result: 'invalid', shouldReEncrypt: false }),
    }),
    /Could not unlock/,
  );
  assert.equal((await run({ op: 'status' })).status?.pending[0].title, a.title);
  cache
    .prepare('UPDATE events SET details=(SELECT details FROM events WHERE key=?) WHERE key=?')
    .run(b.key, a.key);
  const reply = await run({ op: 'status' });
  assert.match(reply.error!, /storage unavailable/);
  assert.equal(reply.status, undefined);
  cache.exec('DELETE FROM calendar_key');
  await assert.rejects(CalendarStorage.open(file, auth), /Could not unlock/);
  assert.equal(cache.prepare('SELECT count(*) AS n FROM calendar_key').get()!.n, 0);
});

test('Preview cache upgrade is atomic and removes plaintext labels, remote IDs, titles and times', async (t) => {
  const { dir, auth } = await setup(t);
  const file = join(dir, 'preview.sqlite');
  const legacy = new DatabaseSync(file);
  const id = '6ac173f7-45fc-4b37-98da-d38c27d98d19';
  const feed = '69166d1a-6190-40ec-9c45-a11b394f129b';
  const remote = 'remote-key@example.test',
    name = 'Private calendar',
    label = 'owner@example.test';
  const title = 'Private meeting subject';
  const credentials = await auth.encrypt(
    JSON.stringify({ provider: 'google', accountId: id, refresh: 'old-token' }),
  );
  const identity = createHash('sha256').update(remote).digest('hex');
  legacy.exec(`CREATE TABLE connections(id TEXT PRIMARY KEY,provider TEXT,identity TEXT,label TEXT,credentials BLOB,shared INTEGER, UNIQUE(provider,identity));
    CREATE TABLE calendars(id TEXT PRIMARY KEY,accountId TEXT REFERENCES connections(id) ON DELETE CASCADE,remote TEXT,name TEXT,isPrimary INTEGER,enabled INTEGER,projectId INTEGER,synced INTEGER,failed INTEGER,UNIQUE(accountId,remote));
    CREATE TABLE events(source TEXT,key TEXT,series TEXT,title TEXT,start INTEGER,end INTEGER,PRIMARY KEY(source,key));
    CREATE TRIGGER remove_events AFTER DELETE ON calendars BEGIN DELETE FROM events WHERE source=OLD.id; END;
    CREATE TABLE decisions(key TEXT PRIMARY KEY, skipped INTEGER DEFAULT 0, later INTEGER, prompted INTEGER);`);
  legacy.prepare("INSERT INTO connections VALUES(?,'google',?,?,?,0)").run(id, identity, label, credentials);
  legacy.prepare('INSERT INTO calendars VALUES(?,?,?,?,1,1,2,0,0)').run(feed, id, remote, name);
  legacy.prepare('INSERT INTO events VALUES(?,?,?,?,?,?)').run(feed, a.key, a.series, title, a.start, a.end);
  legacy.prepare('INSERT INTO decisions VALUES(?,0,?,NULL)').run(a.key, noon + minute);
  legacy.close();
  const before = readFileSync(file);
  for (const text of [remote, name, label, title, identity]) assert.ok(before.includes(text));
  await assert.rejects(
    CalendarStorage.open(file, {
      ...auth,
      encrypt: async () => {
        throw Error('locked');
      },
    }),
    /unlock/,
  );
  assert.deepEqual(readFileSync(file), before);
  const store = await CalendarStorage.open(file, auth);
  try {
    const row = store.db.prepare('SELECT * FROM connections').get()!;
    assert.equal(store.label(id, row.label as Uint8Array), label);
    assert.equal(row.identity, store.identity(identity));
    assert.deepEqual(Buffer.from(row.credentials as Uint8Array), credentials);
    const calendar = store.db.prepare('SELECT * FROM calendars').get()!;
    assert.equal(calendar.projectId, 2);
    assert.equal(calendar.enabled, 1);
    assert.deepEqual(store.feed(id, feed, calendar.details as Uint8Array), { name, remote });
    assert.throws(() => store.feed(id, 'other', calendar.details as Uint8Array), /unlock/);
    const event = store.db.prepare('SELECT * FROM events').get()!;
    assert.deepEqual(Object.keys(event), ['source', 'key', 'series', 'details']);
    assert.deepEqual(store.event(feed, a.key, a.series, event.details as Uint8Array), {
      title,
      start: a.start,
      end: a.end,
    });
    assert.equal(store.db.prepare('SELECT later FROM decisions').get()!.later, noon + minute);
  } finally {
    store.close();
  }
  const after = readFileSync(file);
  for (const text of [remote, name, label, title, identity]) assert.ok(!after.includes(text));
});

test('Synced backup copies keep meeting links and exclude pending invitations and credentials', async (t) => {
  const { dir, db, run, clock, source } = await setup(t);
  const external = mkdtempSync(join(tmpdir(), 'cs-calendar-copy-'));
  t.after(() => rmSync(external, { recursive: true, force: true }));
  const title = 'Pending meeting not approved';
  source.batch = { events: [a, meeting('private', title, a.start, a.end)], remove: [], replaceSeries: [] };
  await run({ op: 'import' });
  t.mock.method(globalThis, 'fetch', async () => Response.json(googleList));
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
        billable: true,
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
  assert.equal(data.entries[0].meeting, a.key);
  const raw = readFileSync(path);
  assert.ok(!raw.includes(title));
  assert.ok(!raw.includes('work@example.test'));
  const privateCache = new DatabaseSync(join(dir, 'calendar.sqlite'), { readOnly: true });
  const credential = privateCache.prepare('SELECT credentials FROM connections').get()!
    .credentials as Uint8Array;
  privateCache.close();
  assert.ok(credential.length > 0);
  assert.ok(!raw.includes(Buffer.from(credential)));
});

test('Calendar discovery follows safe pages and encodes selected IDs as a single path segment', async (t) => {
  const response: unknown[] = [
    { ...googleList, nextPageToken: 'second' },
    { items: [{ id: 'shared/1?x=2', summary: 'Shared', summaryOverride: 'Team' }] },
    { items: [] },
    {
      value: [{ id: 'one', name: 'Default', isDefaultCalendar: true, owner: { address: 'a@example.test' } }],
      '@odata.nextLink': 'https://graph.microsoft.com/v1.0/me/calendars?$skip=1',
    },
    { value: [{ id: 'two', name: 'Other' }] },
    { value: [], '@odata.nextLink': 'https://graph.microsoft.com/v1.0/me/contacts' },
    { items: [{ id: '..', summary: 'Suspicious', primary: true }] },
    { items: [] },
  ];
  const requests: URL[] = [];
  t.mock.method(globalThis, 'fetch', async (url: URL, options: RequestInit) => {
    requests.push(new URL(url));
    assert.equal(new Headers(options.headers).get('authorization'), 'Bearer access');
    assert.equal(options.redirect, 'error');
    return Response.json(response.shift());
  });
  const g = await listCalendars('google', 'access');
  assert.equal(g.items[1].name, 'Team');
  assert.equal(requests[1].searchParams.get('pageToken'), 'second');
  await fetchCalendar('google', 'access', 0, 1, g.items[1].id);
  assert.equal(requests[2].pathname, '/calendar/v3/calendars/shared%2F1%3Fx%3D2/events');
  const o = await listCalendars('outlook', 'access');
  assert.equal(o.items.length, 2);
  assert.equal(o.label, 'a@example.test');
  await assert.rejects(listCalendars('outlook', 'access'));
  await assert.rejects(listCalendars('google', 'access'));
  await assert.rejects(listCalendars('google', 'access'));
  assert.equal(requests.length, 8);
});

test('Two accounts of each provider keep selections, secrets and projects isolated across restart', async (t) => {
  const { auth, run, clock, calendar, restart, service, dir } = await setup(t);
  clock.now = Date.parse('2026-12-14T15:35Z');
  let identity = 'google1';
  const calls: string[] = [];
  auth.login = async (client) => {
    assert.equal(client.provider, identity.slice(0, -1));
    assert.equal(client.clientId, client.provider + '-app');
    assert.equal(client.secret, client.provider === 'google' ? 'desktop-secret' : undefined);
    assert.equal(client.shared, identity === 'outlook2');
    assert.ok(!('refresh' in client));
    return { access: identity, refresh: 'private-' + identity };
  };
  t.mock.method(globalThis, 'fetch', async (url: string | URL, options: RequestInit) => {
    if (String(url).includes('/token')) {
      const body = options.body as URLSearchParams;
      const id = body.get('refresh_token')!.slice('private-'.length);
      assert.equal(body.get('client_id'), id.slice(0, -1) + '-app');
      if (id.startsWith('outlook'))
        assert.equal(
          body.get('scope'),
          'offline_access https://graph.microsoft.com/' +
            (id === 'outlook2' ? 'Calendars.Read.Shared' : 'Calendars.ReadBasic'),
        );
      else assert.equal(body.has('scope'), false);
      return Response.json({ access_token: id });
    }
    const id = new Headers(options.headers).get('authorization')!.slice(7);
    const path = new URL(url).pathname;
    if (path.endsWith('calendarList'))
      return Response.json({
        items: [
          { id: id + '@example.test', summary: 'Personal', primary: true },
          { id: 'remote-team', summary: 'Team' },
        ],
      });
    if (path.endsWith('/calendars'))
      return Response.json({
        value: [
          {
            id: 'remote-' + id,
            name: 'Work',
            isDefaultCalendar: true,
            owner: { address: id + '@example.test' },
          },
          { id: 'remote-team', name: 'Team' },
        ],
      });
    calls.push(id + ' ' + path);
    if (path.endsWith('/events')) return Response.json({ items: [google] });
    return Response.json({ value: [outlook] });
  });
  const accounts: CalendarAccount[] = [];
  for (const provider of ['google', 'outlook']) {
    identity = provider + '1';
    const first = await run({
      op: 'connect',
      provider,
      clientId: provider + '-app',
      secret: provider === 'google' ? 'desktop-secret' : undefined,
    });
    assert.ifError(first.error);
    const account = first.status!.accounts.at(-1)!;
    accounts.push(account);
    assert.match((await run({ op: 'addAccount', accountId: account.id })).error!, /already connected/);
    identity = provider + '2';
    const other = await run({ op: 'addAccount', accountId: account.id, shared: provider === 'outlook' });
    assert.ifError(other.error);
    assert.doesNotMatch(JSON.stringify(other), /private-|remote-|desktop-secret|-app/);
    accounts.push(other.status!.accounts.at(-1)!);
  }
  const [g1, g2, o1, o2] = accounts;
  assert.deepEqual(calls, []);
  assert.match((await run({ op: 'reconnect', accountId: o1.id, shared: true })).error!, /original account/);
  assert.ok((await run({ ...choose(g1), accountId: g2.id })).error);
  const repeated = choose(g1).calendars[0];
  assert.ok((await run({ ...choose(g1), calendars: [repeated, repeated] })).error);
  assert.ok((await run({ ...choose(g1), calendars: [] })).error);
  assert.ok((await run({ ...choose(g1), remote: 'anything' })).error);
  assert.match((await run(choose(g1, 123))).error!, /active project/);
  assert.deepEqual(calls, []);
  const first = await run(choose(g1, undefined, false));
  assert.ifError(first.error);
  assert.equal(first.status?.pending[0].projectId, undefined);
  const saved = await run(choose(g1, 1, false));
  assert.equal(saved.status?.pending[0].projectId, 1);
  assert.equal(calls.length, 1);
  await run(choose(g2, false, 1));
  await run(choose(o1, 1, undefined));
  assert.equal(calendar.status().pending[0].projectId, 1);
  const conflict = await run(choose(o2, false, 2));
  assert.deepEqual(calls, [
    'google1 /calendar/v3/calendars/google1%40example.test/events',
    'google2 /calendar/v3/calendars/remote-team/events',
    'outlook1 /v1.0/me/calendars/remote-outlook1/calendarView',
    'outlook1 /v1.0/me/calendars/remote-team/calendarView',
    'outlook2 /v1.0/me/calendars/remote-team/calendarView',
  ]);
  assert.equal(conflict.status?.pending.length, 1);
  assert.equal(conflict.status?.pending[0].calendars?.length, 5);
  assert.equal(conflict.status?.pending[0].projectId, undefined);
  assert.equal(conflict.status?.pending[0].conflictingDefaults, true);
  assert.equal(service.snapshot().entries.length, 0);
  const reopened = await restart();
  assert.deepEqual(reopened.status().accounts, conflict.status?.accounts);
  assert.equal(
    (await run({ op: 'reconnect', accountId: o2.id, shared: true })).status?.accounts[3].calendars[1]
      .projectId,
    2,
  );
  service.dispatch(0, { kind: 'archive', id: 2, archived: true });
  assert.equal(reopened.status().pending[0].projectId, 1);
  assert.ok((await run(choose(o2, false, 2))).error);
  service.dispatch(1, { kind: 'archive', id: 2, archived: false });
  assert.equal((await run(choose(o2, false, undefined))).status?.pending[0].projectId, 1);
  assert.equal((await run(choose(g1, false, false))).status?.pending[0].calendars?.length, 4);
  const removed = await run({ op: 'disconnect', accountId: o1.id });
  assert.equal(removed.status?.pending[0].calendars?.length, 2);
  assert.deepEqual(
    removed.status?.accounts.map((a) => a.id),
    [g1.id, g2.id, o2.id],
  );
  assert.ok((await run(choose(o1))).error);
  const cache = new DatabaseSync(join(dir, 'calendar.sqlite'));
  assert.equal(cache.prepare('SELECT count(*) AS n FROM connections').get()!.n, 3);
  assert.equal(cache.prepare('SELECT count(*) AS n FROM calendars WHERE accountId=?').get(o1.id)!.n, 0);
  assert.equal(cache.prepare('SELECT count(*) AS n FROM events').get()!.n, 2);
  cache.close();
  const event = reopened.status().pending[0];
  const logged = await run({
    ...ref(event),
    op: 'log',
    projectId: 2,
    from: event.start,
    to: event.end,
    billable: true,
    confirmOverlap: false,
    revision: 2,
    note: 'Override',
  });
  assert.ifError(logged.error);
  assert.equal(logged.status?.pending.length, 0);
  assert.equal((await run({ op: 'sync', accountId: g2.id })).status?.pending.length, 0);
  await run({ op: 'disconnect', accountId: g2.id });
  assert.equal(service.snapshot().entries[0].projectId, 2);
});

test('An inaccessible calendar does not block the others and new calendars start deselected', async (t) => {
  const { run, clock, calendar, restart } = await setup(t);
  clock.now = Date.parse('2026-12-14T15:35Z');
  let mode = 'ok',
    other = 'shared';
  const seen: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string | URL) => {
    const path = new URL(url).pathname;
    if (path.endsWith('/token')) return Response.json({ access_token: 'access' });
    if (path.endsWith('/calendarList'))
      return Response.json({ items: [...googleList.items, { id: other, summary: 'Shared' }] });
    seen.push(path);
    if (path.includes('/shared/') && mode !== 'ok')
      return mode === 'lost'
        ? Response.json({ error: { errors: [{ reason: 'forbidden' }] } }, { status: 403 })
        : new Response(null, { status: 503 });
    const work = !path.includes('/shared/');
    return Response.json({
      items: [{ ...google, summary: work ? mode : 'private', iCalUID: work ? 'work' : 'shared' }],
    });
  });
  const account = (await run({ op: 'connect', provider: 'google', clientId: 'work-app' })).status!
    .accounts[0];
  const sync = { op: 'sync', accountId: account.id };
  await run(choose(account, 1, 2));
  assert.equal(calendar.status().pending.length, 2);
  mode = 'transient';
  const cache = await run(sync);
  assert.equal(cache.status?.pending.length, 2);
  assert.ok(cache.status?.accounts[0].error);
  assert.ok(cache.status?.accounts[0].calendars[1].error);
  assert.ok(cache.status?.pending.some((m) => m.title === 'transient' && m.projectId === 1));
  mode = 'lost';
  const lost = await run(sync);
  assert.deepEqual(
    lost.status?.pending.map((m) => m.title),
    ['lost'],
  );
  assert.ok((await restart()).status().accounts[0].error);
  other = 'replacement';
  const next = await run(sync);
  assert.equal(next.status?.accounts[0].error, undefined);
  assert.equal(next.status?.accounts[0].calendars[0].projectId, 1);
  assert.equal(next.status?.accounts[0].calendars[1].enabled, false);
  assert.equal(next.status?.accounts[0].calendars[1].projectId, undefined);
  assert.ok(!seen.some((path) => path.includes('replacement')));
  assert.ok((await run(choose(account))).error);
  const paused = await run(choose(next.status!.accounts[0], false, false));
  assert.equal(paused.status?.pending.length, 0);
  const before = seen.length;
  (await restart()).tick();
  await new Promise((r) => setImmediate(r));
  assert.equal(seen.length, before);
});

test('Legacy default calendars retain their encrypted credentials and meetings until an explicit upgrade', async (t) => {
  const { dir, run, clock, restart, auth } = await setup(t);
  clock.now = Date.parse('2026-12-14T15:35Z');
  const cache = new DatabaseSync(join(dir, 'calendar.sqlite'));
  cache.exec(`DROP TABLE events; DROP TABLE calendar_key; PRAGMA user_version=0;
    CREATE TABLE events(source TEXT,key TEXT,series TEXT,title TEXT,start INTEGER,end INTEGER,PRIMARY KEY(source,key));
    CREATE TABLE accounts(source TEXT PRIMARY KEY,credentials BLOB,synced INTEGER)`);
  const sealed = await auth.encrypt(
    JSON.stringify({ provider: 'google', clientId: 'legacy-app', refresh: 'previous' }),
  );
  cache.prepare("INSERT INTO accounts VALUES('google',?,?)").run(sealed, clock.now);
  cache
    .prepare("INSERT INTO events VALUES('google',?,?,?,?,?)")
    .run(a.key, a.series, a.title, clock.now - 1000, clock.now);
  cache.close();
  const migrated = (await restart()).status();
  assert.equal(migrated.pending[0].title, a.title);
  const legacy = migrated.accounts[0];
  assert.equal(legacy.legacy, true);
  assert.equal(legacy.calendars[0].enabled, true);
  let id = 'previous';
  t.mock.method(globalThis, 'fetch', async (url: string | URL, options: RequestInit) => {
    const path = new URL(url).pathname;
    if (path.endsWith('/token')) {
      assert.equal((options.body as URLSearchParams).get('refresh_token'), id);
      id = 'rotated';
      return Response.json({ access_token: 'access', refresh_token: id });
    }
    if (path.endsWith('calendarList')) return Response.json(googleList);
    assert.equal(path, '/calendar/v3/calendars/primary/events');
    return Response.json({ items: [google] });
  });
  const accountId = legacy.id;
  assert.equal((await run({ op: 'sync', accountId })).status?.pending[0].title, 'Daily');
  const seal = auth.encrypt;
  auth.encrypt = async () => {
    throw Error('sensitive diagnostic');
  };
  const denied = await run({ op: 'reconnect', accountId });
  assert.match(denied.error!, /secure credential storage/);
  assert.doesNotMatch(JSON.stringify(denied), /sensitive diagnostic/);
  assert.equal((await restart()).status().accounts[0].legacy, true);
  assert.equal((await run({ op: 'sync', accountId })).status?.pending.length, 1);
  auth.encrypt = seal;
  const upgraded = await run({ op: 'reconnect', accountId });
  assert.equal(upgraded.status?.accounts[0].legacy, false);
  assert.equal(upgraded.status?.accounts[0].calendars[0].enabled, false);
  assert.equal(upgraded.status?.pending.length, 0);
  assert.equal((await restart()).status().accounts.length, 1);
});

test('Replaced credential blobs fail closed before an account can use another account’s token', async (t) => {
  const { dir, run } = await setup(t);
  let attempt = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    attempt++;
    return Response.json({ items: [{ id: 'user' + attempt, primary: true, summary: 'Work' }] });
  });
  const connect = { op: 'connect', provider: 'google', clientId: 'work-app' };
  const accountId = (await run(connect)).accountId!;
  const second = (await run(connect)).accountId!;
  const cache = new DatabaseSync(join(dir, 'calendar.sqlite'));
  cache
    .prepare('UPDATE connections SET credentials=(SELECT credentials FROM connections WHERE id=?) WHERE id=?')
    .run(second, accountId);
  cache.close();
  const sync = await run({ op: 'sync', accountId });
  assert.match(sync.error!, /unavailable/);
  assert.equal(sync.status?.accounts[1].error, undefined);
  assert.ok((await run({ op: 'addAccount', accountId })).error);
  assert.equal(attempt, 2);
});

const exportCalendar = (events: string[]) =>
  [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    ...events.map((event) => 'BEGIN:VEVENT\n' + event + '\nEND:VEVENT'),
    'END:VCALENDAR',
  ].join('\r\n');

test('Whole exports exclude historical single meetings before counting the entry limit', () => {
  const now = Date.parse('2026-12-14T12:00:00Z');
  const events = Array.from(
    { length: 5001 },
    (_, i) => 'UID:old-' + i + '\nDTSTART:20230101T100000Z\nDURATION:PT30M',
  );
  events.push(
    'UID:boundary\nDTSTART:20261114T120000Z\nDURATION:PT30M',
    'UID:before\nDTSTART:20261114T115959Z\nDURATION:PT30M',
  );
  const batch = parseInvites(exportCalendar(events), now);
  assert.deepEqual(
    batch.events.map((m) => m.key),
    [occurrence('boundary')],
  );
  assert.throws(
    () =>
      parseInvites(
        exportCalendar(['UID:huge\nDTSTART:20261214T120000Z\nDURATION:PT1M\nRRULE:FREQ=MINUTELY;COUNT=5001']),
        now,
      ),
    /Too many meetings/,
  );
});

test('Historical weekly occurrences across many series do not consume the expansion budget', () => {
  const series = Array.from(
    { length: 200 },
    (_, i) => 'UID:team-' + i + '\nDTSTART:20210104T120000Z\nDURATION:PT30M\nRRULE:FREQ=WEEKLY;COUNT=313',
  );
  series.push(
    'UID:expired\nDTSTART:20100101T120000Z\nDURATION:PT1M\nRRULE:FREQ=MINUTELY;UNTIL=20110101T120000Z',
  );
  const now = Date.parse('2026-12-14T12:00:00Z');
  const events = parseInvites(exportCalendar(series), now).events;
  assert.equal(events.length, 200 * 7);
  assert.ok(events.every((e) => e.start >= now - 30 * 86400000));
  const extra = parseInvites(
    exportCalendar([
      'UID:extra\nDTSTART:20240101T120000Z\nDURATION:PT30M\nRRULE:FREQ=YEARLY;UNTIL=20250101T120000Z\nRDATE:20261214T120000Z',
    ]),
    now,
  );
  assert.deepEqual(
    extra.events.map((e) => e.start),
    [now],
  );
});

test('A spring-forward gap only skips the nonexistent local occurrence', () => {
  const batch = parseInvites(
    exportCalendar([
      'UID:daily\nDTSTART;TZID=America/New_York:20260307T023000\nDURATION:PT15M\nRRULE:FREQ=DAILY;COUNT=3',
      'UID:unrelated\nDTSTART:20260308T120000Z\nDURATION:PT30M',
    ]),
    Date.parse('2026-03-08T12:00Z'),
  );
  assert.deepEqual(
    batch.events.map((m) => new Date(m.start).toISOString()),
    ['2026-03-07T07:30:00.000Z', '2026-03-09T06:30:00.000Z', '2026-03-08T12:00:00.000Z'],
  );
});

test('A snoozed reminder identifies the older meeting across later publications', async (t) => {
  const { run, clock, calendar, publications, source } = await setup(t);
  const newer = meeting('new', 'Newer', noon, noon + 10 * minute);
  source.batch = { events: [a, newer], remove: [], replaceSeries: [] };
  await run({ op: 'import' });
  await run({ op: 'later', ...ref(a) });
  clock.now = newer.end;
  calendar.tick();
  assert.deepEqual(publications.at(-1)?.prompt, { kind: 'after', key: newer.key });
  clock.now = noon + 15 * minute;
  calendar.tick();
  assert.deepEqual(publications.at(-1)?.prompt, { kind: 'after', key: a.key });
  const normal = (await run({ op: 'import' })).status!;
  assert.equal(normal.prompt, undefined);
  assert.deepEqual(
    normal.pending.map((m) => m.key),
    [newer.key, a.key],
  );
});

test('Throttling and policy 403s retain pending meetings until a confirmed loss of access', async (t) => {
  const { run, clock, calendar } = await setup(t);
  clock.now = Date.parse('2026-12-14T15:35Z');
  let failure: Response | undefined;
  t.mock.method(globalThis, 'fetch', async (url: string | URL) => {
    const path = new URL(url).pathname;
    if (path.endsWith('/token')) return Response.json({ access_token: 'access' });
    if (path.endsWith('/calendarList')) return Response.json(googleList);
    if (path.endsWith('/calendars'))
      return Response.json({ value: [{ id: 'office', name: 'Office', isDefaultCalendar: true }] });
    if (failure) return failure;
    return Response.json(path.endsWith('/events') ? { items: [google] } : { value: [outlook] });
  });
  const forbidden = (error: unknown) => Response.json({ error }, { status: 403 });
  for (const provider of ['google', 'outlook']) {
    const account = (await run({ op: 'connect', provider, clientId: 'test-app' })).status!.accounts[0];
    const sync = { op: 'sync', accountId: account.id };
    await run(choose(account));
    assert.equal(calendar.status().pending.length, 1);
    const temporary =
      provider === 'google'
        ? ['rateLimitExceeded', 'userRateLimitExceeded', 'quotaExceeded'].map((reason) =>
            forbidden({ errors: [{ reason }] }),
          )
        : [forbidden({ code: 'insufficient_claims' }), forbidden({ code: 'UnknownError' })];
    for (const response of [...temporary, new Response('not JSON', { status: 403 }), forbidden({})]) {
      failure = response;
      const status = (await run(sync)).status!;
      assert.ok(status.accounts[0].error);
      assert.equal(status.pending.length, 1);
    }
    failure = forbidden(
      provider === 'google'
        ? { errors: [{ reason: 'insufficientPermissions' }] }
        : { code: 'ErrorAccessDenied' },
    );
    assert.equal((await run(sync)).status?.pending.length, 0);
    failure = undefined;
    assert.equal((await run(sync)).status?.pending.length, 1);
    failure = new Response(null, { status: 404 });
    assert.equal((await run(sync)).status?.pending.length, 0);
    failure = undefined;
    await run({ op: 'disconnect', accountId: account.id });
  }
});

test('Backups use format 4 only for logged meetings and reject altered links', async (t) => {
  const { db, dir, clock } = await setup(t);
  const backups = new Backups(dir, db, () => clock.now);
  const path = (file: string) => join(dir, 'Backups', file);
  const format = (file: string) => {
    const copy = new DatabaseSync(path(file), { readOnly: true });
    const version = copy.prepare('PRAGMA user_version').get()!.user_version;
    copy.close();
    return version;
  };
  db.apply({ kind: 'save', projectId: 1, start: a.start, end: a.end, note: '' });
  assert.equal(format(backups.create('manual').file), 1);
  db.apply({ kind: 'save', projectId: 2, start: a.start, end: a.end, note: '', meeting: a.key });
  clock.now += minute;
  const { file } = backups.create('manual');
  assert.equal(format(file), 4);
  assert.deepEqual(readBackup(path(file)).data.entries, db.snapshot().entries);
  // A custom project order travels with the links.
  db.apply({
    kind: 'reorder',
    ids: db
      .snapshot()
      .projects.map((p) => p.id)
      .reverse(),
  });
  clock.now += minute;
  const ordered = backups.create('manual').file;
  assert.equal(format(ordered), 4);
  assert.deepEqual(readBackup(path(ordered)).data, db.snapshot());
  const original = readFileSync(path(file));
  for (const sql of [
    `UPDATE meeting_links SET meeting='${'f'.repeat(64)}'`,
    "UPDATE meeting_links SET meeting='private title'",
    'DELETE FROM meeting_links',
    'PRAGMA foreign_keys=OFF; UPDATE meeting_links SET entryId=999',
    'DROP TABLE meeting_links',
    `DROP TABLE meeting_links; CREATE TABLE meeting_links(entryId INTEGER, meeting TEXT);
      INSERT INTO meeting_links VALUES(1,'${a.key}'),(2,'${a.key}')`,
    'PRAGMA user_version=3; UPDATE clockstitch_backup SET version=3',
  ]) {
    const altered = join(dir, 'altered.sqlite');
    writeFileSync(altered, original);
    const copy = new DatabaseSync(altered);
    copy.exec(sql);
    copy.close();
    assert.throws(() => readBackup(altered), /intact Clockstitch backup/, sql);
  }
});

test('Editing keeps a meeting link and deleting frees the meeting for undo', async (t) => {
  const { db } = await setup(t);
  const save = { kind: 'save', projectId: 1, start: a.start, end: a.end, note: '' } as const;
  db.apply({ ...save, meeting: a.key, billableMinutes: 0 });
  const { id } = db.snapshot().entries[0];
  db.apply({ ...save, id, note: 'Edited' });
  assert.equal(db.entry(id)!.meeting, a.key);
  assert.equal(db.entry(id)!.billableMinutes, 0);
  db.apply({ kind: 'delete', id });
  assert.equal(db.recordedMeeting(a.key), false);
  db.apply({ ...save, meeting: a.key });
  assert.equal(db.recordedMeeting(a.key), true);
});
