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

const state = {
  status: null,
  settings: null,
  logs: [],
  page: 'overview',
  busy: false,
  dict: { query: '', filter: 'all', page: 1, pages: 1, total: 0, pageSize: 50, rows: [] },
  modal: { mode: 'add', en: '' },
  confirm: null
};

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function fmtTime(iso) {
  try { const d = new Date(iso); return d.toTimeString().slice(0, 8); } catch (e) { return ''; }
}
function fmtDateTime(iso) {
  try {
    const d = new Date(iso);
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  } catch (e) { return ''; }
}

/* ---------------- Toast ---------------- */
function toast(message, type = 'info') {
  const box = $('#toasts');
  const el = document.createElement('div');
  el.className = 'toast ' + type;
  const icon = type === 'success' ? 'i-check' : type === 'error' ? 'i-x' : 'i-info';
  el.innerHTML = `<span class="toast-ic"><svg class="ic"><use href="#${icon}"/></svg></span><span>${esc(message)}</span>`;
  box.appendChild(el);
  setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 240); }, 3800);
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
    pill: 'err', ring: '', eyebrow: '未检测到 Capy',
    title: '未找到 Capy 安装', desc: '请确认已安装 Capy 桌面端，或在“设置”中手动指定包含 Capy.exe 的安装目录。',
    apply: '一键汉化', dot: 'warn'
  },
  not_localized: {
    pill: '', ring: '', eyebrow: '准备就绪 · 简体中文',
    title: '让 Capy 说中文', desc: '一键注入中文本地化运行时：界面文案实时翻译为简体中文，不改动应用逻辑、不读取账号数据，随时可以还原原版。',
    apply: '一键汉化', dot: 'warn'
  },
  localized: {
    pill: 'ok', ring: 'ok', eyebrow: '汉化生效中 · 简体中文',
    title: 'Capy 已切换为中文', desc: '界面文本已由中文运行时实时翻译。如果 Capy 自动更新导致汉化失效，只需回来再次点击“重新应用”即可。',
    apply: '重新应用', dot: 'ok'
  },
  needs_reapply: {
    pill: 'warn', ring: 'warn', eyebrow: '检测到版本变化',
    title: 'Capy 已更新，重新应用即可', desc: '新版本会覆盖界面脚本。原版备份仍然保留，点击“重新应用”即可恢复中文界面。',
    apply: '重新应用', dot: 'warn'
  },
  dict_changed: {
    pill: 'warn', ring: 'warn', eyebrow: '词典已更新',
    title: '新词条等待写入 Capy', desc: '你添加或修改了自定义词条 / 内置词典已更新。点击“重新应用”，把最新词典写入 Capy。',
    apply: '重新应用', dot: 'warn'
  },
  updated: {
    pill: 'err', ring: 'warn', eyebrow: 'Capy 已更新 · 汉化失效',
    title: 'Capy 更新后汉化已失效', desc: 'Capy 自动更新覆盖了界面脚本，原版备份仍然保留。点击“重新应用”，无需重新配置即可恢复中文界面。',
    apply: '重新应用', dot: 'warn'
  },
  restored: {
    pill: 'warn', ring: '', eyebrow: '原版状态',
    title: '已还原为英文原版', desc: 'Capy 界面脚本已恢复为官方原始版本。随时可以再次一键汉化。',
    apply: '一键汉化', dot: 'warn'
  }
};

function renderStatus() {
  const s = state.status;
  if (!s) return;
  const c = s.capy, d = s.dict;
  const ui = STATUS_UI[c.status] || STATUS_UI.not_localized;

  const pill = $('#statusPill');
  pill.textContent = c.statusText;
  pill.className = 'pill ' + ui.pill;

  $('#heroEyebrow').textContent = ui.eyebrow;
  $('#heroTitle').textContent = ui.title;
  $('#heroDesc').textContent = ui.desc;
  $('#statusRing').className = 'ring ' + ui.ring;
  $('#heroVersion').textContent = c.installed ? `Capy ${c.version}` : '未检测到 Capy';

  // meta chips
  const chips = [];
  if (c.installed) chips.push(`<span class="meta-chip"><b>版本</b> ${esc(c.version)}</span>`);
  if (c.installed) chips.push(`<span class="meta-chip" title="${esc(c.dir)}"><b>目录</b> ${esc(c.dir)}</span>`);
  if (c.appliedAt && c.status === 'localized') chips.push(`<span class="meta-chip"><b>应用时间</b> ${esc(fmtDateTime(c.appliedAt))}</span>`);
  if (c.status === 'localized' && c.patchedEntries) chips.push(`<span class="meta-chip"><b>已写入</b> ${c.patchedEntries} 条词条</span>`);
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

  // sidebar mini card
  const dot = $('#sideDot');
  dot.className = 'status-dot ' + (c.running ? 'run' : ui.dot);
  $('#sideCapyName').textContent = c.installed ? `Capy ${c.version}` : '未检测到 Capy';
  $('#sideCapyMeta').textContent = c.installed ? `${c.running ? '运行中 · ' : ''}${c.statusText}` : '请在设置中指定目录';
}

function renderStats() {
  const s = state.status;
  if (!s) return;
  const c = s.capy, d = s.dict;
  $('#statEntries').textContent = Number(d.entries).toLocaleString('zh-CN');
  $('#statEntriesSub').textContent = `人工精校 ${d.manualEntries} · 自定义 ${d.customEntries} · 机器翻译 ${Math.max(0, d.baseEntries - d.manualEntries)}`;
  $('#statRules').textContent = Number(d.rules).toLocaleString('zh-CN');
  $('#statBackup').textContent = c.backupReady ? '已就绪' : (c.installed ? '未备份' : '—');
  $('#statBackupSub').textContent = c.backupReady ? `原版备份 · 版本 ${c.backupVersion}` : (c.installed ? '首次汉化时自动创建原版备份' : '等待检测到 Capy');
}

function renderSettings() {
  const s = state.status, st = state.settings;
  if (!s || !st) return;
  const c = s.capy, d = s.dict;
  const input = $('#capyDirInput');
  if (document.activeElement !== input) input.value = st.capyDir || c.dir || '';
  $('#capyDirHint').innerHTML = c.installed
    ? `已检测到 <b style="color:#9df3bd">Capy ${esc(c.version)}</b> · <code>${esc(c.dir)}</code>${c.running ? ' · <span style="color:#8ee8dc">运行中</span>' : ''}`
    : '尚未检测到 Capy。点击“自动检测”，或填写 Capy.exe 所在目录后点击“保存”。';
  $('#dataDirText').textContent = s.tool.dataDir;
  $('#backupDirText').textContent = s.tool.backupDir;
  $('#capyDirText').textContent = c.dir || '—';
  $('#dictVersionText').textContent = `v${d.version} · ${d.entries} 条词条 · ${d.rules} 条规则`;
  $$('.switch[data-setting]').forEach((sw) => { sw.checked = !!st[sw.dataset.setting]; });
  $('#dictNote').hidden = !(c.status === 'dict_changed');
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
function updateProgress(p) {
  if (!p) return;
  const box = $('#progress');
  box.hidden = false;
  $('#progressText').textContent = p.message || '处理中…';
  const pct = Math.max(0, Math.min(100, Number(p.percent) || 0));
  $('#progressPct').textContent = pct + '%';
  $('#progressBar').style.width = pct + '%';
}
function setBusy(b) {
  state.busy = b;
  renderStatus();
  $('#btnDictReapply').disabled = b;
  if (b) $('#statusRing').classList.add('run');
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
    toast(res.launched ? '汉化完成，Capy 已启动 🎉' : '汉化完成，打开 Capy 即可看到中文界面', 'success');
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
  $('#confirmBackdrop').hidden = false;
}
function closeConfirm() { state.confirm = null; $('#confirmBackdrop').hidden = true; }
async function runConfirm() {
  const cb = state.confirm && state.confirm.onOk;
  closeConfirm();
  if (cb) { try { await cb(); } catch (e) { toast(e.message, 'error'); } }
}

/* ---------------- Dictionary ---------------- */
let dictTimer = null;
async function loadDict(page) {
  if (page) state.dict.page = page;
  try {
    const res = await api.dictSearch({ query: state.dict.query, filter: state.dict.filter, page: state.dict.page, pageSize: state.dict.pageSize });
    Object.assign(state.dict, res);
    renderDict();
  } catch (e) { toast('加载词典失败：' + e.message, 'error'); }
}
function renderDict() {
  const { rows, total, page, pages } = state.dict;
  const meta = state.status ? state.status.dict : { version: '1.0.0', manualEntries: 0, customEntries: 0, baseEntries: 0 };
  $('#dictMeta').textContent = `共 ${total.toLocaleString('zh-CN')} 条 · 词典 v${meta.version} · 人工精校 ${meta.manualEntries} · 机器翻译 ${Math.max(0, meta.baseEntries - meta.manualEntries)} · 自定义 ${meta.customEntries}`;
  const body = $('#dictBody');
  body.innerHTML = rows.map((r) => `
    <tr>
      <td><div class="en-text">${esc(r.en)}</div></td>
      <td><div class="zh-text">${esc(r.zh)}</div></td>
      <td><span class="src-badge ${esc(r.source)}">${SOURCE_LABEL[r.source] || r.source}</span></td>
      <td class="col-act">
        <span class="row-act">
          <button class="row-btn" data-act="edit" data-en="${encodeURIComponent(r.en)}" title="编辑词条"><svg class="ic"><use href="#i-edit"/></svg></button>
          ${r.source === 'custom' ? `<button class="row-btn danger" data-act="del" data-en="${encodeURIComponent(r.en)}" title="删除自定义词条"><svg class="ic"><use href="#i-trash"/></svg></button>` : ''}
        </span>
      </td>
    </tr>`).join('');
  $('#dictEmpty').hidden = rows.length > 0;
  $('#pageInfo').textContent = `第 ${page} / ${pages} 页`;
  $('#pagePrev').disabled = page <= 1;
  $('#pageNext').disabled = page >= pages;
}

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
  $('#modalBackdrop').hidden = false;
  setTimeout(() => { (mode === 'edit' ? zhEl : enEl).focus(); }, 60);
}
function closeEntryModal() { $('#modalBackdrop').hidden = true; state.modal = { mode: 'add', en: '' }; }

async function saveEntry() {
  const en = $('#entryEn').value.trim();
  const zh = $('#entryZh').value.trim();
  if (!en) { toast('请填写英文原文', 'error'); return; }
  if (!zh) { toast('请填写中文译文', 'error'); return; }
  try {
    await api.dictSet(en, zh);
    closeEntryModal();
    toast('词条已保存，重新应用后生效', 'success');
    await refresh();
    await loadDict(state.dict.page);
  } catch (e) { toast('保存失败：' + e.message, 'error'); }
}
async function deleteEntry(en) {
  try {
    await api.dictRemove(en);
    closeEntryModal();
    toast('自定义词条已删除', 'success');
    await refresh();
    await loadDict(state.dict.page);
  } catch (e) { toast('删除失败：' + e.message, 'error'); }
}

/* ---------------- Settings ---------------- */
async function saveDir() {
  const dir = $('#capyDirInput').value.trim();
  try {
    await api.saveSettings({ capyDir: dir });
    toast('安装目录已保存', 'success');
    await refresh();
  } catch (e) { toast(e.message, 'error'); }
}
async function autoDetect() {
  try {
    const s = await api.autoDetect();
    await refresh();
    toast(`已自动检测到 Capy ${s.capy.version}`, 'success');
  } catch (e) { toast(e.message, 'error'); }
}
async function toggleSetting(sw) {
  try {
    await api.saveSettings({ [sw.dataset.setting]: sw.checked });
    state.settings = await api.getSettings();
  } catch (e) { toast('保存设置失败：' + e.message, 'error'); sw.checked = !sw.checked; }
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
    $$('#dictFilter .seg-btn').forEach((x) => x.classList.toggle('active', x === b));
    state.dict.filter = b.dataset.filter;
    loadDict(1);
  });
  $('#btnAddEntry').addEventListener('click', () => openEntryModal('add', null));
  $('#pagePrev').addEventListener('click', () => { if (state.dict.page > 1) loadDict(state.dict.page - 1); });
  $('#pageNext').addEventListener('click', () => { if (state.dict.page < state.dict.pages) loadDict(state.dict.page + 1); });
  $('#dictBody').addEventListener('click', (e) => {
    const b = e.target.closest('.row-btn'); if (!b) return;
    const en = decodeURIComponent(b.dataset.en || '');
    if (b.dataset.act === 'edit') {
      const row = state.dict.rows.find((r) => r.en === en);
      if (row) openEntryModal('edit', row);
    } else if (b.dataset.act === 'del') {
      askConfirm({ title: '删除自定义词条', text: `确定删除自定义词条「${en}」吗？删除后该词条将恢复为内置译文（如果有）。`, okText: '删除', danger: true, onOk: () => deleteEntry(en) });
    }
  });

  // entry modal
  $('#modalClose').addEventListener('click', closeEntryModal);
  $('#modalCancel').addEventListener('click', closeEntryModal);
  $('#modalSave').addEventListener('click', saveEntry);
  $('#modalDelete').addEventListener('click', () => { if (state.modal.en) deleteEntry(state.modal.en); });
  $('#modalBackdrop').addEventListener('mousedown', (e) => { if (e.target === $('#modalBackdrop')) closeEntryModal(); });

  // confirm modal
  $('#confirmClose').addEventListener('click', closeConfirm);
  $('#confirmCancel').addEventListener('click', closeConfirm);
  $('#confirmOk').addEventListener('click', runConfirm);
  $('#confirmBackdrop').addEventListener('mousedown', (e) => { if (e.target === $('#confirmBackdrop')) closeConfirm(); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { if (!$('#confirmBackdrop').hidden) closeConfirm(); else if (!$('#modalBackdrop').hidden) closeEntryModal(); }
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !$('#modalBackdrop').hidden) saveEntry();
  });

  // settings
  $('#btnSaveDir').addEventListener('click', saveDir);
  $('#btnAutoDetect').addEventListener('click', autoDetect);
  $$('.switch[data-setting]').forEach((sw) => sw.addEventListener('change', () => toggleSetting(sw)));
  $$('[data-open]').forEach((b) => b.addEventListener('click', async () => {
    try { await api.openFolder(b.dataset.open); } catch (e) { toast(e.message, 'error'); }
  }));

  api.onProgress((p) => updateProgress(p));
  api.onLog((entry) => pushLog(entry));
}

async function init() {
  bind();
  try { state.logs = await api.logs(); } catch (e) { state.logs = []; }
  renderLogs();
  await refresh();
  // poll status lightly so running state stays accurate
  setInterval(() => { if (!state.busy && document.visibilityState === 'visible') refresh(); }, 5000);
}

document.addEventListener('DOMContentLoaded', init);
