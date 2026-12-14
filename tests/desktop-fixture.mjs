import { _electron as electron } from 'playwright';
import { mkdtemp, rm } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';

export const tempHome = () => mkdtemp(join(tmpdir(), 'tandem-test-'));
export async function desktopWindows(app) {
  await app.firstWindow({ timeout: 18000 });
  // Electron's load event and Playwright's document state can arrive in
  // different orders. Wait for both actual navigations in Playwright.
  if (app.windows().length < 2) await app.waitForEvent('window', { timeout: 12000 });
  const pages = app.windows();
  await Promise.all(pages.map((page) => page.waitForURL(/#(main|tray)$/, { timeout: 12000 })));
  const get = (hash) => pages.find((w) => w.url().endsWith('#' + hash));
  const main = get('main'),
    tray = get('tray');
  assert.ok(main && tray, pages.map((p) => p.url()).join(','));
  return { main, tray };
}
export async function openDesktop(home, exe = process.argv[2], { useProfile = false } = {}) {
  const env = { ...process.env, TANDEM_DATA_DIR: home, TANDEM_NO_UPDATE_CHECK: '1' };
  if (useProfile) delete env.TANDEM_DATA_DIR;
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({
    env,
    executablePath: exe ? resolve(exe) : undefined,
    args: exe ? [] : ['.'],
    timeout: 20000,
  });
  try {
    const { main, tray } = await desktopWindows(app);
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
