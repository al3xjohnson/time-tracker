import assert from 'node:assert/strict';
import { join } from 'node:path';
import { writeFile, mkdir, readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import axe from 'axe-core';
import {
  openDesktop,
  captureFailure,
  saveWindowCoverage,
  clean,
  click,
  tempHome,
  getState,
} from './desktop-fixture.mjs';

const dir = await tempHome();
const expectFixtures = process.env.CLOCKSTITCH_EXPECT_CALENDAR_CLIENTS === '1';
const samples = process.env.CLOCKSTITCH_CALENDAR_SHOTS;
let app;
try {
  const desktop = await openDesktop(dir);
  app = desktop.app;
  const page = desktop.main;
  assert.equal(
    await app.evaluate(({ safeStorage }) => safeStorage.isAsyncEncryptionAvailable()),
    true,
    'The native credential store is required for this test',
  );
  page.setDefaultTimeout(6000);
  const go = (name) => click(page, name);
  const file = join(dir, 'meeting.ics');
  const format = (ms) => new Date(ms).toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z';
  const end = Math.floor(Date.now() / 60000) * 60000 - 60000;
  const titles = ['Client planning', 'Design feedback', 'Weekly check-in', 'Product demo'];
  await writeFile(
    file,
    [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      ...titles.flatMap((title, i) => [
        'BEGIN:VEVENT',
        'UID:event' + i,
        'SUMMARY:' + title,
        'DTSTART:' + format(end - (i * 60 + 30) * 60000),
        'DTEND:' + format(end - i * 3600000),
        'END:VEVENT',
      ]),
      'END:VCALENDAR',
    ].join('\r\n'),
  );
  await app.evaluate(({ dialog, Notification }, file) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
    Notification.isSupported = () => false;
  }, file);
  await go('Create your first project');
  await page.getByLabel('Project name').fill('Studio');
  await go('Create project');
  await go('Settings');
  await go('Integrations');
  const configured = await page.evaluate(
    async () => (await window.clockstitch.calendar({ op: 'status' })).status.configured,
  );
  if (expectFixtures) assert.deepEqual(configured, ['google', 'outlook']);
  await page.evaluate(axe.source);
  for (const [provider, name, issuer] of [
    ['google', 'Google Calendar', 'Google'],
    ['outlook', 'Outlook', 'Microsoft'],
  ]) {
    const builtIn = configured.includes(provider);
    const button = page.getByRole('button', { name: 'Sign in with ' + issuer });
    for (const [width, theme] of [
      [680, 'dark'],
      [1056, 'light'],
    ]) {
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      await page.setViewportSize({ width, height: 790 });
      await go('Connect ' + name);
      const dialog = page.getByRole('dialog');
      await dialog.waitFor();
      assert.equal(await dialog.getByLabel('Application client ID').count(), 0);
      if (builtIn) {
        await button.waitFor();
        assert.ok(await button.evaluate((el) => document.activeElement === el));
      } else {
        await dialog.getByText(/Use Advanced/).waitFor();
        assert.equal(await button.count(), 0);
      }
      if (samples) {
        await mkdir(samples, { recursive: true });
        await dialog.screenshot({
          scale: 'css',
          path: join(samples, 'connect-' + provider + '-' + theme + '.png'),
        });
      }
      const advanced = dialog.getByRole('button', { name: 'Advanced' });
      await advanced.focus();
      await page.keyboard.press('Enter');
      await dialog.getByLabel('Application client ID').fill('custom-id');
      if (provider === 'google') await dialog.getByLabel('Desktop client secret (if issued)').fill('private');
      assert.ok(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
      await advanced.click();
      assert.equal(await dialog.getByLabel('Application client ID').count(), 0);
      const problems = await page.evaluate(async () =>
        (
          await window.axe.run('dialog', {
            runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
          })
        ).violations.map((v) => v.id),
      );
      assert.deepEqual(problems, []);
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' });
    }
  }
  await go('Reminders');
  await page.getByLabel('End-of-day review').uncheck();
  await go('Save reminders');
  for (let i = 0; i < 2; i++) {
    await go('Import .ics');
    await go('Choose file');
    await page.getByText('4 timed meetings processed.', { exact: false }).waitFor();
  }
  await page.getByText('Log this meeting?').waitFor();
  assert.equal((await getState(page)).entries.length, 0);
  await go('Review');
  await page.locator('.meeting-form h2').filter({ hasText: 'Client planning' }).waitFor();
  await go('Time entries');
  await page.getByRole('button', { name: 'Time entries', description: 'Review 4 meetings' }).waitFor();
  await page.getByText('4 meetings ready for time entry').waitFor();
  // A later status puts the newest meeting first, even while another
  // meeting's snooze reminder is visible.
  const status = await page.evaluate(
    async () => (await window.clockstitch.calendar({ op: 'status' })).status,
  );
  const [first, second, ...others] = status.pending;
  await app.evaluate(
    ({ BrowserWindow }, payload) => {
      const main = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('#main'));
      main.webContents.send('calendar-status', payload);
    },
    {
      ...status,
      prompt: { kind: 'after', key: second.key },
      pending: [{ ...second, title: 'Earlier title' }, first, ...others],
    },
  );
  const reminder = page.locator('.meeting-link[role="status"]');
  await reminder.getByText(/Earlier title/).waitFor();
  await page.evaluate(
    (settings) => window.clockstitch.calendar({ op: 'settings', ...settings }),
    status.settings,
  );
  await reminder.getByText(/Design feedback/).waitFor();
  await go('Review');
  await page.locator('.meeting-form h2').filter({ hasText: 'Design feedback' }).waitFor();
  await go('Timeline');
  await go('Meeting review 4');
  await page.evaluate(axe.source);
  for (const [width, theme] of [
    [1056, 'light'],
    [680, 'dark'],
    [680, 'light'],
    [1056, 'dark'],
  ]) {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await page.setViewportSize({ width, height: 790 });
    await page.waitForFunction(
      ([width, theme]) =>
        window.innerWidth === width &&
        matchMedia('(prefers-color-scheme: dark)').matches === (theme === 'dark'),
      [width, theme],
    );
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
    const result = await page.evaluate(async () => {
      const issues = (
        await window.axe.run(document, {
          runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
        })
      ).violations;
      return {
        issues: issues.map((v) => [v.id, v.nodes.map((n) => n.target)]),
        overflow: [...document.querySelectorAll('.main,.meeting-form,.meeting-grid')]
          .filter((el) => el.scrollWidth > el.clientWidth + 1)
          .map((el) => el.className),
      };
    });
    assert.deepEqual(result, { issues: [], overflow: [] });
    if (samples) {
      await mkdir(samples, { recursive: true });
      await page.screenshot({ scale: 'css', path: join(samples, 'review-' + width + '-' + theme + '.png') });
    }
  }
  await page.getByLabel('Minutes').fill('25');
  await page.getByLabel('Time entry note').fill('Planning and next steps');
  // A provider refresh must never replace a redacted note with the new private title.
  await app.evaluate(
    ({ BrowserWindow }, payload) => {
      const main = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('#main'));
      main.webContents.send('calendar-status', payload);
    },
    { ...status, pending: [{ ...first, title: 'Revised private title' }, second, ...others] },
  );
  await page.locator('.meeting-form h2').filter({ hasText: 'Revised private title' }).waitFor();
  assert.equal(await page.getByLabel('Time entry note').inputValue(), 'Planning and next steps');
  assert.equal(await page.getByLabel('Minutes').inputValue(), '25');
  await page.evaluate(
    (settings) => window.clockstitch.calendar({ op: 'settings', ...settings }),
    status.settings,
  );
  await page.locator('.meeting-form h2').filter({ hasText: 'Client planning' }).waitFor();
  // Billing choices appear only once the project is billable.
  await page.getByRole('button', { name: 'Log time', exact: true }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Log as non-billable' }).count(), 0);
  await page.evaluate(async () => {
    const api = window.clockstitch;
    const { revision, projects } = await api.get();
    const { id, name, color, icon } = projects[0];
    const terms = { billable: true, rate: 80, currency: 'USD', rounding: null, budget: null };
    const reply = await api.dispatch(revision, {
      kind: 'update',
      id,
      name,
      color,
      icon,
      billing: { effective: '1970-01-01', terms },
    });
    if (reply.error) throw Error(reply.error);
  });
  await page.getByRole('button', { name: 'Bill time', exact: true }).focus();
  await page.keyboard.press('Enter');
  await page.getByText(/logged as billable/).waitFor();
  await go('Log as non-billable');
  await page.getByText(/logged as non-billable/).waitFor();
  await go('Remind in 15 min');
  await page.getByText(/Deferred until/).waitFor();
  await go('Skip meeting');
  await page.getByText('Meeting skipped.').waitFor();
  const entries = (await getState(page)).entries;
  assert.equal(entries.length, 2);
  assert.equal(entries[0].billableMinutes, undefined);
  assert.equal(entries[0].note, 'Planning and next steps');
  assert.equal(entries[0].end - entries[0].start, 25 * 60000);
  assert.equal(entries[1].billableMinutes, 0);
  await saveWindowCoverage(app, 'main');
  await app.close();
  app = undefined;
  const again = await openDesktop(dir);
  app = again.app;
  await click(again.main, 'Time entries');
  await click(again.main, 'Review meetings');
  await again.main.getByText('1 to review · 0 upcoming').waitFor();
  await click(again.main, 'Skip meeting');
  await again.main.getByText('All caught up').waitFor();
  await checkAccounts(app, again.main, configured);
  await checkRestoredMeetings(again.main);
  await saveWindowCoverage(app, 'main');
  await checkFiles(dir);
  // Pause every feed before restarting, so the app cannot contact a real
  // provider with a fixture token before Playwright can attach.
  await again.main.evaluate(async () => {
    const { status } = await window.clockstitch.calendar({ op: 'status' });
    for (const account of status.accounts) {
      const result = await window.clockstitch.calendar({
        op: 'select',
        accountId: account.id,
        calendars: account.calendars.map(({ id }) => ({ id, enabled: false })),
      });
      if (result.error) throw Error(result.error);
    }
  });
  await app.close();
  app = undefined;
  const restored = await openDesktop(dir);
  app = restored.app;
  const { accounts } = await restored.main.evaluate(
    async () => (await window.clockstitch.calendar({ op: 'status' })).status,
  );
  assert.deepEqual(
    accounts.map((a) => a.label),
    ['morgan@example.test', 'morgan@studio.example.test'],
  );
  assert.ok(accounts[0].calendars.some((c) => c.name === 'Client meetings'));
  const db = new DatabaseSync(join(dir, 'calendar.sqlite'), { readOnly: true });
  try {
    const rows = db.prepare('SELECT id,provider,credentials FROM connections ORDER BY rowid').all();
    assert.equal(rows.length, 2);
    for (const { id, provider, credentials } of rows) {
      const valid = await app.evaluate(
        async ({ safeStorage }, { id, provider, bytes }) => {
          const { result } = await safeStorage.decryptStringAsync(Buffer.from(bytes, 'base64'));
          const grant = JSON.parse(result);
          return (
            grant.provider === provider &&
            grant.accountId === id &&
            grant.refresh === 'fixture-refresh-' + (provider === 'google' ? '1' : '3') &&
            (provider !== 'google' || grant.secret === 'fixture-client-secret') &&
            !result.includes('fixture-access-')
          );
        },
        { id, provider, bytes: Buffer.from(credentials).toString('base64') },
      );
      assert.equal(valid, true, 'Native grant recovery after restart failed for ' + provider);
    }
  } finally {
    db.close();
  }
  console.log(
    'Native calendar encryption, SQLite plaintext checks and restart passed on',
    process.platform,
    process.arch,
  );
  console.log(
    'Multiple accounts, project defaults, calendar import, prompts, keyboard review, billing, deferral, restart and accessible layouts passed.',
  );
} catch (error) {
  await captureFailure('desktop-calendar', app, error);
  throw error;
} finally {
  await clean(dir, app);
}

async function checkAccounts(app, page, configured) {
  page.setDefaultTimeout(6000);
  const go = (name) => click(page, name);
  // Keep OAuth and provider traffic local. Use the actual OS credential store.
  await app.evaluate(({ Notification, shell }, expectFixtures) => {
    Notification.isSupported = () => false;
    const callback = globalThis.fetch;
    let account = 0;
    shell.openExternal = async (url) => {
      const request = new URL(url);
      if (expectFixtures) {
        const expected = [
          'google-app',
          process.platform === 'darwin'
            ? '123-mac.apps.googleusercontent.com'
            : '123-windows.apps.googleusercontent.com',
          '11111111-2222-4333-8444-555555555555',
        ];
        if (
          request.searchParams.get('client_id') !== expected[account] ||
          request.searchParams.has('client_secret')
        )
          throw Error('Incorrect sign-in registration');
      }
      const target = new URL(request.searchParams.get('redirect_uri'));
      if (!['127.0.0.1', 'localhost'].includes(target.hostname)) throw Error('Unexpected sign-in redirect');
      target.searchParams.set('state', request.searchParams.get('state'));
      target.searchParams.set('code', String(++account));
      await callback(target);
    };
    const end = Math.floor(Date.now() / 60000) * 60000 - 5 * 3600000;
    const event = {
      iCalUID: 'sample-work',
      summary: 'Homepage design review',
      start: { dateTime: new Date(end - 1800000).toISOString() },
      end: { dateTime: new Date(end).toISOString() },
    };
    globalThis.fetch = async (input, options) => {
      const url = new URL(input);
      if (url.pathname.endsWith('/token')) {
        const id =
          options.body.get('code') || options.body.get('refresh_token').replace('fixture-refresh-', '');
        return Response.json({
          access_token: 'fixture-access-' + id,
          refresh_token: 'fixture-refresh-' + id,
        });
      }
      const work = options.headers.Authorization === 'Bearer fixture-access-1';
      if (url.pathname.endsWith('/calendarList'))
        return Response.json({
          items: work
            ? [
                { id: 'morgan@example.test', summary: 'Work', primary: true },
                { id: 'fixture-private-calendar-id', summary: 'Client meetings' },
                { id: 'team', summary: 'Team events' },
                { id: 'holidays', summary: 'Holidays' },
              ]
            : [{ id: 'morgan.personal@example.test', summary: 'Personal', primary: true }],
        });
      if (url.pathname.endsWith('/calendars'))
        return Response.json({
          value: [
            {
              id: 'office',
              name: 'Office',
              isDefaultCalendar: true,
              owner: { address: 'morgan@studio.example.test' },
            },
            { id: 'partner', name: 'Partner meetings' },
          ],
        });
      if (url.pathname.endsWith('/events'))
        return Response.json({
          items: url.pathname.includes('/fixture-private-calendar-id/') ? [event] : [],
        });
      if (url.pathname.endsWith('/calendarView')) return Response.json({ value: [] });
      throw Error('Unexpected provider request');
    };
  }, expectFixtures);
  await go('New project');
  await page.getByLabel('Project name').fill('Client work');
  await go('Create project');
  await go('Settings');
  await go('Integrations');
  await go('Connect Google Calendar');
  await go('Advanced');
  await page.getByLabel('Application client ID').fill('google-app');
  await page.getByLabel('Desktop client secret (if issued)').fill('fixture-client-secret');
  await go('Continue in browser');
  const pick = (name) => page.getByLabel('Default project for ' + name + ' (optional)', { exact: true });
  await pick('Work').waitFor();
  assert.equal(await pick('Work').inputValue(), '');
  assert.equal(await pick('Client meetings').isDisabled(), true);
  await page.getByRole('checkbox', { name: 'Client meetings' }).check();
  await pick('Client meetings').selectOption({ label: 'Client work' });
  const save = async () => {
    await go('Save calendars');
    await page.getByRole('dialog').waitFor({ state: 'hidden' });
  };
  await save();
  await go('Add account for Google Calendar');
  await go('Advanced');
  await page.getByLabel('Application registration').waitFor();
  if (configured.includes('google')) {
    await go('Advanced');
    await go('Sign in with Google');
  } else await go('Continue in browser');
  await pick('Personal').waitFor();
  await save();
  await go('Connect Outlook');
  if (configured.includes('outlook')) {
    const signIn = page.getByRole('button', { name: 'Sign in with Microsoft' });
    await signIn.waitFor();
    assert.ok(await signIn.evaluate((el) => document.activeElement === el));
    await page.keyboard.press('Enter');
  } else {
    await go('Advanced');
    await page.getByLabel('Application client ID').fill('outlook-app');
    await go('Continue in browser');
  }
  await pick('Office').waitFor();
  if (expectFixtures)
    console.log(
      'Built-in Google and Microsoft sign-in and advanced registration passed on',
      process.platform,
    );
  await save();
  const row = (label) => page.getByRole('group', { name: label, exact: true });
  const manage = async (label) => row(label).getByRole('button', { name: 'Manage calendars' }).click();
  await page.evaluate(axe.source);
  for (const [width, theme] of [
    [680, 'light'],
    [680, 'dark'],
    [1056, 'light'],
    [1056, 'dark'],
  ]) {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await page.setViewportSize({ width, height: 850 });
    for (const screen of ['accounts', 'calendars']) {
      if (screen === 'calendars') {
        await manage('morgan@example.test');
        assert.equal(await pick('Work').inputValue(), '');
        assert.equal(await pick('Client meetings').inputValue(), '2');
      }
      const result = await page.evaluate(async () => {
        const issues = (
          await window.axe.run(document, {
            runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
          })
        ).violations;
        return {
          issues: issues.map((v) => [v.id, v.nodes.map((n) => n.target)]),
          overflow: [
            ...document.querySelectorAll(
              '.main,.calendar-provider,.calendar-picker,.calendar-options,dialog',
            ),
          ]
            .filter((el) => el.scrollWidth > el.clientWidth + 1)
            .map((el) => el.className),
        };
      });
      assert.deepEqual(result, { issues: [], overflow: [] });
      if (samples)
        await page.screenshot({
          scale: 'css',
          path: join(samples, 'multi-' + screen + '-' + width + '-' + theme + '.png'),
        });
      if (screen === 'calendars') await page.keyboard.press('Escape');
    }
  }
  await go('Review meetings (1)');
  await page.getByRole('heading', { name: 'Homepage design review' }).waitFor();
  assert.equal(await page.getByRole('combobox', { name: 'Project', exact: true }).inputValue(), '2');
  if (samples) await page.screenshot({ scale: 'css', path: join(samples, 'multi-preview.png') });
  await page.getByRole('combobox', { name: 'Project', exact: true }).selectOption({ label: 'Studio' });
  assert.equal((await getState(page)).entries.length, 2);
  await go('Settings');
  await go('Integrations');
  await manage('morgan@example.test');
  await pick('Client meetings').selectOption('');
  await save();
  await go('Review meetings (1)');
  await page.getByRole('heading', { name: 'Homepage design review' }).waitFor();
  assert.equal(await page.getByRole('combobox', { name: 'Project', exact: true }).inputValue(), '0');
  await go('Settings');
  await go('Integrations');
  await manage('morgan.personal@example.test');
  await go('Disconnect');
  await go('Cancel');
  await manage('morgan.personal@example.test');
  await go('Disconnect');
  await go('Disconnect account');
  await row('morgan.personal@example.test').waitFor({ state: 'detached' });
  await row('morgan@example.test').waitFor();
  await row('morgan@studio.example.test').waitFor();
  await page.getByText('Review meetings (1)').waitFor();
}

async function checkRestoredMeetings(page) {
  // Model a backup from a second tracker. The meeting is already logged
  // there, and the same project number refers to different work.
  const result = await page.evaluate(async () => {
    const api = window.clockstitch;
    const act = async (action) => {
      const reply = await api.dispatch((await api.get()).revision, action);
      if (reply.error) throw Error(reply.error);
    };
    const { pending, accounts } = (await api.calendar({ op: 'status' })).status;
    const { key, start, end } = pending[0];
    await act({
      kind: 'save',
      meeting: key,
      projectId: 1,
      start,
      end,
      note: 'Attended',
    });
    const saved = await api.backup({ kind: 'create' });
    const file = saved.status.items.find((item) => item.kind === 'manual').file;
    await act({ kind: 'delete', id: (await api.get()).entries.find((e) => e.meeting === key).id });
    await act({ kind: 'update', id: 2, name: 'Other client', pinned: false, color: 1, icon: 1 });
    const account = accounts[0];
    const selected = await api.calendar({
      op: 'select',
      accountId: account.id,
      calendars: account.calendars.map(({ id, enabled, primary }) => ({
        id,
        enabled,
        projectId: enabled ? (primary ? 1 : 2) : undefined,
      })),
    });
    if (selected.error || selected.status.pending[0]?.projectId !== 2) throw Error('Missing project default');
    const { preview } = await api.backup({ kind: 'preview', file });
    const restored = await api.backup({ kind: 'restore', token: preview.token, resume: false });
    if (!restored.restored) throw Error(restored.error);
    const status = (await api.calendar({ op: 'status' })).status;
    return {
      count: await api.meetingCount(),
      pending: status.pending.length,
      defaults: status.accounts[0].calendars.filter((c) => c.enabled).map((c) => c.projectId),
    };
  });
  assert.deepEqual(result, { count: 0, pending: 0, defaults: [1, undefined] });
  await page.getByText('Review meetings (0)').waitFor();
}

async function checkFiles(home) {
  const files = (await readdir(home)).filter((file) =>
    /^calendar\.sqlite(?:-journal|-wal|-shm)?$/.test(file),
  );
  assert.ok(files.includes('calendar.sqlite'));
  for (const file of files) {
    const bytes = await readFile(join(home, file));
    for (const value of [
      'fixture-refresh-',
      'fixture-access-',
      'fixture-client-secret',
      'google-app',
      'outlook-app',
      'morgan@example.test',
      'morgan@studio.example.test',
      'fixture-private-calendar-id',
      'Client meetings',
      'Homepage design review',
      'Client planning',
      'Weekly check-in',
      'Product demo',
    ])
      assert.ok(!bytes.includes(value), 'Unprotected calendar data in ' + file);
  }
}
