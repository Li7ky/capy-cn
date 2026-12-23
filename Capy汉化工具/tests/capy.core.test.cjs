'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { CapyLocalizer } = require('../src/core/capy.cjs');

const h = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const ACQ = path.join('resources', 'renderer', 'acquisition.v1.js');
const START_MARK = '/* CAPY-ZH-CN:START';
const END_MARK = '/* CAPY-ZH-CN:END */';

function fakeOriginal(size = 62000) {
  let out = '/* fake acquisition.v1.js for tests */\n(function () {\n';
  let i = 0;
  while (Buffer.byteLength(out, 'utf8') < size) {
    out += `  var line${i++} = "${'x'.repeat(72)}";\n`;
  }
  return out + '})();\n';
}

function stubDictionary() {
  const dict = { 'New thread': '新建会话', Settings: '设置', Credits: '点数' };
  return {
    base: { rules: [{ pattern: '^New\\b', replace: '新建' }] },
    effectiveDictionary: () => Object.assign({}, dict),
    meta: () => ({ name: '测试词典', version: '1.0.0', entries: 3, rules: 1 }),
    hash: () => 'dict-hash-1'
  };
}

function makeWorld(t, { original = fakeOriginal(), deps = {} } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'capyzh-core-'));
  const dir = path.join(root, 'Capy');
  const acqPath = path.join(dir, ACQ);
  fs.mkdirSync(path.dirname(acqPath), { recursive: true });
  fs.writeFileSync(acqPath, original);
  fs.writeFileSync(path.join(dir, 'resources', 'app.asar'), Buffer.from('placeholder asar'));
  fs.writeFileSync(path.join(dir, 'Capy.exe'), 'stub exe');
  const dataDir = path.join(root, 'data');
  const base = Object.assign({
    readPackage: () => null,
    exeVersion: () => '0.13.2',
    procs: {
      listSync: () => [], list: async () => [],
      killSync: () => true, kill: async () => true, launch: () => true
    }
  }, deps);
  const localizer = new CapyLocalizer({ dataDir, dictionary: stubDictionary(), deps: base });
  localizer.saveSettings({ capyDir: dir, autoLaunchAfterApply: false, autoLaunchAfterRestore: false, autoCloseCapy: true });
  t.after(() => {
    for (const p of [acqPath, dir]) { try { fs.chmodSync(p, 0o666); } catch (e) {} }
    fs.rmSync(root, { recursive: true, force: true });
  });
  return { root, dir, acqPath, dataDir, localizer, original: Buffer.from(original, 'utf8') };
}

test('apply 注入成功、回读校验通过并登记备份', (t) => {
  const w = makeWorld(t);
  const before = w.localizer.status();
  assert.equal(before.capy.status, 'not_localized');
  assert.equal(before.capy.writable, true);
  assert.equal(before.capy.backupReady, false);

  const res = w.localizer.apply();
  assert.equal(res.ok, true);
  assert.equal(res.entries, 3);

  const content = fs.readFileSync(w.acqPath, 'utf8');
  assert.ok(content.includes(START_MARK));
  assert.ok(content.includes(END_MARK));
  assert.equal(w.localizer.getState().sha256Patched, h(Buffer.from(content, 'utf8')));
  assert.equal(fs.existsSync(w.acqPath + '.capyzh.tmp'), false);
  assert.equal(fs.existsSync(w.acqPath + '.capyzh.bak'), false);

  const backups = w.localizer.listBackups();
  assert.equal(backups.length, 1);
  assert.equal(backups[0].valid, true);
  assert.equal(backups[0].sha256, h(w.original));

  const after = w.localizer.status();
  assert.equal(after.capy.status, 'localized');
  assert.equal(after.capy.backupReady, true);
  assert.equal(after.capy.patchedEntries, 3);
});

test('apply 覆盖中途失败时自动回滚，文件哈希恢复原样', (t) => {
  const realFs = fs;
  let torn = false;
  const fsDeps = Object.assign({}, fs);
  fsDeps.copyFileSync = (src, dest, ...rest) => {
    if (!torn && String(dest).endsWith('acquisition.v1.js')) {
      torn = true;
      realFs.writeFileSync(dest, 'CORRUPTED-'.repeat(64)); // simulate a torn overwrite
      const e = new Error('simulated disk failure');
      e.code = 'EIO';
      throw e;
    }
    return realFs.copyFileSync(src, dest, ...rest);
  };
  const w = makeWorld(t, { deps: { fs: fsDeps } });

  assert.throws(() => w.localizer.apply(), (e) => {
    assert.match(e.message, /已自动回滚到写入前的原文件/);
    assert.equal(e.rolledBack, true);
    return true;
  });

  const bytes = fs.readFileSync(w.acqPath);
  assert.equal(h(bytes), h(w.original));
  assert.equal(bytes.equals(w.original), true);
  assert.equal(fs.existsSync(w.acqPath + '.capyzh.tmp'), false);
  assert.equal(fs.existsSync(w.acqPath + '.capyzh.bak'), false);
  assert.equal(w.localizer.getState().appliedAt, undefined);
  assert.equal(w.localizer.status().capy.status, 'not_localized');
});

test('只读的界面脚本：status 报 writable=false，apply 给出管理员提示且不改文件', (t) => {
  const w = makeWorld(t);
  fs.chmodSync(w.acqPath, 0o444);
  const before = fs.readFileSync(w.acqPath);

  const st = w.localizer.status();
  assert.equal(st.capy.writable, false);

  assert.throws(() => w.localizer.apply(), (e) => {
    assert.match(e.message, /管理员身份运行本工具/);
    return true;
  });
  assert.equal(h(fs.readFileSync(w.acqPath)), h(before));
  assert.equal(fs.existsSync(w.acqPath + '.capyzh.tmp'), false);
});

test('写入抛 EPERM 时错误被翻译成可操作中文提示', (t) => {
  const realFs = fs;
  const fsDeps = Object.assign({}, fs);
  fsDeps.copyFileSync = (src, dest, ...rest) => {
    if (String(dest).endsWith('acquisition.v1.js')) {
      const e = new Error('EPERM: operation not permitted');
      e.code = 'EPERM';
      throw e;
    }
    return realFs.copyFileSync(src, dest, ...rest);
  };
  const w = makeWorld(t, { deps: { fs: fsDeps } });
  assert.throws(() => w.localizer.apply(), (e) => {
    assert.match(e.message, /没有写入权限（EPERM）/);
    assert.match(e.message, /管理员身份运行本工具/);
    assert.equal(e.code, 'EPERM');
    assert.equal(e.rolledBack, false);
    return true;
  });
  assert.equal(h(fs.readFileSync(w.acqPath)), h(w.original));
});

test('restore 后与原始文件字节完全一致', (t) => {
  const w = makeWorld(t);
  w.localizer.apply();
  assert.ok(fs.readFileSync(w.acqPath, 'utf8').includes(START_MARK));

  const res = w.localizer.restore();
  assert.equal(res.ok, true);
  assert.equal(res.wasPatched, true);

  const bytes = fs.readFileSync(w.acqPath);
  assert.equal(bytes.equals(w.original), true);
  assert.equal(h(bytes), h(w.original));
  assert.ok(!bytes.toString('utf8').includes('CAPY-ZH-CN'));
  assert.equal(w.localizer.getState().appliedAt, null);
  assert.equal(w.localizer.status().capy.status, 'restored');
});

test('备份生命周期：列表、校验与按数量清理', (t) => {
  const w = makeWorld(t);
  w.localizer.apply();

  const addBackup = (version, savedAt, content) => {
    const file = path.join(w.localizer.backupDir, `acquisition-${version}.js`);
    fs.writeFileSync(file, content);
    fs.writeFileSync(file.replace(/\.js$/, '.json'), JSON.stringify({
      version, sha256: h(Buffer.from(content)), size: Buffer.byteLength(content), savedAt
    }));
  };
  addBackup('0.13.1', '2026-12-01T00:00:00.000Z', 'older backup A');
  addBackup('0.13.0', '2026-11-01T00:00:00.000Z', 'older backup B');

  const list = w.localizer.listBackups();
  assert.equal(list.length, 3);
  assert.ok(list.every(r => r.valid && r.size > 0 && r.sha256));
  assert.equal(list[0].version, '0.13.2');
  assert.equal(list[2].version, '0.13.0');

  fs.writeFileSync(path.join(w.localizer.backupDir, 'acquisition-0.13.1.js'), 'tampered bytes');
  const tampered = w.localizer.verifyBackup('0.13.1');
  assert.equal(tampered.exists, true);
  assert.equal(tampered.valid, false);
  assert.notEqual(tampered.expected, tampered.actual);
  assert.equal(w.localizer.listBackups().find(r => r.version === '0.13.1').valid, false);

  const current = w.localizer.verifyBackup();
  assert.equal(current.valid, true);
  assert.equal(current.version, '0.13.2');
  assert.equal(current.sha256, h(w.original));

  const untouched = w.localizer.pruneBackups();
  assert.deepEqual(untouched.removed, []);
  assert.equal(w.localizer.listBackups().length, 3);

  const pruned = w.localizer.pruneBackups({ keepLatest: 1 });
  assert.equal(pruned.kept.length, 1);
  assert.equal(pruned.kept[0].version, '0.13.2');
  assert.deepEqual(pruned.removed.slice().sort(), ['0.13.0', '0.13.1']);
  assert.equal(w.localizer.listBackups().length, 1);
  assert.equal(fs.existsSync(path.join(w.localizer.backupDir, 'acquisition-0.13.0.json')), false);
  assert.equal(w.localizer.verifyBackup().valid, true);
});

test('status 的 writable 探测只读不写', (t) => {
  const fsDeps = Object.assign({}, fs);
  fsDeps.accessSync = (p, mode) => {
    if (mode === fs.constants.W_OK) {
      const e = new Error('access denied'); e.code = 'EPERM'; throw e;
    }
    return fs.accessSync(p, mode);
  };
  const w = makeWorld(t, { deps: { fs: fsDeps } });
  const dirBefore = fs.readdirSync(path.dirname(w.acqPath)).sort();
  const st = w.localizer.status();
  assert.equal(st.capy.writable, false);
  assert.deepEqual(fs.readdirSync(path.dirname(w.acqPath)).sort(), dirBefore);
  assert.throws(() => w.localizer.apply(), /管理员身份运行本工具/);
});

test('只读目录探测（POSIX）', { skip: process.platform === 'win32' ? 'Windows 目录只读属性不阻止写入，改用文件只读用例' : false }, (t) => {
  const w = makeWorld(t);
  fs.chmodSync(w.dir, 0o555);
  try {
    assert.equal(w.localizer.status().capy.writable, false);
  } finally {
    fs.chmodSync(w.dir, 0o755);
  }
});

test('applyAsync 使用异步进程接口关闭并列表 Capy', async (t) => {
  let killed = 0, listed = 0;
  const deps = {
    procs: {
      listSync: () => [],
      list: async () => { listed += 1; return listed === 1 ? [111, 222] : []; },
      killSync: () => { killed += 100; return true; },
      kill: async () => { killed += 1; return true; },
      launch: () => true
    }
  };
  const w = makeWorld(t, { deps });
  const res = await w.localizer.applyAsync();
  assert.equal(res.ok, true);
  assert.equal(killed, 1);
  assert.equal(listed, 1);
  assert.ok(fs.readFileSync(w.acqPath, 'utf8').includes(START_MARK));
  assert.equal(await (await w.localizer.statusAsync()).capy.status, 'localized');
});

test('同步 apply 仍走同步进程接口，兼容现有调用方', (t) => {
  let killed = 0;
  const deps = {
    procs: {
      listSync: () => [7], list: async () => [],
      killSync: () => { killed += 1; return true; }, kill: async () => false, launch: () => true
    }
  };
  const w = makeWorld(t, { deps });
  const res = w.localizer.apply();
  assert.equal(res.ok, true);
  assert.equal(killed, 1);
  assert.ok(fs.readFileSync(w.acqPath, 'utf8').includes(START_MARK));
});

test('Capy 运行中且未允许自动关闭时拒绝汉化', (t) => {
  const run = { value: true };
  const deps = {
    procs: {
      listSync: () => (run.value ? [42] : []), list: async () => (run.value ? [42] : []),
      killSync: () => true, kill: async () => true, launch: () => true
    }
  };
  const w = makeWorld(t, { deps });
  w.localizer.saveSettings({ autoCloseCapy: false });
  assert.throws(() => w.localizer.apply(), /正在运行，请先完全退出 Capy/);
  assert.equal(h(fs.readFileSync(w.acqPath)), h(w.original));
});

test('状态机：备份缺失 / 文件被外部修改 / Capy 运行中 / 版本升级', (t) => {
  const missing = makeWorld(t);
  missing.localizer.apply();
  for (const f of fs.readdirSync(missing.localizer.backupDir)) fs.rmSync(path.join(missing.localizer.backupDir, f));
  const sMissing = missing.localizer.status();
  assert.equal(sMissing.capy.backupReady, false);
  assert.equal(sMissing.capy.status, 'needs_reapply');
  assert.match(sMissing.capy.statusText, /备份缺失/);

  const extern = makeWorld(t);
  extern.localizer.apply();
  fs.appendFileSync(extern.acqPath, '\n// external edit\n');
  const sExtern = extern.localizer.status();
  assert.equal(sExtern.capy.fileChanged, true);
  assert.equal(sExtern.capy.status, 'needs_reapply');
  assert.match(sExtern.capy.statusText, /外部修改/);

  const proc = { running: false };
  const running = makeWorld(t, {
    deps: {
      procs: {
        listSync: () => (proc.running ? [7] : []), list: async () => (proc.running ? [7] : []),
        killSync: () => { proc.running = false; return true; },
        kill: async () => { proc.running = false; return true; }, launch: () => true
      }
    }
  });
  running.localizer.apply();
  proc.running = true;
  const sRunning = running.localizer.status();
  assert.equal(sRunning.capy.running, true);
  assert.equal(sRunning.capy.status, 'localized');
  assert.match(sRunning.capy.statusText, /正在运行/);
  proc.running = false;

  const ver = { value: '0.13.2' };
  const upgraded = makeWorld(t, { deps: { exeVersion: () => ver.value } });
  upgraded.localizer.apply();
  ver.value = '0.14.0';
  const sUpgraded = upgraded.localizer.status();
  assert.equal(sUpgraded.capy.status, 'needs_reapply');
  assert.match(sUpgraded.capy.statusText, /Capy 已更新/);
});

test('体积异常的界面脚本会被拒绝处理', (t) => {
  const w = makeWorld(t, { original: 'tiny()\n' });
  assert.throws(() => w.localizer.apply(), /体积过小/);
  assert.equal(fs.readFileSync(w.acqPath, 'utf8'), 'tiny()\n');
});
