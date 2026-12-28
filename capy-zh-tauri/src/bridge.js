'use strict';
// Tauri 桥接层：把 window.capyTool 的 API 映射到 __TAURI__ invoke / event，
// 让 app.js 与 Electron preload 版保持同一份代码。
(function () {
  const T = window.__TAURI__;
  if (!T) return;

  const invoke = (cmd, args) => T.core
    .invoke(cmd, args || {})
    .catch((e) => {
      throw new Error(typeof e === 'string' ? e : (e && e.message) || String(e));
    });

  const listen = (event, cb) => {
    let unlisten = null;
    T.event.listen(event, (e) => cb(e.payload)).then((u) => { unlisten = u; });
    return () => { if (unlisten) unlisten(); };
  };

  window.capyTool = {
    status: () => invoke('status'),
    logs: () => invoke('logs'),
    openFolder: (which) => invoke('open_folder', { which }),
    openUrl: (url) => invoke('open_url', { url }),
    launchCapy: () => invoke('launch_capy'),
    quitCapy: () => invoke('quit_capy'),
    getSettings: () => invoke('get_settings'),
    saveSettings: (patch) => invoke('save_settings', { patch }),
    autoDetect: () => invoke('auto_detect'),
    apply: () => invoke('apply'),
    restore: () => invoke('restore'),
    dictStats: () => invoke('dict_stats'),
    dictSearch: (query) => invoke('dict_search', { query }),
    dictOverrides: () => invoke('dict_overrides'),
    dictAll: () => invoke('dict_all'),
    dictSet: (en, zh) => invoke('dict_set', { en, zh }),
    dictRemove: (en) => invoke('dict_remove', { en }),
    dictSetBatch: (entries) => invoke('dict_set_batch', { entries }),
    dictRemoveBatch: (ens) => invoke('dict_remove_batch', { ens }),
    importFile: () => invoke('import_file'),
    saveFile: (opts) => invoke('save_file', opts || {}),
    exportLogs: () => invoke('export_logs'),
    onProgress: (cb) => listen('localize:progress', cb),
    onLog: (cb) => listen('log:push', cb)
  };

  // 无边框窗口的最小化 / 最大化 / 关闭按钮
  function bindWinControls() {
    const win = T.window.getCurrentWindow();
    const bind = (id, fn) => {
      const el = document.getElementById(id);
      if (el) el.addEventListener('click', (e) => { e.stopPropagation(); fn(); });
    };
    bind('winMin', () => win.minimize());
    bind('winMax', () => win.toggleMaximize());
    bind('winClose', () => win.close());
    const maxBtn = document.getElementById('winMax');
    if (maxBtn) {
      win.isMaximized().then((m) => {
        maxBtn.classList.toggle('is-max', m);
        maxBtn.title = m ? '还原' : '最大化';
      });
      win.onResized(() => win.isMaximized().then((m) => {
        maxBtn.classList.toggle('is-max', m);
        maxBtn.title = m ? '还原' : '最大化';
      }));
    }
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindWinControls);
  } else {
    bindWinControls();
  }
})();
