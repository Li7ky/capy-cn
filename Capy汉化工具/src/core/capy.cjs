'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { execFileSync, spawn } = require('child_process');
const runtime = require('./runtime.cjs');

const EXE_NAME = 'Capy.exe';
const REL_ACQ = path.join('resources', 'renderer', 'acquisition.v1.js');
const REL_ASAR = path.join('resources', 'app.asar');

function sha256(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }
function cleanEnv() {
  const env = Object.assign({}, process.env);
  delete env.ELECTRON_RUN_AS_NODE;
  return env;
}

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

function listCapyProcesses() {
  try {
    const out = execFileSync('tasklist', ['/FI', 'IMAGENAME eq Capy.exe', '/FO', 'CSV', '/NH'], { encoding: 'utf8', timeout: 8000, windowsHide: true });
    return out.split(/\r?\n/).map(l => l.trim()).filter(l => /^"Capy\.exe"/i.test(l)).map(l => {
      const m = /^"Capy\.exe","(\d+)"/i.exec(l);
      return m ? Number(m[1]) : null;
    }).filter(Boolean);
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

function launchCapy(dir) {
  const exe = path.join(dir, EXE_NAME);
  if (!fs.existsSync(exe)) throw new Error('找不到 Capy.exe');
  const child = spawn(exe, [], { cwd: dir, detached: true, stdio: 'ignore', env: cleanEnv() });
  child.unref();
  return true;
}

class CapyLocalizer {
  constructor({ dataDir, dictionary }) {
    this.dataDir = dataDir;
    this.dictionary = dictionary;
    this.settingsPath = path.join(dataDir, 'settings.json');
    this.statePath = path.join(dataDir, 'state.json');
    this.backupDir = path.join(dataDir, 'backups');
    fs.mkdirSync(this.backupDir, { recursive: true });
    this.settings = this.readJson(this.settingsPath, {
      capyDir: '', autoLaunchAfterApply: true, autoLaunchAfterRestore: false, autoCloseCapy: true
    });
  }

  readJson(file, fallback) {
    try { return Object.assign({}, fallback, JSON.parse(fs.readFileSync(file, 'utf8'))); }
    catch (e) { return Object.assign({}, fallback); }
  }
  writeJson(file, data) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8');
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
        if (fs.existsSync(path.join(dir, EXE_NAME)) && fs.existsSync(path.join(dir, REL_ACQ))) return dir;
      } catch (e) {}
    }
    return null;
  }

  infoForDir(dir) {
    const pkg = readAsarPackage(path.join(dir, REL_ASAR));
    let version = pkg && pkg.version ? pkg.version : null;
    if (!version) {
      try {
        const exeInfo = execFileSync('powershell', ['-NoProfile', '-Command', `(Get-Item -LiteralPath '${path.join(dir, EXE_NAME).replace(/'/g, "''")}').VersionInfo.ProductVersion`], { encoding: 'utf8', timeout: 8000, windowsHide: true });
        version = exeInfo.trim().replace(/(\.\d+)\.0$/, '$1') || null;
      } catch (e) {}
    }
    return { version: version || '未知', publisher: (pkg && pkg.author) || 'Scrapybara, Inc.' };
  }

  backupFileFor(version) { return path.join(this.backupDir, `acquisition-${String(version).replace(/[^\w.\-]/g, '_')}.js`); }
  backupMetaFor(version) { return path.join(this.backupDir, `acquisition-${String(version).replace(/[^\w.\-]/g, '_')}.json`); }

  status() {
    const dir = this.findCapyDir();
    const state = this.getState();
    const meta = this.dictionary.meta();
    const result = {
      capy: {
        installed: !!dir, dir: dir || this.settings.capyDir || '', exePath: dir ? path.join(dir, EXE_NAME) : '',
        version: null, running: listCapyProcesses().length > 0, status: 'not_installed', statusText: '未检测到 Capy',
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
    const acqPath = path.join(dir, REL_ACQ);
    let content = '';
    try { content = fs.readFileSync(acqPath, 'utf8'); } catch (e) {}
    c.fileSize = content ? Buffer.byteLength(content, 'utf8') : null;
    const injected = runtime.parseInjectedMeta(content);

    // is there a pristine backup for the current version?
    const bak = this.backupFileFor(info.version), bakMeta = this.backupMetaFor(info.version);
    if (fs.existsSync(bak)) {
      try {
        const bm = JSON.parse(fs.readFileSync(bakMeta, 'utf8'));
        c.backupReady = bm.sha256 === sha256(fs.readFileSync(bak));
        c.backupVersion = bm.version || info.version;
      } catch (e) { c.backupReady = false; }
    }

    if (injected) {
      c.patchedEntries = injected.entries;
      if (state.capyVersion && state.capyVersion !== info.version) {
        c.status = 'needs_reapply'; c.statusText = 'Capy 已更新，需要重新应用';
      } else if (state.dictHash && state.dictHash !== this.dictionary.hash()) {
        c.status = 'dict_changed'; c.statusText = '词典有更新，可重新应用';
      } else {
        c.status = 'localized'; c.statusText = '已汉化';
      }
    } else if (state.appliedAt && state.capyVersion && state.capyVersion !== info.version) {
      c.status = 'updated'; c.statusText = 'Capy 已更新，汉化已失效';
    } else if (state.appliedAt) {
      c.status = 'restored'; c.statusText = '未汉化（已还原原版）';
    } else {
      c.status = 'not_localized'; c.statusText = '未汉化';
    }
    return result;
  }

  setCapyDir(dir) {
    const d = String(dir || '').trim().replace(/[\\/]+$/, '');
    if (d && (!fs.existsSync(path.join(d, EXE_NAME)) || !fs.existsSync(path.join(d, REL_ACQ)))) {
      throw new Error('该目录不是有效的 Capy 安装目录（需要包含 Capy.exe 和 resources\\renderer\\acquisition.v1.js）');
    }
    this.saveSettings({ capyDir: d });
    return this.status();
  }

  _prepare(dir, onProgress) {
    if (!dir) throw new Error('未找到 Capy 安装目录，请先在“设置”中指定');
    const acqPath = path.join(dir, REL_ACQ);
    if (!fs.existsSync(acqPath)) throw new Error('找不到 Capy 界面脚本：' + acqPath);
    const info = this.infoForDir(dir);
    const raw = fs.readFileSync(acqPath, 'utf8');
    const wasPatched = runtime.hasInjection(raw);
    const original = wasPatched ? runtime.stripInjection(raw) : raw;
    if (Buffer.byteLength(original, 'utf8') < 50000) throw new Error('界面脚本内容异常（体积过小），已中止以保护原文件');

    const versionKey = String(info.version).replace(/[^\w.\-]/g, '_');
    const bak = this.backupFileFor(info.version), bakMeta = this.backupMetaFor(info.version);
    const normVer = (v) => String(v || '').replace(/(\.\d+)\.0$/, '$1');
    const originalHash = sha256(Buffer.from(original, 'utf8'));
    let pristine = null, pristineFrom = null;
    const tryBackup = (file, metaFile) => {
      try {
        if (!fs.existsSync(file) || !fs.existsSync(metaFile)) return null;
        const bm = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
        const bcontent = fs.readFileSync(file);
        if (bm.sha256 === sha256(bcontent)) return bcontent.toString('utf8');
      } catch (e) {}
      return null;
    };
    // 1) exact backup for this version
    pristine = tryBackup(bak, bakMeta); if (pristine !== null) pristineFrom = bak;
    // 2) fallback: an older backup of the same normalized version (e.g. "0.13.2.0" vs "0.13.2"), or one matching the stripped content
    if (pristine === null) {
      let names = [];
      try { names = fs.readdirSync(this.backupDir).filter(f => /^acquisition-.*\.js$/.test(f)).sort().reverse(); } catch (e) {}
      for (const n of names) {
        const f = path.join(this.backupDir, n), m = f.replace(/\.js$/, '.json');
        if (!fs.existsSync(m)) continue;
        let bm; try { bm = JSON.parse(fs.readFileSync(m, 'utf8')); } catch (e) { continue; }
        const cand = tryBackup(f, m);
        if (cand === null) continue;
        if (normVer(bm.version) === normVer(info.version) || sha256(Buffer.from(cand, 'utf8')) === originalHash) {
          pristine = cand; pristineFrom = f;
          // promote it to this version's canonical backup file
          if (f !== bak) { fs.writeFileSync(bak, cand, 'utf8'); this.writeJson(bakMeta, { version: info.version, sha256: sha256(Buffer.from(cand, 'utf8')), size: Buffer.byteLength(cand, 'utf8'), savedAt: new Date().toISOString(), source: acqPath, migratedFrom: n }); }
          break;
        }
      }
    }
    if (pristine === null) {
      // first time for this version (or backup missing): keep the un-injected content as the new backup
      fs.writeFileSync(bak, original, 'utf8');
      this.writeJson(bakMeta, { version: info.version, sha256: originalHash, size: Buffer.byteLength(original, 'utf8'), savedAt: new Date().toISOString(), source: acqPath });
      pristine = original;
      if (onProgress) onProgress({ step: 'backup', percent: 18, message: `已备份原版界面脚本（版本 ${info.version}）` });
    } else if (onProgress) {
      onProgress({ step: 'backup', percent: 18, message: `原版备份已存在（版本 ${info.version}）` });
    }
    return { dir, acqPath, info, raw, wasPatched, original: pristine, versionKey, backupPath: bak };
  }

  apply({ onProgress } = {}) {
    const dir = this.findCapyDir();
    const emit = (p) => { if (onProgress) onProgress(p); };
    emit({ step: 'detect', percent: 6, message: '正在检测 Capy 安装…' });
    const prep = this._prepare(dir, emit);
    const { acqPath, info, original } = prep;

    if (listCapyProcesses().length > 0) {
      if (!this.settings.autoCloseCapy) throw new Error('Capy 正在运行，请先完全退出 Capy（包括系统托盘）后再试');
      emit({ step: 'close', percent: 28, message: '正在关闭 Capy…' });
      killCapy();
    }

    emit({ step: 'build', percent: 48, message: '正在生成中文运行时与词典…' });
    const dict = this.dictionary.effectiveDictionary();
    const rules = this.dictionary.base.rules || [];
    const meta = { version: '1.0.0', entries: Object.keys(dict).length, rules: rules.length, generatedAt: new Date().toISOString() };
    const runtimeSource = runtime.buildRuntimeSource(dict, rules, meta);
    const next = original.replace(/\s*$/, '\n') + '\n' + runtimeSource + '\n';
    const patchedHash = sha256(Buffer.from(next, 'utf8'));

    emit({ step: 'write', percent: 72, message: '正在写入汉化脚本…' });
    const tmp = acqPath + '.capyzh.tmp';
    fs.writeFileSync(tmp, next, 'utf8');
    try { fs.copyFileSync(tmp, acqPath); } finally { try { fs.unlinkSync(tmp); } catch (e) {} }
    // verify
    const check = fs.readFileSync(acqPath, 'utf8');
    if (!runtime.hasInjection(check) || sha256(Buffer.from(check, 'utf8')) !== patchedHash) throw new Error('写入校验失败，请使用“还原原版”恢复');
    const prev = this.getState();
    this.saveState({
      appliedAt: new Date().toISOString(), capyVersion: info.version, dictVersion: this.dictionary.meta().version,
      dictHash: this.dictionary.hash(), entries: Object.keys(dict).length, rules: rules.length,
      sha256Original: sha256(Buffer.from(original, 'utf8')), sha256Patched: patchedHash,
      capyDir: dir, backupPath: prep.backupPath, previousAppliedAt: prev.appliedAt || null
    });

    emit({ step: 'verify', percent: 88, message: '写入校验通过，汉化已生效' });
    let launched = false;
    if (this.settings.autoLaunchAfterApply && listCapyProcesses().length === 0) {
      emit({ step: 'launch', percent: 94, message: '正在启动 Capy…' });
      try { launchCapy(dir); launched = true; } catch (e) {}
    }
    emit({ step: 'done', percent: 100, message: launched ? '汉化完成，Capy 已启动' : '汉化完成，重新打开 Capy 即可看到中文界面' });
    return { ok: true, launched, version: info.version, entries: Object.keys(dict).length, rules: rules.length, status: this.status() };
  }

  restore({ onProgress } = {}) {
    const dir = this.findCapyDir();
    const emit = (p) => { if (onProgress) onProgress(p); };
    emit({ step: 'detect', percent: 8, message: '正在检测 Capy 安装…' });
    const prep = this._prepare(dir, null);
    const { acqPath, info, original, wasPatched } = prep;
    if (listCapyProcesses().length > 0) {
      if (!this.settings.autoCloseCapy) throw new Error('Capy 正在运行，请先完全退出 Capy（包括系统托盘）后再试');
      emit({ step: 'close', percent: 30, message: '正在关闭 Capy…' });
      killCapy();
    }
    emit({ step: 'write', percent: 60, message: '正在还原原版界面脚本…' });
    const tmp = acqPath + '.capyzh.tmp';
    fs.writeFileSync(tmp, original, 'utf8');
    try { fs.copyFileSync(tmp, acqPath); } finally { try { fs.unlinkSync(tmp); } catch (e) {} }
    const check = fs.readFileSync(acqPath, 'utf8');
    if (runtime.hasInjection(check)) throw new Error('还原校验失败');
    const state = this.getState();
    this.saveState(Object.assign({}, state, { appliedAt: null, restoredAt: new Date().toISOString() }));
    emit({ step: 'verify', percent: 86, message: '校验通过，已恢复为英文原版' });
    let launched = false;
    if (this.settings.autoLaunchAfterRestore && listCapyProcesses().length === 0) {
      try { launchCapy(dir); launched = true; } catch (e) {}
    }
    emit({ step: 'done', percent: 100, message: wasPatched ? '已还原为英文原版' : '当前已是英文原版，无需还原' });
    return { ok: true, launched, wasPatched, status: this.status() };
  }
}

module.exports = { CapyLocalizer, listCapyProcesses, killCapy, launchCapy };
