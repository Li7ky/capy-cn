'use strict';
/*
 * 中文运行时性能对比（v1.0.0 旧模板 vs 当前模板）
 *
 *   npx electron tests/runtime-bench.cjs            # 基线取 git main
 *   BASE_REV=<sha> npx electron tests/runtime-bench.cjs
 *
 * 两个变体跑同一套 fixture（真实 5876 词条 + 99 条规则的词典）：
 *   1. 首次整页翻译（约 2600 个元素）
 *   2. 虚拟列表滚动 40 帧（每帧删 20 行 + 插 20 行）
 *   3. 流式文本 200 次 characterData 更新
 * 用「创建 TreeWalker 次数 / matches() 调用次数 / MutationObserver 回调次数 / 耗时」对比。
 */

const fs = require('fs');
const path = require('path');
const http = require('http');
const { execFileSync } = require('child_process');
const electron = require('electron');
const runtime = require('../src/core/runtime.cjs');

const { app, BrowserWindow } = electron;

const REPO_ROOT = path.join(__dirname, '..', '..');
const TEMPLATE_REL = 'Capy汉化工具/src/runtime/translator.template.js';
const BASE_REV = process.env.BASE_REV || 'main';

const dictFile = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'src', 'dict', 'zh-CN.json'), 'utf8'));
const DICT = dictFile.dict;
const RULES = (dictFile.rules || []).map((r) => [r[0], r[1] || '', r[2]]);

function fill(tpl, dict, rules, meta) {
  return tpl
    .replace('/*__META__*/{}', () => JSON.stringify(meta))
    .replace('/*__DICT__*/{}', () => JSON.stringify(dict))
    .replace('/*__RULES__*/[]', () => JSON.stringify(rules));
}

function oldTemplate() {
  return execFileSync('git', ['show', `${BASE_REV}:${TEMPLATE_REL}`], { cwd: REPO_ROOT, encoding: 'utf8' });
}

const PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Threads | Capy</title>
<style>body{font:12px system-ui;margin:0}</style></head>
<body><div id="list"></div>
<script>
  var LABELS = ['New thread', 'Threads', 'Settings', 'Search', 'Copy', 'Sign in', 'Close panel', 'Loading...', 'No threads yet', 'Pinned'];
  function appendRows(list, count, prefix) {
    var frag = document.createDocumentFragment();
    for (var i = 0; i < count; i++) {
      var row = document.createElement('div');
      row.className = 'row';
      row.setAttribute('data-row', prefix + i);
      var label = LABELS[(i + prefix.length) % LABELS.length];
      row.innerHTML =
        '<span class="t">' + label + '</span>' +
        '<button class="b" aria-label="' + label + '" title="Copy">' + label + '</button>' +
        '<div class="meta"><span>' + label + '</span><span>12 minutes ago</span></div>' +
        '<div data-markdown-block><p>' + label + '</p></div>' +
        '<code>' + label + '</code>';
      frag.appendChild(row);
    }
    list.appendChild(frag);
  }
  window.__bench = { matches: 0, walkers: 0, obsCallbacks: 0, records: 0, textSet: 0 };
  var _matches = Element.prototype.matches;
  Element.prototype.matches = function () { window.__bench.matches++; return _matches.apply(this, arguments); };
  var _ctw = Document.prototype.createTreeWalker;
  Document.prototype.createTreeWalker = function () { window.__bench.walkers++; return _ctw.apply(this, arguments); };
  var MO = window.MutationObserver;
  window.MutationObserver = function (cb) {
    return new MO(function (muts, o) { window.__bench.obsCallbacks++; window.__bench.records += muts.length; cb(muts, o); });
  };
  appendRows(document.getElementById('list'), 300, 'init');
</script>
</body></html>`;

function startServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'close' });
      res.end(PAGE);
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function runVariant(port, source, label) {
  const win = new BrowserWindow({
    show: false, width: 1200, height: 900,
    webPreferences: { offscreen: true, backgroundThrottling: false, contextIsolation: false, sandbox: false }
  });
  for (let attempt = 0; ; attempt++) {
    try { await win.loadURL(`http://127.0.0.1:${port}/`); break; }
    catch (e) { if (attempt >= 2) throw e; await sleep(150); }
  }
  await win.webContents.executeJavaScript('new Promise(function(r){requestAnimationFrame(function(){requestAnimationFrame(r);});})');

  const t0 = Date.now();
  await win.webContents.executeJavaScript(source);
  const t1 = Date.now();
  await win.webContents.executeJavaScript('new Promise(function(r){requestAnimationFrame(function(){setTimeout(r,220);});})');
  const init = await win.webContents.executeJavaScript(`(function(){
    var b = window.__bench;
    var out = { ms: ${t1} - ${t0}, matches: b.matches, walkers: b.walkers, obsCallbacks: b.obsCallbacks, records: b.records };
    try { var s = window.__capyZh.stats(); out.hits = s.hits; out.flushes = s.flushes; } catch (e) { out.hits = -1; }
    b.matches = 0; b.walkers = 0; b.obsCallbacks = 0; b.records = 0;
    return out;
  })()`);

  console.log("  [phase] init done");
  // 列表滚动：40 轮 ×（删 20 行 + 插 20 行），同一次任务内完成 —— 只测翻译工作，不掺逐帧重绘
  await win.webContents.executeJavaScript(`
    (function () {
      var b = window.__bench;
      b.matches = 0; b.walkers = 0; b.obsCallbacks = 0; b.records = 0;
      var list = document.getElementById('list');
      var t0 = performance.now();
      for (var ticks = 0; ticks < 40; ticks++) {
        for (var i = 0; i < 20; i++) { if (list.firstChild) list.removeChild(list.firstChild); }
        appendRows(list, 20, 't' + ticks + '_');
      }
      window.__churn = null;
      requestAnimationFrame(function () { requestAnimationFrame(function () {
        window.__churn = { ms: performance.now() - t0, matches: b.matches, walkers: b.walkers,
                           obsCallbacks: b.obsCallbacks, records: b.records };
      }); });
    })();
  `);
  let churn = null;
  for (let i = 0; i < 60 && !churn; i++) {
    await sleep(50);
    try { churn = await win.webContents.executeJavaScript('window.__churn ? JSON.stringify(window.__churn) : null'); } catch (e) { churn = null; }
  }
  churn = churn ? JSON.parse(churn) : { ms: -1, matches: -1, walkers: -1, obsCallbacks: -1, records: -1 };

  // 流式文本：同一个节点 200 次改写（模拟 token 流）
  const stream = await win.webContents.executeJavaScript(`
    new Promise(function (resolve) {
      var node = document.createElement('div');
      document.body.appendChild(node);
      var t0 = performance.now();
      for (var i = 0; i < 200; i++) { node.textContent = i % 2 ? 'Loading...' : 'New thread'; }
      requestAnimationFrame(function () { requestAnimationFrame(function () {
        var b = window.__bench;
        resolve({ ms: performance.now() - t0, matches: b.matches, walkers: b.walkers, obsCallbacks: b.obsCallbacks, records: b.records,
                  finalText: node.textContent });
      }); });
    })
  `);

  console.log("  [phase] stream done");
  // 一次性批量插入 300 行（同一个 tick 内，无 rAF 间隔）：验证「一帧一次 flush」的合并效果
  await win.webContents.executeJavaScript(`
    (function () {
      var b = window.__bench;
      b.matches = 0; b.walkers = 0; b.obsCallbacks = 0; b.records = 0;
      window.__bulk = null;
      var list = document.getElementById('list');
      var t0 = performance.now();
      appendRows(list, 300, 'bulk');
      requestAnimationFrame(function () { requestAnimationFrame(function () {
        window.__bulk = { ms: performance.now() - t0, matches: b.matches, walkers: b.walkers,
                          obsCallbacks: b.obsCallbacks, records: b.records };
      }); });
    })();
  `);
  let bulk = null;
  for (let i = 0; i < 40 && !bulk; i++) {
    await sleep(50);
    try { bulk = await win.webContents.executeJavaScript('window.__bulk ? JSON.stringify(window.__bulk) : null'); } catch (e) { bulk = null; }
  }
  bulk = bulk ? JSON.parse(bulk) : { ms: -1, matches: -1, walkers: -1, obsCallbacks: -1, records: -1 };
  console.log("  [phase] bulk done");
  // 全量重扫（同步，不含 rAF/等待）：最干净的「一次整页翻译要花多少 ms」对比
  await win.webContents.executeJavaScript(`
    (function () {
      window.__rescan = null;
      var times = [];
      window.__capyZh.rescan();
      window.__capyZh.rescan();
      for (var i = 0; i < 9; i++) {
        var t = performance.now();
        window.__capyZh.rescan();
        times.push(performance.now() - t);
      }
      times.sort(function (x, y) { return x - y; });
      window.__rescan = { median: times[4], min: times[0], max: times[8], rows: document.querySelectorAll('#list .row').length };
    })();
  `);
  let rescan = null;
  for (let i = 0; i < 40 && !rescan; i++) {
    await sleep(50);
    try { rescan = await win.webContents.executeJavaScript('window.__rescan ? JSON.stringify(window.__rescan) : null'); } catch (e) { rescan = null; }
  }
  rescan = rescan ? JSON.parse(rescan) : { median: -1, min: -1 };

  const truth = await win.webContents.executeJavaScript(`(function(){
    var rows = document.querySelectorAll('#list .row');
    var translated = 0, total = 0, leaked = 0, codeIntact = 0;
    for (var i = 0; i < rows.length; i++) {
      var el = rows[i].querySelector('.t');
      total++;
      if (!/[A-Za-z]/.test(el.textContent)) translated++;
      if (/[A-Za-z]/.test(rows[i].querySelector('[data-markdown-block] p').textContent)) codeIntact++;
    }
    return { rows: total, translated: translated, mdUntouched: codeIntact, codeKept: document.querySelectorAll('#list code').length };
  })()`);

  return { label, init, churn, stream, bulk, rescan, truth, win };
}

async function main() {
  const meta = { version: '1.1.0', entries: Object.keys(DICT).length, rules: RULES.length, generatedAt: new Date().toISOString() };
  const variants = [
    { label: 'v1.0.0 (基线)', source: fill(oldTemplate(), DICT, RULES, Object.assign({}, meta, { version: '1.0.0' })) },
    { label: 'v1.1.0 (本次)', source: runtime.buildRuntimeSource(DICT, RULES, meta) }
  ];

  const out = [];
  for (const v of variants) {
    const server = await startServer();
    const r = await runVariant(server.address().port, v.source, v.label);
    server.close();
    out.push(r);
    console.log(`\n=== ${r.label} ===`);
    console.log(`  首次全页: ${r.init.ms} ms, matches=${r.init.matches}, walkers=${r.init.walkers}, obsCallbacks=${r.init.obsCallbacks}, records=${r.init.records}, hits=${r.init.hits}`);
    console.log(`  列表滚动: ${r.churn.ms.toFixed(1)} ms, matches=${r.churn.matches}, walkers=${r.churn.walkers}, obsCallbacks=${r.churn.obsCallbacks}, records=${r.churn.records}`);
    console.log(`  流式文本: ${r.stream.ms.toFixed(1)} ms, matches=${r.stream.matches}, walkers=${r.stream.walkers}, obsCallbacks=${r.stream.obsCallbacks}, records=${r.stream.records}, final=${r.stream.finalText}`);
    console.log(`  批量插入: ${r.bulk.ms.toFixed(1)} ms, matches=${r.bulk.matches}, walkers=${r.bulk.walkers}, obsCallbacks=${r.bulk.obsCallbacks}, records=${r.bulk.records}`);
    console.log(`  全量重扫 9 次中位数: ${r.rescan.median.toFixed(1)} ms (min ${r.rescan.min.toFixed(1)} ms, ${r.rescan.rows} 行)`);
    console.log(`  正确性: rows=${r.truth.rows}, 已翻译=${r.truth.translated}, markdown 未动=${r.truth.mdUntouched}, code 块=${r.truth.codeKept}`);
  }

  const [a, b] = out;
  const pct = (x, y) => (x ? `${(((y - x) / x) * 100).toFixed(0)}%` : 'n/a');
  console.log('\n| 指标 | v1.0.0 | v1.1.0 | 变化 |');
  console.log('| --- | --- | --- | --- |');
  console.log(`| 首次全页翻译 | ${a.init.ms} ms | ${b.init.ms} ms | ${pct(a.init.ms, b.init.ms)} |`);
  console.log(`| 首次 matches() 调用 | ${a.init.matches} | ${b.init.matches} | ${pct(a.init.matches, b.init.matches)} |`);
  console.log(`| 首次 TreeWalker | ${a.init.walkers} | ${b.init.walkers} | ${pct(a.init.walkers, b.init.walkers)} |`);
  console.log(`| 滚动 40 帧耗时 | ${a.churn.ms.toFixed(1)} ms | ${b.churn.ms.toFixed(1)} ms | ${pct(a.churn.ms, b.churn.ms)} |`);
  console.log(`| 滚动 matches() | ${a.churn.matches} | ${b.churn.matches} | ${pct(a.churn.matches, b.churn.matches)} |`);
  console.log(`| 滚动 TreeWalker | ${a.churn.walkers} | ${b.churn.walkers} | ${pct(a.churn.walkers, b.churn.walkers)} |`);
  console.log(`| 滚动 MutationObserver 回调 | ${a.churn.obsCallbacks} | ${b.churn.obsCallbacks} | ${pct(a.churn.obsCallbacks, b.churn.obsCallbacks)} |`);
  console.log(`| 批量插入 300 行耗时 | ${a.bulk.ms.toFixed(1)} ms | ${b.bulk.ms.toFixed(1)} ms | ${pct(a.bulk.ms, b.bulk.ms)} |`);
  console.log(`| 批量插入 matches() | ${a.bulk.matches} | ${b.bulk.matches} | ${pct(a.bulk.matches, b.bulk.matches)} |`);
  console.log(`| 全量重扫 600 行（热身后 9 次中位数） | ${a.rescan.median.toFixed(1)} ms | ${b.rescan.median.toFixed(1)} ms | ${pct(a.rescan.median, b.rescan.median)} |`);
  console.log(`| 流式 200 次改写耗时 | ${a.stream.ms.toFixed(1)} ms | ${b.stream.ms.toFixed(1)} ms | ${pct(a.stream.ms, b.stream.ms)} |`);
  console.log(`| 流式 matches() | ${a.stream.matches} | ${b.stream.matches} | ${pct(a.stream.matches, b.stream.matches)} |`);
  console.log('\n正确性一致：', JSON.stringify(a.truth), 'vs', JSON.stringify(b.truth));

  const ok = b.truth.translated === b.truth.rows && b.truth.mdUntouched === b.truth.rows && a.truth.translated === a.truth.rows;
  for (const r of out) { try { r.win.destroy(); } catch (e) {} }
  return ok ? 0 : 1;
}

app.disableHardwareAcceleration();
app.whenReady().then(() => {
  main().then((code) => { console.log(code === 0 ? 'BENCH OK' : 'BENCH MISMATCH'); app.exit(code); })
    .catch((e) => { console.error('BENCH ERROR', e && (e.stack || e)); app.exit(2); });
});
