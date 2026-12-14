import assert from 'node:assert/strict';
import { join } from 'node:path';
import { writeFile, mkdir } from 'node:fs/promises';
import axe from 'axe-core';
import { openDesktop, clean, click, tempHome, getState } from './desktop-fixture.mjs';

const dir = await tempHome();
const samples = process.env.CLOCKSTITCH_CALENDAR_SHOTS;
let app;
try {
  const desktop = await openDesktop(dir);
  app = desktop.app;
  const page = desktop.main;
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
  for (const provider of ['Google Calendar', 'Outlook']) {
    await go('Connect ' + provider);
    await page.getByLabel('Application client ID').waitFor();
    await page.keyboard.press('Escape');
  }
  await go('Reminders');
  await page.getByLabel('End-of-day review').uncheck();
  await go('Save reminders');
  for (let i = 0; i < 2; i++) {
    await go('Import .ics');
    await go('Choose file');
    await page.getByText('4 timed meetings processed.', { exact: false }).waitFor();
  }
  await page.getByText('Bill for this meeting?').waitFor();
  assert.equal((await getState(page)).entries.length, 0);
  await go('Review');
  await page.locator('.meeting-form h2').filter({ hasText: 'Client planning' }).waitFor();
  await go('Time entries');
  await page.getByRole('button', { name: 'Time entries', description: 'Review 4 meetings' }).waitFor();
  await page.getByText('4 meetings ready for time entry').waitFor();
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
  assert.equal(entries[0].billing, 'billable');
  assert.equal(entries[0].note, 'Planning and next steps');
  assert.equal(entries[0].end - entries[0].start, 25 * 60000);
  assert.equal(entries[1].billing, 'non-billable');
  await app.close();
  app = undefined;
  const again = await openDesktop(dir);
  app = again.app;
  await click(again.main, 'Time entries');
  await click(again.main, 'Review meetings');
  await again.main.getByText('1 to review · 0 upcoming').waitFor();
  await click(again.main, 'Skip meeting');
  await again.main.getByText('All caught up').waitFor();
  console.log(
    'Calendar import, prompts, keyboard review, billing, deferral, restart and accessible layouts passed.',
  );
} finally {
  await clean(dir, app);
}
