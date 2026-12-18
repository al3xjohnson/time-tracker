// Optional same-machine comparison. Exercise the actual preload, database
// and DOM, excluding Playwright polling and display refresh from the samples.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { statSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { tempHome, openDesktop, desktopWindows, captureFailure, clean } from './desktop-fixture.mjs';

const require = createRequire(import.meta.url);
const { Tracker } = require('../src/store.ts');
const { dayStart, addDays } = require('../src/model.ts');
const home = await tempHome();
const projects = Number(process.env.CLOCKSTITCH_BENCH_PROJECTS || 160);
const perDay = new Map([
  [10, 50],
  [160, 180],
  [1000, 450],
]).get(projects);
function seed() {
  assert.ok(perDay, 'Choose 10, 160 or 1000 projects');
  const path = join(home, 'clockstitch.sqlite');
  new Tracker(path).close();
  const db = new DatabaseSync(path);
  try {
    db.exec('BEGIN');
    const project = db.prepare('INSERT INTO projects(name,color,icon,pinned) VALUES(?,?,?,?)');
    for (let i = 1; i <= projects; i++) project.run('Project ' + i, i % 7, i % 8, +(i <= 3));
    const row = db.prepare('INSERT INTO sessions(projectId,start,end,note) VALUES(?,?,?,?)');
    const today = dayStart(Date.now());
    const step = Math.floor((12 * 3600000) / perDay);
    for (let i = 99999; i >= 0; i--) {
      const start = addDays(today, -1 - Math.floor(i / perDay)) + 6 * 3600000 + (i % perDay) * step;
      row.run(1 + (i % projects), start, start + Math.floor(step * 0.8), 'Entry ' + i);
    }
    db.exec('COMMIT');
  } finally {
    db.close();
  }
}

async function exercise(mini) {
  const samples = {};
  const find = (selector) => document.querySelector(selector);
  const named = (text) =>
    Array.from(document.querySelectorAll('button')).find((button) => button.textContent.trim() === text);
  const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
  async function click(label, button, done) {
    await frame();
    await new Promise((resolve, reject) => {
      const observer = new MutationObserver(() => {
        if (!done()) return;
        observer.disconnect();
        clearTimeout(timeout);
        (samples[label] ??= []).push(performance.now() - start);
        resolve();
      });
      const timeout = setTimeout(() => {
        observer.disconnect();
        reject(Error('Did not complete ' + label));
      }, 5000);
      observer.observe(find('#root'), {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true,
      });
      const start = performance.now();
      button.click();
    });
  }
  const selector = mini ? '.fastrow .action' : '.timerow .action';
  for (let i = 0; i < 24; i++) {
    const next = (i % 2 ? 'Start' : 'Stop') + ' Project 1';
    await click(
      mini ? 'Mini timer' : 'Timer',
      find(selector),
      () => find(selector)?.getAttribute('aria-label') === next,
    );
  }
  if (mini) return samples;
  for (let iteration = 0; iteration < 7; iteration++) {
    await click('Time entries', named('Time entries'), () => find('.entry .range'));
    await click(
      'Previous day',
      find('[title="Previous day"]'),
      () => named('Today') && find('.entry .range'),
    );
    await click('Edit', find('.entry .iconbutton'), () => find('dialog[open] textarea'));
    const value = 'Change ' + iteration;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(
      find('dialog textarea'),
      value,
    );
    find('dialog textarea').dispatchEvent(new Event('input', { bubbles: true }));
    await click(
      'Save',
      find('dialog button[type=submit]'),
      () => !find('dialog') && find('.entry small')?.textContent === value,
    );
    await click('Timeline', named('Timeline'), () => find('.gantt .lane'));
    await click('Reports', named('Reports'), () => find('.reporthead'));
    await click('Week', named('Week'), () => find('.weekrange'));
    for (const direction of ['Previous', 'Previous', 'Previous', 'Next']) {
      const previous = find('.weekrange').textContent;
      await click(
        direction + ' week',
        find('[title="' + direction + ' week"]'),
        () =>
          find('.weekrange').textContent !== previous &&
          find('.reporthead') &&
          !find('.history-status').textContent,
      );
    }
    await click('Day', named('Day'), () => find('input[type=date]') && find('.reporthead'));
    await click('Projects', named('Projects'), () => find('.groupname.project-columns'));
    await click('Archive confirmation', find('[title="Archive Project 1"]'), () => find('dialog[open]'));
    await click(
      'Cancel archive',
      [...document.querySelectorAll('dialog[open] button')].find((b) => b.textContent === 'Cancel'),
      () => !find('dialog[open]'),
    );
    await click('Settings', named('Settings'), () => find('.appearance'));
    await click('Timers', named('Timers'), () => find(selector));
  }
  return samples;
}

let app;
try {
  seed();
  const desktop = await openDesktop(home);
  app = desktop.app;
  const samples = await desktop.main.evaluate(exercise, false);
  const { tray } = await desktopWindows(app);
  await desktop.main.evaluate(() => window.clockstitch.show('tray'));
  await tray.locator('.fastrow .action').first().waitFor();
  Object.assign(samples, await tray.evaluate(exercise, true));
  const metrics = {};
  for (const [name, values] of Object.entries(samples)) {
    values.sort((a, b) => a - b);
    metrics[name] = {
      samples: values.length,
      medianMs: +values[Math.ceil(values.length / 2) - 1].toFixed(2),
    };
  }
  console.log(JSON.stringify({ projects, perDay, rendererBytes: statSync('build/ui.js').size, metrics }));
} catch (error) {
  await captureFailure('benchmark-desktop', app, error);
  throw error;
} finally {
  await clean(home, app);
}
