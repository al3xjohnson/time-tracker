// A fresh profile should never need a global setting just to track time.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { readFile, mkdir } from 'node:fs/promises';
import { parse } from 'csv-parse/sync';
import axe from 'axe-core';
import {
  actionTimeout,
  captureFailure,
  clean,
  click,
  getState,
  openDesktop,
  saveWindowCoverage,
  tempHome,
} from './desktop-fixture.mjs';

const home = await tempHome();
let app;
try {
  const desktop = await openDesktop(home);
  app = desktop.app;
  const p = desktop.main;
  p.setDefaultTimeout(actionTimeout);
  const errors = [];
  p.on('pageerror', (error) => errors.push(error.message));
  const go = (name) => click(p, name);
  const button = (name) => p.getByRole('button', { name, exact: true });
  const main = p.locator('main');
  const dialog = p.getByRole('dialog');
  const close = () => dialog.waitFor({ state: 'detached' });
  const capture = '.cache/tracking-only';
  await mkdir(capture, { recursive: true });
  const checkTime = async (name, audit = false) => {
    await p.mouse.move(1, 1);
    const content = await main.evaluate(async (el) => {
      await document.fonts.ready;
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const nodes = [...el.querySelectorAll('button,summary,span,div,small,.billing-line')];
      const overflow = nodes
        .filter(
          (node) =>
            node.clientWidth > 0 &&
            !(node.matches('.amount-cell small') && getComputedStyle(node).clipPath === 'inset(50%)') &&
            node.scrollWidth > node.clientWidth + 2 &&
            !node.matches(
              '.cut,.trend,.trend-plot,.trend-point,.trend-plot button,.pace-plot,.pace-level,.pace-limit,.pace-dates',
            ),
        )
        .map((node) => [
          node.tagName,
          node.className,
          node.parentElement.className,
          node.clientWidth,
          node.scrollWidth,
        ]);
      return {
        overflow,
        text: [
          el.innerText,
          ...nodes.flatMap((n) => [
            n.title,
            n.getAttribute('aria-label'),
            n.getAttribute('aria-description'),
          ]),
        ].join(' '),
      };
    });
    assert.doesNotMatch(
      content.text,
      /billable|billing|charges|eligible|rounding|earnings|estimated|amounts|hourly rate|USD|\$|compare hours/i,
      name,
    );
    assert.deepEqual(content.overflow, [], name);
    if (audit) {
      if (!(await p.evaluate(() => !!window.axe))) await p.evaluate(axe.source);
      const violations = await p.evaluate(async () =>
        (
          await window.axe.run(document, {
            runOnly: {
              type: 'tag',
              values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'],
            },
          })
        ).violations.map((v) => [v.id, v.nodes[0].target]),
      );
      assert.deepEqual(violations, [], name);
    }
    await p.screenshot({ path: join(capture, name + '.png'), scale: 'css', animations: 'disabled' });
  };
  const create = async (name, color) => {
    const reply = await p.evaluate(
      async ({ name, color }) => {
        const api = window.clockstitch;
        const result = await api.dispatch((await api.get()).revision, {
          kind: 'create',
          name,
          color,
          icon: 1,
          pinned: false,
          start: false,
        });
        if (result.error) throw Error(result.error);
        return (await api.get()).revision;
      },
      { name, color },
    );
    await p.locator('[data-revision="' + reply + '"]').waitFor();
  };
  await create('Studio', 2);
  await create('Research', 1);
  const start = new Date();
  start.setDate(12);
  start.setMonth(start.getMonth() - 1);
  start.setHours(9, 0, 0, 0);
  const base = start.getTime();
  const day = [start.getFullYear(), String(start.getMonth() + 1).padStart(2, '0'), '12'].join('-');
  const revision = await p.evaluate(async (base) => {
    const api = window.clockstitch;
    for (const [projectId, minutes, length] of [
      [1, 0, 90],
      [2, 60, 20],
      [1, 120, 15],
    ]) {
      const start = base + minutes * 60000;
      const result = await api.dispatch((await api.get()).revision, {
        kind: 'save',
        projectId,
        start,
        end: start + length * 60000,
        note: 'Private planning',
      });
      if (result.error) throw Error(result.error);
    }
    return (await api.get()).revision;
  }, base);
  await p.locator('[data-revision="' + revision + '"]').waitFor();
  await p.setViewportSize({ width: 1056, height: 754 });
  await go('Projects');
  await checkTime('projects', true);
  await go('Reports');
  await go('Day');
  await p.getByLabel('Choose day', { exact: true }).fill(day);
  await p.locator('.reporthead').filter({ hasText: '02:05:00' }).waitFor();
  await checkTime('daily');
  await go('Week');
  await p.locator('.week-chart').waitFor();
  await go('Lines');
  await checkTime('weekly');
  await go('Month');
  const calculated = (period = 'Month') =>
    p
      .locator('.billing-totals')
      .filter({ hasText: period === 'Month' ? '2h 05m' : '02:05:00' })
      .waitFor();
  const previousMonth = async () => {
    await go('Month');
    await p.getByLabel('Choose month', { exact: true }).fill(day.slice(0, 7));
    await calculated();
  };
  await calculated();
  await checkTime('monthly', true);
  assert.equal(await button('Budget pace').count(), 0);
  await go('Bars');
  await go('Project mix');
  await checkTime('mix');
  await go('6-month trend');
  await go('Projects');
  await p.getByTitle('Edit budget for Studio').press('Enter');
  await dialog.getByLabel('Effective from').fill(day);
  await dialog.getByLabel('Hour budget').check();
  assert.equal(await dialog.getByLabel('Count toward limit').count(), 0);
  await dialog.getByLabel('Budget hours').fill('1');
  await dialog.getByLabel('Budget period').selectOption('month');
  await dialog.getByLabel('When over budget').selectOption('review');
  await go('Save');
  await close();
  await go('Reports');
  await previousMonth();
  await button('Review overages').waitFor();
  await checkTime('tracked-budget', true);
  await go('Budget pace');
  await p.locator('.pace-caption').filter({ hasText: 'Tracked hours' }).waitFor();
  await checkTime('tracked-pace');
  await go('6-month trend');
  await button('Review overages').press('Enter');
  await button('Mark reviewed').first().waitFor();
  assert.equal(await p.locator('#overages-1').evaluate((row) => document.activeElement === row), true);
  await checkTime('tracked-review');
  await button('Mark reviewed').first().click();
  await button('Reopen review').waitFor();
  for (const [width, height] of [
    [680, 520],
    [404, 610],
    [320, 740],
  ]) {
    await p.setViewportSize({ width, height });
    await checkTime('tracked-review-' + width);
  }
  await p.setViewportSize({ width: 1056, height: 754 });
  await go('Projects');
  await p.getByTitle('Edit budget for Studio').locator('progress').waitFor();
  for (const width of [680, 480, 320]) {
    await p.setViewportSize({ width, height: 720 });
    await checkTime('tracked-projects-' + width);
  }
  await p.setViewportSize({ width: 1056, height: 754 });
  const edit = () => p.getByTitle('Edit Studio', { exact: true }).last().click();
  await edit();
  await go('Billing');
  await dialog.getByLabel('Effective from').fill(day);
  await dialog.getByLabel('Billable project').press('Space');
  await dialog.getByLabel('Hourly rate').fill('120');
  await go('Save');
  await close();
  await p.getByTitle('Edit billing for Studio').waitFor();
  await go('Reports');
  await previousMonth();
  await button('Export billing CSV').waitFor();
  assert.match(await main.innerText(), /210\.00 USD/);
  await go('Projects');
  await edit();
  await go('Archive');
  await close();
  await checkTime('after-archive');
  await go('Archived');
  await checkTime('archived-projects');
  await go('Restore');
  await p.getByTitle('Edit billing for Studio').waitFor();
  await edit();
  await go('Billing');
  await dialog.getByLabel('Billable project').uncheck();
  await go('Save');
  await close();
  await checkTime('after-disable');
  assert.equal((await getState(p)).billing.policies.find((r) => r.effective === day).terms.rate, 120);
  await go('Settings');
  assert.equal(await button('Billing').count(), 0);
  await button('Export CSV').waitFor();
  await go('Time entries');
  await p.getByLabel('Choose day', { exact: true }).fill(day);
  await p.getByTitle('Edit Studio time entry').first().waitFor();
  await checkTime('time-entries');
  await p.getByTitle('Edit Studio time entry').first().click();
  assert.equal(await dialog.locator('.entry-billing').count(), 0);
  await go('Cancel');
  await close();
  await go('Timeline');
  await checkTime('timeline');
  await go('Reports');
  await go('Day');
  await p.getByLabel('Choose day', { exact: true }).fill(day);
  for (const period of ['Day', 'Week', 'Month']) {
    await go(period);
    await calculated(period);
    const file = join(home, 'time-' + period + '.csv');
    await app.evaluate(({ dialog }, file) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
    }, file);
    await p.locator('#overages-1').click();
    if (period !== 'Day') await p.locator('.day-totals summary').first().click();
    await checkTime('time-only-' + period);
    await go('Export time CSV');
    await p.getByText('Time CSV saved', { exact: true }).waitFor();
    const csv = await readFile(file, 'utf8');
    assert.doesNotMatch(csv, /Private planning|amount|USD|billable|rate|currency|override|eligible/i);
    const rows = parse(csv, { bom: true, columns: true });
    assert.deepEqual(Object.keys(rows[0]), ['Project', 'Local date', 'Tracked hours']);
    assert.deepEqual(
      rows.map((r) => [r.Project, r['Local date'], Math.round(Number(r['Tracked hours']) * 60)]),
      [
        ['Studio', day, 105],
        ['Research', day, 20],
      ],
    );
  }
  assert.deepEqual(errors, []);
  await saveWindowCoverage(app);
  console.log(
    'Automatic time-only views, tracked budgets and review, first and last billable projects, unpriced exports and accessibility passed.',
  );
} catch (error) {
  await captureFailure('tracking-only', app, error);
  throw error;
} finally {
  await clean(home, app);
}
