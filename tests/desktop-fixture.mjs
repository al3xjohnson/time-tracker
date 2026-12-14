import { _electron as electron } from 'playwright';
import { mkdtemp, rm } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';

export const tempHome = () => mkdtemp(join(tmpdir(), 'tandem-test-'));
export async function openDesktop(home, exe = process.argv[2], { useProfile = false } = {}) {
  const env = { ...process.env, TANDEM_DATA_DIR: home };
  if (useProfile) delete env.TANDEM_DATA_DIR;
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({
    env,
    executablePath: exe ? resolve(exe) : undefined,
    args: exe ? [] : ['.'],
    timeout: 20000,
  });
  try {
    await app.firstWindow({ timeout: 18000 });
    // Wait for the actual documents. A one-shot did-finish-load subscription
    // can miss a navigation that finished as the inspector connected.
    if (app.windows().length < 2) await app.waitForEvent('window', { timeout: 12000 });
    const pages = app.windows();
    await Promise.all(pages.map((page) => page.waitForURL(/#(main|tray)$/, { timeout: 12000 })));
    const get = (hash) => app.windows().find((w) => w.url().endsWith('#' + hash));
    const main = get('main'),
      tray = get('tray');
    assert.ok(main && tray);
    await main.locator('.td').waitFor({ state: 'attached', timeout: 12000 });
    assert.equal(await main.evaluate(async () => (await window.tandem.setup()).path), resolve(home));
    return { app, main, tray };
  } catch (e) {
    await app.close();
    throw e;
  }
}
export async function clean(home, app) {
  try {
    await app?.close();
  } finally {
    await rm(home, { recursive: true, force: true, maxRetries: 4 });
  }
}
export const getState = (page) => page.evaluate(() => window.tandem.get());
export const click = (page, name) => page.getByRole('button', { name, exact: true }).click({ timeout: 5000 });
