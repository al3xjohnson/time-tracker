import {
  app,
  BrowserWindow,
  Menu,
  Notification,
  Tray,
  screen,
  nativeImage,
  ipcMain,
  dialog,
  clipboard,
  shell,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
} from 'electron';
import { mkdirSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Tracker } from './store';
import { Service } from './service';
import { LocalBridge } from './bridge';
import { BackupClient } from './backup-client';
import { Updates } from './updates';
import { publicKey } from './update-key.json';
import { isDamagedDatabase, recoverDatabase } from './recovery';
import type { Entry, State, StateUpdate, Setup, BackupTask, BackupReply, TransferResult } from './model';

const mac = process.platform === 'darwin';
const dir = resolve(process.env.TANDEM_DATA_DIR || join(app.getPath('appData'), 'Tandem Time Tracker'));
app.setName('Tandem');
if (process.platform !== 'win32') process.umask(0o077);
mkdirSync(dir, { recursive: true, mode: 0o700 });
app.setPath('userData', dir);
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => showMain());
  app
    .whenReady()
    .then(boot)
    .catch((e) => {
      dialog.showErrorBox('Unable to open Tandem', e.message);
      app.quit();
    });
}
let main: BrowserWindow, mini: BrowserWindow, tray: Tray;
let service: Service, bridge: LocalBridge;
let backups: BackupClient;
let backupTimer: ReturnType<typeof setInterval> | undefined;
let quitting = false;
const documentPath = join(__dirname, 'index.html');
const documentUrl = pathToFileURL(documentPath).href;
function setup(): Setup {
  const base = app.isPackaged ? process.resourcesPath : __dirname;
  const path = join(base, mac ? 'tandem' : 'tandem.cmd');
  const helper = mac ? "'" + path.replaceAll("'", "'\\''") + "'" : "& '" + path.replaceAll("'", "''") + "'";
  const mcp = JSON.stringify(
    {
      mcpServers: {
        tandem: {
          command: process.execPath,
          args: [join(base, 'connector.cjs'), 'mcp'],
          env: { ELECTRON_RUN_AS_NODE: '1', TANDEM_DATA_DIR: dir },
        },
      },
    },
    null,
    2,
  );
  const prompt = `Use Tandem on my local ${mac ? 'Mac (shell)' : 'Windows PC (PowerShell)'} with my approval. Run the following command on my computer to see running timers.
${helper} status
Replace status with projects, report today, or report week to read data. For explicit requests, use create "Project name" for one stopped project. Pass its name as one literal argument, never as code. Look up the project ID with projects, then use start ID or stop ID. If I ask to import or export CSV use import or export with no arguments. I will choose the file on this computer and approve each change in Tandem. Do not access files or the database yourself. If local execution is unavailable, tell me.`;
  return { helper: helper + ' status', prompt, mcp, path: dir };
}
async function checkHelper() {
  if (!service.snapshot().settings.connector) throw Error('Local access is disabled.');
  const script = join(app.isPackaged ? process.resourcesPath : __dirname, 'connector.cjs');
  const { stdout } = await promisify(execFile)(process.execPath, [script, 'status'], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', TANDEM_DATA_DIR: dir },
    timeout: 8000,
    windowsHide: true,
  });
  const result = JSON.parse(stdout);
  if (!Array.isArray(result.running)) throw Error('Invalid local response.');
  return result.running.length;
}
function showMain(view?: string) {
  if (!main || main.isDestroyed()) return;
  mini?.hide();
  if (main.isMinimized()) main.restore();
  main.show();
  main.focus();
  if (view) main.webContents.send('page', view);
}
function showMini() {
  if (service.snapshot().pending) {
    showMain();
    return;
  }
  if (mini.isVisible()) {
    mini.hide();
    return;
  }
  const rect = tray.getBounds();
  const point = rect.width
    ? { x: rect.x + Math.round(rect.width / 2), y: rect.y + Math.round(rect.height / 2) }
    : screen.getCursorScreenPoint();
  const area = screen.getDisplayNearestPoint(point).workArea;
  const width = Math.min(area.width - 12, 404);
  const height = Math.min(
    area.height - 12,
    Math.max(285, 216 + 58 * service.snapshot().projects.filter((p) => !p.archived).length),
    700,
  );
  const clamp = (n: number, v: number, range: number, size: number) =>
    Math.round(Math.min(v + range - size - 6, Math.max(v + 6, n)));
  mini.setBounds({
    width,
    height,
    x: clamp(point.x - width / 2, area.x, area.width, width),
    y: clamp(
      point.y < area.y + area.height / 2 ? point.y + 18 : point.y - height - 18,
      area.y,
      area.height,
      height,
    ),
  });
  mini.show();
  mini.focus();
}
function windowFor(compact: boolean) {
  const w = new BrowserWindow({
    title: 'Tandem',
    show: false,
    backgroundColor: '#f6f7fb',
    autoHideMenuBar: true,
    ...(compact
      ? {
          width: 404,
          height: 510,
          frame: false,
          resizable: false,
          skipTaskbar: true,
          alwaysOnTop: true,
          fullscreenable: false,
          minimizable: false,
          maximizable: false,
        }
      : { width: 1056, height: 754, minWidth: 680, minHeight: 520 }),
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      sandbox: true,
      nodeIntegration: false,
      contextIsolation: true,
      webSecurity: true,
      devTools: !app.isPackaged,
    },
  });
  w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  w.webContents.on('will-navigate', (e) => e.preventDefault());
  w.webContents.on('will-attach-webview', (e) => e.preventDefault());
  w.webContents.session.setPermissionRequestHandler((_wc, _p, reply) => reply(false));
  w.on('close', (e) => {
    if (!quitting) {
      e.preventDefault();
      w.hide();
    }
  });
  if (compact)
    w.on('blur', () => {
      if (!quitting) w.hide();
    });
  else w.once('ready-to-show', () => showMain());
  void w.loadFile(documentPath, { hash: compact ? 'tray' : 'main' });
  return w;
}
function trusted(event: IpcMainEvent | IpcMainInvokeEvent) {
  if (
    ![main, mini].some((w) => w && !w.isDestroyed() && event.sender === w.webContents) ||
    event.senderFrame !== event.sender.mainFrame ||
    event.senderFrame.url.split('#')[0] !== documentUrl
  )
    throw Error('Invalid sender.');
}
const trayImages = new Map<number, Electron.NativeImage>();
function trayImage(count: number) {
  const key = mac ? 0 : Math.min(count, 10);
  const cached = trayImages.get(key);
  if (cached) return cached;
  const file = mac ? 'trayTemplate.png' : 'tray-' + key + '.png';
  const image = nativeImage.createFromPath(join(__dirname, file)).resize({ width: mac ? 20 : 32 });
  image.setTemplateImage(mac);
  trayImages.set(key, image);
  return image;
}
let previousCount = -1;
let queuedTray: ReturnType<typeof setTimeout> | undefined;
function updateTray(count: number) {
  // Coalesce rapid changes before updating the native status area.
  clearTimeout(queuedTray);
  if (count === previousCount) return;
  queuedTray = setTimeout(() => {
    const n = count;
    if (quitting || tray.isDestroyed()) return;
    if (!mac) tray.setImage(trayImage(n));
    tray.setToolTip(`Tandem · ${n} running`);
    if (mac) tray.setTitle(n ? ' ' + n : '');
    previousCount = n;
  }, 100);
}
function broadcast(state: State, changed?: Entry[]) {
  const update: StateUpdate = changed ? { revision: state.revision, pending: state.pending, changed } : state;
  for (const w of [main, mini]) if (!w.isDestroyed()) w.webContents.send('state', update);
  bridge.sync(state.settings.connector);
  updateTray(state.entries.filter((e) => e.end === null).length);
  if (state.pending) showMain();
}
async function checkBackups() {
  const { status, error } = await backups
    .run({ kind: 'automatic' })
    .catch(() => ({ error: 'Automatic backups unavailable.', status: undefined }));
  if ((status || error) && !quitting && !main.isDestroyed())
    main.webContents.send('backups', error ? { items: status?.items ?? [], warning: error } : status);
}
async function handleBackup(task: BackupTask): Promise<BackupReply> {
  try {
    switch (task.kind) {
      case 'list':
      case 'create':
        return await backups.run({ kind: task.kind });
      case 'folder': {
        const result = await backups.run({ kind: 'folder' });
        if (result.error) return result;
        if (await shell.openPath(backups.folder)) throw Error('Could not open the Backups folder.');
        return {};
      }
      case 'preview':
        return await backups.run({ kind: 'preview', file: task.file, revision: service.snapshot().revision });
      case 'browse': {
        const result = await dialog.showOpenDialog(main, {
          title: 'Choose a Tandem backup',
          defaultPath: backups.folder,
          properties: ['openFile'],
          filters: [{ name: 'Tandem backups', extensions: ['sqlite'] }],
        });
        if (result.canceled || !result.filePaths.length) return {};
        return await backups.run({
          kind: 'external',
          file: result.filePaths[0],
          revision: service.snapshot().revision,
        });
      }
      case 'restore': {
        let result: BackupReply = {};
        await service.restoreWith(async (revision) => {
          result = await backups.run({ kind: 'restore', revision, token: task.token, resume: task.resume });
          if (!result.restored) throw Error(result.error || 'Restore failed.');
        });
        return result;
      }
      default:
        throw Error('Unsupported backup operation.');
    }
  } catch (error) {
    return {
      error: error instanceof Error ? error.message : 'Backup operation failed.',
    };
  }
}
let transferring = false;
async function transfer(op: 'import' | 'export', remote?: AbortSignal): Promise<TransferResult> {
  if (transferring || quitting || service.snapshot().pending)
    return { error: 'Finish the current request first.' };
  const revoked = () => quitting || (!!remote && (remote.aborted || !service.snapshot().settings.control));
  if (revoked()) return { canceled: true };
  transferring = true;
  const filters = [{ name: 'CSV', extensions: ['csv'] }];
  try {
    if (op === 'export') {
      const result = await dialog.showSaveDialog(main, {
        title: 'Export projects and sessions including notes',
        defaultPath: 'Tandem.csv',
        filters,
      });
      if (result.canceled || !result.filePath) return { canceled: true };
      if (revoked()) return { canceled: true };
      const reply = await backups.run({ kind: 'csv-write', file: result.filePath });
      return { counts: reply.transfer, error: reply.error };
    }
    const picked = await dialog.showOpenDialog(main, {
      title: 'Import projects and sessions',
      filters,
      properties: ['openFile'],
    });
    if (revoked() || picked.canceled || !picked.filePaths.length) return { canceled: true };
    const revision = service.snapshot().revision;
    const preview = await backups.run({ kind: 'csv-read', file: picked.filePaths[0] });
    if (revoked()) return { canceled: true };
    if (!preview.transfer) return { error: preview.error || 'Cannot read this file.' };
    const counts = preview.transfer;
    if (!counts.projects && !counts.sessions) return { counts };
    const confirm = await dialog.showMessageBox(main, {
      type: 'question',
      message: 'Import this CSV?',
      detail: `New projects: ${counts.projects}\nNew time entries: ${counts.sessions}\nDuplicates skipped: ${counts.skipped}\n\nTandem will save a “Before import” backup first. Imported timers will be stopped. Existing data stays in place.`,
      buttons: ['Cancel', 'Import'],
      defaultId: 0,
      cancelId: 0,
    });
    if (confirm.response !== 1 || revoked()) return { canceled: true };
    await service.restoreWith(async (current) => {
      if (current !== revision) throw Error('Tandem changed. Review the CSV again.');
      const result = await backups.run({ kind: 'csv-commit' });
      if (!result.transfer) throw Error(result.error || 'Import failed.');
    });
    return { counts };
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'Could not complete transfer.' };
  } finally {
    if (op === 'import' && !quitting) await backups.run({ kind: 'csv-cancel' });
    transferring = false;
  }
}
async function requestedTransfer(op: 'import' | 'export', signal: AbortSignal) {
  const result = await transfer(op, signal);
  if (result.error) {
    void dialog.showMessageBox(main, { type: 'error', message: 'CSV transfer failed', detail: result.error });
    throw Error('CSV transfer failed. Check Tandem for details.');
  }
  return result.counts ?? { canceled: true };
}
function openTracker() {
  const store = new Tracker(join(dir, 'tandem.sqlite'));
  try {
    service = new Service(store, broadcast, 45000, requestedTransfer);
  } catch (e) {
    store.close();
    throw e;
  }
}
function recoverOnLaunch() {
  const choice = dialog.showMessageBoxSync({
    type: 'error',
    message: 'Tandem can’t read the local database.',
    detail:
      'You can choose a local backup and review it before restoring. Tandem will keep the damaged files in a separate Recovery folder.',
    buttons: ['Quit', 'Choose a backup…'],
    defaultId: 0,
    cancelId: 0,
  });
  if (choice !== 1) return false;
  const files = dialog.showOpenDialogSync({
    title: 'Choose a Tandem backup',
    defaultPath: join(dir, 'Backups'),
    properties: ['openFile'],
    filters: [{ name: 'Tandem backups', extensions: ['sqlite'] }],
  });
  if (!files?.length) return false;
  return recoverDatabase(dir, files[0], (source) => {
    const { projects, entries } = source.data;
    const running = entries.filter((e) => e.end === null).length;
    const result = dialog.showMessageBoxSync({
      type: 'warning',
      message: 'Restore the backup from ' + new Date(source.created).toLocaleString() + '?',
      detail: [
        projects.length + ' projects · ' + entries.length + ' sessions',
        'Tandem will keep the damaged database files in a new Recovery folder inside ' +
          dir +
          ' and restore your data with local connector access off.',
        running
          ? 'Running timers in the backup (' +
            running +
            ') will end at the backup time. “Restore and keep running” also counts all time since the backup.'
          : '',
      ]
        .filter(Boolean)
        .join('\n\n'),
      buttons: ['Cancel', 'Restore backup', ...(running ? ['Restore and keep running'] : [])],
      defaultId: 0,
      cancelId: 0,
    });
    return result === 1 ? 'stop' : result === 2 ? 'resume' : 'cancel';
  });
}
function enableUpdates() {
  let notified = '';
  const updates = new Updates({
    current: app.getVersion(),
    publicKey,
    windows: !mac,
    temp: app.getPath('temp'),
    change(status) {
      if (quitting || main.isDestroyed()) return;
      main.webContents.send('update-status', status);
      if (
        status.stage === 'available' &&
        status.latest &&
        notified !== status.latest &&
        Notification.isSupported()
      ) {
        notified = status.latest;
        const notification = new Notification({
          title: 'Tandem ' + status.latest + ' is ready',
          body: 'Open Settings to install the update.',
        });
        notification.on('click', () => showMain('settings'));
        notification.show();
      }
    },
    async install(file) {
      if (quitting || transferring || service.snapshot().pending) throw Error('Finish pending tasks.');
      const error = await shell.openPath(file);
      if (error) throw Error(error);
      app.quit();
    },
  });
  ipcMain.handle('updates', async (e, op) => {
    trusted(e);
    if (e.sender !== main.webContents) throw Error('Use the main window.');
    if (op === 'status') return updates.status();
    if (op !== 'check' && op !== 'install') throw Error('Unknown update operation.');
    if (op === 'install') {
      if (!updates.status().latest) return updates.status();
      const result = await dialog.showMessageBox(main, {
        type: 'question',
        message: 'Install Tandem ' + updates.status().latest + '?',
        detail:
          'After download and verification, Tandem will quit. Running timers keep counting. ' +
          (mac
            ? 'Drag Tandem to Applications and choose Replace.'
            : 'Follow the steps in Setup to finish the update.'),
        buttons: ['Cancel', 'Download and install'],
        cancelId: 0,
        defaultId: 1,
      });
      if (result.response !== 1) return updates.status();
    }
    return updates.run(op);
  });
  if (app.isPackaged && process.env.TANDEM_NO_UPDATE_CHECK !== '1') {
    const check = () => {
      if (!quitting) void updates.run('check');
    };
    setTimeout(check, 30000).unref();
    setInterval(check, 6 * 3600000).unref();
  }
}
function boot() {
  app.setAppUserModelId('app.tandem.timetracker');
  try {
    openTracker();
  } catch (error) {
    if (!isDamagedDatabase(error)) throw error;
    if (!recoverOnLaunch()) {
      app.quit();
      return;
    }
    openTracker();
  }
  backups = new BackupClient(dir);
  ipcMain.handle('transfer', (e, op) => {
    trusted(e);
    if (e.sender !== main.webContents || (op !== 'import' && op !== 'export'))
      throw Error('Use the main window for CSV.');
    return transfer(op);
  });
  ipcMain.handle('backup', (e, task: BackupTask) => {
    trusted(e);
    if (e.sender !== main.webContents) throw Error('Use the main window to manage backups.');
    if (quitting) return { error: 'Tandem is closing.' };
    return handleBackup(task);
  });
  bridge = new LocalBridge(dir, service, (error) => {
    const s = service.snapshot();
    if (s.settings.connector)
      service.dispatch(s.revision, { kind: 'settings', key: 'connector', value: false });
    dialog.showErrorBox('Unable to enable local access', error.message);
  });
  ipcMain.handle('snapshot', (e) => {
    trusted(e);
    return service.snapshot();
  });
  ipcMain.handle('history', (e, day, revision) => {
    trusted(e);
    return service.history(day, revision);
  });
  ipcMain.handle('setup', (e) => {
    trusted(e);
    return setup();
  });
  ipcMain.handle('check-helper', (e) => {
    trusted(e);
    return checkHelper();
  });
  ipcMain.handle('copy', (e, key: unknown) => {
    trusted(e);
    if (key === 'mcp' || key === 'prompt' || key === 'helper') clipboard.writeText(setup()[key]);
  });
  ipcMain.handle('act', (e, rev, action) => {
    trusted(e);
    if (quitting) return { error: 'Tandem is closing.' };
    try {
      service.dispatch(rev, action);
      return {};
    } catch (error) {
      return { error: error instanceof Error ? error.message : 'Could not save changes.' };
    }
  });
  ipcMain.on('show', (e, page) => {
    trusted(e);
    if (page === 'tray') showMini();
    else showMain(page);
  });
  ipcMain.on('hide', (e) => {
    trusted(e);
    BrowserWindow.fromWebContents(e.sender)?.hide();
  });
  ipcMain.on('quit', (e) => {
    trusted(e);
    app.quit();
  });
  main = windowFor(false);
  mini = windowFor(true);
  enableUpdates();
  tray = new Tray(trayImage(0));
  tray.on('click', showMini);
  tray.on('right-click', () =>
    tray.popUpContextMenu(
      Menu.buildFromTemplate([
        { label: 'Open Tandem', click: () => showMain('timers') },
        { label: 'History', click: () => showMain('history') },
        { label: 'Settings', click: () => showMain('settings') },
        { type: 'separator' },
        { label: 'Quit Tandem', click: () => app.quit() },
      ]),
    ),
  );
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      ...(mac ? [{ role: 'appMenu' as const }] : []),
      { role: 'editMenu' },
      { role: 'windowMenu' },
      {
        label: 'Tandem',
        submenu: [
          { label: 'Open timers', accelerator: 'CmdOrCtrl+1', click: () => showMain('timers') },
          { label: 'Quick tray', accelerator: 'CmdOrCtrl+Shift+T', click: () => showMini() },
          { label: 'Settings', accelerator: 'CmdOrCtrl+,', click: () => showMain('settings') },
          { role: 'quit' },
        ],
      },
    ]),
  );
  broadcast(service.snapshot());
  // Keep the first full-history verification off the launch path.
  setTimeout(() => {
    if (!quitting) void checkBackups();
  }, 3000).unref();
  backupTimer = setInterval(checkBackups, 30_000);
  app.on('activate', () => showMain());
}
let flushed = false;
app.on('before-quit', (event) => {
  if (flushed || !backupTimer) return;
  event.preventDefault();
  if (quitting) return;
  quitting = true;
  clearInterval(backupTimer);
  bridge?.stop();
  void backups
    .run({ kind: 'close' })
    .catch((e) => console.error(e))
    .finally(() => {
      flushed = true;
      app.quit();
    });
});
app.on('will-quit', () => {
  bridge?.stop();
  service?.close();
  tray?.destroy();
});
