import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { mkdir, copyFile, writeFile } from 'node:fs/promises';
import {
  captureFailure,
  launchElectron,
  backgroundTests,
  tempHome,
  clean,
  click,
} from './desktop-fixture.mjs';
import assert from 'node:assert/strict';
const update = process.argv.includes('--update');
const hosted = process.argv.includes('--macos-15-runner');
if (update && (process.env.CI || hosted)) throw Error('Baseline updates are local only.');
// Choose one reviewed image set before capture. Never fall back on a mismatch.
const platform = hosted ? 'macos-15-runner' : process.platform === 'win32' ? 'windows' : '.';
const baselines = resolve('tests/baselines', platform),
  actual = resolve('.cache/visual');
console.log('Comparing against', baselines);
await mkdir(actual, { recursive: true });
if (update) await mkdir(baselines, { recursive: true });
const now = new Date(2026, 6, 15, 14, 32, 15).getTime();
const home = await tempHome();
const env = { ...process.env, CLOCKSTITCH_DATA_DIR: home, FIXTURE_TIME: String(now) };
delete env.ELECTRON_RUN_AS_NODE;
const failures = [];
let app;
try {
  app = await launchElectron({ args: [resolve('tests/visual-app.cjs')], env });
  const page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  page.on('pageerror', (err) => failures.push(err.message));
  await page.clock.setFixedTime(now);
  async function open(hash, width, height, theme = 'light') {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    // Hosted displays can constrain native windows to a smaller work area.
    // Set the renderer viewport independently of the physical screen.
    await page.setViewportSize({ width, height });
    await page.goto(
      pathToFileURL(resolve('build/index.html')).href + '?width=' + width + '&view=' + hash + '#' + hash,
    );
    await page.locator('.td').waitFor();
    await page.waitForFunction(([w, h]) => innerWidth === w && innerHeight === h, [width, height]);
  }
  async function capture(name) {
    const path = join(actual, name + '.png'),
      reference = join(baselines, name + '.png');
    await page.mouse.move(1, 1);
    if (await page.locator('dialog[open]').count()) {
      // Make keyboard focus deterministic even if another window was active.
      if (!backgroundTests()) await page.bringToFront();
      await page.keyboard.press('Shift+Tab');
      await page.keyboard.press('Tab');
      assert.ok(
        await page
          .locator('dialog[open] [data-initial]')
          .evaluate((el) => el === document.activeElement && el.matches(':focus-visible')),
      );
    }
    await page.evaluate(async () => {
      await document.fonts.ready;
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      if (document.documentElement.scrollWidth > innerWidth) throw Error('Horizontal overflow');
      for (const b of document.querySelectorAll('button.action')) {
        if (b.scrollWidth > b.clientWidth + 1) throw Error('Timer action clipped');
      }
    });
    await page.screenshot({ path, animations: 'disabled', scale: 'css', caret: 'hide' });
    if (update) {
      await copyFile(path, reference);
      return;
    }
    const result = await app.evaluate(
      ({ nativeImage }, { path, reference }) => {
        const a = nativeImage.createFromPath(path),
          b = nativeImage.createFromPath(reference);
        if (a.isEmpty() || b.isEmpty()) throw Error('Missing visual baseline ' + reference);
        const { width, height } = a.getSize();
        if (width !== b.getSize().width || height !== b.getSize().height)
          throw Error('Dimensions changed ' + reference);
        const x = a.toBitmap(),
          y = b.toBitmap(),
          out = Buffer.from(x);
        const delta = (i, j) =>
          Math.max(Math.abs(x[i] - y[j]), Math.abs(x[i + 1] - y[j + 1]), Math.abs(x[i + 2] - y[j + 2]));
        let changed = 0;
        for (let i = 0; i < x.length; i += 4) {
          // Ignore small rasterization differences and one-pixel antialiased edges.
          if (delta(i, i) < 36) continue;
          if (
            [i - 4, i + 4, i - width * 4, i + width * 4].some(
              (j) => j >= 0 && j < y.length && delta(i, j) < 26 && delta(j, i) < 26,
            )
          )
            continue;
          changed++;
          out[i] = 160;
          out[i + 1] = 0;
          out[i + 2] = 255;
          out[i + 3] = 255;
        }
        const percent = (100 * changed) / (width * height);
        return {
          changed,
          percent,
          diff:
            percent > 0.2
              ? nativeImage.createFromBitmap(out, { width, height }).toPNG().toString('base64')
              : null,
        };
      },
      { path, reference },
    );
    if (result.diff) await writeFile(join(actual, name + '-diff.png'), Buffer.from(result.diff, 'base64'));
    console.log(name, result.changed, 'changed pixels');
    if (result.percent > 0.2) failures.push(name + ' differs by ' + result.percent.toFixed(3) + '%');
  }
  await open('main', 1024, 710);
  await capture('timers');
  await click(page, 'Start Planning');
  await page.getByRole('dialog').waitFor();
  await capture('overlap');
  await click(page, 'Cancel');
  await click(page, 'Time entries');
  await click(page, 'Timeline');
  await capture('timeline');
  // Sample before paint too. Checking only the settled layout can miss a
  // frame where a narrow timeline still shows all of the wide layout's ticks.
  await page.evaluate(() => {
    const axis = document.querySelector('.axis');
    window.timelineCollisions = [];
    window.checkTimelineLabels = (phase) => {
      const labels = [...document.querySelectorAll('.axis span,.needle span')]
        .map((el) => ({
          text: el.textContent,
          left: el.getBoundingClientRect().left,
          right: el.getBoundingClientRect().right,
        }))
        .sort((a, b) => a.left - b.left);
      if (!labels.length || labels.some((r, i) => i > 0 && labels[i - 1].right > r.left))
        window.timelineCollisions.push({ phase, width: innerWidth, axis: axis.clientWidth, labels });
    };
    window.timelineObserver = new ResizeObserver(() => {
      window.checkTimelineLabels('before paint');
      window.timelineWidth = innerWidth;
    });
    window.timelineObserver.observe(axis);
  });
  for (const width of [404, 680, 900, 1024]) {
    await page.setViewportSize({ width, height: 710 });
    try {
      // The fixed clock can advance two animation frames before the browser
      // delivers the resize. Wait for the observation, even if it found a collision.
      await page.waitForFunction((w) => window.timelineWidth === w, width);
      const collisions = await page.evaluate(async () => {
        await document.fonts.ready;
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        window.checkTimelineLabels('settled');
        return window.timelineCollisions;
      });
      assert.deepEqual(collisions, []);
    } catch (error) {
      await page
        .screenshot({ path: join(actual, `timeline-${width}-failure.png`), scale: 'css' })
        .catch((err) => console.warn('Could not capture timeline', err));
      throw error;
    }
  }
  await page.evaluate(() => window.timelineObserver.disconnect());
  await click(page, 'Reports');
  await capture('reports');
  await click(page, 'Settings');
  await click(page, 'Manage backups');
  await page.locator('.backup-entry').first().waitFor();
  await capture('backups');
  await page.locator('.backup-entry button').first().click();
  await page.getByRole('dialog').waitFor();
  await capture('restore');
  await open('main', 690, 600, 'dark');
  await capture('narrow-dark');
  for (const theme of ['light', 'dark']) {
    for (const width of [1024, 404]) {
      await open('main', width, width === 404 ? 640 : 850, theme);
      await click(page, 'New project');
      await page.getByLabel('Project name').fill('Northwind Labs');
      await page.getByText('Color, icon and pin', { exact: true }).click();
      const picker = page.locator('.iconpicker');
      assert.equal(await picker.locator('button').count(), 24);
      assert.equal(await page.locator('.swatch').count(), 12);
      // Numeric IDs in older profiles must still render the original glyphs and colors.
      const legacy = [
        'layers',
        'trophy',
        'blocks',
        'server',
        'inbox',
        'folder',
        'code-xml',
        'briefcase-business',
      ];
      for (const [index, glyph] of legacy.entries()) {
        assert.equal(
          await picker
            .locator('button')
            .nth(index)
            .locator('.lucide-' + glyph)
            .count(),
          1,
        );
      }
      assert.deepEqual(
        await page
          .locator('.swatch input')
          .evaluateAll(
            (inputs, theme) => inputs.slice(0, 7).map((input) => input.style.getPropertyValue('--' + theme)),
            theme,
          ),
        theme === 'light'
          ? ['#5852d9', '#d65e1c', '#008575', '#2673c2', '#b43e79', '#56841b', '#606c82']
          : ['#afa9ff', '#ff9e68', '#5cdbc3', '#82beff', '#f5a5cd', '#afdd72', '#b2bfd3'],
      );
      await page.getByRole('radio', { name: 'Orchid' }).check();
      await picker.getByRole('button', { name: 'Biomedical research' }).press('Space');
      await page.locator('.project-preview .lucide-microscope').waitFor();
      assert.equal(
        await page.locator('.project-preview .tile').evaluate((el) => getComputedStyle(el).color),
        theme === 'light' ? 'rgb(145, 56, 179)' : 'rgb(220, 145, 255)',
      );
      assert.ok(await page.locator('.project-details').evaluate((el) => el.scrollWidth <= el.clientWidth));
      await page.mouse.move(1, 1);
      await page
        .getByRole('dialog')
        .screenshot({ path: join(actual, 'picker-' + theme + '-' + width + '.png'), animations: 'disabled' });
    }
    await open('tray', 404, 460, theme);
    await page.locator('.fastrow .tile svg').first().waitFor();
    assert.equal(await page.locator('.fastrow .tile svg').count(), 4);
    await page.screenshot({ path: join(actual, 'tray-' + theme + '.png'), animations: 'disabled' });
  }
  await open('tray', 404, 460);
  await capture('mini');
  assert.deepEqual(failures, []);
  await click(page, 'Stop Studio');
  await page.getByRole('button', { name: 'Start Studio', exact: true }).waitFor();
  await click(page, 'Stop Research');
  await page.getByRole('button', { name: 'Start Research', exact: true }).waitFor();
  assert.equal(await page.locator('button.action.stop').count(), 0);
  console.log('Rapid clicks across committed revisions passed with the first reply still pending.');
  console.log(update ? 'Generated eight fixtures for review.' : 'Eight renderer comparisons passed.');
} catch (error) {
  await captureFailure('visual', app, error);
  throw error;
} finally {
  await clean(home, app);
}
