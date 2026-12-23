'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { execFile, execFileSync, spawn } = require('child_process');
const { promisify } = require('util');
const runtime = require('./runtime.cjs');

const execFileAsync = promisify(execFile);

const EXE_NAME = 'Capy.exe';
const REL_ACQ = path.join('resources', 'renderer', 'acquisition.v1.js');
const REL_ASAR = path.join('resources', 'app.asar');
const TMP_SUFFIX = '.capyzh.tmp';
const BAK_SUFFIX = '.capyzh.bak';
const MIN_ORIGINAL_BYTES = 50000;
const BACKUP_FILE_RE = /^acquisition-.*\.js$/;

function sha256(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }
function cleanEnv() {
  const env = Object.assign({}, process.env);
  delete env.ELECTRON_RUN_AS_NODE;
  return env;
}
function shortHash(buf) { return buf ? sha256(buf).slice(0, 12) : '(缺失)'; }

function readAsarPackage(asarPath) {
  let fd;
  const prevNoAsar = process.noAsar;
  process.noAsar = true; // Electron patches fs for *.asar paths; read the archive as a plain file here
  try {
    fd = fs.openSync(asarPath, 'r');
    const b = Buffer.alloc(16);
    fs.readSync(fd, b, 0, 16, 0);
    const headerStringSize = b.readUInt32LE(12);
    if (!headerStringSize || headerStringSize > 64 * 1024 * 1024) return null;
    const hb = Buffer.alloc(headerStringSize);
    fs.readSync(fd, hb, 0, headerStringSize, 16);
    const header = JSON.parse(hb.toString('utf8'));
    const entry = header.files && header.files['package.json'];
    if (!entry || entry.files) return null;
    const base = 8 + b.readUInt32LE(4);
    const buf = Buffer.alloc(entry.size);
    fs.readSync(fd, buf, 0, entry.size, base + Number(entry.offset));
    return JSON.parse(buf.toString('utf8'));
  } catch (e) {
    return null;
  } finally {
    if (fd !== undefined) { try { fs.closeSync(fd); } catch (e) {} }
    process.noAsar = prevNoAsar;
  }
}

function parseTasklistCsv(out) {
  return String(out || '').split(/\r?\n/).map(l => l.trim()).filter(l => /^"Capy\.exe"/i.test(l)).map(l => {
    const m = /^"Capy\.exe","(\d+)"/i.exec(l);
    return m ? Number(m[1]) : null;
  }).filter(Boolean);
}

function tasklistArgs() {
  return ['/FI', 'IMAGENAME eq Capy.exe', '/FO', 'CSV', '/NH'];
}

function listCapyProcesses() {
  try {
    return parseTasklistCsv(execFileSync('tasklist', tasklistArgs(), { encoding: 'utf8', timeout: 8000, windowsHide: true }));
  } catch (e) { return []; }
}

async function listCapyProcessesAsync() {
  try {
    const { stdout } = await execFileAsync('tasklist', tasklistArgs(), { encoding: 'utf8', timeout: 8000, windowsHide: true });
    return parseTasklistCsv(stdout);
  } catch (e) { return []; }
}

function killCapy() {
  try {
    execFileSync('taskkill', ['/F', '/T', '/IM', 'Capy.exe'], { encoding: 'utf8', timeout: 12000, windowsHide: true });
  } catch (e) { /* already gone */ }
  const sleeper = new Int32Array(new SharedArrayBuffer(4));
  const deadline = Date.now() + 6000;
  while (Date.now() < deadline) {
    if (listCapyProcesses().length === 0) return true;
    Atomics.wait(sleeper, 0, 0, 250);
  }
  return listCapyProcesses().length === 0;
}

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function killCapyAsync() {
  try {
    await execFileAsync('taskkill', ['/F', '/T', '/IM', 'Capy.exe'], { encoding: 'utf8', timeout: 12000, windowsHide: true });
  } catch (e) { /* already gone */ }
  const deadline = Date.now() + 6000;
  while (Date.now() < deadline) {
    if ((await listCapyProcessesAsync()).length === 0) return true;
    await delay(250);
  }
  return (await listCapyProcessesAsync()).length === 0;
}

function launchCapy(dir) {
  const exe = path.join(dir, EXE_NAME);
  if (!fs.existsSync(exe)) throw new Error('找不到 Capy.exe');
  const child = spawn(exe, [], { cwd: dir, detached: true, stdio: 'ignore', env: cleanEnv() });
  child.unref();
  return true;
}

function defaultDeps() {
  return {
    fs,
    readPackage: (dir) => readAsarPackage(path.join(dir, REL_ASAR)),
    exeVersion: (exePath) => {
      try {
        const out = execFileSync('powershell', ['-NoProfile', '-Command', `(Get-Item -LiteralPath '${String(exePath).replace(/'/g, "''")}').VersionInfo.ProductVersion`], { encoding: 'utf8', timeout: 8000, windowsHide: true });
        return out.trim().replace(/(\.\d+)\.0$/, '$1') || null;
      } catch (e) { return null; }
    },
    now: () => new Date().toISOString(),
    procs: {
      listSync: listCapyProcesses,
      list: listCapyProcessesAsync,
      killSync: killCapy,
      kill: killCapyAsync,
      launch: launchCapy
    }
  };
}

const PERMISSION_CODES = new Set(['EPERM', 'EACCES']);

function fsError(err, { dir, action = '写入' } = {}) {
  const src = err instanceof Error ? err : new Error(String(err));
  const code = src.code || null;
  const where = dir ? `路径：${dir}` : '';
  let message;
  if (PERMISSION_CODES.has(code)) {
    message = `${action}失败：没有写入权限（${code}）。目录受保护或文件为只读，请以管理员身份运行本工具，或在“设置”中把 Capy 安装到用户目录（如 %LOCALAPPDATA%\\Programs\\Capy）。${where}`;
  } else if (code === 'EBUSY') {
    message = `${action}失败：文件正被占用（EBUSY），请完全退出 Capy（包括系统托盘）后重试。${where}`;
  } else if (code === 'ENOSPC') {
    message = `${action}失败：磁盘空间不足。${where}`;
  } else if (code === 'ENOENT') {
    message = `${action}失败：路径不存在。${where}`;
  } else {
    message = `${action}失败：${src.message}`;
  }
  const out = new Error(message);
  out.code = code;
  out.cause = src;
  out.path = dir || null;
  return out;
}

class CapyLocalizer {
  constructor({ dataDir, dictionary, deps } = {}) {
    this.deps = defaultDeps();
    if (deps) {
      const { procs, ...rest } = deps;
      Object.assign(this.deps, rest);
      if (procs) Object.assign(this.deps.procs, procs);
    }
    this.fs = this.deps.fs;
    this.dataDir = dataDir;
    this.dictionary = dictionary;
    this.settingsPath = path.join(dataDir, 'settings.json');
    this.statePath = path.join(dataDir, 'state.json');
    this.backupDir = path.join(dataDir, 'backups');
    this.fs.mkdirSync(this.backupDir, { recursive: true });
    this.settings = this.readJson(this.settingsPath, {
      capyDir: '', autoLaunchAfterApply: true, autoLaunchAfterRestore: false, autoCloseCapy: true
    });
  }

  readJson(file, fallback) {
    try { return Object.assign({}, fallback, JSON.parse(this.fs.readFileSync(file, 'utf8'))); }
    catch (e) { return Object.assign({}, fallback); }
  }
  writeJson(file, data) {
    this.fs.mkdirSync(path.dirname(file), { recursive: true });
    try { this.fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8'); }
    catch (e) { throw fsError(e, { dir: path.dirname(file), action: '保存配置' }); }
  }

  getSettings() { return Object.assign({}, this.settings); }
  saveSettings(patch) {
    const next = Object.assign({}, this.settings, patch || {});
    next.capyDir = String(next.capyDir || '').trim();
    this.settings = next;
    this.writeJson(this.settingsPath, next);
    return this.getSettings();
  }
  getState() { return this.readJson(this.statePath, {}); }
  saveState(state) { this.writeJson(this.statePath, state); }

  candidateDirs() {
    const list = [];
    if (this.settings.capyDir) list.push(this.settings.capyDir);
    const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    list.push(path.join(local, 'Programs', 'Capy'));
    if (process.env.ProgramFiles) list.push(path.join(process.env.ProgramFiles, 'Capy'));
    if (process.env['ProgramFiles(x86)']) list.push(path.join(process.env['ProgramFiles(x86)'], 'Capy'));
    return [...new Set(list)];
  }

  findCapyDir() {
    for (const dir of this.candidateDirs()) {
      try {
        if (this.fs.existsSync(path.join(dir, EXE_NAME)) && this.fs.existsSync(path.join(dir, REL_ACQ))) return dir;
      } catch (e) {}
    }
    return null;
  }

  infoForDir(dir) {
    const pkg = this.deps.readPackage(dir);
    let version = pkg && pkg.version ? pkg.version : null;
    if (!version) {
      try { version = this.deps.exeVersion(path.join(dir, EXE_NAME)) || null; } catch (e) {}
    }
    return { version: version || '未知', publisher: (pkg && pkg.author) || 'Scrapybara, Inc.' };
  }

  normalizeVersion(v) { return String(v || '').replace(/(\.\d+)\.0$/, '$1'); }

  isWritableDir(dir) {
    if (!dir) return false;
    try { this.fs.accessSync(dir, fs.constants.W_OK); } catch (e) { return false; }
    const acqPath = path.join(dir, REL_ACQ);
    try {
      if (this.fs.existsSync(acqPath)) this.fs.accessSync(acqPath, fs.constants.W_OK);
    } catch (e) { return false; }
    return true;
  }

  permissionError(dir) {
    const e = new Error(`没有写入权限：${dir} 受保护或文件为只读。请以管理员身份运行本工具，或在“设置”中把 Capy 安装到用户目录（如 %LOCALAPPDATA%\\Programs\\Capy）。`);
    e.code = 'EACCES';
    e.path = dir;
    return e;
  }

  backupFileFor(version) { return path.join(this.backupDir, `acquisition-${String(version).replace(/[^\w.\-]/g, '_')}.js`); }
  backupMetaFor(version) { return path.join(this.backupDir, `acquisition-${String(version).replace(/[^\w.\-]/g, '_')}.json`); }

  backupVersionFromName(name) { return String(name).replace(/^acquisition-/, '').replace(/\.js$/, ''); }

  verifyBackup(version) {
    let versionKey = version;
    if (versionKey === undefined || versionKey === null || versionKey === '') {
      const dir = this.findCapyDir();
      versionKey = dir ? this.infoForDir(dir).version : '';
    }
    const file = this.backupFileFor(versionKey);
    const metaPath = this.backupMetaFor(versionKey);
    const out = {
      version: String(versionKey), path: file, metaPath, exists: false, valid: false,
      sha256: null, expected: null, actual: null, size: null, savedAt: null, error: null
    };
    let meta = null;
    try { meta = JSON.parse(this.fs.readFileSync(metaPath, 'utf8')); }
    catch (e) { out.error = '缺少备份元数据'; }
    let buf = null;
    try { buf = this.fs.readFileSync(file); out.exists = true; }
    catch (e) { if (!out.error) out.error = '备份文件不存在'; }
    if (buf) { out.actual = sha256(buf); out.sha256 = out.actual; out.size = buf.length; }
    if (meta) {
      out.expected = meta.sha256 || null;
      out.savedAt = meta.savedAt || null;
      if (meta.version) out.version = meta.version;
      if (out.size === null && meta.size != null) out.size = meta.size;
    }
    out.valid = !!buf && !!meta && !!out.expected && out.expected === out.actual;
    if (out.valid) out.error = null;
    return out;
  }

  listBackups() {
    let names = [];
    try { names = this.fs.readdirSync(this.backupDir); } catch (e) { return []; }
    const rows = [];
    for (const name of names) {
      if (!BACKUP_FILE_RE.test(name)) continue;
      const file = path.join(this.backupDir, name);
      const metaPath = file.replace(/\.js$/, '.json');
      let meta = null;
      try { meta = JSON.parse(this.fs.readFileSync(metaPath, 'utf8')); } catch (e) {}
      let buf = null;
      try { buf = this.fs.readFileSync(file); } catch (e) {}
      let savedAt = meta && meta.savedAt ? meta.savedAt : null;
      if (!savedAt) {
        try { savedAt = this.fs.statSync(file).mtime.toISOString(); } catch (e) { savedAt = null; }
      }
      rows.push({
        version: (meta && meta.version) || this.backupVersionFromName(name),
        path: file,
        sha256: buf ? sha256(buf) : null,
        size: buf ? buf.length : null,
        savedAt,
        valid: !!(buf && meta && meta.sha256 && meta.sha256 === sha256(buf))
      });
    }
    rows.sort((a, b) => String(b.savedAt || '').localeCompare(String(a.savedAt || '')) || String(b.version).localeCompare(String(a.version)));
    return rows;
  }

  pruneBackups({ keepLatest } = {}) {
    const limit = Number.isFinite(keepLatest) ? Math.max(0, Math.floor(keepLatest)) : Infinity;
    const all = this.listBackups();
    const kept = limit === Infinity ? all : all.slice(0, limit);
    const keptPaths = new Set(kept.map(r => r.path));
    const removed = [];
    for (const row of all) {
      if (keptPaths.has(row.path)) continue;
      try { this.fs.unlinkSync(row.path); } catch (e) {}
      try { this.fs.unlinkSync(row.path.replace(/\.js$/, '.json')); } catch (e) {}
      removed.push(row.version);
    }
    return { keepLatest: limit === Infinity ? null : limit, kept, removed };
  }

  status() {
    return this._buildStatus(this.deps.procs.listSync().length > 0);
  }

  async statusAsync() {
    return this._buildStatus((await this.deps.procs.list()).length > 0);
  }

  _buildStatus(running) {
    const dir = this.findCapyDir();
    const state = this.getState();
    const meta = this.dictionary.meta();
    const result = {
      capy: {
        installed: !!dir, dir: dir || this.settings.capyDir || '', exePath: dir ? path.join(dir, EXE_NAME) : '',
        version: null, running, status: 'not_installed', statusText: '未检测到 Capy',
        writable: false, fileChanged: false,
        appliedAt: state.appliedAt || null, appliedVersion: state.capyVersion || null,
        patchedEntries: state.entries || null, dictChanged: false, backupReady: false, backupVersion: null, fileSize: null
      },
      dict: meta,
      tool: { version: '1.0.0', dataDir: this.dataDir, backupDir: this.backupDir }
    };
    if (!dir) return result;

    const info = this.infoForDir(dir);
    const c = result.capy;
    c.version = info.version;
    c.writable = this.isWritableDir(dir);

    const acqPath = path.join(dir, REL_ACQ);
    let buf = null;
    try { buf = this.fs.readFileSync(acqPath); } catch (e) {}
    const content = buf ? buf.toString('utf8') : '';
    c.fileSize = buf ? buf.length : null;
    const currentHash = buf ? sha256(buf) : null;
    const injected = runtime.parseInjectedMeta(content);

    const backup = this.verifyBackup(info.version);
    c.backupReady = backup.valid;
    c.backupVersion = backup.exists ? backup.version : null;

    const versionShifted = !!(state.capyVersion && this.normalizeVersion(state.capyVersion) !== this.normalizeVersion(info.version));

    if (injected) {
      c.patchedEntries = injected.entries;
      if (state.sha256Patched && currentHash !== state.sha256Patched) {
        c.fileChanged = true;
        c.status = 'needs_reapply'; c.statusText = '界面脚本已被外部修改，建议重新应用';
      } else if (versionShifted) {
        c.status = 'needs_reapply'; c.statusText = 'Capy 已更新，需要重新应用';
      } else if (!c.backupReady) {
        c.status = 'needs_reapply'; c.statusText = '已汉化，但原版备份缺失，建议重新应用以重建备份';
      } else if (state.dictHash && state.dictHash !== this.dictionary.hash()) {
        c.status = 'dict_changed'; c.statusText = '词典有更新，可重新应用';
      } else if (running) {
        c.status = 'localized'; c.statusText = '已汉化（Capy 正在运行）';
      } else {
        c.status = 'localized'; c.statusText = '已汉化';
      }
    } else if (versionShifted) {
      c.status = 'updated'; c.statusText = 'Capy 已更新，汉化已失效';
    } else if (state.appliedAt) {
      const intact = !state.sha256Original || !currentHash || currentHash === state.sha256Original;
      if (!intact) {
        c.fileChanged = true;
        c.status = 'needs_reapply'; c.statusText = '界面脚本已被外部修改（与备份不一致），建议重新应用';
      } else {
        c.status = 'restored'; c.statusText = '未汉化（已还原原版）';
      }
    } else if (state.restoredAt) {
      c.status = 'restored'; c.statusText = '未汉化（已还原原版）';
    } else {
      c.status = 'not_localized'; c.statusText = '未汉化';
    }
    return result;
  }

  setCapyDir(dir) {
    const d = String(dir || '').trim().replace(/[\\/]+$/, '');
    if (d && (!this.fs.existsSync(path.join(d, EXE_NAME)) || !this.fs.existsSync(path.join(d, REL_ACQ)))) {
      throw new Error('该目录不是有效的 Capy 安装目录（需要包含 Capy.exe 和 resources\\renderer\\acquisition.v1.js）');
    }
    this.saveSettings({ capyDir: d });
    return this.status();
  }

  _prepare(dir, onProgress, { requireWritable = true } = {}) {
    if (!dir) throw new Error('未找到 Capy 安装目录，请先在“设置”中指定');
    const acqPath = path.join(dir, REL_ACQ);
    if (!this.fs.existsSync(acqPath)) throw new Error('找不到 Capy 界面脚本：' + acqPath);
    if (requireWritable && !this.isWritableDir(dir)) throw this.permissionError(dir);
    const info = this.infoForDir(dir);
    let raw;
    try { raw = this.fs.readFileSync(acqPath, 'utf8'); }
    catch (e) { throw fsError(e, { dir, action: '读取界面脚本' }); }
    const wasPatched = runtime.hasInjection(raw);
    const original = wasPatched ? runtime.stripInjection(raw) : raw;
    if (Buffer.byteLength(original, 'utf8') < MIN_ORIGINAL_BYTES) throw new Error('界面脚本内容异常（体积过小），已中止以保护原文件');

    const bak = this.backupFileFor(info.version), bakMeta = this.backupMetaFor(info.version);
    const originalHash = sha256(Buffer.from(original, 'utf8'));
    const writeBackup = (content, meta) => {
      try {
        this.fs.writeFileSync(bak, content, 'utf8');
        this.writeJson(bakMeta, meta);
      } catch (e) { throw fsError(e, { dir: this.backupDir, action: '备份原版界面脚本' }); }
    };
    let pristine = null, pristineFrom = null;
    const tryBackup = (file, metaFile) => {
      try {
        if (!this.fs.existsSync(file) || !this.fs.existsSync(metaFile)) return null;
        const bm = JSON.parse(this.fs.readFileSync(metaFile, 'utf8'));
        const bcontent = this.fs.readFileSync(file);
        if (bm.sha256 === sha256(bcontent)) return bcontent.toString('utf8');
      } catch (e) {}
      return null;
    };
    // 1) exact backup for this version
    pristine = tryBackup(bak, bakMeta); if (pristine !== null) pristineFrom = bak;
    // 2) fallback: an older backup of the same normalized version (e.g. "0.13.2.0" vs "0.13.2"), or one matching the stripped content
    if (pristine === null) {
      let names = [];
      try { names = this.fs.readdirSync(this.backupDir).filter(f => BACKUP_FILE_RE.test(f)).sort().reverse(); } catch (e) {}
      for (const n of names) {
        const f = path.join(this.backupDir, n), m = f.replace(/\.js$/, '.json');
        if (!this.fs.existsSync(m)) continue;
        let bm; try { bm = JSON.parse(this.fs.readFileSync(m, 'utf8')); } catch (e) { continue; }
        const cand = tryBackup(f, m);
        if (cand === null) continue;
        if (this.normalizeVersion(bm.version) === this.normalizeVersion(info.version) || sha256(Buffer.from(cand, 'utf8')) === originalHash) {
          pristine = cand; pristineFrom = f;
          // promote it to this version's canonical backup file
          if (f !== bak) { writeBackup(cand, { version: info.version, sha256: sha256(Buffer.from(cand, 'utf8')), size: Buffer.byteLength(cand, 'utf8'), savedAt: this.deps.now(), source: acqPath, migratedFrom: n }); }
          break;
        }
      }
    }
    if (pristine === null) {
      // first time for this version (or backup missing): keep the un-injected content as the new backup
      writeBackup(original, { version: info.version, sha256: originalHash, size: Buffer.byteLength(original, 'utf8'), savedAt: this.deps.now(), source: acqPath });
      pristine = original;
      if (onProgress) onProgress({ step: 'backup', percent: 18, message: `已备份原版界面脚本（版本 ${info.version}）` });
    } else if (onProgress) {
      onProgress({ step: 'backup', percent: 18, message: `原版备份已存在（版本 ${info.version}）` });
    }
    return { dir, acqPath, info, raw, wasPatched, original: pristine, backupPath: bak };
  }

  _writeAtomic(targetPath, content, { action = '写入' } = {}) {
    const f = this.fs;
    const dir = path.dirname(targetPath);
    const expected = Buffer.from(String(content), 'utf8');
    const tmp = targetPath + TMP_SUFFIX;
    const bak = targetPath + BAK_SUFFIX;
    const drop = (p) => { try { f.unlinkSync(p); } catch (e) {} };
    const readTarget = () => { try { return f.readFileSync(targetPath); } catch (e) { return null; } };
    const restored = (prev) => {
      const now = readTarget();
      if (prev === null) return now === null;
      return !!now && now.equals(prev);
    };
    const prev = readTarget();

    // 1. write the new content to a temp file and verify it before touching the real file
    try {
      f.writeFileSync(tmp, expected);
      if (!f.readFileSync(tmp).equals(expected)) throw new Error('临时文件内容校验失败');
    } catch (e) {
      drop(tmp);
      throw fsError(e, { dir, action });
    }

    // 2. keep the current bytes aside, then overwrite
    try {
      if (prev !== null) {
        f.writeFileSync(bak, prev);
        if (!f.readFileSync(bak).equals(prev)) throw new Error('回滚备份文件校验失败');
      }
      f.copyFileSync(tmp, targetPath);
    } catch (e) {
      drop(tmp);
      let rolledBack = false;
      if (prev !== null && !restored(prev)) {
        try { f.writeFileSync(targetPath, prev); } catch (e2) {}
        rolledBack = restored(prev);
        if (rolledBack) drop(bak);
      }
      const fe = fsError(e, { dir, action });
      if (rolledBack) fe.message += '（已自动回滚到写入前的原文件）';
      fe.rolledBack = rolledBack;
      throw fe;
    }

    // 3. read back, roll back from the side file when the bytes do not match
    const written = readTarget();
    drop(tmp);
    if (written && written.equals(expected)) {
      drop(bak);
      return { ok: true, sha256: sha256(expected), size: expected.length };
    }
    let rolledBack = false;
    if (prev !== null) {
      try { f.writeFileSync(targetPath, prev); } catch (e) {}
      rolledBack = restored(prev);
      if (rolledBack) drop(bak);
    }
    const err = new Error(rolledBack
      ? `${action}校验失败（回读内容与预期不一致，写入 ${shortHash(written)}，预期 ${shortHash(expected)}），已自动回滚到写入前的原文件（${shortHash(prev)}）`
      : `${action}校验失败（回读内容与预期不一致），且自动回滚未成功；写入前的原文件留在 ${bak}，请手动恢复或重新安装 Capy`);
    err.code = 'EVERIFY';
    err.rolledBack = rolledBack;
    err.path = targetPath;
    throw err;
  }

  _ensureClosedSync({ emit, percent }) {
    if (this.deps.procs.listSync().length === 0) return;
    if (!this.settings.autoCloseCapy) throw new Error('Capy 正在运行，请先完全退出 Capy（包括系统托盘）后再试');
    if (emit) emit({ step: 'close', percent, message: '正在关闭 Capy…' });
    if (!this.deps.procs.killSync()) throw new Error('无法关闭 Capy，请手动退出 Capy（包括系统托盘）后重试');
  }

  async _ensureClosedAsync({ emit, percent }) {
    if ((await this.deps.procs.list()).length === 0) return;
    if (!this.settings.autoCloseCapy) throw new Error('Capy 正在运行，请先完全退出 Capy（包括系统托盘）后再试');
    if (emit) emit({ step: 'close', percent, message: '正在关闭 Capy…' });
    if (!(await this.deps.procs.kill())) throw new Error('无法关闭 Capy，请手动退出 Capy（包括系统托盘）后重试');
  }

  _launchIfNeededSync({ dir, setting, emit, percent, message }) {
    if (!this.settings[setting]) return false;
    if (this.deps.procs.listSync().length > 0) return false;
    if (emit) emit({ step: 'launch', percent, message });
    try { this.deps.procs.launch(dir); return true; } catch (e) { return false; }
  }

  async _launchIfNeededAsync({ dir, setting, emit, percent, message }) {
    if (!this.settings[setting]) return false;
    if ((await this.deps.procs.list()).length > 0) return false;
    if (emit) emit({ step: 'launch', percent, message });
    try { this.deps.procs.launch(dir); return true; } catch (e) { return false; }
  }

  // apply/restore 的流程写成生成器：同步入口与异步入口共用同一套业务步骤，只有进程操作在 yield 处切换实现。
  *_applyFlow({ onProgress } = {}) {
    const emit = (p) => { if (onProgress) onProgress(p); };
    emit({ step: 'detect', percent: 6, message: '正在检测 Capy 安装…' });
    const dir = this.findCapyDir();
    const prep = this._prepare(dir, emit);
    const { acqPath, info, original } = prep;
    yield { type: 'ensureClosed', emit, percent: 28 };

    emit({ step: 'build', percent: 48, message: '正在生成中文运行时与词典…' });
    const dict = this.dictionary.effectiveDictionary();
    const rules = this.dictionary.base.rules || [];
    const meta = { version: runtime.RUNTIME_VERSION, entries: Object.keys(dict).length, rules: rules.length, generatedAt: this.deps.now() };
    const runtimeSource = runtime.buildRuntimeSource(dict, rules, meta);
    const next = original.replace(/\s*$/, '\n') + '\n' + runtimeSource + '\n';
    const patchedHash = sha256(Buffer.from(next, 'utf8'));

    emit({ step: 'write', percent: 72, message: '正在写入汉化脚本…' });
    this._writeAtomic(acqPath, next, { action: '写入汉化脚本' });
    const prev = this.getState();
    this.saveState({
      appliedAt: this.deps.now(), capyVersion: info.version, dictVersion: this.dictionary.meta().version,
      dictHash: this.dictionary.hash(), entries: Object.keys(dict).length, rules: rules.length,
      sha256Original: sha256(Buffer.from(original, 'utf8')), sha256Patched: patchedHash,
      capyDir: dir, backupPath: prep.backupPath, previousAppliedAt: prev.appliedAt || null
    });

    emit({ step: 'verify', percent: 88, message: '写入校验通过，汉化已生效' });
    const launched = yield { type: 'launchIfNeeded', dir, setting: 'autoLaunchAfterApply', emit, percent: 94, message: '正在启动 Capy…' };
    emit({ step: 'done', percent: 100, message: launched ? '汉化完成，Capy 已启动' : '汉化完成，重新打开 Capy 即可看到中文界面' });
    return { ok: true, launched, version: info.version, entries: Object.keys(dict).length, rules: rules.length, status: this.status() };
  }

  *_restoreFlow({ onProgress } = {}) {
    const emit = (p) => { if (onProgress) onProgress(p); };
    emit({ step: 'detect', percent: 8, message: '正在检测 Capy 安装…' });
    const dir = this.findCapyDir();
    const prep = this._prepare(dir, null);
    const { acqPath, original, wasPatched } = prep;
    yield { type: 'ensureClosed', emit, percent: 30 };

    emit({ step: 'write', percent: 60, message: '正在还原原版界面脚本…' });
    this._writeAtomic(acqPath, original, { action: '还原原版' });
    const check = this.fs.readFileSync(acqPath, 'utf8');
    if (runtime.hasInjection(check)) throw new Error('还原校验失败，文件仍包含汉化标记');
    const state = this.getState();
    this.saveState(Object.assign({}, state, {
      appliedAt: null, restoredAt: this.deps.now(), sha256Restored: sha256(Buffer.from(original, 'utf8'))
    }));

    emit({ step: 'verify', percent: 86, message: '校验通过，已恢复为英文原版' });
    const launched = yield { type: 'launchIfNeeded', dir, setting: 'autoLaunchAfterRestore', emit, percent: 96, message: '正在启动 Capy…' };
    emit({ step: 'done', percent: 100, message: wasPatched ? '已还原为英文原版' : '当前已是英文原版，无需还原' });
    return { ok: true, launched, wasPatched, status: this.status() };
  }

  _syncStep(step) {
    if (step.type === 'ensureClosed') { this._ensureClosedSync(step); return undefined; }
    if (step.type === 'launchIfNeeded') return this._launchIfNeededSync(step);
    return undefined;
  }

  async _asyncStep(step) {
    if (step.type === 'ensureClosed') { await this._ensureClosedAsync(step); return undefined; }
    if (step.type === 'launchIfNeeded') return this._launchIfNeededAsync(step);
    return undefined;
  }

  _driveSync(flow) {
    let input;
    for (;;) {
      const { value, done } = flow.next(input);
      if (done) return value;
      input = this._syncStep(value);
    }
  }

  async _driveAsync(flow) {
    let input;
    for (;;) {
      const { value, done } = flow.next(input);
      if (done) return value;
      input = await this._asyncStep(value);
    }
  }

  apply(options) { return this._driveSync(this._applyFlow(options)); }
  applyAsync(options) { return this._driveAsync(this._applyFlow(options)); }
  restore(options) { return this._driveSync(this._restoreFlow(options)); }
  restoreAsync(options) { return this._driveAsync(this._restoreFlow(options)); }
}

module.exports = {
  CapyLocalizer,
  listCapyProcesses,
  listCapyProcessesAsync,
  killCapy,
  killCapyAsync,
  launchCapy,
  defaultDeps
};
