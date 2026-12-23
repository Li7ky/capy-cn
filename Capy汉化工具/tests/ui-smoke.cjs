'use strict';
/*
 * 离屏冒烟测试：真实主进程 + 真实 preload + 真实渲染层。
 * 用法：<node_modules>/electron/dist/electron.exe tests/ui-smoke.cjs [--out <截图目录>]
 * - userData 指向临时目录，不碰真实 Capy 安装与用户数据
 * - dialog.showSaveDialog / showOpenDialog 被替换为固定路径，避免弹窗
 * - 任一步失败则 app.exit(1)
 */
const path = require('path');
const fs = require('fs');
const os = require('os');
const { app, BrowserWindow } = require('electron');

const ROOT = path.join(__dirname, '..');
const args = process.argv.slice(2);
const outArgIdx = args.indexOf('--out');
const OUT_DIR = outArgIdx >= 0 && args[outArgIdx + 1]
  ? path.resolve(args[outArgIdx + 1])
  : path.join(os.homedir(), '.capy', 'artifacts', 'captain-captain-s1yfrk', 'renders', 'CAPY-11');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'capy-zh-smoke-'));
const EXPORT_DIR = path.join(TMP, 'exports');
const SAMPLE_CSV = path.join(TMP, 'import-sample.csv');

fs.mkdirSync(OUT_DIR, { recursive: true });
fs.mkdirSync(EXPORT_DIR, { recursive: true });
fs.mkdirSync(path.join(TMP, 'logs'), { recursive: true });
// 造一个超过 2MB 的旧日志，验证轮转
fs.writeFileSync(path.join(TMP, 'logs', 'app.log'), 'x'.repeat(2 * 1024 * 1024 + 1024), 'utf8');
fs.writeFileSync(SAMPLE_CSV, '\uFEFFen,zh\r\n"Import sample","导入样例"\r\n"Quoted ""x""","带引号"\r\n', 'utf8');

app.setPath('userData', TMP);

// 让主进程的对话框走固定路径（必须在 require main 之前替换）
const electron = require('electron');
let lastSaveDialog = null;
let saveDialogDelay = 0; // 让保存对话框「停留」一会儿，用来验证操作中的按钮禁用
electron.dialog.showSaveDialog = async (_win, options) => {
  lastSaveDialog = options;
  if (saveDialogDelay) await new Promise((r) => setTimeout(r, saveDialogDelay));
  const ext = (options.filters && options.filters[0] && options.filters[0].extensions[0]) || 'txt';
  return { canceled: false, filePath: path.join(EXPORT_DIR, Date.now() + '.' + ext) };
};
electron.dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [SAMPLE_CSV] });

process.env.CAPY_ZH_SMOKE = '1';
require(path.join(ROOT, 'src', 'main.cjs'));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const shots = [];
const checks = [];
let win = null;
let failed = 0;

function check(name, ok, detail) {
  checks.push({ name, ok: !!ok, detail: detail === undefined ? '' : String(detail) });
  if (!ok) { failed += 1; console.error('✗ ' + name + (detail ? ' — ' + detail : '')); }
  else console.log('✓ ' + name + (detail ? ' — ' + detail : ''));
}

async function js(code) {
  return win.webContents.executeJavaScript(`(async () => { ${code} })()`, true);
}
async function waitFor(expr, label, timeout = 20000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    let v = false;
    try { v = await js(`return !!(${expr});`); } catch (e) { v = false; }
    if (v) return true;
    await sleep(120);
  }
  throw new Error('等待超时：' + (label || expr));
}
async function clearToasts() {
  await js(`document.querySelectorAll('#toasts .toast').forEach((t) => t.remove()); return true;`).catch(() => {});
}
async function shot(name, opts = {}) {
  if (opts.keepToasts !== true) await clearToasts();
  await sleep(400);
  const image = await win.webContents.capturePage();
  const file = path.join(OUT_DIR, name);
  fs.writeFileSync(file, image.toPNG());
  const size = fs.statSync(file).size;
  if (size < 1500) throw new Error(`截图疑似空白：${name}（${size} 字节）`);
  shots.push({ file, size });
  console.log(`· 截图 ${file} (${(size / 1024).toFixed(1)} KB)`);
}

async function run() {
  win = BrowserWindow.getAllWindows()[0];
  if (!win) throw new Error('主进程没有创建窗口');
  if (win.webContents.isLoading()) {
    await new Promise((resolve) => win.webContents.once('did-finish-load', resolve));
  }
  win.setContentSize(1280, 860);
  await waitFor('window.capyTool && document.querySelectorAll(".nav-item").length === 4', '渲染层就绪');
  await waitFor('document.querySelector("#statEntries").textContent !== "—"', '状态加载完成');

  /* ---------- 1. 概览 ---------- */
  const overview = await js(`
    return {
      title: document.querySelector('#pageTitle').textContent,
      apply: document.querySelector('#btnApplyLabel').textContent,
      entries: document.querySelector('#statEntries').textContent,
      cards: document.querySelectorAll('.stat').length,
      theme: document.documentElement.dataset.theme
    };`);
  check('概览页四要素齐全', overview.title === '概览' && overview.cards === 3 && /[\d]/.test(overview.entries), JSON.stringify(overview));
  const initialTheme = await js(`
    const s = await window.capyTool.getSettings();
    return { pref: s.theme || 'system', applied: document.documentElement.dataset.theme, systemLight: window.matchMedia('(prefers-color-scheme: light)').matches };`);
  check('默认跟随系统主题', initialTheme.pref === 'system' && initialTheme.applied === (initialTheme.systemLight ? 'light' : 'dark'), JSON.stringify(initialTheme));

  // 固定暗色，保证暗色截图不受宿主系统主题影响
  await js(`
    document.querySelector('.nav-item[data-page="settings"]').click();
    document.querySelector('#themeSeg .seg-btn[data-theme="dark"]').click();
    return true;`);
  await waitFor('document.documentElement.dataset.theme === "dark"', '切到暗色');
  await js(`document.querySelector('.nav-item[data-page="overview"]').click(); return true;`);
  await waitFor('document.querySelector("#page-overview").classList.contains("active")', '回到概览');
  await shot('01-overview.png');

  /* ---------- 2. 词典页：搜索 + 高亮 ---------- */
  await js(`document.querySelector('.nav-item[data-page="dict"]').click(); return true;`);
  await waitFor('document.querySelectorAll("#dictBody tr").length > 0', '词典列表加载');
  const pageInfo = await js(`return document.querySelector('#pageInfo').textContent;`);
  check('分页信息渲染', /第 1 \/ \d+ 页/.test(pageInfo), pageInfo);

  await js(`
    const input = document.querySelector('#dictSearch');
    input.value = 'settings';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return true;`);
  await waitFor('document.querySelectorAll("#dictBody mark.hit").length > 0', '搜索命中高亮');
  const hitCount = await js(`return document.querySelectorAll('#dictBody mark.hit').length;`);
  check('搜索命中高亮', hitCount > 0, `${hitCount} 处高亮`);

  /* ---------- 3. 新增自定义词条 ---------- */
  await js(`document.querySelector('#btnAddEntry').click(); return true;`);
  await waitFor('document.querySelector("#modalBackdrop").hidden === false', '新增词条弹窗打开');
  const addModal = await js(`
    return {
      deleteBtn: getComputedStyle(document.querySelector('#modalDelete')).display,
      enDisabled: document.querySelector('#entryEn').disabled
    };`);
  check('新增词条时隐藏“删除词条”按钮', addModal.deleteBtn === 'none' && addModal.enDisabled === false, JSON.stringify(addModal));
  await js(`
    document.querySelector('#entryEn').value = 'Smoke Test Label';
    document.querySelector('#entryZh').value = '冒烟测试词条';
    document.querySelector('#modalSave').click();
    return true;`);
  await waitFor('document.querySelector("#modalBackdrop").hidden === true', '词条弹窗关闭');
  const statsAfterAdd = await js(`const s = await window.capyTool.dictStats(); return s;`);
  check('自定义词条已写入', statsAfterAdd.customEntries >= 1, `customEntries=${statsAfterAdd.customEntries}`);

  // 日志落盘 + 轮转（写入词条时已产生日志）
  const logFile = path.join(TMP, 'logs', 'app.log');
  const rotated = path.join(TMP, 'logs', 'app.log.1');
  check('日志已落盘', fs.existsSync(logFile) && fs.statSync(logFile).size > 0, fs.existsSync(logFile) ? fs.statSync(logFile).size + ' 字节' : '缺失');
  check('日志超过 2MB 自动轮转', fs.existsSync(rotated), fs.existsSync(rotated) ? fs.statSync(rotated).size + ' 字节备份' : '缺少 app.log.1');

  /* ---------- 4. 导入：粘贴文本 + 预览 + 批量保存 ---------- */
  await js(`document.querySelector('#btnImport').click(); return true;`);
  await waitFor('document.querySelector("#importBackdrop").hidden === false', '导入弹窗打开');
  const importClean = await js(`
    return {
      preview: getComputedStyle(document.querySelector('#importPreview')).display,
      result: getComputedStyle(document.querySelector('#importResult')).display
    };`);
  check('导入弹窗初始不显示空预览/结果块', importClean.preview === 'none' && importClean.result === 'none', JSON.stringify(importClean));
  await js(`
    const ta = document.querySelector('#importText');
    ta.value = ['Smoke Test Label', 'Brand New Setting=全新设置', 'Settings'].join('\\n');
    document.querySelector('#btnImportParse').click();
    return true;`);
  await waitFor('document.querySelectorAll("#importRows .import-zh").length >= 1', '导入预览生成');
  const preview = await js(`
    const rows = [...document.querySelectorAll('#importRows .import-row')];
    return { count: rows.length, overwrite: document.querySelectorAll('#importRows .src-badge.custom').length, text: document.querySelector('#importPreviewCount').textContent };`);
  check('导入解析出 3 条并提示将覆盖已有词条', preview.count === 3 && preview.overwrite >= 1, JSON.stringify(preview));
  await js(`
    const inputs = [...document.querySelectorAll('#importRows .import-zh')];
    inputs.forEach((inp, i) => { if (!inp.value) inp.value = '自动填写 ' + (i + 1); });
    inputs[0].value = '冒烟测试词条';
    document.querySelector('#btnImportSave').click();
    return true;`);
  await waitFor('document.querySelector("#importResult").hidden === false', '导入结果汇总', 25000);
  const importResult = await js(`return document.querySelector('#importResult').textContent;`);
  check('导入汇总：新增 / 覆盖 / 跳过', /新增 \d+ 条 \/ 覆盖 \d+ 条 \/ 跳过 \d+ 条/.test(importResult), importResult.replace(/\s+/g, ' ').trim());
  await shot('02-import-preview.png');

  /* ---------- 5. 选择文件导入（CSV，走真实 IPC） ---------- */
  await js(`document.querySelector('#btnImportClear').click(); document.querySelector('#btnImportFile').click(); return true;`);
  await waitFor('document.querySelector("#importFileName").hidden === false', '导入文件名显示');
  await waitFor('document.querySelectorAll("#importRows .import-zh").length >= 1', 'CSV 预览生成');
  const csvImport = await js(`
    const rows = [...document.querySelectorAll('#importRows .import-row')];
    return { count: rows.length, first: rows[0] ? rows[0].querySelector('.import-en').textContent : '', file: document.querySelector('#importFileName').textContent };`);
  check('CSV 文件导入解析', csvImport.count === 2 && csvImport.first === 'Import sample', JSON.stringify(csvImport));
  await js(`document.querySelector('#importCancel').click(); return true;`);

  /* ---------- 6. 导出：JSON / CSV 预览与真实写盘 ---------- */
  await js(`document.querySelector('#btnExport').click(); return true;`);
  await waitFor('document.querySelector("#exportBackdrop").hidden === false', '导出弹窗打开');
  const jsonPreview = await js(`return document.querySelector('#exportPreview').textContent;`);
  check('导出 JSON 预览包含 dict', /"dict"/.test(jsonPreview), jsonPreview.split('\n')[8] || '');
  await js(`document.querySelector('#exportFormat .seg-btn[data-format="csv"]').click(); return true;`);
  await sleep(120);
  const csvPreview = await js(`return document.querySelector('#exportPreview').textContent;`);
  check('导出 CSV 预览带表头', /^en,zh,source/.test(csvPreview), csvPreview.split('\n')[0]);
  await shot('03-export-preview.png');

  saveDialogDelay = 600;
  await js(`document.querySelector('#btnExportSave').click(); return true;`);
  await sleep(250);
  const busyNow = await js(`
    return {
      busy: document.body.classList.contains('is-busy'),
      importDisabled: document.querySelector('#btnImport').disabled,
      saveDisabled: document.querySelector('#btnExportSave').disabled
    };`);
  saveDialogDelay = 0;
  await waitFor('document.querySelector("#exportBackdrop").hidden === true', '导出完成关闭弹窗', 25000);
  const restored = await js(`return !document.body.classList.contains('is-busy') && !document.querySelector('#btnImport').disabled;`);
  check('导出中禁用冲突按钮并自动恢复', busyNow.busy && busyNow.importDisabled && busyNow.saveDisabled && restored, JSON.stringify(busyNow) + ' / restored=' + restored);
  const csvFiles = fs.readdirSync(EXPORT_DIR).filter((f) => f.endsWith('.csv'));
  const csvOut = csvFiles.length ? path.join(EXPORT_DIR, csvFiles[csvFiles.length - 1]) : null;
  const csvBuf = csvOut ? fs.readFileSync(csvOut) : Buffer.alloc(0);
  check('CSV 已写盘且带 UTF-8 BOM', csvBuf.slice(0, 3).equals(Buffer.from([0xEF, 0xBB, 0xBF])), csvOut || '没有生成文件');
  check('CSV 行数 > 1000', csvBuf.toString('utf8').split('\r\n').length > 1000, csvBuf.toString('utf8').split('\r\n').length - 1 + ' 行');

  // JSON 导出（真实写盘 + 可解析）
  await js(`document.querySelector('#btnExport').click(); return true;`);
  await waitFor('document.querySelector("#exportBackdrop").hidden === false', '导出弹窗再次打开');
  await js(`document.querySelector('#btnExportSave').click(); return true;`);
  await waitFor('document.querySelector("#exportBackdrop").hidden === true', 'JSON 导出完成', 25000);
  const jsonFiles = fs.readdirSync(EXPORT_DIR).filter((f) => f.endsWith('.json'));
  let jsonParsed = null;
  if (jsonFiles.length) {
    try { jsonParsed = JSON.parse(fs.readFileSync(path.join(EXPORT_DIR, jsonFiles[jsonFiles.length - 1]), 'utf8')); } catch (e) { jsonParsed = null; }
  }
  check('JSON 已写盘且可解析', !!jsonParsed && !!jsonParsed.dict, jsonParsed ? Object.keys(jsonParsed.dict).length + ' 条词条' : '解析失败');
  check('导出默认文件名合理', !!(lastSaveDialog && lastSaveDialog.defaultPath), lastSaveDialog && lastSaveDialog.defaultPath);

  /* ---------- 7. 批量删除（自定义筛选 + 勾选） ---------- */
  await js(`
    const seg = document.querySelector('#dictFilter .seg-btn[data-filter="custom"]');
    seg.click();
    return true;`);
  await waitFor('document.querySelectorAll("#dictBody .row-check").length > 0', '自定义筛选结果');
  await js(`document.querySelector('#dictSelectAll').click(); return true;`);
  const batchText = await js(`return document.querySelector('#batchCount').textContent;`);
  check('批量选择计数', /已选 \d+ 条自定义词条/.test(batchText) && !/已选 0/.test(batchText), batchText);
  await shot('04-dict-custom.png');

  await js(`document.querySelector('#btnBatchClear').click(); document.querySelector('#dictFilter .seg-btn[data-filter="all"]').click(); return true;`);
  await waitFor('document.querySelectorAll("#dictBody tr").length > 0', '回到全部筛选');
  await shot('05-dict.png');

  /* ---------- 7b. 分页跳页 + ESC 关弹窗 ---------- */
  await js(`
    const s = document.querySelector('#dictSearch');
    s.value = '';
    s.dispatchEvent(new Event('input', { bubbles: true }));
    return true;`);
  await waitFor('document.querySelector("#pageInfo").textContent === "第 1 / 118 页"', '清空搜索后回到第一页');
  await js(`
    const j = document.querySelector('#pageJump');
    j.value = '3';
    j.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    return true;`);
  await waitFor('document.querySelector("#pageInfo").textContent.startsWith("第 3 /")', '跳页到第 3 页');
  check('分页跳页', true, await js(`return document.querySelector('#pageInfo').textContent;`));

  const escState = await js(`
    document.querySelector('#btnAddEntry').click();
    await new Promise((r) => setTimeout(r, 150));
    const opened = document.querySelector('#modalBackdrop').hidden === false;
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await new Promise((r) => setTimeout(r, 150));
    return { opened, closed: document.querySelector('#modalBackdrop').hidden === true };`);
  check('ESC 关闭词条弹窗', escState.opened && escState.closed, JSON.stringify(escState));

  /* ---------- 7c. 批量删除（二次确认后真正删除） ---------- */
  const beforeBatch = await js(`const s = await window.capyTool.dictStats(); return s.customEntries;`);
  await js(`document.querySelector('#dictFilter .seg-btn[data-filter="custom"]').click(); return true;`);
  await waitFor('document.querySelectorAll("#dictBody .row-check").length > 0', '自定义筛选结果（批量删除前）');
  await js(`
    document.querySelector('#dictSelectAll').click();
    await new Promise((r) => setTimeout(r, 120));
    document.querySelector('#btnBatchDelete').click();
    return true;`);
  await waitFor('document.querySelector("#confirmBackdrop").hidden === false', '批量删除二次确认');
  check('批量删除有二次确认', true, await js(`return document.querySelector('#confirmText').textContent.slice(0, 60);`));
  await js(`document.querySelector('#confirmOk').click(); return true;`);
  await waitFor('document.querySelector("#confirmBackdrop").hidden === true', '确认弹窗关闭');
  await waitFor('document.querySelectorAll("#dictBody .row-check").length === 0', '自定义词条已清空', 15000);
  const afterBatch = await js(`const s = await window.capyTool.dictStats(); return s.customEntries;`);
  check('批量删除生效', beforeBatch > 0 && afterBatch === 0, `${beforeBatch} -> ${afterBatch}`);
  await js(`document.querySelector('#dictFilter .seg-btn[data-filter="all"]').click(); return true;`);
  await waitFor('document.querySelectorAll("#dictBody tr").length > 0', '回到全部筛选（删除后）');

  /* ---------- 8. 设置页与主题 ---------- */
  await js(`document.querySelector('.nav-item[data-page="settings"]').click(); return true;`);
  await waitFor('document.querySelector("#page-settings").classList.contains("active")', '设置页显示');
  const settingsView = await js(`
    return {
      switches: document.querySelectorAll('.switch[data-setting]').length,
      themeBtns: document.querySelectorAll('#themeSeg .seg-btn').length,
      logPath: document.querySelector('#logDirText').textContent,
      dataDir: document.querySelector('#dataDirText').textContent
    };`);
  check('设置页保留三个开关', settingsView.switches === 3, JSON.stringify(settingsView));
  check('日志路径显示', /[/\\]logs[/\\]app\.log$/.test(settingsView.logPath), settingsView.logPath);
  await shot('06-settings.png');

  // 滚到底部：数据与备份 / 运行日志路径 / 导出日志按钮
  await js(`document.querySelector('#content').scrollTop = document.querySelector('#content').scrollHeight; return true;`);
  await sleep(350);
  await shot('06b-settings-logs.png');
  await js(`document.querySelector('#content').scrollTop = 0; return true;`);

  await js(`document.querySelector('#themeSeg .seg-btn[data-theme="light"]').click(); return true;`);
  await waitFor('document.documentElement.dataset.theme === "light"', '切换到亮色未生效');
  await sleep(300);
  const persisted = await js(`const s = await window.capyTool.getSettings(); return s.theme;`);
  check('亮色已持久化到 settings', persisted === 'light', 'theme=' + persisted);
  const contrast = await js(`
    const body = getComputedStyle(document.body);
    return { bg: body.backgroundColor, color: body.color };`);
  check('亮色背景与文字色不同', contrast.bg !== contrast.color, JSON.stringify(contrast));
  await shot('07-theme-light.png');

  await js(`document.querySelector('.nav-item[data-page="dict"]').click(); return true;`);
  await waitFor('document.querySelectorAll("#dictBody tr").length > 0', '亮色词典页');
  await shot('08-dict-light.png');

  await js(`document.querySelector('.nav-item[data-page="overview"]').click(); document.querySelector('#themeSeg, .nav-item') && true; return true;`);
  await shot('09-overview-light.png');

  // 回到暗色，确认手动切换双向可用
  await js(`document.querySelector('.nav-item[data-page="settings"]').click(); document.querySelector('#themeSeg .seg-btn[data-theme="dark"]').click(); return true;`);
  await waitFor('document.documentElement.dataset.theme === "dark"', '切回暗色');
  check('手动切回暗色', true);

  /* ---------- 9. 导出日志（真实写盘） ---------- */
  await js(`document.querySelector('#btnExportLogs').click(); return true;`);
  await sleep(600);
  const logFiles = fs.readdirSync(EXPORT_DIR).filter((f) => f.endsWith('.txt'));
  const logExported = logFiles.length ? fs.readFileSync(path.join(EXPORT_DIR, logFiles[logFiles.length - 1]), 'utf8') : '';
  check('导出日志写盘且包含记录', logExported.includes('自定义词条'), `${logExported.split('\n').filter(Boolean).length} 行`);

  /* ---------- 9b. 错误统一为可关闭 toast（不是 alert） ---------- */
  await js(`document.querySelector('.nav-item[data-page="dict"]').click(); return true;`);
  await waitFor('document.querySelectorAll("#dictBody tr").length > 0', '词典页（toast 测试）');
  const toastState = await js(`
    document.querySelector('#btnAddEntry').click();
    await new Promise((r) => setTimeout(r, 150));
    document.querySelector('#entryEn').value = 'Only English';
    document.querySelector('#modalSave').click();
    await new Promise((r) => setTimeout(r, 250));
    const el = document.querySelector('#toasts .toast.error');
    return {
      has: !!el,
      text: el ? el.textContent.trim() : '',
      closeLabel: el ? (el.querySelector('.toast-close').getAttribute('aria-label') || '') : ''
    };`);
  check('错误以可关闭 toast 呈现', toastState.has && toastState.text.includes('中文译文') && !!toastState.closeLabel, JSON.stringify(toastState));
  await shot('10-toast.png', { keepToasts: true });
  const toastsLeft = await js(`
    document.querySelector('#toasts .toast.error .toast-close').click();
    await new Promise((r) => setTimeout(r, 400));
    return document.querySelectorAll('#toasts .toast.error').length;`);
  check('toast 可手动关闭', toastsLeft === 0, `剩余错误 toast ${toastsLeft}`);
  await js(`document.querySelector('#modalCancel').click(); document.querySelector('.nav-item[data-page="overview"]').click(); return true;`);

  /* ---------- 10. 关键契约：四个页面都在 ---------- */
  const pages = await js(`return [...document.querySelectorAll('.page')].map((p) => p.id);`);
  check('四个页面保持存在', ['page-overview', 'page-dict', 'page-settings', 'page-help'].every((id) => pages.includes(id)), pages.join(','));

  /* ---------- 收尾：把日志样本留到截图目录 ---------- */
  try { fs.copyFileSync(logFile, path.join(OUT_DIR, 'app-log-sample.txt')); } catch (e) { /* 日志缺失不致命 */ }
}

app.whenReady().then(async () => {
  let error = null;
  try { await run(); } catch (e) { error = e; failed += 1; console.error('✗ 冒烟测试异常：', e && e.stack ? e.stack : e); }
  const passed = checks.filter((c) => c.ok).length;
  console.log('\n===== 结果 =====');
  console.log(`检查项：${passed}/${checks.length} 通过，${shots.length} 张截图 -> ${OUT_DIR}`);
  if (error) console.log('异常：' + error.message);
  try {
    if (win && !win.isDestroyed()) win.destroy();
    fs.rmSync(TMP, { recursive: true, force: true });
  } catch (e) { /* ignore cleanup errors */ }
  app.exit(failed ? 1 : 0);
});
