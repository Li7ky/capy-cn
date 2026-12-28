'use strict';

const api = window.capyTool;
const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

const PAGE_META = {
  overview: ['概览', '让 Capy 桌面端说中文'],
  dict: ['词典管理', '查看与扩展本地化词条'],
  settings: ['设置', '安装目录与自动化选项'],
  help: ['帮助与原理', '了解汉化机制与常见问题']
};
const SOURCE_LABEL = { manual: '人工精校', auto: '机器翻译', custom: '自定义' };
const THEME_LABEL = { system: '跟随系统', light: '亮色', dark: '暗色' };
const REPO_URL = 'https://github.com/Li7ky/capy-cn';
// v3：Star 引导改版为页眉红笔批注，使用新的偏好键，避免旧版“不再显示”记录隐藏新版批注
const STAR_DISMISS_KEY = 'capy-star-dismissed-v3';

const state = {
  status: null,
  settings: null,
  logs: [],
  page: 'overview',
  busy: false,
  dict: { query: '', filter: 'all', page: 1, pages: 1, total: 0, pageSize: 50, rows: [], selected: new Set(), index: null },
  modal: { mode: 'add', en: '' },
  import: { entries: [], fileName: '' },
  export: { format: 'json', all: null },
  confirm: null
};

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function hl(text, query) {
  const s = String(text == null ? '' : text);
  const q = String(query || '').trim();
  if (!q) return esc(s);
  const lower = s.toLowerCase();
  const lq = q.toLowerCase();
  let out = '';
  let i = 0;
  for (;;) {
    const idx = lower.indexOf(lq, i);
    if (idx < 0) { out += esc(s.slice(i)); break; }
    out += esc(s.slice(i, idx)) + '<mark class="hit">' + esc(s.slice(idx, idx + q.length)) + '</mark>';
    i = idx + q.length;
  }
  return out;
}
function fmtTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toTimeString().slice(0, 8);
}
function fmtDateTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
function today() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`;
}
async function copyText(text) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (e) { /* fall through */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch (e) { return false; }
}

/* ---------------- Toast ---------------- */
function toast(message, type = 'info') {
  const box = $('#toasts');
  if (!box) return;
  const el = document.createElement('div');
  el.className = 'toast ' + type;
  const icon = type === 'success' ? 'i-check' : type === 'error' ? 'i-x' : 'i-info';
  el.setAttribute('role', type === 'error' ? 'alert' : 'status');
  el.innerHTML = `<span class="toast-ic"><svg class="ic"><use href="#${icon}"/></svg></span><span class="toast-msg">${esc(message)}</span><button class="toast-close" aria-label="关闭提示"><svg class="ic"><use href="#i-x"/></svg></button>`;
  box.appendChild(el);
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    el.classList.add('out');
    setTimeout(() => el.remove(), 180);
  };
  el.querySelector('.toast-close').addEventListener('click', close);
  const timer = setTimeout(close, type === 'error' ? 8000 : 4500);
}

/* ---------------- Theme ---------------- */
const mqLight = window.matchMedia('(prefers-color-scheme: light)');
let cachedTheme = 'system';
try { cachedTheme = localStorage.getItem('capy-theme') || 'system'; } catch (e) { /* storage unavailable */ }

function themePref() {
  return (state.settings && state.settings.theme) || cachedTheme || 'system';
}
function applyTheme() {
  const pref = themePref();
  const resolved = pref === 'system' ? (mqLight.matches ? 'light' : 'dark') : pref;
  document.documentElement.dataset.theme = resolved;
  document.documentElement.style.colorScheme = resolved;
  $$('#themeSeg .seg-btn').forEach((b) => {
    const on = b.dataset.theme === pref;
    b.classList.toggle('active', on);
    b.setAttribute('aria-checked', on ? 'true' : 'false');
  });
  const hint = $('#themeHint');
  if (hint) hint.textContent = pref === 'system' ? `跟随系统，当前${resolved === 'light' ? '亮色' : '暗色'}` : `已固定为${THEME_LABEL[pref]}`;
}
function applyThemeEarly() {
  const resolved = cachedTheme === 'system' ? (mqLight.matches ? 'light' : 'dark') : cachedTheme;
  document.documentElement.dataset.theme = resolved;
  document.documentElement.style.colorScheme = resolved;
}
mqLight.addEventListener('change', () => { if (themePref() === 'system') applyTheme(); });

async function setThemePref(pref) {
  try {
    await api.saveSettings({ theme: pref });
    cachedTheme = pref;
    try { localStorage.setItem('capy-theme', pref); } catch (e) { /* ignore */ }
    state.settings = await api.getSettings();
    applyTheme();
  } catch (e) { toast('保存主题失败：' + e.message, 'error'); }
}

/* ---------------- Modal helpers ---------------- */
let lastFocus = null;
function openOverlay(id, focusSel) {
  const el = $(id);
  if (!el) return;
  lastFocus = document.activeElement;
  el.hidden = false;
  setTimeout(() => {
    const target = focusSel ? $(focusSel) : null;
    if (target) target.focus();
  }, 40);
}
function closeOverlay(id) {
  const el = $(id);
  if (!el) return;
  el.hidden = true;
  if (lastFocus && typeof lastFocus.focus === 'function' && document.contains(lastFocus)) {
    try { lastFocus.focus(); } catch (e) { /* ignore */ }
  }
}
function trapFocus(backdrop) {
  backdrop.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab') return;
    const list = Array.from(backdrop.querySelectorAll('button:not([disabled]), input:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'))
      .filter((el) => el.offsetParent !== null);
    if (!list.length) return;
    const first = list[0];
    const last = list[list.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  });
}

/* ---------------- Navigation ---------------- */
function switchPage(page) {
  if (!PAGE_META[page]) return;
  state.page = page;
  $$('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.page === page));
  $$('.page').forEach((p) => p.classList.toggle('active', p.id === 'page-' + page));
  $('#pageTitle').textContent = PAGE_META[page][0];
  $('#pageSub').textContent = PAGE_META[page][1];
  $('#content').scrollTop = 0;
  if (page === 'dict') loadDict(1);
  if (page === 'settings') renderSettings();
}

/* ---------------- Status rendering ---------------- */
const STATUS_UI = {
  not_installed: {
    pill: 'err', ring: 'err', stamp: '未检测', eyebrow: '未检测到 Capy',
    title: '未找到 Capy 安装', desc: '请确认已安装 Capy 桌面端，或在“设置”中手动指定包含 Capy.exe 的安装目录。',
    apply: '一键汉化', dot: 'warn'
  },
  not_localized: {
    pill: '', ring: '', stamp: '未汉化', eyebrow: '准备就绪，简体中文',
    title: '让 Capy 说中文', desc: '一键注入中文本地化运行时：界面文案实时翻译为简体中文，不改动应用逻辑、不读取账号数据，随时可以还原原版。',
    apply: '一键汉化', dot: 'warn'
  },
  localized: {
    pill: 'ok', ring: 'ok', stamp: '已汉化', eyebrow: '汉化生效中，简体中文',
    title: 'Capy 已切换为中文', desc: '界面文本已由中文运行时实时翻译。如果 Capy 自动更新导致汉化失效，只需回来再次点击“重新应用”即可。',
    apply: '重新应用', dot: 'ok'
  },
  needs_reapply: {
    pill: 'warn', ring: 'warn', stamp: '需重新应用', eyebrow: '检测到版本变化',
    title: 'Capy 已更新，重新应用即可', desc: '新版本会覆盖界面脚本。原版备份仍然保留，点击“重新应用”即可恢复中文界面。',
    apply: '重新应用', dot: 'warn'
  },
  dict_changed: {
    pill: 'warn', ring: 'warn', stamp: '词典已更新', eyebrow: '词典已更新',
    title: '新词条等待写入 Capy', desc: '你添加或修改了自定义词条 / 内置词典已更新。点击“重新应用”，把最新词典写入 Capy。',
    apply: '重新应用', dot: 'warn'
  },
  updated: {
    pill: 'err', ring: 'warn', stamp: '汉化已失效', eyebrow: 'Capy 已更新，汉化失效',
    title: 'Capy 更新后汉化已失效', desc: 'Capy 自动更新覆盖了界面脚本，原版备份仍然保留。点击“重新应用”，无需重新配置即可恢复中文界面。',
    apply: '重新应用', dot: 'warn'
  },
  restored: {
    pill: 'warn', ring: '', stamp: '已还原', eyebrow: '原版状态',
    title: '已还原为英文原版', desc: 'Capy 界面脚本已恢复为官方原始版本。随时可以再次一键汉化。',
    apply: '一键汉化', dot: 'warn'
  }
};

function renderStatus() {
  const s = state.status;
  if (!s) return;
  const c = s.capy;
  const ui = STATUS_UI[c.status] || STATUS_UI.not_localized;

  const pill = $('#statusPill');
  pill.textContent = c.statusText;
  pill.className = 'pill ' + ui.pill;

  $('#heroEyebrow').textContent = ui.eyebrow;
  $('#heroTitle').textContent = ui.title;
  $('#heroDesc').textContent = ui.desc;
  $('#stampText').textContent = ui.stamp;
  $('#statusRing').className = 'ring ' + ui.ring + (state.busy ? ' run' : '');
  $('#heroVersion').textContent = c.installed ? `Capy ${c.version}` : '未检测到 Capy';
  $('#brandSub').textContent = c.installed ? `Capy ${c.version}，${c.running ? '运行中' : '未运行'}` : '未检测到 Capy';

  const chips = [];
  if (c.installed) chips.push(`<span class="meta-chip"><b>版本</b> ${esc(c.version)}</span>`);
  if (c.installed) chips.push(`<span class="meta-chip" title="${esc(c.dir)}"><b>目录</b> ${esc(c.dir)}</span>`);
  if (c.appliedAt && c.status === 'localized') chips.push(`<span class="meta-chip"><b>应用时间</b> ${esc(fmtDateTime(c.appliedAt))}</span>`);
  if (c.status === 'localized' && c.patchedEntries) chips.push(`<span class="meta-chip"><b>已写入</b> ${Number(c.patchedEntries).toLocaleString('zh-CN')} 条词条</span>`);
  if (c.status === 'localized' && c.appliedVersion && c.appliedVersion !== c.version) chips.push(`<span class="meta-chip"><b>旧版</b> ${esc(c.appliedVersion)}</span>`);
  $('#heroMeta').innerHTML = chips.join('');

  $('#btnApplyLabel').textContent = ui.apply;
  const canApply = c.installed && !state.busy;
  const canRestore = c.installed && !state.busy && ['localized', 'needs_reapply', 'dict_changed'].includes(c.status);
  $('#btnApply').disabled = !canApply;
  $('#btnRestore').disabled = !canRestore;
  $('#btnLaunch').disabled = !c.installed || state.busy;
  $('#btnLaunchLabel').textContent = c.running ? '退出 Capy' : '启动 Capy';
  const useEl = $('#btnLaunch use');
  if (useEl) useEl.setAttribute('href', c.running ? '#i-stop' : '#i-play');
  $('#btnRefresh').disabled = state.busy;
  $('#btnAddEntry').disabled = state.busy;
  $('#btnApply').setAttribute('aria-busy', state.busy ? 'true' : 'false');

}

function renderStats() {
  const s = state.status;
  if (!s) return;
  const c = s.capy, d = s.dict;
  $('#statEntries').textContent = Number(d.entries).toLocaleString('zh-CN');
  $('#statEntriesSub').textContent = `人工精校 ${Number(d.manualEntries).toLocaleString('zh-CN')}，自定义 ${Number(d.customEntries).toLocaleString('zh-CN')}，机器翻译 ${Math.max(0, d.baseEntries - d.manualEntries).toLocaleString('zh-CN')}`;
  $('#statEntriesSub').title = $('#statEntriesSub').textContent;
  $('#statRules').textContent = Number(d.rules).toLocaleString('zh-CN');
  $('#statBackup').textContent = c.backupReady ? '已就绪' : (c.installed ? '未备份' : '—');
  $('#statBackupSub').textContent = c.backupReady ? `原版备份，版本 ${c.backupVersion}` : (c.installed ? '首次汉化时自动创建原版备份' : '等待检测到 Capy');
  $('#statBackupSub').title = $('#statBackupSub').textContent;
  const applied = fmtDateTime(c.appliedAt);
  $('#statApplied').textContent = applied ? applied.slice(5) : '—';
  $('#statApplied').title = applied || '';
  $('#statAppliedSub').textContent = applied ? `Capy ${c.appliedVersion || c.version}` : '尚未应用';
  $('#statAppliedSub').title = $('#statAppliedSub').textContent;
}

function renderSettings() {
  const s = state.status, st = state.settings;
  if (!s || !st) return;
  const c = s.capy, d = s.dict;
  const input = $('#capyDirInput');
  if (document.activeElement !== input) input.value = st.capyDir || c.dir || '';
  const hint = $('#capyDirHint');
  hint.className = 'path-hint';
  hint.innerHTML = c.installed
    ? `已检测到 <b class="ok-text">Capy ${esc(c.version)}</b>，<code>${esc(c.dir)}</code>${c.running ? '，<span class="run-text">运行中</span>' : ''}`
    : '尚未检测到 Capy。点击“自动检测”，或填写 Capy.exe 所在目录后点击“保存”。';
  $('#dataDirText').textContent = s.tool.dataDir;
  $('#dataDirText').title = s.tool.dataDir;
  $('#backupDirText').textContent = s.tool.backupDir;
  $('#backupDirText').title = s.tool.backupDir;
  $('#capyDirText').textContent = c.dir || '—';
  $('#capyDirText').title = c.dir || '';
  $('#dictVersionText').textContent = `v${d.version}，${Number(d.entries).toLocaleString('zh-CN')} 条词条，${Number(d.rules).toLocaleString('zh-CN')} 条规则`;
  const toolVer = (s.tool && s.tool.version) || '3.1.0';
  if ($('#toolVersionText')) $('#toolVersionText').textContent = toolVer;
  if ($('#helpToolVersion')) $('#helpToolVersion').textContent = `Capy CN ${toolVer}`;
  if ($('#logDirText')) {
    const logPath = s.tool.dataDir + '\\logs\\app.log';
    $('#logDirText').textContent = logPath;
    $('#logDirText').title = logPath;
  }
  $$('.switch[data-setting]').forEach((sw) => { sw.checked = !!st[sw.dataset.setting]; sw.disabled = state.busy; });
  $('#dictNote').hidden = !(c.status === 'dict_changed');
  applyTheme();
}

/* ---------------- Logs ---------------- */
function renderLogs() {
  const box = $('#logList');
  const items = state.logs.slice(-8).reverse();
  if (!items.length) { box.innerHTML = '<div class="log-empty">暂无操作记录</div>'; return; }
  box.innerHTML = items.map((l) => `<div class="log-item ${esc(l.level)}"><span class="log-time">${esc(fmtTime(l.time))}</span><span class="log-msg">${esc(l.message)}</span></div>`).join('');
}
function pushLog(entry) {
  state.logs.push(entry);
  if (state.logs.length > 200) state.logs = state.logs.slice(-200);
  renderLogs();
}

/* ---------------- Progress ---------------- */
const PROGRESS_STEPS = ['准备', '备份', '写入', '校验'];
function progressStage(percent) {
  if (percent >= 92) return 3;
  if (percent >= 55) return 2;
  if (percent >= 18) return 1;
  return 0;
}
function renderProgressSteps(active) {
  const box = $('#progressSteps');
  if (!box) return;
  box.innerHTML = PROGRESS_STEPS.map((name, i) => `<span class="pstep${i < active ? ' done' : ''}${i === active ? ' active' : ''}">${name}</span>`).join('');
}
function updateProgress(p) {
  if (!p) return;
  const box = $('#progress');
  box.hidden = false;
  const pct = Math.max(0, Math.min(100, Number(p.percent) || 0));
  const stage = progressStage(pct);
  $('#progressText').textContent = p.message || '处理中…';
  $('#progressPct').textContent = pct + '%';
  $('#progressBar').style.transform = `scaleX(${pct / 100})`;
  renderProgressSteps(stage);
}
function syncBusy() {
  const b = state.busy;
  document.body.classList.toggle('is-busy', b);
  ['#btnImport', '#btnExport', '#btnAddEntry', '#btnDictReapply', '#btnDictRefresh', '#btnBatchClear', '#btnBatchDelete',
    '#btnImportSave', '#btnImportParse', '#btnImportFile', '#btnExportSave', '#btnExportLogs', '#btnSaveDir', '#btnAutoDetect',
    '#btnExportSave', '#pagePrev', '#pageNext', '#pageJump'].forEach((sel) => { const el = $(sel); if (el) el.disabled = b; });
  $$('.row-btn, .row-check, #dictSelectAll, .switch[data-setting]').forEach((el) => { el.disabled = b; });
  if (!b) renderPager();
}
function setBusy(b) {
  state.busy = b;
  renderStatus();
  syncBusy();
  if (b) $('#statusRing').classList.add('run');
  else $('#statusRing').classList.remove('run');
}

/* ---------------- Actions ---------------- */
async function refresh(showToast) {
  try {
    state.status = await api.status();
    state.settings = await api.getSettings();
    renderStatus();
    renderStats();
    renderSettings();
    renderDictNote();
    if (showToast) toast('状态已刷新', 'info');
  } catch (e) {
    toast('读取状态失败：' + e.message, 'error');
  }
}
function renderDictNote() {
  const s = state.status;
  if (!s) return;
  $('#dictNote').hidden = !(s.capy.status === 'dict_changed');
}

async function doApply() {
  if (state.busy) return;
  if (!state.status || !state.status.capy.installed) { toast('未检测到 Capy，请先在设置中指定安装目录', 'error'); return; }
  setBusy(true);
  updateProgress({ percent: 3, message: '准备中…' });
  try {
    const res = await api.apply();
    updateProgress({ percent: 100, message: '汉化完成' });
    toast(res.launched ? '汉化完成，Capy 已启动' : '汉化完成，打开 Capy 即可看到中文界面', 'success');
    await refresh();
  } catch (e) {
    toast('汉化失败：' + e.message, 'error');
    pushLog({ time: new Date().toISOString(), level: 'error', message: '汉化失败：' + e.message });
    await refresh();
  } finally {
    setBusy(false);
    setTimeout(() => { $('#progress').hidden = true; $('#statusRing').classList.remove('run'); }, 1600);
  }
}

async function doRestore() {
  if (state.busy) return;
  setBusy(true);
  updateProgress({ percent: 3, message: '准备还原…' });
  try {
    const res = await api.restore();
    updateProgress({ percent: 100, message: '还原完成' });
    toast(res.wasPatched ? '已还原为英文原版' : '当前已是英文原版', 'success');
    await refresh();
  } catch (e) {
    toast('还原失败：' + e.message, 'error');
    pushLog({ time: new Date().toISOString(), level: 'error', message: '还原失败：' + e.message });
    await refresh();
  } finally {
    setBusy(false);
    setTimeout(() => { $('#progress').hidden = true; $('#statusRing').classList.remove('run'); }, 1600);
  }
}

async function toggleCapy() {
  const c = state.status && state.status.capy;
  if (!c || !c.installed) return;
  if (c.running) {
    askConfirm({
      title: '退出 Capy',
      text: '将强制退出正在运行的 Capy（包括系统托盘进程）。未发送的输入可能丢失。确定要退出吗？',
      okText: '退出 Capy', danger: true,
      onOk: async () => {
        const r = await api.quitCapy();
        toast(r.killed ? `已退出 Capy（${r.killed} 个进程）` : 'Capy 已不在运行', 'success');
        await refresh();
      }
    });
  } else {
    try {
      const r = await api.launchCapy();
      toast(r.alreadyRunning ? 'Capy 已在运行' : '已启动 Capy', 'success');
      setTimeout(() => refresh(), 1400);
    } catch (e) { toast('启动失败：' + e.message, 'error'); }
  }
}

/* ---------------- Confirm modal ---------------- */
function askConfirm(opts) {
  state.confirm = opts;
  $('#confirmTitle').textContent = opts.title || '确认操作';
  $('#confirmText').textContent = opts.text || '';
  const ok = $('#confirmOk');
  ok.textContent = opts.okText || '确认';
  ok.className = 'btn ' + (opts.danger ? 'btn-danger-ghost' : 'btn-primary');
  openOverlay('#confirmBackdrop', '#confirmOk');
}
function closeConfirm() { state.confirm = null; closeOverlay('#confirmBackdrop'); }
async function runConfirm() {
  const cb = state.confirm && state.confirm.onOk;
  closeConfirm();
  if (cb) { try { await cb(); } catch (e) { toast(e.message, 'error'); } }
}

/* ---------------- Dictionary list ---------------- */
let dictTimer = null;
async function loadDict(page) {
  if (page) state.dict.page = page;
  try {
    const res = await api.dictSearch({ query: state.dict.query, filter: state.dict.filter, page: state.dict.page, pageSize: state.dict.pageSize });
    Object.assign(state.dict, res);
    state.dict.pageSize = res.pageSize || state.dict.pageSize;
    renderDict();
  } catch (e) { toast('加载词典失败：' + e.message, 'error'); }
}

function renderPager() {
  const { page, pages } = state.dict;
  $('#pageInfo').textContent = `第 ${page} / ${pages} 页`;
  $('#pageTotal') && ($('#pageTotal').textContent = pages);
  $('#pagePrev').disabled = state.busy || page <= 1;
  $('#pageNext').disabled = state.busy || page >= pages;
  const jump = $('#pageJump');
  if (jump) { jump.max = pages; jump.placeholder = String(page); }
}

function renderBatchBar() {
  const n = state.dict.selected.size;
  $('#batchBar').hidden = n === 0;
  $('#batchCount').textContent = `已选 ${n} 条自定义词条`;
}

function renderDict() {
  const { rows, total, query } = state.dict;
  const meta = state.status ? state.status.dict : { version: '1.0.0', manualEntries: 0, customEntries: 0, baseEntries: 0 };
  $('#dictMeta').textContent = `共 ${total.toLocaleString('zh-CN')} 条，词典 v${meta.version}，人工精校 ${Number(meta.manualEntries).toLocaleString('zh-CN')}，机器翻译 ${Math.max(0, meta.baseEntries - meta.manualEntries).toLocaleString('zh-CN')}，自定义 ${Number(meta.customEntries).toLocaleString('zh-CN')}`;
  const body = $('#dictBody');
  body.innerHTML = rows.map((r) => {
    const isCustom = r.source === 'custom';
    const checked = state.dict.selected.has(r.en) ? ' checked' : '';
    return `
    <tr>
      <td class="col-sel">${isCustom ? `<input type="checkbox" class="row-check" data-en="${encodeURIComponent(r.en)}" aria-label="选择词条"${checked}>` : ''}</td>
      <td><div class="en-text">${hl(r.en, query)}</div></td>
      <td class="col-zh">${isCustom
        ? `<div class="zh-text editable" data-inline="${encodeURIComponent(r.en)}" tabindex="0" role="button" title="点击编辑译文">${hl(r.zh, query)}</div>`
        : `<div class="zh-text">${hl(r.zh, query)}</div>`}</td>
      <td><span class="src-badge ${esc(r.source)}">${SOURCE_LABEL[r.source] || esc(r.source)}</span></td>
      <td class="col-act">
        <span class="row-act">
          <button class="row-btn" data-act="edit" data-en="${encodeURIComponent(r.en)}" title="编辑词条" aria-label="编辑词条"><svg class="ic"><use href="#i-edit"/></svg></button>
          ${isCustom ? `<button class="row-btn danger" data-act="del" data-en="${encodeURIComponent(r.en)}" title="删除自定义词条" aria-label="删除自定义词条"><svg class="ic"><use href="#i-trash"/></svg></button>` : ''}
        </span>
      </td>
    </tr>`;
  }).join('');
  $('#dictEmpty').hidden = rows.length > 0;
  renderPager();
  renderBatchBar();
  const all = $('#dictSelectAll');
  if (all) {
    const customs = rows.filter((r) => r.source === 'custom');
    all.checked = customs.length > 0 && customs.every((r) => state.dict.selected.has(r.en));
    all.indeterminate = !all.checked && customs.some((r) => state.dict.selected.has(r.en));
    all.disabled = state.busy || customs.length === 0;
  }
  $$('.row-btn, .row-check').forEach((el) => { el.disabled = state.busy; });
}

/* ---------------- Inline edit ---------------- */
function startInlineEdit(en, cell) {
  const row = state.dict.rows.find((r) => r.en === en);
  if (!row || state.busy) return;
  cell.innerHTML = '<input class="inline-input" aria-label="编辑中文译文" spellcheck="false">';
  const input = cell.querySelector('input');
  input.value = row.zh;
  input.focus();
  input.select();
  let done = false;
  const finish = async (save) => {
    if (done) return;
    done = true;
    const val = input.value.trim();
    if (!save || !val || val === row.zh) { renderDict(); return; }
    try {
      await api.dictSet(en, val);
      state.dict.index = null;
      toast('译文已更新，重新应用后生效', 'success');
      await refresh();
      await loadDict(state.dict.page);
    } catch (e) { renderDict(); toast('保存失败：' + e.message, 'error'); }
  };
  input.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') { ev.preventDefault(); finish(true); }
    else if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); finish(false); }
  });
  input.addEventListener('blur', () => finish(true));
}

/* ---------------- Entry modal ---------------- */
function openEntryModal(mode, entry) {
  state.modal = { mode, en: entry ? entry.en : '' };
  $('#modalTitle').textContent = mode === 'edit' ? '编辑词条' : '新增自定义词条';
  const enEl = $('#entryEn'), zhEl = $('#entryZh');
  enEl.value = entry ? entry.en : '';
  zhEl.value = entry ? entry.zh : '';
  enEl.disabled = mode === 'edit';
  $('#modalDelete').hidden = !(entry && entry.source === 'custom');
  $('#entryHint').textContent = mode === 'edit'
    ? '修改内置词条会保存为自定义覆盖；保存后需在概览页点击“重新应用”才会写入 Capy。'
    : '提示：英文原文需与界面显示的文本完全一致（区分大小写与标点）。保存后需在概览页点击“重新应用”才会写入 Capy。';
  openOverlay('#modalBackdrop', mode === 'edit' ? '#entryZh' : '#entryEn');
}
function closeEntryModal() { closeOverlay('#modalBackdrop'); state.modal = { mode: 'add', en: '' }; }

async function saveEntry() {
  const en = $('#entryEn').value.trim();
  const zh = $('#entryZh').value.trim();
  if (!en) { toast('请填写英文原文', 'error'); return; }
  if (!zh) { toast('请填写中文译文', 'error'); return; }
  try {
    await api.dictSet(en, zh);
    state.dict.index = null;
    closeEntryModal();
    toast('词条已保存，重新应用后生效', 'success');
    await refresh();
    await loadDict(state.dict.page);
  } catch (e) { toast('保存失败：' + e.message, 'error'); }
}
async function deleteEntry(en) {
  try {
    await api.dictRemove(en);
    state.dict.index = null;
    state.dict.selected.delete(en);
    closeEntryModal();
    toast('自定义词条已删除', 'success');
    await refresh();
    await loadDict(state.dict.page);
  } catch (e) { toast('删除失败：' + e.message, 'error'); }
}

/* ---------------- Import ---------------- */
function parseCsvRows(text) {
  const rows = [];
  let row = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cur += '"'; i += 1; }
      else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(cur); cur = ''; }
    else if (ch === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; }
    else if (ch !== '\r') cur += ch;
  }
  if (cur.length || row.length) { row.push(cur); rows.push(row); }
  return rows.map((r) => r.map((s) => s.trim()));
}

function entriesFromJson(data) {
  const entries = [];
  const EN_KEYS = ['en', 'english', 'src', 'key', 'original', 'text', 'en_text'];
  const ZH_KEYS = ['zh', 'cn', 'chinese', 'translation', 'value', 'dst', 't', 'zh_cn'];
  // 包装对象的元信息字段：字符串值会被误当成词条，容器字段（dict/entries/rows 等）不能跳过
  const META_KEYS = {
    name: 1, names: 1, version: 1, ver: 1, generatedat: 1, exportedat: 1, updatedat: 1,
    createdat: 1, source: 1, sourcedigest: 1, meta: 1, manualkeys: 1, manualentries: 1,
    machineentries: 1, rules: 1, dictsize: 1, rulescount: 1, count: 1, total: 1,
    page: 1, pages: 1, pagesize: 1, pageindex: 1, limit: 1, offset: 1, hasmore: 1
  };
  const CJK = /[一-鿿]/;
  const pushPair = (en, zh) => {
    const key = String(en == null ? '' : en).trim();
    if (!key) return;
    entries.push({ en: key, zh: String(zh == null ? '' : zh).trim() });
  };
  const pick = (obj, keys) => {
    for (const k of keys) if (Object.prototype.hasOwnProperty.call(obj, k)) return obj[k];
    return undefined;
  };
  // {en,zh[,source...]} 形态的词条对象。{英文:中文} 映射的值是中文，
  // en 侧出现 CJK 或键过多时判定为映射而不是词条对象，避免整批丢失。
  const entryShape = (obj) => {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
    if (Object.keys(obj).length > 10) return null;
    const en = pick(obj, EN_KEYS);
    if (en == null || CJK.test(String(en))) return null;
    const zh = pick(obj, ZH_KEYS);
    return [en, zh == null ? '' : zh];
  };
  const walk = (node) => {
    if (node == null) return;
    if (Array.isArray(node)) {
      for (const item of node) {
        if (typeof item === 'string') { pushPair(item, ''); continue; }
        if (Array.isArray(item)) {
          if (item.length >= 2) pushPair(item[0], item[1]);
          continue;
        }
        const pair = entryShape(item);
        if (pair) pushPair(pair[0], pair[1]);
        else if (item && typeof item === 'object') walk(item);
      }
      return;
    }
    if (typeof node === 'object') {
      const pair = entryShape(node);
      if (pair) { pushPair(pair[0], pair[1]); return; }
      for (const [k, v] of Object.entries(node)) {
        if (META_KEYS[k.toLowerCase()]) continue;
        if (typeof v === 'string') pushPair(k, v);
        else if (v && typeof v === 'object') {
          const sub = entryShape(v);
          if (sub) pushPair(sub[0], sub[1]);
          else {
            // {"英文": {"zh": "中文"}} 嵌套值形式
            const innerZh = Array.isArray(v) ? null : pick(v, ZH_KEYS);
            if (innerZh != null) pushPair(k, innerZh);
            else walk(v);
          }
        }
      }
    }
  };
  walk(data);
  return entries;
}

function mergeEntries(list) {
  const map = new Map();
  for (const it of list) {
    const en = String(it.en || '').replace(/^\s*[-*•]\s*/, '').trim();
    const zh = String(it.zh || '').trim();
    if (!en) continue;
    const prev = map.get(en);
    if (!prev) map.set(en, { en, zh });
    else if (zh) prev.zh = zh;
  }
  return Array.from(map.values());
}

function parseImportText(raw) {
  const text = String(raw == null ? '' : raw).replace(/^\uFEFF/, '').trim();
  if (!text) return { mode: 'empty', entries: [] };
  if (text[0] === '{' || text[0] === '[') {
    try {
      const data = JSON.parse(text);
      const entries = mergeEntries(entriesFromJson(data));
      return { mode: 'json', entries };
    } catch (e) { /* fall back to line parsing */ }
  }
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const csvRows = parseCsvRows(text).filter((r) => r.some((c) => c !== ''));
  const isHeaderRow = (cols) => cols.length >= 2
    && /^(en|english|原文)$/i.test(cols[0])
    && /^(zh|cn|chinese|译文|中文)$/i.test(cols[1]);
  const headerIdx = csvRows.findIndex(isHeaderRow);
  const header = headerIdx >= 0 ? csvRows[headerIdx] : null;
  const hasSourceCol = !!(header && header.length >= 3 && /^(source|来源)$/i.test(header[2]));
  const csvLike = csvRows.filter((cols) => cols.length >= 2 && /[\u4e00-\u9fff]/.test(cols[1] || '')).length;
  const useCsv = !!header || (csvLike >= Math.ceil(csvRows.length * 0.6) && csvRows.some((cols) => cols.length >= 2));
  const entries = [];
  if (useCsv) {
    for (let i = 0; i < csvRows.length; i += 1) {
      if (i === headerIdx) continue;
      const cols = csvRows[i];
      if (!cols.length) continue;
      let zhCols = cols.slice(1);
      if (hasSourceCol && zhCols.length >= 2) zhCols = zhCols.slice(0, -1);
      else if (!hasSourceCol && zhCols.length > 1 && /^(manual|auto|custom)$/i.test(zhCols[zhCols.length - 1].trim())) zhCols = zhCols.slice(0, -1);
      entries.push({ en: cols[0], zh: zhCols.join(' ') });
    }
    return { mode: 'csv', entries: mergeEntries(entries) };
  }
  for (const line of lines) {
    if (/^(en|english|原文)\s*[,\t]+\s*(zh|cn|chinese|译文|中文)(\s*[,\t]+\s*(source|来源))?\s*$/i.test(line)) continue;
    if (line.includes('\t')) {
      const parts = line.split('\t');
      entries.push({ en: parts[0], zh: parts.slice(1).join('\t') });
    } else if (/^[^=]{1,400}=/.test(line)) {
      const idx = line.indexOf('=');
      entries.push({ en: line.slice(0, idx), zh: line.slice(idx + 1) });
    } else {
      entries.push({ en: line, zh: '' });
    }
  }
  return { mode: 'lines', entries: mergeEntries(entries) };
}

async function openImport() {
  state.import.entries = [];
  state.import.fileName = '';
  $('#importText').value = '';
  $('#importFileName').hidden = true;
  $('#importFileName').textContent = '';
  $('#importPreview').hidden = true;
  $('#importRows').innerHTML = '';
  $('#importResult').hidden = true;
  $('#importCount').textContent = '共 0 条';
  if (!state.dict.index) {
    try {
      const all = await api.dictAll();
      const index = new Map();
      for (const r of all.rows) index.set(r.en, r);
      state.dict.index = index;
    } catch (e) { state.dict.index = new Map(); }
  }
  openOverlay('#importBackdrop', '#importText');
}

function parseImportPreview() {
  const res = parseImportText($('#importText').value);
  state.import.entries = res.entries;
  const box = $('#importRows');
  if (!res.entries.length) {
    $('#importPreview').hidden = true;
    $('#importCount').textContent = '未解析到词条，检查一下格式？';
    $('#importResult').hidden = true;
    return;
  }
  const index = state.dict.index || new Map();
  box.innerHTML = res.entries.map((e, i) => {
    const existing = index.get(e.en);
    const same = existing && existing.zh === e.zh && e.zh;
    const shortZh = existing && existing.zh.length > 18 ? existing.zh.slice(0, 18) + '…' : (existing ? existing.zh : '');
    const badge = !existing ? '<span class="src-badge auto">新词条</span>'
      : same ? '<span class="src-badge manual">已存在且译文相同，跳过</span>'
        : `<span class="src-badge custom" title="将覆盖：${esc(existing.zh)}">将覆盖：${esc(shortZh)}</span>`;
    return `<div class="import-row${same ? ' skipped' : ''}" data-i="${i}">
      <div class="import-en" title="${esc(e.en)}">${esc(e.en)}</div>
      <input class="import-zh" data-i="${i}" value="${esc(e.zh)}" placeholder="${existing ? esc(existing.zh) : '填写中文译文'}" aria-label="第 ${i + 1} 条中文译文" spellcheck="false">
      ${badge}
    </div>`;
  }).join('');
  const filled = res.entries.filter((e) => e.zh).length;
  $('#importPreviewCount').textContent = `${res.entries.length} 条，已带译文 ${filled} 条`;
  $('#importCount').textContent = `共 ${res.entries.length} 条${res.mode === 'json' ? '（JSON）' : res.mode === 'csv' ? '（CSV）' : '（逐行）'}`;
  $('#importPreview').hidden = false;
  $('#importResult').hidden = true;
}

async function saveImport() {
  if (state.busy) return;
  const inputs = $$('#importRows .import-zh');
  const entries = inputs.map((inp) => ({
    en: state.import.entries[Number(inp.dataset.i)].en,
    zh: inp.value.trim()
  })).filter((e) => e.zh);
  if (!entries.length) { toast('还没有填写任何译文', 'error'); return; }
  setBusy(true);
  try {
    const res = await api.dictSetBatch(entries);
    const s = res.summary;
    const summary = `新增 ${s.added} 条 / 覆盖 ${s.updated} 条 / 跳过 ${s.skipped} 条${s.failed ? ` / 失败 ${s.failed} 条` : ''}`;
    const result = $('#importResult');
    result.hidden = false;
    result.className = 'import-result ' + (s.failed ? 'warn' : 'ok');
    result.innerHTML = `<b>导入完成</b><span>${esc(summary)}</span>${s.errors && s.errors.length ? `<em>${esc(s.errors.join('；'))}</em>` : ''}<span class="result-hint">在概览页点击“重新应用”后写入 Capy。</span>`;
    toast(summary, s.failed ? 'error' : 'success');
    state.dict.index = null;
    await refresh();
    await loadDict(1);
  } catch (e) {
    toast('导入失败：' + e.message, 'error');
  } finally {
    setBusy(false);
  }
}

async function pickImportFile() {
  try {
    const res = await api.importFile();
    if (!res || res.canceled) return;
    $('#importText').value = res.text;
    state.import.fileName = res.name;
    const tag = $('#importFileName');
    tag.hidden = false;
    const size = res.text.length < 1024 ? `${res.text.length} B` : `${(res.text.length / 1024).toFixed(1)} KB`;
    tag.textContent = `${res.name}（${size}）`;
    tag.title = res.name;
    parseImportPreview();
  } catch (e) { toast('读取文件失败：' + e.message, 'error'); }
}

/* ---------------- Export ---------------- */
function buildDictExport(format) {
  const rows = (state.export.all && state.export.all.rows) || [];
  if (format === 'csv') {
    const q = (v) => {
      const s = String(v == null ? '' : v);
      return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    return ['en,zh,source', ...rows.map((r) => [q(r.en), q(r.zh), r.source].join(','))].join('\r\n') + '\r\n';
  }
  const dict = {};
  for (const r of rows) dict[r.en] = r.zh;
  return JSON.stringify({
    name: 'Capy CN · Capy 简体中文词典',
    version: (state.status && state.status.dict && state.status.dict.version) || '1.0.0',
    exportedAt: new Date().toISOString(),
    entries: rows.length,
    dict
  }, null, 2);
}

function renderExportPreview() {
  const text = buildDictExport(state.export.format);
  const lines = text.split(/\r?\n/);
  const preview = lines.slice(0, 14).join('\n');
  $('#exportPreview').textContent = lines.length > 14 ? `${preview}\n… 共 ${lines.length} 行` : preview;
  $$('#exportFormat .seg-btn').forEach((b) => {
    const on = b.dataset.format === state.export.format;
    b.classList.toggle('active', on);
    b.setAttribute('aria-checked', on ? 'true' : 'false');
  });
}

async function openExport() {
  try {
    const all = await api.dictAll();
    state.export.all = all;
    state.export.format = 'json';
    $('#exportHint').textContent = `将导出全部 ${all.total.toLocaleString('zh-CN')} 条词条（含自定义覆盖）。JSON 便于备份与再导入；CSV 带 UTF-8 BOM，可直接用 Excel 打开。`;
    renderExportPreview();
    openOverlay('#exportBackdrop', '#btnExportSave');
  } catch (e) { toast('读取词典失败：' + e.message, 'error'); }
}

async function runExport() {
  const format = state.export.format;
  if (!state.export.all) { toast('还没有读取到词典', 'error'); return; }
  setBusy(true);
  try {
    const text = buildDictExport(format);
    const res = await api.saveFile({ defaultName: `capy-cn-dict-${today()}.${format}`, format, text });
    if (res && res.canceled) return;
    closeOverlay('#exportBackdrop');
    toast(`已导出 ${state.export.all.total.toLocaleString('zh-CN')} 条词条 → ${res.path}`, 'success');
  } catch (e) {
    toast('导出失败：' + e.message, 'error');
  } finally {
    setBusy(false);
  }
}

/* ---------------- Batch ---------------- */
async function batchDelete() {
  const ens = [...state.dict.selected];
  if (!ens.length) return;
  askConfirm({
    title: '批量删除自定义词条',
    text: `将删除 ${ens.length} 条自定义词条，删除后这些词条会恢复为内置译文（如果有）。此操作不可撤销，确定继续吗？`,
    okText: `删除 ${ens.length} 条`, danger: true,
    onOk: async () => {
      try {
        const r = await api.dictRemoveBatch(ens);
        state.dict.index = null;
        state.dict.selected.clear();
        toast(`已删除 ${r.removed} 条自定义词条`, 'success');
        await refresh();
        await loadDict(state.dict.page);
      } catch (e) { toast('批量删除失败：' + e.message, 'error'); }
    }
  });
}

/* ---------------- Settings ---------------- */
async function saveDir() {
  const dir = $('#capyDirInput').value.trim();
  setBusy(true);
  try {
    await api.saveSettings({ capyDir: dir });
    toast('安装目录已保存', 'success');
    await refresh();
  } catch (e) { toast(e.message, 'error'); } finally { setBusy(false); }
}
async function autoDetect() {
  setBusy(true);
  try {
    const s = await api.autoDetect();
    await refresh();
    toast(`已自动检测到 Capy ${s.capy.version}`, 'success');
  } catch (e) { toast(e.message, 'error'); } finally { setBusy(false); }
}
async function toggleSetting(sw) {
  try {
    await api.saveSettings({ [sw.dataset.setting]: sw.checked });
    state.settings = await api.getSettings();
  } catch (e) { toast('保存设置失败：' + e.message, 'error'); sw.checked = !sw.checked; }
}
async function exportLogs() {
  try {
    const r = await api.exportLogs();
    if (r && r.canceled) return;
    toast('日志已导出 → ' + r.path, 'success');
  } catch (e) { toast('导出日志失败：' + e.message, 'error'); }
}

/* ---------------- Specimen ---------------- */
async function loadSpecimen() {
  const box = $('#specimen');
  const list = $('#specimenList');
  if (!box || !list) return;
  try {
    const res = await api.dictSearch({ query: '', filter: 'manual', page: 1, pageSize: 50 });
    const rows = (res && res.rows) || [];
    const good = rows.filter((r) => /^[A-Za-z][A-Za-z ,.'!?-]{3,25}$/.test(r.en) && r.zh && r.zh.length <= 14);
    const picked = (good.length >= 4 ? good : rows).slice(0, 4);
    if (!picked.length) { box.hidden = true; $('#hero').classList.add('no-specimen'); return; }
    list.innerHTML = picked.map((r) => `<li class="specimen-row"><span class="specimen-en" title="${esc(r.en)}">${esc(r.en)}</span><span class="specimen-leader" aria-hidden="true"></span><span class="specimen-zh" title="${esc(r.zh)}">${esc(r.zh)}</span></li>`).join('');
    box.hidden = false;
    $('#hero').classList.remove('no-specimen');
  } catch (e) {
    box.hidden = true;
    $('#hero').classList.add('no-specimen');
  }
}

/* ---------------- Bind ---------------- */
function bind() {
  $('#nav').addEventListener('click', (e) => { const b = e.target.closest('.nav-item'); if (b) switchPage(b.dataset.page); });
  $('#btnRefresh').addEventListener('click', () => refresh(true));
  $('#btnApply').addEventListener('click', doApply);
  $('#btnRestore').addEventListener('click', () => askConfirm({
    title: '还原原版',
    text: '将用备份的官方原始脚本覆盖 Capy 的界面脚本，并关闭正在运行的 Capy。还原后界面恢复为英文，Capy 与官方原版完全一致。',
    okText: '还原原版',
    onOk: doRestore
  }));
  $('#btnLaunch').addEventListener('click', toggleCapy);
  $('#btnOpenData').addEventListener('click', () => api.openFolder('data'));
  $('#btnDictReapply').addEventListener('click', doApply);

  // dictionary
  $('#dictSearch').addEventListener('input', (e) => {
    state.dict.query = e.target.value;
    clearTimeout(dictTimer);
    dictTimer = setTimeout(() => loadDict(1), 180);
  });
  $('#dictFilter').addEventListener('click', (e) => {
    const b = e.target.closest('.seg-btn'); if (!b) return;
    $$('#dictFilter .seg-btn').forEach((x) => { x.classList.toggle('active', x === b); x.setAttribute('aria-pressed', x === b ? 'true' : 'false'); });
    state.dict.filter = b.dataset.filter;
    loadDict(1);
  });
  $('#btnAddEntry').addEventListener('click', () => openEntryModal('add', null));
  $('#btnDictRefresh').addEventListener('click', () => loadDict(state.dict.page));
  $('#btnImport').addEventListener('click', openImport);
  $('#btnExport').addEventListener('click', openExport);
  $('#pagePrev').addEventListener('click', () => { if (state.dict.page > 1) loadDict(state.dict.page - 1); });
  $('#pageNext').addEventListener('click', () => { if (state.dict.page < state.dict.pages) loadDict(state.dict.page + 1); });
  $('#pageJump').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    const target = Math.min(Math.max(1, Number(e.target.value) || 1), state.dict.pages);
    e.target.value = '';
    loadDict(target);
  });

  $('#dictBody').addEventListener('click', (e) => {
    const check = e.target.closest('.row-check');
    if (check) {
      const en = decodeURIComponent(check.dataset.en || '');
      if (check.checked) state.dict.selected.add(en); else state.dict.selected.delete(en);
      renderBatchBar();
      const all = $('#dictSelectAll');
      if (all) {
        const customs = state.dict.rows.filter((r) => r.source === 'custom');
        all.checked = customs.length > 0 && customs.every((r) => state.dict.selected.has(r.en));
        all.indeterminate = !all.checked && customs.some((r) => state.dict.selected.has(r.en));
      }
      return;
    }
    const inline = e.target.closest('[data-inline]');
    if (inline) { startInlineEdit(decodeURIComponent(inline.dataset.inline), inline.parentElement); return; }
    const b = e.target.closest('.row-btn');
    if (!b) return;
    const en = decodeURIComponent(b.dataset.en || '');
    if (b.dataset.act === 'edit') {
      const row = state.dict.rows.find((r) => r.en === en);
      if (row) openEntryModal('edit', row);
    } else if (b.dataset.act === 'del') {
      askConfirm({ title: '删除自定义词条', text: `确定删除自定义词条「${en}」吗？删除后该词条将恢复为内置译文（如果有）。`, okText: '删除', danger: true, onOk: () => deleteEntry(en) });
    }
  });
  $('#dictBody').addEventListener('keydown', (e) => {
    const inline = e.target.closest('[data-inline]');
    if (inline && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      startInlineEdit(decodeURIComponent(inline.dataset.inline), inline.parentElement);
    }
  });
  $('#dictSelectAll').addEventListener('change', (e) => {
    const customs = state.dict.rows.filter((r) => r.source === 'custom');
    if (e.target.checked) customs.forEach((r) => state.dict.selected.add(r.en));
    else customs.forEach((r) => state.dict.selected.delete(r.en));
    renderDict();
  });
  $('#btnBatchClear').addEventListener('click', () => { state.dict.selected.clear(); renderDict(); });
  $('#btnBatchDelete').addEventListener('click', batchDelete);

  // entry modal
  $('#modalClose').addEventListener('click', closeEntryModal);
  $('#modalCancel').addEventListener('click', closeEntryModal);
  $('#modalSave').addEventListener('click', saveEntry);
  $('#modalDelete').addEventListener('click', () => { if (state.modal.en) deleteEntry(state.modal.en); });
  $('#modalBackdrop').addEventListener('mousedown', (e) => { if (e.target === $('#modalBackdrop')) closeEntryModal(); });

  // import modal
  $('#importClose').addEventListener('click', () => closeOverlay('#importBackdrop'));
  $('#importCancel').addEventListener('click', () => closeOverlay('#importBackdrop'));
  $('#btnImportParse').addEventListener('click', parseImportPreview);
  $('#btnImportSave').addEventListener('click', saveImport);
  $('#btnImportFile').addEventListener('click', pickImportFile);
  $('#btnImportClear').addEventListener('click', () => {
    $('#importText').value = '';
    state.import.entries = [];
    state.import.fileName = '';
    $('#importFileName').hidden = true;
    $('#importPreview').hidden = true;
    $('#importRows').innerHTML = '';
    $('#importResult').hidden = true;
    $('#importCount').textContent = '共 0 条';
  });
  $('#importBackdrop').addEventListener('mousedown', (e) => { if (e.target === $('#importBackdrop')) closeOverlay('#importBackdrop'); });

  // export modal
  $('#exportClose').addEventListener('click', () => closeOverlay('#exportBackdrop'));
  $('#exportCancel').addEventListener('click', () => closeOverlay('#exportBackdrop'));
  $('#btnExportSave').addEventListener('click', runExport);
  $('#exportFormat').addEventListener('click', (e) => {
    const b = e.target.closest('.seg-btn'); if (!b) return;
    state.export.format = b.dataset.format;
    renderExportPreview();
  });
  $('#exportBackdrop').addEventListener('mousedown', (e) => { if (e.target === $('#exportBackdrop')) closeOverlay('#exportBackdrop'); });

  // confirm modal
  $('#confirmClose').addEventListener('click', closeConfirm);
  $('#confirmCancel').addEventListener('click', closeConfirm);
  $('#confirmOk').addEventListener('click', runConfirm);
  $('#confirmBackdrop').addEventListener('mousedown', (e) => { if (e.target === $('#confirmBackdrop')) closeConfirm(); });

  [...$$('.modal-backdrop')].forEach(trapFocus);

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (!$('#confirmBackdrop').hidden) closeConfirm();
      else if (!$('#importBackdrop').hidden) closeOverlay('#importBackdrop');
      else if (!$('#exportBackdrop').hidden) closeOverlay('#exportBackdrop');
      else if (!$('#modalBackdrop').hidden) closeEntryModal();
    }
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      if (!$('#modalBackdrop').hidden) saveEntry();
      else if (!$('#importBackdrop').hidden) saveImport();
      else if (!$('#exportBackdrop').hidden) runExport();
    }
  });

  // settings
  $('#btnSaveDir').addEventListener('click', saveDir);
  $('#btnAutoDetect').addEventListener('click', autoDetect);
  $('#btnExportLogs').addEventListener('click', exportLogs);
  $('#themeSeg').addEventListener('click', (e) => {
    const b = e.target.closest('.seg-btn'); if (!b) return;
    setThemePref(b.dataset.theme);
  });
  $$('.switch[data-setting]').forEach((sw) => sw.addEventListener('change', () => toggleSetting(sw)));
  $$('[data-open]').forEach((b) => b.addEventListener('click', async () => {
    try { await api.openFolder(b.dataset.open); } catch (e) { toast(e.message, 'error'); }
  }));
  $$('[data-copy]').forEach((b) => b.addEventListener('click', async () => {
    const map = { data: '#dataDirText', backup: '#backupDirText', capy: '#capyDirText', logs: '#logDirText' };
    const el = $(map[b.dataset.copy] || '');
    const text = el ? el.textContent.trim() : '';
    if (!text || text === '—') return;
    const ok = await copyText(text);
    if (!ok) { toast('复制失败，请手动选中路径复制', 'error'); return; }
    const old = b.textContent;
    b.textContent = '已复制';
    setTimeout(() => { b.textContent = old; }, 1200);
  }));

  // GitHub Star 提示：点页眉批注在系统浏览器打开仓库；点 × 后本机不再显示
  const openRepo = async () => {
    try {
      if (api.openUrl) await api.openUrl(REPO_URL);
      else window.open(REPO_URL, '_blank', 'noopener');
    } catch (e) { toast(e.message || '打开链接失败', 'error'); }
  };
  $$('[data-open-repo]').forEach((b) => b.addEventListener('click', openRepo));
  const btnStarDismiss = $('#btnStarDismiss');
  if (btnStarDismiss) btnStarDismiss.addEventListener('click', () => {
    const note = $('#starNote');
    if (note) note.hidden = true;
    try { localStorage.setItem(STAR_DISMISS_KEY, '1'); } catch (e) { /* storage unavailable */ }
  });
  let starDismissed = false;
  try { starDismissed = localStorage.getItem(STAR_DISMISS_KEY) === '1'; } catch (e) { /* storage unavailable */ }
  const starNote = $('#starNote');
  if (starNote) starNote.hidden = starDismissed;

  api.onProgress((p) => updateProgress(p));
  api.onLog((entry) => pushLog(entry));
}

async function init() {
  bind();
  applyTheme();
  try { state.logs = await api.logs(); } catch (e) { state.logs = []; }
  renderLogs();
  await refresh();
  loadSpecimen();
  // poll status lightly so running state stays accurate
  setInterval(() => { if (!state.busy && document.visibilityState === 'visible') refresh(); }, 5000);
}

applyThemeEarly();
document.addEventListener('DOMContentLoaded', init);
