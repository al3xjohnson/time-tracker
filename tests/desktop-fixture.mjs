import { _electron as electron } from 'playwright';
import { mkdtemp, rm } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';

export const tempHome = () => mkdtemp(join(tmpdir(), 'clockstitch-test-'));
export async function desktopWindows(app) {
  const first = await app.firstWindow({ timeout: 18000 });
  await first.waitForURL(/#main$/);
  const lazy = app.windows().length === 1;
  if (lazy) await first.evaluate(() => (window.clockstitch ?? window.tandem).show('tray'));
  // Electron's load event and Playwright's document state can arrive in
  // different orders. Wait for both actual navigations in Playwright.
  if (app.windows().length < 2) await app.waitForEvent('window', { timeout: 12000 });
  const pages = app.windows();
  await Promise.all(pages.map((page) => page.waitForURL(/#(main|tray)$/, { timeout: 12000 })));
  const get = (hash) => pages.find((w) => w.url().endsWith('#' + hash));
  const main = get('main'),
    tray = get('tray');
  assert.ok(main && tray, pages.map((p) => p.url()).join(','));
  if (lazy) await tray.evaluate(() => (window.clockstitch ?? window.tandem).hide());
  return { main, tray };
}
export async function openDesktop(home, exe = process.argv[2], { useProfile = false, previousProfile } = {}) {
  const env = { ...process.env, CLOCKSTITCH_DATA_DIR: home, CLOCKSTITCH_NO_UPDATE_CHECK: '1' };
  if (useProfile) {
    delete env.CLOCKSTITCH_DATA_DIR;
    delete env.TANDEM_DATA_DIR;
  } else env.TANDEM_DATA_DIR = home;
  env.TANDEM_NO_UPDATE_CHECK = '1';
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({
    env,
    executablePath: exe ? resolve(exe) : undefined,
    args: exe ? [] : ['.'],
    timeout: 20000,
  });
  try {
    const main = await app.firstWindow({ timeout: 18000 });
    await main.waitForURL(/#main$/);
    const tray = app.windows().find((p) => p.url().endsWith('#tray'));
    await main.locator('.td').waitFor({ state: 'attached', timeout: 12000 });
    const profile = await main.evaluate(
      async () => (await (window.clockstitch ?? window.tandem).setup()).path,
    );
    if (!previousProfile || profile !== resolve(previousProfile)) assert.equal(profile, resolve(home));
    return { app, main, tray, profile };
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
export const getState = (page) => page.evaluate(() => (window.clockstitch ?? window.tandem).get());
export const click = (page, name) => page.getByRole('button', { name, exact: true }).click({ timeout: 5000 });
