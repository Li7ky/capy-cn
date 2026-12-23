'use strict';
const { app, BrowserWindow, ipcMain, shell, dialog, nativeTheme } = require('electron');
const path = require('path');
const fs = require('fs');
const { DictionaryStore } = require('./core/dictionary.cjs');
const { CapyLocalizer, listCapyProcesses, killCapy, launchCapy } = require('./core/capy.cjs');

const APP_NAME = 'Capy汉化工具';
app.setName(APP_NAME);

const IS_SMOKE = process.env.CAPY_ZH_SMOKE === '1';
const LOG_MAX_BYTES = 2 * 1024 * 1024;
const THEMES = new Set(['system', 'light', 'dark']);
const THEME_BG = { dark: '#090b0f', light: '#f2f4f8' };
const THEME_TITLEBAR = {
  dark: { color: '#0b0d10', symbolColor: '#d7dae0' },
  light: { color: '#ffffff', symbolColor: '#25303f' }
};

let win = null;
let dictionary = null;
let localizer = null;
let logs = [];
let busy = false;

function dataDir() {
  return path.join(app.getPath('userData'));
}
function logDir() {
  return path.join(dataDir(), 'logs');
}
function logFile() {
  return path.join(logDir(), 'app.log');
}

function rotateLogIfNeeded(file) {
  try {
    const size = fs.statSync(file).size;
    if (size <= LOG_MAX_BYTES) return;
    const backup = file + '.1';
    try { fs.unlinkSync(backup); } catch (e) { /* no previous backup */ }
    fs.renameSync(file, backup);
  } catch (e) { /* file missing or in use: keep appending */ }
}

function appendLogFile(entry) {
  try {
    fs.mkdirSync(logDir(), { recursive: true });
    rotateLogIfNeeded(logFile());
    fs.appendFileSync(logFile(), `${entry.time}\t${entry.level}\t${entry.message}\n`, 'utf8');
  } catch (e) { /* 日志落盘失败不影响主流程 */ }
}

function log(level, message) {
  const entry = { time: new Date().toISOString(), level, message };
  logs.push(entry);
  if (logs.length > 200) logs = logs.slice(-200);
  appendLogFile(entry);
  if (win && !win.isDestroyed()) win.webContents.send('log:push', entry);
}

function readLogText() {
  try {
    const text = fs.readFileSync(logFile(), 'utf8');
    if (text.trim()) return text;
  } catch (e) { /* fall back to memory */ }
  return logs.map((l) => `${l.time}\t${l.level}\t${l.message}`).join('\n');
}

function applyWindowTheme() {
  if (!win || win.isDestroyed()) return;
  const mode = nativeTheme.shouldUseDarkColors ? 'dark' : 'light';
  try { win.setBackgroundColor(THEME_BG[mode]); } catch (e) { /* not supported */ }
  try { win.setTitleBarOverlay(Object.assign({ height: 46 }, THEME_TITLEBAR[mode])); } catch (e) { /* not supported */ }
}

function applyThemeSource(theme) {
  nativeTheme.themeSource = THEMES.has(theme) ? theme : 'system';
  applyWindowTheme();
}

function createWindow() {
  const iconPath = path.join(__dirname, 'assets', 'icon.png');
  win = new BrowserWindow({
    width: 1180, height: 780, minWidth: 1000, minHeight: 680,
    backgroundColor: nativeTheme.shouldUseDarkColors ? THEME_BG.dark : THEME_BG.light,
    show: false,
    title: APP_NAME,
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    titleBarStyle: 'hidden',
    titleBarOverlay: Object.assign({ height: 46 }, nativeTheme.shouldUseDarkColors ? THEME_TITLEBAR.dark : THEME_TITLEBAR.light),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
      offscreen: IS_SMOKE
    }
  });
  win.setMenuBarVisibility(false);
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.once('ready-to-show', () => { if (!IS_SMOKE) win.show(); });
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
  applyThemeSource(localizer.getSettings().theme || 'system');
}

const gotLock = IS_SMOKE ? true : app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); }
  });
  app.whenReady().then(() => {
    initServices();
    createWindow();
    nativeTheme.on('updated', applyWindowTheme);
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
  else if (which === 'logs') target = logDir();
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
  for (const k of ['autoLaunchAfterApply', 'autoLaunchAfterRestore', 'autoCloseCapy', 'capyDir', 'theme']) {
    if (patch && Object.prototype.hasOwnProperty.call(patch, k)) allowed[k] = patch[k];
  }
  if (allowed.theme !== undefined && !THEMES.has(allowed.theme)) delete allowed.theme;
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
  if (allowed.theme !== undefined) applyThemeSource(allowed.theme);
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
safeHandle('dict:all', () => dictionary.search({ query: '', filter: 'all', page: 1, pageSize: 1000000 }));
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
safeHandle('dict:setBatch', ({ entries }) => {
  if (!Array.isArray(entries)) throw new Error('缺少要导入的词条数据');
  const before = dictionary.effectiveDictionary();
  const summary = { added: 0, updated: 0, skipped: 0, failed: 0, errors: [] };
  for (const item of entries) {
    const en = String((item && item.en) || '').trim();
    const zh = String((item && item.zh) || '').trim();
    if (!en || !zh) { summary.failed += 1; continue; }
    if (before[en] === zh) { summary.skipped += 1; continue; }
    const existed = Object.prototype.hasOwnProperty.call(before, en);
    try {
      dictionary.setOverride(en, zh);
      if (existed) summary.updated += 1; else summary.added += 1;
      before[en] = zh;
    } catch (e) {
      summary.failed += 1;
      if (summary.errors.length < 5) summary.errors.push(`${en}：${e.message}`);
    }
  }
  const tail = summary.failed ? ` / 失败 ${summary.failed} 条` : '';
  log('info', `批量导入：新增 ${summary.added} 条 / 覆盖 ${summary.updated} 条 / 跳过 ${summary.skipped} 条${tail}`);
  return { summary, stats: dictionary.meta(), status: localizer.status() };
});
safeHandle('dict:removeBatch', ({ ens }) => {
  const keys = Array.isArray(ens) ? ens.map((k) => String(k)) : [];
  let removed = 0;
  for (const en of keys) {
    if (Object.prototype.hasOwnProperty.call(dictionary.getOverrides(), en)) { dictionary.removeOverride(en); removed += 1; }
  }
  log('info', `批量删除自定义词条：${removed} 条`);
  return { removed, stats: dictionary.meta(), status: localizer.status() };
});
safeHandle('dict:importFile', async () => {
  const res = await dialog.showOpenDialog(win, {
    title: '选择要导入的词典文件',
    properties: ['openFile'],
    filters: [{ name: '词典文件', extensions: ['json', 'csv', 'txt'] }, { name: '所有文件', extensions: ['*'] }]
  });
  if (res.canceled || !res.filePaths.length) return { canceled: true };
  const filePath = res.filePaths[0];
  const text = fs.readFileSync(filePath, 'utf8');
  log('info', `已读取导入文件：${filePath}`);
  return { canceled: false, path: filePath, name: path.basename(filePath), text };
});
safeHandle('dict:saveFile', async ({ defaultName, format, text }) => {
  if (typeof text !== 'string' || !text.length) throw new Error('没有可导出的内容');
  const isCsv = String(format || '').toLowerCase() === 'csv';
  const res = await dialog.showSaveDialog(win, {
    title: isCsv ? '导出词典（CSV）' : '导出词典（JSON）',
    defaultPath: path.join(app.getPath('downloads') || dataDir(), defaultName || (isCsv ? 'capy-zh-dict.csv' : 'capy-zh-dict.json')),
    filters: isCsv ? [{ name: 'CSV 文件', extensions: ['csv'] }] : [{ name: 'JSON 文件', extensions: ['json'] }]
  });
  if (res.canceled || !res.filePath) return { canceled: true };
  const target = path.extname(res.filePath) ? res.filePath : `${res.filePath}${isCsv ? '.csv' : '.json'}`;
  const body = isCsv && !text.startsWith('\ufeff') ? `\ufeff${text}` : text;
  fs.writeFileSync(target, body, 'utf8');
  log('success', `已导出词典（${isCsv ? 'CSV' : 'JSON'}）：${target}`);
  return { canceled: false, path: target };
});
safeHandle('logs:export', async () => {
  const res = await dialog.showSaveDialog(win, {
    title: '导出运行日志',
    defaultPath: path.join(app.getPath('downloads') || dataDir(), `capy-zh-logs-${new Date().toISOString().slice(0, 10)}.txt`),
    filters: [{ name: '文本文件', extensions: ['txt'] }]
  });
  if (res.canceled || !res.filePath) return { canceled: true };
  const target = path.extname(res.filePath) ? res.filePath : `${res.filePath}.txt`;
  const body = readLogText();
  fs.writeFileSync(target, body, 'utf8');
  log('info', `已导出日志：${target}`);
  return { canceled: false, path: target };
});
