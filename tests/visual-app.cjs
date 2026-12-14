// Renderer fixtures only. Production Electron IPC is exercised by desktop.mjs.
const { app, BrowserWindow, ipcMain } = require('electron');
const { resolve } = require('node:path');
app.setPath('userData', process.env.CLOCKSTITCH_DATA_DIR);
app.commandLine.appendSwitch('lang', 'en-US');
app.commandLine.appendSwitch('force-device-scale-factor', '1');
const now = Number(process.env.FIXTURE_TIME);
const projects = ['Studio', 'Research', 'Planning', 'Operations'].map((name, i) => ({
  name,
  id: i + 1,
  pinned: i === 0,
  color: i,
  icon: i,
  archived: false,
}));
const entries = [
  [1, 42, null],
  [2, 21, null],
  [3, 168, 75],
  [1, 222, 178],
  [4, 285, 242],
].map(([projectId, a, b], i) => ({
  id: i + 1,
  projectId,
  start: now - a * 60000,
  end: b === null ? null : now - b * 60000,
  note: 'Working session',
}));
const state = {
  projects,
  entries,
  settings: { seconds: true, sundayStart: false, shortcuts: true, connector: false, control: false },
  revision: 0,
  pending: null,
};
const status = {
  items: ['manual', 'auto', 'safety'].map((kind, i) => ({
    kind,
    file: 'fixture-' + i,
    created: now - (i + 1) * 3600000,
    size: 40960,
  })),
  warning: '',
};
ipcMain.handle('snapshot', () => state);
ipcMain.handle('updates', () => ({ current: require('../package.json').version, stage: 'idle' }));
// Reproduce the ordering seen on Windows. Hold the first acknowledgement
// until the renderer sends its next action against the committed revision.
let acknowledge;
ipcMain.handle('act', async (event, revision, action) => {
  if (action.kind !== 'stop' || revision !== state.revision) throw Error('Unexpected timer action');
  state.entries = state.entries.map((e) =>
    e.projectId === action.id && e.end === null ? { ...e, end: now } : e,
  );
  state.revision++;
  event.sender.send('state', state);
  if (revision === 0) await new Promise((resolve) => (acknowledge = resolve));
  else acknowledge();
  return {};
});
ipcMain.handle('setup', () => ({ path: 'Local storage', theme: 'system' }));
ipcMain.handle('backup', (_, task) =>
  task.kind === 'preview'
    ? {
        preview: {
          created: status.items[0].created,
          revision: 0,
          projects: 4,
          sessions: 5,
          running: ['Studio', 'Research'],
          token: 'example',
        },
      }
    : { status },
);
let window;
app.whenReady().then(() => {
  window = new BrowserWindow({
    width: 1024,
    height: 710,
    frame: false,
    useContentSize: true,
    webPreferences: {
      preload: resolve('build', 'preload.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  window.loadURL('about:blank');
});
