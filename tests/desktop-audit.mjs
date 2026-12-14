// Real main process and renderer in a disposable app copy. Only the signing
// key, OS side effects and download transport are replaced. No runtime bypass.
import { _electron as electron } from 'playwright';
import axe from 'axe-core';
import { join } from 'node:path';
import { cp, readFile, writeFile } from 'node:fs/promises';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import assert from 'node:assert/strict';
import { tempHome, clean, click, getState } from './desktop-fixture.mjs';

const home = await tempHome();
let app;
try {
  const dir = join(home, 'app');
  await cp('build', dir, { recursive: true });
  const keyFile = JSON.parse(await readFile('src/update-key.json', 'utf8'));
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const pem = publicKey.export({ format: 'pem', type: 'spki' }).toString();
  const main = join(dir, 'main.cjs');
  const source = await readFile(main, 'utf8');
  assert.ok(source.includes(keyFile.publicKeys[0]));
  await writeFile(main, source.replace(keyFile.publicKeys[0], pem));
  const bytes = 'Local inert test installer';
  const hash = createHash('sha256').update(bytes).digest('hex');
  const payload = JSON.stringify({ version: '99.9.9', mac: hash, windows: hash });
  const signed = (s) => sign(null, Buffer.from(s), privateKey).toString('base64');
  const issued = Date.now(),
    expires = issued + 86400000;
  const manifest = JSON.stringify({
    payload,
    signature: signed(payload),
    issued,
    expires,
    proof: signed(JSON.stringify([payload, issued, expires])),
  });
  const env = {
    ...process.env,
    CLOCKSTITCH_DATA_DIR: join(home, 'profile'),
    CLOCKSTITCH_NO_UPDATE_CHECK: '1',
  };
  delete env.ELECTRON_RUN_AS_NODE;
  app = await electron.launch({ env, args: [dir] });
  const p = await app.firstWindow();
  p.setDefaultTimeout(5500);
  await p.locator('.td').waitFor();
  assert.equal(app.windows().length, 1);
  assert.equal(p.url(), 'app://clockstitch/index.html#main');
  await app.evaluate(
    ({ Notification, dialog, shell, clipboard, app }, { manifest, bytes }) => {
      globalThis.calls = [];
      Notification.isSupported = () => false;
      globalThis.fetch = async (url) => {
        globalThis.calls.push(String(url));
        return new Response(url.endsWith('.json') ? manifest : bytes);
      };
      clipboard.writeText = (text) => globalThis.calls.push('copied ' + text.length);
      shell.openPath = async (path) => {
        globalThis.calls.push('opened ' + path.split(/[\\/]/).pop());
        if (path === process.env.CLOCKSTITCH_DATA_DIR) {
          return globalThis.calls.filter((c) => c === 'opened profile').length === 1 ? 'Test refusal' : '';
        }
        return path.endsWith('Backups') ? '' : 'Test stopped before opening.';
      };
      dialog.showMessageBox = async (_, options) => {
        globalThis.calls.push(options.message);
        return { response: 0 };
      };
      app.setPath('temp', app.getPath('userData'));
    },
    { manifest, bytes },
  );
  const calls = () => app.evaluate(() => globalThis.calls);
  const violations = [];
  const audit = async (name, page = p) => {
    if (!(await page.evaluate(() => !!window.axe))) await page.evaluate(axe.source);
    const issues = await page.evaluate(async () => {
      const result = await window.axe.run(document, {
        runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] },
      });
      return result.violations.map((v) => [
        v.id,
        v.nodes.slice(0, 4).map((n) => [n.target, n.failureSummary]),
      ]);
    });
    if (issues.length) {
      console.log(name, JSON.stringify(issues));
      violations.push(name);
    }
  };
  const go = (name) => click(p, name);
  await audit('Welcome');
  await go('Create your first project');
  await p.getByLabel('Project name').fill('Studio');
  await p.locator('summary').click();
  for (const swatch of await p.locator('input[name=color]').all()) await swatch.click();
  for (const icon of await p.locator('.iconpicker button').all()) await icon.click();
  await audit('New project');
  await go('Create project');
  await go('Start Studio');
  await p.getByTitle('Edit Studio time entry').click();
  await p.getByLabel('Note (optional)').fill('Keep this draft');
  await p.keyboard.press('1');
  await p.evaluate(() => window.clockstitch.show('settings'));
  assert.equal(await p.getByLabel('Note (optional)').inputValue(), 'Keep this draft1');
  assert.equal((await getState(p)).entries[0].end, null);
  await p.evaluate(async () =>
    window.clockstitch.dispatch((await window.clockstitch.get()).revision, { kind: 'stop', id: 1 }),
  );
  await go('Save note');
  await p.getByRole('dialog').waitFor({ state: 'detached' });
  assert.equal((await getState(p)).entries[0].note, 'Keep this draft1');
  await go('Start Studio');
  await audit('Timers');
  await go('Add time');
  await p.getByLabel('Hours', { exact: true }).fill('1.5');
  await go('Set start time');
  await go('Auto start time');
  await audit('Add time');
  await go('Close');
  const showMini = async () => {
    await p.evaluate(() => window.clockstitch.show('tray'));
    if (app.windows().length < 2) await app.waitForEvent('window', { timeout: 5000 });
    const mini = app.windows().find((w) => w !== p);
    await mini.waitForFunction(() => !document.hidden && document.querySelector('.quickrows'), undefined, {
      timeout: 5000,
    });
    return mini;
  };
  const mini = await showMini();
  await audit('Mini timer', mini);
  await mini.getByTitle('Edit Studio', { exact: true }).click();
  await p.getByRole('dialog', { name: 'Edit project' }).waitFor();
  await go('Save');
  await click(await showMini(), 'New project');
  await go('Cancel');
  await click(await showMini(), 'Stop Studio');
  await mini.getByRole('button', { name: 'Start Studio' }).waitFor();
  await click(mini, 'Open Clockstitch');
  await go('View report');
  await audit('Reports');
  await go('Week');
  await p.getByTitle('Choose week').click();
  await p.getByTitle('Previous month').click();
  await p.getByTitle('Next month').click();
  await audit('Week picker');
  await p.keyboard.press('Escape');
  await click(await showMini(), 'Projects');
  await p.getByTitle('Pin Studio').click();
  await p.getByTitle('Unpin Studio').click();
  await p.getByTitle('Edit Studio', { exact: true }).last().click();
  await go('Cancel');
  await go('Archived');
  await go('Active');
  await audit('Projects');
  await go('Time entries');
  await audit('Time entries');
  await go('Timeline');
  const pair = p.getByRole('button', { name: 'Studio · 2 time entries' });
  await pair.click();
  await p
    .getByRole('dialog', { name: 'Choose a time entry' })
    .getByText(/Keep this draft1/)
    .click();
  assert.equal(await p.getByLabel('Note (optional)').inputValue(), 'Keep this draft1');
  await go('Cancel');
  await audit('Timeline');
  await p.getByTitle('Previous day').click();
  await p.getByTitle('Add time for Studio').click();
  await go('Cancel');
  await p.getByTitle('Next day').click();
  await p.getByTitle('Previous day').click();
  await go('View time entries');
  await go('Today');
  await click(await showMini(), 'Reports');
  await p.locator('.reporthead').waitFor();
  await click(await showMini(), 'Settings');
  await p.getByRole('switch', { name: 'Number shortcuts' }).click();
  await p.getByRole('switch', { name: 'Show seconds' }).click();
  await p.locator('summary').click();
  await audit('Settings');
  assert.ok(!(await p.locator('main').innerText()).includes(env.CLOCKSTITCH_DATA_DIR));
  await go('Open data folder');
  const refused = p.getByText(/Could not open the data folder/);
  await refused.waitFor();
  await go('Open data folder');
  await refused.waitFor({ state: 'detached' });
  assert.equal((await calls()).filter((c) => c === 'opened profile').length, 2);
  await go('Timers');
  await p.keyboard.press('1');
  assert.equal((await getState(p)).settings.shortcuts, false);
  assert.ok((await getState(p)).entries.every((e) => e.end !== null));
  await go('Settings');
  await go('Integrations');
  await audit('Integrations');
  for (const name of ['Copy Grok instructions', 'Copy test command', 'Copy MCP config']) await go(name);
  for (const summary of await p.locator('summary').all()) await summary.click();
  await go('Back to settings');
  await go('Manage backups');
  await go('Open folder');
  await audit('Backups');
  await go('Back to Settings');
  assert.equal((await calls()).filter((c) => c.startsWith('copied ')).length, 3);
  assert.ok((await calls()).includes('opened Backups'));
  await go('Check for updates');
  await p.locator('.update-badge').waitFor();
  await go('Install update');
  assert.ok((await calls()).includes('Install Clockstitch 99.9.9?'));
  assert.equal((await calls()).filter((c) => c.startsWith('https')).length, 1);
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBox = async () => ({ response: 1 });
  });
  await go('Install update');
  await p.getByText(/could not be verified or opened/).waitFor();
  assert.ok(
    (await calls()).includes(
      process.platform === 'win32' ? 'opened Clockstitch-Setup.exe' : 'opened Clockstitch.dmg',
    ),
  );
  const win = await app.browserWindow(p);
  await win.evaluate((w) => w.loadURL('about:blank'));
  await assert.rejects(
    p.evaluate(() => window.clockstitch.get()),
    /Invalid sender/,
  );
  await win.dispose();
  assert.deepEqual(violations, []);
  console.log(
    'Navigation, controls, focus, stopped draft, signed update, rejected IPC sender and axe checks passed.',
  );
} finally {
  await clean(home, app);
}
