import { Calendar } from './calendar';
import { authorize } from './providers';
import type { ImportBatch } from './meetings';
import { Worker } from 'node:worker_threads';
import { profileId, pruneProfiles, saveProfile } from './helper-profiles';
import { assistantSetup, skillRequest } from './assistant-setup';
import skill from '../skills/clockstitch/SKILL.md';
import { awayHandler } from './away';
import { profileDir, databasePath } from './profile';
import {
  app,
  BrowserWindow,
  Menu,
  Tray,
  screen,
  nativeImage,
  nativeTheme,
  powerMonitor,
  safeStorage,
  Notification,
  protocol,
  net,
  ipcMain,
  dialog,
  clipboard,
  shell,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
} from 'electron';
import {
  mkdirSync,
  readFileSync,
  readdirSync,
  unlinkSync,
  rmdirSync,
  lstatSync,
  writeFileSync,
  appendFileSync,
  renameSync,
  existsSync,
} from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { promises as originalFs } from 'node:original-fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Tracker } from './store';
import { Service } from './service';
import { LocalBridge } from './bridge';
import { BackupClient } from './backup-client';
import { InstallError, ManualInstallError, Updates, releases } from './updates';
import { macUpdate, windowsUpdate } from './install-update';
import { publicKeys } from './update-key.json';
import { isDamagedDatabase, recoverDatabase } from './recovery';
import type { Entry, State, StateUpdate, Setup, BackupTask, BackupReply, TransferResult } from './model';

const mac = process.platform === 'darwin';
const override = process.env.CLOCKSTITCH_DATA_DIR;
const root = (process.platform === 'win32' && process.env.LOCALAPPDATA) || app.getPath('appData');
const dir = resolve(profileDir(root, override));
protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);
app.setName('Clockstitch');
if (process.platform !== 'win32') process.umask(0o077);
mkdirSync(dir, { recursive: true, mode: 0o700 });
app.setPath('userData', dir);
if (process.platform === 'win32' && !override) {
  const cache = join(dir, 'Browser');
  mkdirSync(cache, { recursive: true });
  app.setPath('sessionData', cache);
}
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => showMain());
  app
    .whenReady()
    .then(boot)
    .catch((e) => {
      dialog.showErrorBox('Unable to open Clockstitch', e.message);
      app.quit();
    });
}
let main: BrowserWindow, mini: BrowserWindow | undefined, tray: Tray;
let service: Service, bridge: LocalBridge;
let backups: BackupClient;
let calendar: Calendar | undefined;
let calendarReady: Promise<void>;
let meetingCount = 0;
let calendarTimer: ReturnType<typeof setInterval> | undefined;
let backupTimer: ReturnType<typeof setInterval> | undefined;
let quitting = false;
let miniBlurredAt = 0;
let miniReady = false;
let miniRequested = false;
function hideMini() {
  miniRequested = false;
  if (mini && !mini.isDestroyed()) mini.hide();
}
const themeColor = () => (nativeTheme.shouldUseDarkColors ? '#131722' : '#f6f7fb');
const boundsFile = join(dir, 'window-state.json');
function loadMainBounds() {
  const fallback = { width: 1056, height: 754 };
  try {
    const saved = JSON.parse(readFileSync(boundsFile, 'utf8'));
    if (
      typeof saved?.width !== 'number' ||
      typeof saved?.height !== 'number' ||
      saved.width < 680 ||
      saved.height < 520
    )
      return fallback;
    if (typeof saved.x === 'number' && typeof saved.y === 'number') {
      const area = screen.getDisplayMatching({
        x: Math.round(saved.x),
        y: Math.round(saved.y),
        width: Math.round(saved.width),
        height: Math.round(saved.height),
      }).workArea;
      const width = Math.min(Math.round(saved.width), area.width);
      const height = Math.min(Math.round(saved.height), area.height);
      const x = Math.max(area.x, Math.min(Math.round(saved.x), area.x + area.width - width));
      const y = Math.max(area.y, Math.min(Math.round(saved.y), area.y + area.height - height));
      return { x, y, width, height, maximized: saved.maximized === true };
    }
    return { width: Math.round(saved.width), height: Math.round(saved.height) };
  } catch {
    return fallback;
  }
}
function pruneStaleUpdates() {
  try {
    const temp = app.getPath('temp');
    const cutoff = Date.now() - 24 * 3600000;
    for (const name of readdirSync(temp)) {
      if (!/^clockstitch-update-[a-zA-Z0-9]{6}$/.test(name)) continue;
      const path = join(temp, name);
      try {
        const stat = lstatSync(path);
        if (!stat.isDirectory() || stat.mtimeMs >= cutoff) continue;
        const files = readdirSync(path);
        if (files.length === 1 && ['Clockstitch-Setup.exe', 'Clockstitch.dmg'].includes(files[0])) {
          const installer = join(path, files[0]);
          if (lstatSync(installer).isFile()) unlinkSync(installer);
        }
        rmdirSync(path);
      } catch {
        /* Ignore files currently in use. */
      }
    }
  } catch {
    /* Temp directory cleanup is best-effort. */
  }
}
// Appearance belongs to this device, independently of tracker backups.
const themePath = join(dir, 'appearance.txt');
function isTheme(value: unknown): value is Electron.NativeTheme['themeSource'] {
  return value === 'system' || value === 'dark' || value === 'light';
}
const documentUrl = 'app://clockstitch/index.html';
function registerAssets() {
  const files = new Map(
    [
      'index.html',
      'style.css',
      'ui.js',
      'mark.svg',
      'sora.woff2',
      'mulish.woff2',
      'jetbrains-mono.woff2',
    ].map((name) => ['app://clockstitch/' + name, pathToFileURL(join(__dirname, name)).href]),
  );
  protocol.handle('app', (request) => {
    const file = files.get(request.url.split('#')[0]);
    return file && request.method === 'GET' ? net.fetch(file) : new Response(null, { status: 404 });
  });
}
function recordFailure(kind: string) {
  // Only internal process categories, never error messages, paths or tracker data.
  try {
    const file = join(dir, 'diagnostics.log');
    if (existsSync(file) && lstatSync(file).size > 65536) renameSync(file, file + '.old');
    appendFileSync(file, new Date().toISOString() + ' ' + kind + '\n', { mode: 0o600 });
  } catch {
    /* Diagnostics are best effort. */
  }
}
const loginOptions = { args: ['--hidden'] };
function loginEnabled() {
  return app.isPackaged && app.getLoginItemSettings(loginOptions).openAtLogin;
}

function setup(): Setup {
  return {
    login: loginEnabled(),
    installed: app.isPackaged,
    moveToApplications: mac && app.isPackaged && !app.isInApplicationsFolder(),
    theme: nativeTheme.themeSource,
    path: dir,
  };
}
function showMain(view?: string) {
  if (!main || main.isDestroyed()) return;
  hideMini();
  if (main.isMinimized()) main.restore();
  main.show();
  main.focus();
  if (view) main.webContents.send('page', view);
}
function showMini(fromTray = false) {
  if (service.snapshot().pending) {
    showMain();
    return;
  }
  if (mini && !mini.isDestroyed() && (miniRequested || mini.isVisible())) {
    hideMini();
    return;
  }
  if (fromTray && Date.now() - miniBlurredAt < 250) return;
  if (!mini || mini.isDestroyed()) {
    miniReady = false;
    const panel = windowFor(true);
    mini = panel;
    panel.once('closed', () => {
      if (mini === panel) {
        mini = undefined;
        miniRequested = false;
      }
    });
    panel.once('ready-to-show', () => {
      if (quitting || mini !== panel || panel.isDestroyed()) return;
      miniReady = true;
      if (!miniRequested) return;
      miniRequested = false;
      showMini();
    });
  }
  if (!miniReady) {
    miniRequested = true;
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
    Math.max(
      285,
      216 + (meetingCount ? 42 : 0) + 58 * service.snapshot().projects.filter((p) => !p.archived).length,
    ),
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
  const bounds = compact ? undefined : loadMainBounds();
  const w = new BrowserWindow({
    title: 'Clockstitch',
    show: false,
    backgroundColor: themeColor(),
    ...(!mac && { icon: join(__dirname, 'mark.ico') }),
    autoHideMenuBar: true,
    ...(compact
      ? {
          width: 404,
          height: 510,
          ...(mac && { type: 'panel' as const }),
          frame: false,
          resizable: false,
          skipTaskbar: true,
          alwaysOnTop: true,
          fullscreenable: false,
          minimizable: false,
          maximizable: false,
        }
      : { ...bounds, minWidth: 680, minHeight: 520 }),
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      sandbox: true,
      nodeIntegration: false,
      contextIsolation: true,
      webSecurity: true,
      devTools: !app.isPackaged,
    },
  });
  let recoveredAt = 0;
  w.webContents.on('render-process-gone', (_, details) => {
    if (quitting || w.isDestroyed()) return;
    recordFailure('renderer ' + details.reason);
    if (Date.now() - recoveredAt < 60000) {
      dialog.showErrorBox(
        'Clockstitch needs to restart',
        'The window stopped responding again. Quit Clockstitch and reopen it. Saved time is on this computer.',
      );
      return;
    }
    recoveredAt = Date.now();
    w.webContents.reload();
  });
  w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  w.webContents.on('will-navigate', (e) => e.preventDefault());
  w.webContents.on('will-attach-webview', (e) => e.preventDefault());
  w.webContents.session.setPermissionRequestHandler((_wc, _p, reply) => reply(false));
  w.webContents.session.setPermissionCheckHandler(() => false);
  w.on('close', (e) => {
    if (!flushed) {
      e.preventDefault();
      if (!quitting) w.hide();
    }
  });
  if (compact) {
    if (mac) {
      w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
      w.setAlwaysOnTop(true, 'pop-up-menu');
    }
    w.on('blur', () => {
      if (!quitting) {
        miniBlurredAt = Date.now();
        w.hide();
      }
    });
  } else {
    let saveBoundsTimer: ReturnType<typeof setTimeout> | undefined;
    const persistBounds = () => {
      clearTimeout(saveBoundsTimer);
      saveBoundsTimer = setTimeout(() => {
        if (w.isDestroyed() || w.isMinimized() || w.isFullScreen()) return;
        try {
          writeFileSync(boundsFile, JSON.stringify({ ...w.getNormalBounds(), maximized: w.isMaximized() }), {
            mode: 0o600,
          });
        } catch {
          /* Ignore transient filesystem errors. */
        }
      }, 300);
    };
    w.on('resize', persistBounds);
    w.on('move', persistBounds);
    w.on('maximize', persistBounds);
    w.on('unmaximize', persistBounds);
    w.once('ready-to-show', () => {
      if (
        process.argv.includes('--hidden') ||
        (mac && app.isPackaged && app.getLoginItemSettings().wasOpenedAtLogin)
      )
        return;
      if (bounds && 'maximized' in bounds && bounds.maximized) w.maximize();
      showMain();
    });
  }
  void w.loadURL(documentUrl + (compact ? '#tray' : '#main'));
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
  const file = mac ? 'trayTemplate.png' : 'tray-' + key + '.ico';
  const image = nativeImage.createFromPath(join(__dirname, file));
  if (mac) image.setTemplateImage(true);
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
    tray.setToolTip(`Clockstitch · ${n} running`);
    if (mac) tray.setTitle(n ? ' ' + n : '');
    previousCount = n;
  }, 100);
}
let lastProfiles: string | undefined;
function broadcast(state: State, changed?: Entry[]) {
  const ids = (state.clients ?? []).map((c) => c.id);
  const profiles = ids.join(',');
  if (profiles !== lastProfiles) {
    try {
      pruneProfiles(
        dir,
        ids.map((id) => service.connectionCode(id)),
      );
      lastProfiles = profiles;
    } catch {
      // Authorization is revoked in SQLite first. Retry cleanup on the next change.
      console.error('Could not clean up inactive helper profiles.');
    }
  }
  const update: StateUpdate = changed
    ? { revision: state.revision, pending: state.pending, activity: state.activity, changed }
    : state;
  for (const w of [main, mini]) if (w && !w.isDestroyed()) w.webContents.send('state', update);
  bridge.sync(ids.length > 0);
  updateTray(state.entries.filter((e) => e.end === null).length);
  if (state.pending) showMain();
}
async function checkBackups() {
  const { status, error } = await backups
    .run({ kind: 'automatic' })
    .catch(() => ({ error: 'Automatic backups unavailable.', status: undefined }));
  if ((status || error) && !quitting && !main.isDestroyed())
    main.webContents.send(
      'backups',
      error ? { items: status?.items ?? [], warning: error, destination: status?.destination } : status,
    );
}
let choosingDestination = false;
async function changeDestination(stop: boolean): Promise<BackupReply> {
  if (choosingDestination) throw Error('Finish choosing a backup folder first.');
  choosingDestination = true;
  try {
    let folder: string | null = null;
    let cleanup = false;
    if (!stop) {
      const current = (await backups.run({ kind: 'list' })).status?.destination;
      const picked = await dialog.showOpenDialog(main, {
        title: 'Choose a private folder for backup copies',
        defaultPath: current?.folder && existsSync(current.folder) ? current.folder : undefined,
        properties: ['openDirectory', 'createDirectory'],
      });
      if (picked.canceled || !picked.filePaths.length || quitting) return {};
      folder = picked.filePaths[0];
      const { response, checkboxChecked } = await dialog.showMessageBox(main, {
        type: 'question',
        message: 'Save backup copies in this folder?',
        checkboxLabel: 'Clean up older automatic copies from this device (recommended)',
        checkboxChecked: current?.folder ? current.cleanup : true,
        detail:
          folder +
          '\n\nClockstitch will create a backup now and copy each new backup here. Files include notes and are not encrypted by Clockstitch. Anyone with folder access can read them. With cleanup on, Clockstitch keeps the five newest automatic copies and one per day for seven prior active days. It never removes manual or safety copies.',
        buttons: ['Cancel', 'Save copies'],
        defaultId: 0,
        cancelId: 0,
      });
      if (response !== 1 || quitting) return {};
      cleanup = checkboxChecked;
    }
    return await backups.run({ kind: 'destination', folder, cleanup });
  } finally {
    choosingDestination = false;
  }
}
let confirmingDelete = false;
async function handleBackup(task: BackupTask): Promise<BackupReply> {
  try {
    switch (task.kind) {
      case 'chooseDestination':
      case 'stopCopies':
        return await changeDestination(task.kind === 'stopCopies');
      case 'list':
      case 'create':
        return await backups.run({ kind: task.kind });
      case 'delete': {
        if (confirmingDelete) throw Error('Finish the current deletion first.');
        confirmingDelete = true;
        try {
          const { status, error } = await backups.run({ kind: 'list' });
          if (error) return { error };
          const item = status?.items.find((row) => row.file === task.file);
          if (!item || item.kind === 'auto') throw Error('Choose a manual or safety backup.');
          const labels = {
            manual: 'Manual',
            safety: 'Before restore',
            import: 'Before import',
            upgrade: 'Before update',
          };
          const { response } = await dialog.showMessageBox(main, {
            type: 'warning',
            message: 'Delete this backup?',
            detail:
              labels[item.kind] +
              ' · ' +
              new Date(item.created).toLocaleString() +
              '\n' +
              item.file +
              '\n\nThis permanently deletes the backup file. Your current projects and time entries stay in place.',
            buttons: ['Cancel', 'Delete backup'],
            defaultId: 0,
            cancelId: 0,
          });
          if (response !== 1 || quitting) return {};
          return await backups.run({ kind: 'delete', file: item.file });
        } finally {
          confirmingDelete = false;
        }
      }
      case 'folder': {
        const result = await backups.run({ kind: 'folder' });
        if (result.error) return result;
        if (await shell.openPath(backups.folder)) throw Error('Could not open the Backups folder.');
        return {};
      }
      case 'preview':
        return await backups.run({ kind: 'preview', file: task.file, revision: service.snapshot().revision });
      case 'browse': {
        const destination = (await backups.run({ kind: 'list' })).status?.destination?.folder;
        const result = await dialog.showOpenDialog(main, {
          title: 'Choose a Clockstitch backup',
          defaultPath: destination && existsSync(destination) ? destination : backups.folder,
          properties: ['openFile'],
          filters: [{ name: 'Clockstitch backups', extensions: ['sqlite'] }],
        });
        if (result.canceled || !result.filePaths.length) return {};
        return await backups.run({
          kind: 'external',
          file: result.filePaths[0],
          revision: service.snapshot().revision,
        });
      }
      case 'restore': {
        const previous = service.snapshot().projects;
        let result: BackupReply = {};
        await service.restoreWith(async (revision) => {
          result = await backups.run({ kind: 'restore', revision, token: task.token, resume: task.resume });
          if (!result.restored) throw Error(result.error || 'Restore failed.');
        });
        // Calendar storage can still be unlocking. A failure here must not
        // turn an already committed tracker restore into a failed restore.
        void calendarReady
          .then(() => calendar?.trackerRestored(previous))
          .catch(() => recordFailure('Calendar review unavailable'));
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
async function transfer(
  op: 'import' | 'export',
  remote?: AbortSignal,
  clientId?: number,
): Promise<TransferResult> {
  if (transferring || quitting || service.snapshot().pending)
    return { error: 'Finish the current request first.' };
  const revoked = () => quitting || (!!remote && (remote.aborted || !service.canRequest(clientId)));
  if (revoked()) return { canceled: true };
  transferring = true;
  const filters = [{ name: 'CSV', extensions: ['csv'] }];
  try {
    if (op === 'export') {
      const result = await dialog.showSaveDialog(main, {
        title: 'Export projects and time entries including notes',
        defaultPath: 'Clockstitch.csv',
        filters,
      });
      if (result.canceled || !result.filePath) return { canceled: true };
      if (revoked()) return { canceled: true };
      const reply = await backups.run({ kind: 'csv-write', file: result.filePath });
      return { counts: reply.transfer, error: reply.error };
    }
    const picked = await dialog.showOpenDialog(main, {
      title: 'Import projects and time entries',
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
      detail: `New projects: ${counts.projects}\nNew time entries: ${counts.sessions}\nDuplicates skipped: ${counts.skipped}\n\nClockstitch will save a “Before import” backup first. Imported timers will be stopped. Existing data stays in place.`,
      buttons: ['Cancel', 'Import'],
      defaultId: 0,
      cancelId: 0,
    });
    if (confirm.response !== 1 || revoked()) return { canceled: true };
    let backupStatus: BackupReply['status'];
    try {
      await service.restoreWith(async (current) => {
        if (current !== revision) throw Error('Clockstitch changed. Review the CSV again.');
        const result = await backups.run({ kind: 'csv-commit' });
        backupStatus = result.status;
        if (!result.transfer) throw Error(result.error || 'Import failed.');
      });
    } finally {
      if (backupStatus && !quitting && !main.isDestroyed()) main.webContents.send('backups', backupStatus);
    }
    return { counts };
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'Could not complete transfer.' };
  } finally {
    transferring = false;
    if (op === 'import' && !quitting) await backups.run({ kind: 'csv-cancel' }).catch(() => {});
  }
}
async function requestedTransfer(op: 'import' | 'export', signal: AbortSignal, clientId?: number) {
  const result = await transfer(op, signal, clientId);
  if (result.error) {
    void dialog.showMessageBox(main, { type: 'error', message: 'CSV transfer failed', detail: result.error });
    throw Error('CSV transfer failed. Check Clockstitch for details.');
  }
  return result.counts ?? { canceled: true };
}
async function importInvites(email?: string) {
  const result = await dialog.showOpenDialog(main, {
    title: 'Import calendar invitations',
    properties: ['openFile'],
    filters: [{ name: 'iCalendar', extensions: ['ics'] }],
  });
  if (result.canceled) return;
  // Keep untrusted recurrence expansion off the Electron main thread.
  const worker = new Worker(join(__dirname, 'invite-worker.cjs'), {
    workerData: { file: result.filePaths[0], email },
    resourceLimits: { maxOldGenerationSizeMb: 128 },
  });
  return new Promise<ImportBatch>((resolve, reject) => {
    // A result can arrive before the worker has closed its file. Wait for
    // clean shutdown and only force termination when the deadline expires.
    let batch: ImportBatch | undefined;
    const timeout = setTimeout(() => {
      void worker.terminate();
      reject(Error('Calendar file too complex'));
    }, 10000);
    worker.once('message', (result) => {
      batch = result;
    });
    worker.once('error', reject);
    worker.once('exit', (code) => {
      clearTimeout(timeout);
      if (code === 0 && batch) resolve(batch);
      else reject(Error('Calendar worker exited'));
    });
  });
}
function createCalendar(store: Tracker) {
  async function requireProtection() {
    if (
      !(await safeStorage.isAsyncEncryptionAvailable()) ||
      (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text')
    )
      throw Error('Credential storage unavailable');
  }
  return Calendar.open(join(dir, 'calendar.sqlite'), store, service, {
    // The build replaces these three expressions with public IDs. A
    // packaged app never takes its registration from the launch environment.
    clientIds: {
      outlook: process.env.CLOCKSTITCH_OUTLOOK_CLIENT_ID,
      google: mac
        ? process.env.CLOCKSTITCH_GOOGLE_MAC_CLIENT_ID
        : process.platform === 'win32'
          ? process.env.CLOCKSTITCH_GOOGLE_WINDOWS_CLIENT_ID
          : undefined,
    },
    readFile: importInvites,
    login: (client, signal) => authorize(client, (url) => shell.openExternal(url), signal),
    encrypt: async (data) => {
      await requireProtection();
      return safeStorage.encryptStringAsync(data);
    },
    decrypt: async (data) => {
      await requireProtection();
      return safeStorage.decryptStringAsync(data);
    },
    publish: (status) => {
      if (quitting || !main || main.isDestroyed()) return;
      meetingCount = status.pending.length;
      if (mini && !mini.isDestroyed()) mini.webContents.send('meeting-count', meetingCount);
      main.webContents.send('calendar-status', status);
      if (status.prompt && Notification.isSupported()) {
        const daily = status.prompt.kind === 'daily';
        const notification = new Notification({
          title: daily ? 'End-of-day review' : 'Bill for this meeting?',
          body: daily
            ? 'Review your unlogged meetings in Clockstitch.'
            : 'Review the project and time before logging.',
        });
        notification.on('click', () => showMain('meetings'));
        notification.show();
      }
    },
  });
}
function openTracker() {
  const store = new Tracker(databasePath(dir));
  try {
    service = new Service(store, broadcast, 45000, requestedTransfer);
    // A locked keychain must not block opening the tracker or its backups.
    calendarReady = createCalendar(store)
      .then((opened) => {
        if (quitting) opened.close();
        else calendar = opened;
      })
      .catch(() => recordFailure('Calendar storage unavailable'));
  } catch (e) {
    store.close();
    throw e;
  }
}
function recoverOnLaunch() {
  const choice = dialog.showMessageBoxSync({
    type: 'error',
    message: 'Clockstitch can’t read the local database.',
    detail:
      'You can choose a local backup and review it before restoring. Clockstitch will keep the damaged files in a separate Recovery folder.',
    buttons: ['Quit', 'Choose a backup…'],
    defaultId: 0,
    cancelId: 0,
  });
  if (choice !== 1) return false;
  const files = dialog.showOpenDialogSync({
    title: 'Choose a Clockstitch backup',
    defaultPath: join(dir, 'Backups'),
    properties: ['openFile'],
    filters: [{ name: 'Clockstitch backups', extensions: ['sqlite'] }],
  });
  if (!files?.length) return false;
  return recoverDatabase(dir, files[0], (source) => {
    const { projects, entries } = source.data;
    const running = entries.filter((e) => e.end === null).length;
    const result = dialog.showMessageBoxSync({
      type: 'warning',
      message: 'Restore the backup from ' + new Date(source.created).toLocaleString() + '?',
      detail: [
        projects.length + ' projects · ' + entries.length + ' time entries',
        'Clockstitch will keep the damaged database files in a new Recovery folder inside ' +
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
  const updates = new Updates({
    current: app.getVersion(),
    restartFailed: process.argv.includes('--update-failed'),
    publicKeys,
    windows: !mac,
    cache: join(dir, 'Updates'),
    change(status) {
      if (quitting || main.isDestroyed()) return;
      main.webContents.send('update-status', status);
    },
    async install(file, version, expires) {
      const restart = async (options: { execPath: string; args: string[] }) => {
        // Recheck after staging. A connector or a transfer may have started during the download.
        if (quitting || transferring || choosingDestination || confirmingDelete || service.snapshot().pending)
          throw new InstallError('Finish the pending request, then try the update again.');
        try {
          await prepareToQuit();
          if (Date.now() >= expires) throw new InstallError('The update expired.');
          app.relaunch(options);
        } catch (error) {
          // No relaunch was armed. Resume normal operation and let the caller
          // remove the staged update and report the failure in the banner.
          quitting = false;
          backupTimer = setInterval(checkBackups, 30_000);
          bridge.sync(!!service.snapshot().clients?.length);
          throw error;
        }
        // An armed relaunch cannot be cancelled. Run the will-quit cleanup
        // explicitly, then exit even if a window would veto a normal quit.
        try {
          closeResources();
        } catch (error) {
          console.error(error);
        } finally {
          app.exit(0);
        }
      };
      if (!app.isPackaged)
        throw new ManualInstallError('Only installed copies of Clockstitch can restart to update.');
      if (mac) {
        // Remove the staged app.asar as a file, not Electron's virtual directory.
        await macUpdate(file, process.execPath, version, restart, { remove: originalFs.rm });
      } else await restart(windowsUpdate(file, process.execPath, process.env.LOCALAPPDATA ?? ''));
    },
  });
  ipcMain.handle('updates', async (e, op) => {
    trusted(e);
    if (e.sender !== main.webContents) throw Error('Use the main window.');
    if (op === 'status') return updates.status();
    if (op === 'releases' && updates.status().manualDownload) {
      // Only open the built-in release page, never a renderer or manifest URL.
      try {
        await shell.openExternal(releases);
      } catch {
        dialog.showErrorBox('Could not open GitHub Releases', 'Visit ' + releases);
      }
      return updates.status();
    }
    if (op !== 'check' && op !== 'install') throw Error('Unknown update operation.');
    return updates.run(op);
  });
  if (app.isPackaged && process.env.CLOCKSTITCH_NO_UPDATE_CHECK !== '1') {
    const check = () => {
      if (!quitting) void updates.run('check');
    };
    setTimeout(check, 30000).unref();
    setInterval(check, 6 * 3600000).unref();
  }
}
function boot() {
  registerAssets();
  app.on('child-process-gone', (_, details) => recordFailure(details.type + ' ' + details.reason));
  app.setAppUserModelId('app.clockstitch.timetracker');
  if (process.platform === 'win32' && app.isPackaged) {
    const link = join(
      app.getPath('appData'),
      'Microsoft',
      'Windows',
      'Start Menu',
      'Programs',
      'Clockstitch.lnk',
    );
    try {
      const info = shell.readShortcutLink(link);
      if (
        info.target.toLowerCase() === process.execPath.toLowerCase() &&
        info.appUserModelId !== 'app.clockstitch.timetracker'
      )
        shell.writeShortcutLink(link, 'update', {
          target: process.execPath,
          appUserModelId: 'app.clockstitch.timetracker',
        });
    } catch {
      /* No Start menu shortcut, e.g. portable installation. */
    }
  }
  ipcMain.handle('login', (e, enabled: unknown) => {
    trusted(e);
    if (e.sender !== main.webContents || typeof enabled !== 'boolean' || !app.isPackaged)
      throw Error('Install Clockstitch first.');
    app.setLoginItemSettings({ ...loginOptions, openAtLogin: enabled });
    return loginEnabled();
  });
  ipcMain.handle('move-to-applications', (e) => {
    trusted(e);
    if (
      !mac ||
      e.sender !== main.webContents ||
      !app.isPackaged ||
      app.isInApplicationsFolder() ||
      transferring ||
      service.snapshot().pending
    )
      return false;
    return app.moveToApplicationsFolder();
  });
  try {
    const saved = readFileSync(themePath, 'utf8').trim();
    if (isTheme(saved)) nativeTheme.themeSource = saved;
  } catch {
    // First launch or an unavailable preference file uses the system appearance.
    nativeTheme.themeSource = 'system';
  }
  ipcMain.handle('set-theme', (e, theme: unknown) => {
    trusted(e);
    if (e.sender !== main.webContents || !isTheme(theme)) throw Error('Invalid appearance setting.');
    writeFileSync(themePath, theme, { mode: 0o600 });
    nativeTheme.themeSource = theme;
  });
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
  ipcMain.handle('meeting-count', (event) => {
    trusted(event);
    return meetingCount;
  });
  ipcMain.handle('calendar', async (event, task: unknown) => {
    trusted(event);
    await calendarReady;
    if (event.sender !== main.webContents || quitting || !calendar)
      return { error: 'Calendar unavailable. Check your local storage and reopen Clockstitch.' };
    return calendar.handle(task);
  });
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
    if (quitting) return { error: 'Clockstitch is closing.' };
    return handleBackup(task).then((reply) => {
      if (reply.status && task.kind !== 'list' && !quitting && !main.isDestroyed())
        main.webContents.send('backups', reply.status);
      return reply;
    });
  });
  bridge = new LocalBridge(dir, service, (error) => {
    const s = service.snapshot();
    if (s.clients?.length) {
      try {
        service.dispatch(s.revision, { kind: 'disconnectAll' });
      } catch {
        /* Restore or concurrent state change will sync connector state. */
      }
    }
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
  ipcMain.handle('open-data-folder', async (e) => {
    trusted(e);
    return (await shell.openPath(dir)) === '';
  });
  ipcMain.handle('check-helper', async (e, client: number) => {
    trusted(e);
    if (e.sender !== main.webContents) throw Error('Use the main window to test an assistant.');
    const code = service.connectionCode(client);
    saveProfile(dir, code);
    const script = join(app.isPackaged ? process.resourcesPath : __dirname, 'connector.cjs');
    const { stdout } = await promisify(execFile)(
      process.execPath,
      [script, '--profile', profileId(code), 'ping'],
      {
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', CLOCKSTITCH_DATA_DIR: dir },
        timeout: 8000,
        windowsHide: true,
      },
    );
    if (JSON.parse(stdout).ok !== true) throw Error('Invalid local response.');
  });
  ipcMain.handle('copy', (e, key: unknown, client: number) => {
    trusted(e);
    if (e.sender !== main.webContents) throw Error('Use the main window to copy setup instructions.');
    const code = service.connectionCode(client);
    const assistant = service.snapshot().clients?.find((c) => c.id === client)?.assistant;
    if (key === 'skill') clipboard.writeText(assistant === 'grok' ? skillRequest(skill) : skill);
    else if (key === 'mcp' || key === 'prompt' || key === 'helper') {
      saveProfile(dir, code);
      const base = app.isPackaged ? process.resourcesPath : __dirname;
      const instructions = assistantSetup(
        mac,
        base,
        process.execPath,
        dir,
        code,
        assistant,
        process.env.LOCALAPPDATA,
      );
      clipboard.writeText(instructions[key]);
    } else throw Error('Unknown setup option.');
  });
  ipcMain.handle('act', (e, rev, action) => {
    trusted(e);
    if (quitting) return { error: 'Clockstitch is closing.' };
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
    const window = BrowserWindow.fromWebContents(e.sender);
    if (window === mini) hideMini();
    else window?.hide();
  });
  ipcMain.on('quit', (e) => {
    trusted(e);
    app.quit();
  });
  main = windowFor(false);
  nativeTheme.on('updated', () => {
    const color = themeColor();
    for (const w of [main, mini]) if (w && !w.isDestroyed()) w.setBackgroundColor(color);
  });
  enableUpdates();
  const checkCalendar = () => {
    if (quitting) return;
    try {
      calendar?.tick(() => recordFailure('Calendar review unavailable'));
    } catch {
      recordFailure('Calendar review unavailable');
    }
  };
  calendarTimer = setInterval(checkCalendar, 15000);
  main.webContents.once('did-finish-load', () => void calendarReady.then(checkCalendar));
  powerMonitor.on('resume', checkCalendar);
  tray = new Tray(trayImage(0));
  tray.on('click', () => showMini(true));
  tray.on('right-click', () =>
    tray.popUpContextMenu(
      Menu.buildFromTemplate([
        { label: 'Open Clockstitch', click: () => showMain('timers') },
        { label: 'Time entries', click: () => showMain('history') },
        { label: 'Settings', click: () => showMain('settings') },
        { type: 'separator' },
        { label: 'Quit Clockstitch', click: () => app.quit() },
      ]),
    ),
  );
  Menu.setApplicationMenu(
    Menu.buildFromTemplate(
      mac
        ? [
            {
              label: app.name,
              submenu: [
                { role: 'about' },
                { type: 'separator' },
                { label: 'Settings…', accelerator: 'CmdOrCtrl+,', click: () => showMain('settings') },
                { type: 'separator' },
                { role: 'services' },
                { type: 'separator' },
                { role: 'hide' },
                { role: 'hideOthers' },
                { role: 'unhide' },
                { type: 'separator' },
                { role: 'quit' },
              ],
            },
            {
              label: 'Timers',
              submenu: [
                { label: 'Open timers', accelerator: 'CmdOrCtrl+1', click: () => showMain('timers') },
                { label: 'Mini timer', accelerator: 'CmdOrCtrl+Shift+T', click: () => showMini() },
              ],
            },
            { label: 'File', submenu: [{ role: 'close' }] },
            { role: 'editMenu' },
            { label: 'View', submenu: [{ role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }] },
            {
              label: 'Help',
              submenu: [{ label: 'Local backups and integrations', click: () => showMain('settings') }],
            },
            { role: 'windowMenu' },
          ]
        : [
            {
              label: 'Clockstitch',
              submenu: [
                { label: 'Open timers', accelerator: 'CmdOrCtrl+1', click: () => showMain('timers') },
                { label: 'Mini timer', accelerator: 'CmdOrCtrl+Shift+T', click: () => showMini() },
                { label: 'Settings', accelerator: 'CmdOrCtrl+,', click: () => showMain('settings') },
                { role: 'quit' },
              ],
            },
            { label: 'File', submenu: [{ role: 'close' }] },
            { role: 'editMenu' },
            { label: 'View', submenu: [{ role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }] },
            {
              label: 'Help',
              submenu: [{ label: 'Local backups and integrations', click: () => showMain('settings') }],
            },
            { role: 'windowMenu' },
          ],
    ),
  );
  broadcast(service.snapshot());
  // Keep the first full-history verification and stale temp cleanup off the launch path.
  setTimeout(() => {
    pruneStaleUpdates();
    if (!quitting) void checkBackups();
  }, 3000).unref();
  backupTimer = setInterval(checkBackups, 30_000);
  const shutdown = () => {
    if (!quitting) app.quit();
  };
  powerMonitor.on('shutdown', shutdown);
  // Keep counting by default. Never rewrite time in response to a power event.
  const power = awayHandler(async (from) => {
    if (quitting || main.isDestroyed() || service.snapshot().pending) return;
    const active = service.snapshot().entries.filter((e) => e.end === null && e.start <= from);
    if (!active.length) return;
    showMain();
    const result = await dialog.showMessageBox(main, {
      type: 'question',
      message: 'Keep the time while you were away?',
      detail:
        'Your running timers included the last ' +
        Math.floor((Date.now() - from) / 60000) +
        ' minutes. You can adjust each time entry.',
      buttons: ['Keep time', 'Review time entries'],
      defaultId: 0,
      cancelId: 0,
    });
    if (!quitting && result.response === 1) showMain('history');
  });
  const trackPower = (event: Parameters<typeof power>[0]) => () => {
    void power(event).catch(() => recordFailure('Unable to show the time review prompt'));
  };
  powerMonitor.on('suspend', trackPower('suspend'));
  powerMonitor.on('resume', trackPower('resume'));
  powerMonitor.on('lock-screen', trackPower('lock-screen'));
  powerMonitor.on('unlock-screen', trackPower('unlock-screen'));
  main.on('session-end', shutdown);
  app.on('activate', () => showMain());
}
async function prepareToQuit() {
  quitting = true;
  clearInterval(backupTimer);
  bridge?.stop();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      backups.run({ kind: 'close' }).catch((e) => console.error(e)),
      new Promise<void>((resolve) => {
        timer = setTimeout(() => {
          void backups.terminate();
          resolve();
        }, 8000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
function closeResources() {
  clearInterval(calendarTimer);
  calendar?.close();
  bridge?.stop();
  service?.close();
  tray?.destroy();
}
let flushed = false;
app.on('before-quit', (event) => {
  if (flushed || !backupTimer) return;
  event.preventDefault();
  if (quitting) return;
  void prepareToQuit()
    .catch((error) => console.error(error))
    .finally(() => {
      flushed = true;
      app.quit();
    });
});
app.on('will-quit', closeResources);
