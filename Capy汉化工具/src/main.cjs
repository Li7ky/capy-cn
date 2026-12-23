'use strict';
const { app, BrowserWindow, ipcMain, shell, dialog, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { DictionaryStore } = require('./core/dictionary.cjs');
const { CapyLocalizer, listCapyProcesses, killCapy, launchCapy } = require('./core/capy.cjs');

const APP_NAME = 'Capy汉化工具';
app.setName(APP_NAME);

let win = null;
let dictionary = null;
let localizer = null;
let logs = [];
let busy = false;

function dataDir() {
  return path.join(app.getPath('userData'));
}
function log(level, message) {
  const entry = { time: new Date().toISOString(), level, message };
  logs.push(entry);
  if (logs.length > 200) logs = logs.slice(-200);
  if (win && !win.isDestroyed()) win.webContents.send('log:push', entry);
}

function createWindow() {
  const iconPath = path.join(__dirname, 'assets', 'icon.png');
  win = new BrowserWindow({
    width: 1180, height: 780, minWidth: 1000, minHeight: 680,
    backgroundColor: '#0b0d10',
    show: false,
    title: APP_NAME,
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#0b0d10', symbolColor: '#d7dae0', height: 46 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false
    }
  });
  win.setMenuBarVisibility(false);
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.once('ready-to-show', () => win.show());
  win.on('closed', () => { win = null; });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
}

function initServices() {
  const dir = dataDir();
  fs.mkdirSync(dir, { recursive: true });
  dictionary = new DictionaryStore(path.join(dir, 'overrides.json'));
  localizer = new CapyLocalizer({ dataDir: dir, dictionary });
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); }
  });
  app.whenReady().then(() => {
    initServices();
    createWindow();
    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
  });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
}

function safeHandle(channel, fn) {
  ipcMain.handle(channel, async (_event, arg) => {
    try { return { ok: true, data: await fn(arg || {}) }; }
    catch (e) { return { ok: false, error: e && e.message ? e.message : String(e) }; }
  });
}

safeHandle('app:status', () => localizer.status());
safeHandle('app:logs', () => logs);
safeHandle('app:openFolder', ({ which }) => {
  const s = localizer.status();
  let target = dataDir();
  if (which === 'backup') target = localizer.backupDir;
  else if (which === 'capy') target = s.capy.dir || dataDir();
  if (!fs.existsSync(target)) fs.mkdirSync(target, { recursive: true });
  shell.openPath(target);
  return target;
});
safeHandle('app:launchCapy', () => {
  const dir = localizer.findCapyDir();
  if (!dir) throw new Error('未找到 Capy 安装目录');
  if (listCapyProcesses().length > 0) { return { alreadyRunning: true }; }
  launchCapy(dir);
  log('info', '已启动 Capy');
  return { alreadyRunning: false };
});
safeHandle('app:quitCapy', () => {
  const n = listCapyProcesses().length;
  if (n > 0) killCapy();
  log('info', `已关闭 Capy（${n} 个进程）`);
  return { killed: n };
});
safeHandle('settings:get', () => localizer.getSettings());
safeHandle('settings:save', (patch) => {
  const allowed = {};
  for (const k of ['autoLaunchAfterApply', 'autoLaunchAfterRestore', 'autoCloseCapy', 'capyDir']) {
    if (patch && Object.prototype.hasOwnProperty.call(patch, k)) allowed[k] = patch[k];
  }
  if (allowed.capyDir !== undefined) {
    const dir = String(allowed.capyDir || '').trim().replace(/[\\/]+$/, '');
    if (dir && (!fs.existsSync(path.join(dir, 'Capy.exe')) || !fs.existsSync(path.join(dir, 'resources', 'renderer', 'acquisition.v1.js')))) {
      throw new Error('该目录不是有效的 Capy 安装目录（需包含 Capy.exe 与 resources\\renderer\\acquisition.v1.js）');
    }
    localizer.saveSettings({ capyDir: dir });
    const rest = Object.assign({}, allowed); delete rest.capyDir;
    if (Object.keys(rest).length) localizer.saveSettings(rest);
  } else {
    localizer.saveSettings(allowed);
  }
  const s = localizer.status();
  if (allowed.capyDir !== undefined) s.capy.dir = localizer.findCapyDir() || '';
  return localizer.status();
});
safeHandle('settings:autodetect', () => {
  localizer.saveSettings({ capyDir: '' });
  const s = localizer.status();
  if (!s.capy.installed) throw new Error('未能自动找到 Capy，请手动选择安装目录（通常为 %LOCALAPPDATA%\\Programs\\Capy）');
  log('info', `已自动检测到 Capy ${s.capy.version}：${s.capy.dir}`);
  return s;
});

safeHandle('localize:apply', async () => {
  if (busy) throw new Error('当前有操作正在进行，请稍候');
  busy = true;
  try {
    log('info', '开始一键汉化…');
    const res = localizer.apply({ onProgress: (p) => { log('info', p.message); if (win && !win.isDestroyed()) win.webContents.send('localize:progress', p); } });
    log('success', `汉化完成：${res.entries} 条词条、${res.rules} 条规则，Capy ${res.version}`);
    return res;
  } finally { busy = false; }
});
safeHandle('localize:restore', async () => {
  if (busy) throw new Error('当前有操作正在进行，请稍候');
  busy = true;
  try {
    log('info', '开始还原原版…');
    const res = localizer.restore({ onProgress: (p) => { log('info', p.message); if (win && !win.isDestroyed()) win.webContents.send('localize:progress', p); } });
    log('success', res.wasPatched ? '已还原为英文原版' : '当前已是英文原版');
    return res;
  } finally { busy = false; }
});

safeHandle('dict:stats', () => dictionary.meta());
safeHandle('dict:search', (q) => dictionary.search(q));
safeHandle('dict:overrides', () => dictionary.getOverrides());
safeHandle('dict:set', ({ en, zh }) => {
  const r = dictionary.setOverride(en, zh);
  log('info', `已保存自定义词条：${r.en} → ${r.zh}`);
  return { entry: r, stats: dictionary.meta(), status: localizer.status() };
});
safeHandle('dict:remove', ({ en }) => {
  dictionary.removeOverride(en);
  log('info', `已删除自定义词条：${en}`);
  return { stats: dictionary.meta(), status: localizer.status() };
});
