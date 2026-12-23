'use strict';
/*
 * 中文运行时冒烟测试（Electron 离屏）
 *
 *   npx electron tests/runtime-smoke.cjs
 *
 * 用一个 8 条词条的小词典把 translator.template.js 注入自造 fixture 页面，断言
 * 「该翻的翻了 / 不该翻的一个字都没动 / missed 有内容 / hits > 0」，并截图。
 * 退出码即测试结果：0 全部通过，1 有断言失败，2 运行期异常。
 *
 * 环境变量：
 *   SMOKE_OUT  截图输出目录（默认 %TEMP%capy-zh-smoke）
 */

const fs = require('fs');
const path = require('path');
const http = require('http');
const os = require('os');
const electron = require('electron');
const runtime = require('../src/core/runtime.cjs');

const { app, BrowserWindow } = electron;

const OUT_DIR = process.env.SMOKE_OUT || path.join(os.tmpdir(), 'capy-zh-smoke');

const DICT = {
  'New thread': '新建会话',
  'Threads': '会话',
  'Search': '搜索',
  'Settings': '设置',
  'Copy': '复制',
  'Sign in': '登录',
  'Close panel': '关闭面板',
  'Loading...': '加载中…'
};
const RULES = [['^(\\d+) items$', '', '$1 项']];

const INDEX_HTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>New thread | Capy</title>
<style>body{font:14px system-ui;padding:8px}</style></head>
<body>
<div id="plain">New thread</div>
<button id="btn" aria-label="Search" title="Copy"><span id="btnspan">Threads</span></button>
<input id="inp" placeholder="Search">
<div id="mdwrap" data-markdown-block><p id="md">New thread</p><button id="mdbtn" aria-label="Copy" title="Copy">x</button></div>
<pre id="pre"><code id="code">Search New thread</code></pre>
<textarea id="ta" placeholder="Search">Threads</textarea>
<div id="ce" contenteditable="true"><span id="cespan">Threads</span></div>
<div id="tn" translate="no">Threads</div>
<div id="missed">Unmapped Label Zzz</div>
<div id="num">42 items</div>
<div id="host"></div>
<div id="dynhost"></div>
<div id="stream">Loading...</div>
<iframe id="frame" src="/frame.html" width="420" height="90"></iframe>
<script>
  var sr = document.getElementById('host').attachShadow({ mode: 'open' });
  sr.innerHTML = '<div id="hostPlain">Settings</div><button id="hostBtn" aria-label="Sign in">o</button>';
</script>
</body></html>`;

const FRAME_HTML = `<!doctype html>
<html><head><meta charset="utf-8"><title>Settings | Capy</title></head>
<body><div id="fplain">Threads</div><input id="finp" placeholder="Search"></body></html>`;

function startServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const url = (req.url || '/').split('?')[0];
      const body = url === '/index.html' ? INDEX_HTML : url === '/frame.html' ? FRAME_HTML : null;
      if (!body) { res.writeHead(404); res.end('not found'); return; }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(body);
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

const results = [];
function check(name, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  results.push({ name, ok, actual, expected });
  if (!ok) console.log(`  FAIL  ${name}\n        got      ${JSON.stringify(actual)}\n        expected ${JSON.stringify(expected)}`);
  else console.log(`  ok    ${name}`);
}

function checkTrue(name, cond, detail) {
  results.push({ name, ok: !!cond, actual: detail });
  if (!cond) console.log(`  FAIL  ${name}${detail !== undefined ? '\n        ' + JSON.stringify(detail) : ''}`);
  else console.log(`  ok    ${name}`);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function settle(win) {
  // let the runtime's rAF flush + its 120ms safety timer run
  await win.webContents.executeJavaScript(
    'new Promise(function(r){var n=0;var t=function(){n++;if(n>3){setTimeout(r,180);}else{requestAnimationFrame(t);}};requestAnimationFrame(t);})'
  );
}

async function main() {
  // ---- 0. pure-node contract: injection stays byte-for-byte reversible ----
  const templateSrc = fs.readFileSync(runtime.TEMPLATE_PATH, 'utf8');
  const original = '(function(){"use strict";var app=1;})();\n' + '/* tail */\n';
  const injected = original.replace(/\s*$/, '\n') + '\n' + runtime.buildRuntimeSource(DICT, RULES, { entries: 8, rules: 1 }) + '\n';
  check('stripInjection 逐字节还原原文', runtime.stripInjection(injected), original);
  checkTrue('hasInjection 识别注入块', runtime.hasInjection(injected));
  check('注入块首行版本号', (/^\/\* CAPY-ZH-CN:START \| runtime v([\w.\-]+)/.exec(runtime.buildRuntimeSource(DICT, RULES, {})) || [])[1], runtime.RUNTIME_VERSION);
  check('注入块尾标记', templateSrc.trim().split(/\r?\n/).pop(), '/* CAPY-ZH-CN:END */');
  check('parseInjectedMeta 读版本', runtime.parseInjectedMeta(injected).runtimeVersion, '1.1.0');

  const server = await startServer();
  const port = server.address().port;

  const win = new BrowserWindow({
    show: false,
    width: 900,
    height: 700,
    webPreferences: { offscreen: true, backgroundThrottling: false, contextIsolation: false, sandbox: false }
  });
  win.webContents.setAudioMuted(true);
  // 离屏渲染：隐藏窗口不会重绘，capturePage() 会拿到旧帧，所以直接存最近一帧 paint。
  let lastFrame = null;
  win.webContents.on('paint', (event, dirty, image) => { lastFrame = image; });
  try { win.webContents.setFrameRate(20); } catch (e) {}
  const grab = async () => {
    const live = await win.webContents.capturePage();
    return live && !live.isEmpty() ? live : lastFrame;
  };
  try {
    win.webContents.session.setPermissionRequestHandler((wc, permission, cb) => cb(true));
    win.webContents.session.setPermissionCheckHandler(() => true);
  } catch (e) {}

  await win.loadURL(`http://127.0.0.1:${port}/index.html`);
  await win.webContents.executeJavaScript(runtime.buildRuntimeSource(DICT, RULES, { entries: Object.keys(DICT).length, rules: RULES.length }));
  await settle(win);

  // ---- dynamic coverage: inserted nodes, streaming text, late shadow root, title ----
  await win.webContents.executeJavaScript(`
    (function () {
      var d = document.createElement('div');
      d.id = 'dyn';
      d.textContent = 'Settings';
      document.body.appendChild(d);

      var stream = document.getElementById('stream');
      var words = ['Loading...', 'Loading...', 'Close panel'];
      stream.textContent = '';
      for (var i = 0; i < words.length; i++) stream.textContent = words[i];

      var sr = document.getElementById('dynhost').attachShadow({ mode: 'open' });
      sr.innerHTML = '<span id="dynShadow">Close panel</span>';

      document.title = 'Settings | Capy';
      var btn = document.getElementById('btn');
      btn.setAttribute('aria-label', 'Close panel');

      // 先插进 contenteditable（不该翻），稍后再移出来（应翻）
      var inner = document.createElement('span');
      inner.id = 'movedSpan';
      inner.textContent = 'Settings';
      document.getElementById('ce').appendChild(inner);
    })();
  `);
  await settle(win);

  const insideEditable = await win.webContents.executeJavaScript("document.getElementById('movedSpan').textContent");
  await win.webContents.executeJavaScript("document.body.appendChild(document.getElementById('movedSpan'))");
  await settle(win);

  const probe = await win.webContents.executeJavaScript(`
    (function () {
      var q = function (id) { var el = document.getElementById(id); return el ? el.textContent : null; };
      var sr = document.getElementById('host').shadowRoot;
      var dsr = document.getElementById('dynhost').shadowRoot;
      var fdoc = null;
      try { fdoc = document.getElementById('frame').contentDocument; } catch (e) {}
      var fq = function (id) { try { var el = fdoc && fdoc.getElementById(id); return el ? el.textContent : null; } catch (e) { return 'ERR'; } };
      var api = window.__capyZh;
      var missed = [];
      try { missed = JSON.parse(api.missedJSON()); } catch (e) {}
      return {
        plain: q('plain'),
        btnspan: q('btnspan'),
        btnAria: document.getElementById('btn').getAttribute('aria-label'),
        btnTitle: document.getElementById('btn').getAttribute('title'),
        inputPlaceholder: document.getElementById('inp').getAttribute('placeholder'),
        md: q('md'),
        mdbtnAria: document.getElementById('mdbtn').getAttribute('aria-label'),
        code: q('code'),
        taValue: document.getElementById('ta').value,
        taPlaceholder: document.getElementById('ta').getAttribute('placeholder'),
        ce: q('cespan'),
        movedOut: (function () { var el = document.getElementById('movedSpan'); return el ? el.textContent : null; })(),
        tn: q('tn'),
        num: q('num'),
        dyn: q('dyn'),
        stream: q('stream'),
        title: document.title,
        shadowPlain: sr ? sr.getElementById('hostPlain').textContent : null,
        shadowBtnAria: sr ? sr.getElementById('hostBtn').getAttribute('aria-label') : null,
        dynShadow: dsr ? dsr.getElementById('dynShadow').textContent : null,
        framePlain: fq('fplain'),
        framePlaceholder: (function () { try { return fdoc.getElementById('finp').getAttribute('placeholder'); } catch (e) { return 'ERR'; } })(),
        frameTitle: (function () { try { return fdoc.title; } catch (e) { return 'ERR'; } })(),
        missedArray: missed,
        missedJSON: api.missedJSON(),
        stats: api.stats(),
        hits: api.hits,
        version: api.version,
        dictSize: api.dictSize,
        ruleCount: api.ruleCount,
        legacyKeys: ['version','dictSize','ruleCount','hits','missed','tr','rescan'].filter(function (k) { return api[k] === undefined; }),
        globals: Object.keys(window).filter(function (k) { return /capy/i.test(k) && k !== '__capyZh'; }),
        typeofTr: typeof api.tr
      };
    })();
  `);

  console.log('\n[翻译覆盖]');
  check('普通文本 New thread → 新建会话', probe.plain, '新建会话');
  check('按钮内文本 Threads → 会话', probe.btnspan, '会话');
  check('aria-label Search → 搜索（动态改为 Close panel → 关闭面板）', probe.btnAria, '关闭面板');
  check('title Copy → 复制', probe.btnTitle, '复制');
  check('input placeholder Search → 搜索', probe.inputPlaceholder, '搜索');
  check('正则规则 42 items → 42 项', probe.num, '42 项');
  check('document.title 动态改写', probe.title, '设置 | Capy');
  check('动态插入节点 Settings → 设置', probe.dyn, '设置');
  check('流式文本最终值 Close panel → 关闭面板', probe.stream, '关闭面板');
  check('shadow DOM（注入前创建的 open 根）', probe.shadowPlain, '设置');
  check('shadow DOM 按钮 aria-label', probe.shadowBtnAria, '登录');
  check('shadow DOM（注入后 attachShadow 的根）', probe.dynShadow, '关闭面板');
  check('同源 iframe 文本 Threads → 会话', probe.framePlain, '会话');
  check('同源 iframe placeholder', probe.framePlaceholder, '搜索');
  check('同源 iframe document.title', probe.frameTitle, '设置 | Capy');

  console.log('\n[跳过规则：一个字都不许动]');
  check('markdown 块正文保持英文', probe.md, 'New thread');
  check('markdown 块内工具栏按钮仍翻译', probe.mdbtnAria, '复制');
  check('code 块保持英文', probe.code, 'Search New thread');
  check('textarea 值保持英文', probe.taValue, 'Threads');
  check('textarea placeholder 保持英文', probe.taPlaceholder, 'Search');
  check('contenteditable 保持英文', probe.ce, 'Threads');
  check('contenteditable 内新插入节点保持英文', insideEditable, 'Settings');
  check('移出 contenteditable 后被翻译', probe.movedOut, '设置');
  check('translate="no" 保持英文', probe.tn, 'Threads');

  console.log('\n[缺失词条与 API]');
  checkTrue('missed 收录未翻译文本', probe.missedArray.indexOf('Unmapped Label Zzz') >= 0, probe.missedArray);
  checkTrue('missedJSON() 返回可解析的 JSON 数组', Array.isArray(probe.missedArray), probe.missedJSON);
  checkTrue('英文原文未被收录为误报（已翻译项不在 missed）', probe.missedArray.indexOf('New thread') < 0 && probe.missedArray.indexOf('Threads') < 0, probe.missedArray);
  checkTrue('hits > 0', probe.hits > 0, probe.hits);
  checkTrue('stats() 返回完整字段', probe.stats && probe.stats.hits === probe.hits && probe.stats.dictSize === 8 && probe.stats.ruleCount === 1, probe.stats);
  checkTrue('stats 也可当属性读（stats.hits）', typeof probe.stats.hits === 'number', probe.stats.hits);
  check('window.__capyZh 向后兼容字段齐全', probe.legacyKeys, []);
  check('除 __capyZh 外不污染 window', probe.globals, []);
  check('version 为 1.1.0', probe.version, '1.1.0');
  check('dictSize / ruleCount', [probe.dictSize, probe.ruleCount], [8, 1]);
  check('tr 仍是函数', probe.typeofTr, 'function');

  // ---- hotkey: Ctrl+Alt+K 复制 missed 到剪贴板并弹出 3 秒 toast ----
  console.log('\n[热键 Ctrl+Alt+K]');
  // 离屏窗口没有焦点，Chromium 会拒绝 navigator.clipboard.writeText（需要用户激活）。
  // 这里换成探针，验证我们自己写进剪贴板的确实是英文原文 JSON 数组。
  const hotkey = await win.webContents.executeJavaScript(`
    (function () {
      window.__copied = null;
      try {
        Object.defineProperty(navigator, 'clipboard', {
          configurable: true,
          value: { writeText: function (t) { window.__copied = t; return Promise.resolve(); } }
        });
      } catch (e) {}
      var ev = new KeyboardEvent('keydown', { key: 'k', code: 'KeyK', ctrlKey: true, altKey: true, bubbles: true, cancelable: true });
      document.body.dispatchEvent(ev);
      return { defaultPrevented: ev.defaultPrevented };
    })();
  `);
  await sleep(80); // toast 由 clipboard Promise 回调创建，等一拍
  const toast = await win.webContents.executeJavaScript(`
    (function () {
      var t = document.getElementById('__capy-zh-toast');
      var parsed = null;
      try { parsed = JSON.parse(window.__copied); } catch (e) {}
      var ascii = function (x) {
        if (typeof x !== 'string') return false;
        for (var i = 0; i < x.length; i++) if (x.charCodeAt(i) > 127) return false;
        return true;
      };
      return {
        toastText: t ? t.textContent : null,
        notTranslatedToast: t ? t.getAttribute('data-capy-zh-skip') : null,
        copiedIsArray: Array.isArray(parsed),
        copiedHasMissed: Array.isArray(parsed) && parsed.indexOf('Unmapped Label Zzz') >= 0,
        copiedOnlyEnglish: Array.isArray(parsed) && parsed.length > 0 && parsed.every(ascii)
      };
    })();
  `);
  checkTrue('热键命中时 preventDefault', hotkey.defaultPrevented === true, hotkey.defaultPrevented);
  checkTrue('toast 提示「已复制 N 条未翻译文本」', !!toast.toastText && /已复制\s*\d+\s*条未翻译文本/.test(toast.toastText), toast.toastText);
  checkTrue('toast 自身带 data-capy-zh-skip', toast.notTranslatedToast === '1', toast.notTranslatedToast);
  check('剪贴板内容是 JSON 数组', toast.copiedIsArray, true);
  check('剪贴板含未翻译原文，且只有英文', [toast.copiedHasMissed, toast.copiedOnlyEnglish], [true, true]);

  const disabled = await win.webContents.executeJavaScript(`
    (function () {
      window.__capyZh.hotkey.disable();
      var on = window.__capyZh.hotkey.enabled;
      var ev = new KeyboardEvent('keydown', { key: 'k', code: 'KeyK', ctrlKey: true, altKey: true, bubbles: true, cancelable: true });
      document.body.dispatchEvent(ev);
      window.__capyZh.hotkey.enable();
      return { on: on, prevented: ev.defaultPrevented, back: window.__capyZh.hotkey.enabled };
    })();
  `);
  check('热键可被打断（disable 后不拦截）', [disabled.on, disabled.prevented, disabled.back], [false, false, true]);

  // ---- screenshot: toast 还在时一张，toast 消失后一张 ----
  fs.mkdirSync(OUT_DIR, { recursive: true });
  await settle(win);
  const toastImage = await grab();
  if (toastImage) {
    const toastShot = path.join(OUT_DIR, 'runtime-smoke-toast.png');
    fs.writeFileSync(toastShot, toastImage.toPNG());
    console.log(`  ok    screenshot ${toastShot} (${fs.statSync(toastShot).size} bytes)`);
  }
  await sleep(3400); // 等 toast 自动消失，主截图保持干净
  const shotPath = path.join(OUT_DIR, 'runtime-smoke.png');
  const image = await grab();
  if (!image) {
    console.log('  FAIL  截图为空（capturePage 返回空图）');
    results.push({ name: '截图非空', ok: false });
  } else {
    fs.writeFileSync(shotPath, image.toPNG());
    const st = fs.statSync(shotPath);
    console.log(`  ok    screenshot ${shotPath} (${st.size} bytes)`);
    results.push({ name: '截图非空', ok: st.size > 1000 });
  }

  server.close();

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} 通过${failed.length ? '，失败 ' + failed.length : ''}`);
  console.log('运行时统计：', JSON.stringify(probe.stats));
  return failed.length === 0 ? 0 : 1;
}

app.disableHardwareAcceleration();
app.whenReady().then(() => {
  main().then((code) => {
    console.log(code === 0 ? 'SMOKE PASS' : 'SMOKE FAIL');
    app.exit(code);
  }).catch((err) => {
    console.error('SMOKE ERROR', err && (err.stack || err));
    app.exit(2);
  });
});
