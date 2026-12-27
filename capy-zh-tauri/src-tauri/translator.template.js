/* CAPY-CN-ZH:START | runtime v3.0.0 — injected by Capy CN. Do not edit inside this block. */
/* CAPY-CN-ZH runtime v3.0.0 — translates Capy desktop UI text in the renderer DOM without touching application logic. */
(function () {
  'use strict';
  // __yiyuZh / __capyZh 是 v2.x / v1.x 旧全局名：残留场景下也要拦住，避免双注入。
  if (window.__capyCn || window.__yiyuZh || window.__capyZh) return;

  var RUNTIME_VERSION = '3.0.0';
  var META = /*__META__*/{};
  var DICT = /*__DICT__*/{};
  var EXPLORE = /*__EXPLORE__*/{};
  var RULES_RAW = /*__RULES__*/[];

  var RULES = [];
  for (var ri = 0; ri < RULES_RAW.length; ri++) {
    try {
      var re = new RegExp(RULES_RAW[ri][0], RULES_RAW[ri][1] || '');
      RULES.push([re, RULES_RAW[ri][2]]);
    } catch (e) {}
  }

  var DICT_SIZE = 0;
  var LOW = {};
  for (var lk in DICT) {
    if (!Object.prototype.hasOwnProperty.call(DICT, lk)) continue;
    DICT_SIZE++;
    try {
      if (lk.length <= 48) {
        var low = lk.toLowerCase();
        if (LOW[low] === undefined) LOW[low] = DICT[lk];
        else if (LOW[low] !== DICT[lk]) LOW[low] = null;
      }
    } catch (e) {}
  }

  // Explore context dictionary: only consulted while the app is on /explore.
  // It resolves keys whose global meaning differs from the Explore catalog (Box, Port, Previous, Next, Runs, Live).
  var EXPLORE_SIZE = 0;
  var EXPLORE_LOW = {};
  for (var ek in EXPLORE) {
    if (!Object.prototype.hasOwnProperty.call(EXPLORE, ek)) continue;
    EXPLORE_SIZE++;
    try {
      if (ek.length <= 48) {
        var elow = ek.toLowerCase();
        if (EXPLORE_LOW[elow] === undefined) EXPLORE_LOW[elow] = EXPLORE[ek];
        else if (EXPLORE_LOW[elow] !== EXPLORE[ek]) EXPLORE_LOW[elow] = null;
      }
    } catch (e) {}
  }

  function inExplore() {
    try {
      var p = (typeof location !== 'undefined' && location && location.pathname) || '';
      return /^\/explore(?:\/|$)/.test(p);
    } catch (e) { return false; }
  }

  var SKIP_TAGS = {
    SCRIPT: 1, STYLE: 1, NOSCRIPT: 1, TEXTAREA: 1, CODE: 1, PRE: 1, KBD: 1, SAMP: 1, SVG: 1, MATH: 1,
    CANVAS: 1, IFRAME: 1, OBJECT: 1, EMBED: 1, VIDEO: 1, AUDIO: 1, TEMPLATE: 1, META: 1, LINK: 1, BR: 1, HR: 1
  };
  var MD_SELECTOR = '[data-markdown-block],[data-markdown-plain],[data-markdown-inline-code],[data-markdown-heading]';
  var HARD_SELECTOR = '.cm-editor,.cm-content,.monaco-editor,.xterm,.ProseMirror,.CodeMirror,.notranslate,' +
    '.wterm,.shiki,.katex,.mermaid,[data-terminal],[data-code-block],[data-markdown-editor],' +
    '[data-md-line],[data-md-table],[data-md-split-row],[data-md-split-cell],[data-markdown-heading-anchor],' +
    '[data-markdown-disclosure-body],[data-markdown-gallery],' +
    '[data-slot="code-block"],[data-slot="terminal"],[data-slot="markdown-code"],[data-slot="markdown-code-body"],' +
    '[data-slot="reply-quote"],[data-slot="ask-context"],[data-slot="drive-references"],' +
    '[data-bubble-body],[data-quote-source],' +
    '[contenteditable="true"],[contenteditable=""],[contenteditable="plaintext-only"],[data-capy-cn-skip]';

  var ATTRS = ['placeholder', 'aria-label', 'title', 'alt', 'data-placeholder', 'aria-description', 'aria-valuetext',
    'aria-placeholder', 'data-tooltip', 'data-title'];
  var STRUCT_ATTRS = ['class', 'contenteditable', 'translate', 'data-capy-cn-skip',
    'data-markdown-block', 'data-markdown-plain', 'data-markdown-inline-code', 'data-markdown-heading'];
  var ATTR_SET = {}, STRUCT_SET = {};
  for (var ai = 0; ai < ATTRS.length; ai++) ATTR_SET[ATTRS[ai]] = 1;
  for (var si = 0; si < STRUCT_ATTRS.length; si++) STRUCT_SET[STRUCT_ATTRS[si]] = 1;
  var OBSERVE_OPTS = {
    childList: true, subtree: true, characterData: true,
    attributes: true, attributeFilter: ATTRS.concat(STRUCT_ATTRS)
  };

  var hits = 0;
  var missed = [];
  var missedSet = {};
  var MAX_MISSED = 1500;

  // --- stats (exposed for diagnostics / smoke tests; not part of the public contract) ---
  var st = { flushes: 0, elements: 0, texts: 0, attrs: 0, memoHits: 0, memoMisses: 0, skippedSubtree: 0, errors: 0 };

  function noteMiss(core) {
    if (missed.length >= MAX_MISSED) return;
    if (core.length < 2 || core.length > 90) return;
    if (!/^[A-Z][A-Za-z0-9 ,.'!?()\/&:%+\-]+$/.test(core)) return;
    if (missedSet[core]) return;
    missedSet[core] = 1;
    missed.push(core);
  }

  // Translation results are memoized: the same label is rendered thousands of times
  // in a virtualized list and the rule pass (hundreds of regexes) is not cheap.
  var trCache = null;
  var TR_CACHE_MAX = 8000;

  // Explore catalog descriptions run up to ~1500 characters, so the text limit has to
  // cover full listing descriptions instead of only short UI labels.
  var MAX_TEXT = 2400;

  function lookup(table, lowTable, core) {
    var hit = table[core];
    if (hit === undefined) {
      var norm = core.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ');
      if (norm !== core) hit = table[norm];
      if (hit === undefined && core.length <= 48) {
        var lowHit = lowTable[core.toLowerCase()];
        if (lowHit) hit = lowHit;
      }
    }
    return hit;
  }

  function tr(raw, exactOnly) {
    if (!raw) return null;
    var m = /^([ \t\r\n]*)([\s\S]*?)([ \t\r\n]*)$/.exec(raw);
    if (!m) return null;
    var core = m[2];
    if (!core || core.length < 2 || core.length > MAX_TEXT) return null;
    if (!/[A-Za-z]/.test(core)) return null;

    var ctx = inExplore();
    var key = (ctx ? '\u0002' : '\u0000') + (exactOnly ? '\u0001' : '\u0000') + core;
    var out = cacheGet(key);
    if (out !== undefined) return out === null ? null : m[1] + out + m[3];

    var hit;
    if (ctx) hit = lookup(EXPLORE, EXPLORE_LOW, core);
    if (hit === undefined) hit = lookup(DICT, LOW, core);
    if (hit !== undefined && hit !== null) return cachePut(key, hit, m);
    if (exactOnly) return cachePut(key, null, m);
    if (core.length <= 200) {
      for (var i = 0; i < RULES.length; i++) {
        var re = RULES[i][0];
        try {
          if (re.test(core)) {
            re.lastIndex = 0;
            var replaced = core.replace(re, RULES[i][1]);
            if (replaced !== core) return cachePut(key, replaced, m);
          }
        } catch (e) {}
        re.lastIndex = 0;
      }
    }
    // 末尾标点回退：词典收「Save changes」而界面是「Save changes?」时，补一个中文问号。
    // 只在主体命中词典且译文含中文时生效；连续句号归一为省略号。
    var pm = /^([\s\S]{2,200}?)([?？!！,，;；:：.。]+)$/.exec(core);
    if (pm) {
      var punct = pm[2];
      var baseHit = lookupCtx(pm[1]);
      if (typeof baseHit === 'string' && /[\u4e00-\u9fff]/.test(baseHit)) {
        var mapped;
        if (/^[.…]+$/.test(punct)) mapped = '……';
        else {
          mapped = '';
          for (var pi = 0; pi < punct.length; pi++) mapped += PUNCT_MAP[punct[pi]] || punct[pi];
        }
        return cachePut(key, baseHit + mapped, m);
      }
    }
    // 括号回退：「(optional)」-> 词典有「optional」时译作「（可选）」。
    var qm = /^\(([^()]{2,60})\)$/.exec(core);
    if (qm) {
      var qHit = lookupCtx(qm[1]);
      if (typeof qHit === 'string' && /[\u4e00-\u9fff]/.test(qHit)) {
        return cachePut(key, '（' + qHit + '）', m);
      }
    }
    return cachePut(key, null, m);
  }

  var PUNCT_MAP = { '?': '？', '!': '！', ',': '，', ';': '；', ':': '：', '.': '。' };

  // 与 tr() 相同的「探索上下文优先、词典兜底」查询，用于回退路径。
  function lookupCtx(core) {
    var hit;
    if (inExplore()) hit = lookup(EXPLORE, EXPLORE_LOW, core);
    if (hit === undefined) hit = lookup(DICT, LOW, core);
    return hit;
  }

  function cacheGet(key) {
    if (!trCache) return undefined;
    return trCache.get(key);
  }

  function cachePut(key, value, m) {
    if (!trCache) trCache = new Map();
    if (trCache.size >= TR_CACHE_MAX) trCache.clear();
    trCache.set(key, value);
    return value === null ? null : m[1] + value + m[3];
  }

  // 标题按分隔符（| – — ·）拆段翻译：「New thread | Capy」→「新建会话 | Capy」，
  // 也兼容分隔符在前或多段的情况；某段没命中就保留英文原文。
  function trTitle(raw) {
    var parts = raw.split(/(\s+[|–—·•]\s+)/);
    if (parts.length < 3) return tr(raw);
    var changed = false;
    var out = '';
    for (var i = 0; i < parts.length; i++) {
      if (i % 2 === 1) { out += parts[i]; continue; }
      var hit = tr(parts[i]);
      if (hit !== null) { out += hit; changed = true; }
      else out += parts[i];
    }
    return changed ? out : null;
  }

  // Skip verdicts: 0 = translate, 1 = text skipped (markdown containers), 2 = hard skip (no text, no attributes).
  var skipMemo = new WeakMap();
  var skipParent = new WeakMap();

  function selfSkip(n) {
    if (SKIP_TAGS[n.nodeName]) return 2;
    if (n.isContentEditable) return 2;
    if (n.hasAttribute) {
      if (n.hasAttribute('data-capy-cn-skip')) return 2;
      if (n.getAttribute('translate') === 'no') return 2;
    }
    if (n.matches && n.matches(HARD_SELECTOR)) return 2;
    if (n.matches && n.matches(MD_SELECTOR)) return 1;
    return 0;
  }

  // Cumulative verdict for an element, memoized along the whole ancestor chain.
  function skipInfo(el) {
    var cached = skipMemo.get(el);
    if (cached !== undefined) { st.memoHits++; return cached; }
    st.memoMisses++;
    var chain = [];
    var n = el;
    var code = 0;
    while (n && n.nodeType === 1) {
      var m = skipMemo.get(n);
      if (m !== undefined) { if (m > code) code = m; break; }
      chain.push(n);
      var v = selfSkip(n);
      if (v > code) code = v;
      if (code === 2) break;
      var next = n.parentElement;
      if (!next) {
        // Elements living directly inside a shadow root have no parentElement; keep climbing through the host.
        var pn = n.parentNode;
        next = (pn && pn.nodeType === 11 && pn.host) ? pn.host : null;
      }
      n = next;
    }
    for (var i = 0; i < chain.length; i++) {
      skipMemo.set(chain[i], code);
      skipParent.set(chain[i], chain[i].parentElement);
    }
    return code;
  }

  // Climbing the DOM is only expensive the first time; attribute changes that can flip a
  // verdict (class / contenteditable / markdown markers) drop the memo for that subtree.
  var done = new WeakSet();

  function invalidate(el) {
    skipMemo['delete'](el);
    skipParent['delete'](el);
    done['delete'](el);
    if (!el.firstElementChild) return;
    try {
      var doc = el.ownerDocument || document;
      var tw = doc.createTreeWalker(el, NodeFilter.SHOW_ELEMENT, null);
      var n;
      while ((n = tw.nextNode())) { skipMemo['delete'](n); skipParent['delete'](n); done['delete'](n); }
    } catch (e) {}
  }

  var lastWrite = new WeakMap();
  var lastAttrWrite = new WeakMap();

  function setText(node, out) {
    lastWrite.set(node, out);
    node.nodeValue = out;
  }

  function processText(node) {
    if (!node || node.nodeType !== 3) return;
    var raw = node.nodeValue;
    if (!raw || raw.length < 2 || raw.length > MAX_TEXT) return;
    if (lastWrite.get(node) === raw) return;
    if (!/[A-Za-z]/.test(raw)) return;
    st.texts++;
    var p = node.parentNode;
    if (!p || (p.nodeType !== 1 && p.nodeType !== 11)) return;
    var isTitle = p.nodeName === 'TITLE';
    var out;
    if (isTitle) {
      out = trTitle(raw);
    } else {
      var verdict = skipInfo(p);
      if (verdict === 2) return;
      if (verdict === 1) {
        // Markdown content stays English; the only exception is an alert title inside a markdown block.
        var alertEl = p.closest ? p.closest('[data-markdown-alert-title]') : null;
        var mdEl = p.closest ? p.closest(MD_SELECTOR) : null;
        if (!(alertEl && mdEl && mdEl.hasAttribute('data-markdown-block'))) return;
      }
      out = tr(raw, false);
    }
    if (out !== null && out !== raw) {
      setText(node, out);
      hits++;
    } else if (!isTitle && out === null) {
      var trimmed = raw.trim();
      if (trimmed && /[A-Za-z]{2}/.test(trimmed) && trimmed.length <= 90) noteMiss(trimmed);
    }
  }

  function processAttrs(el) {
    if (!el || el.nodeType !== 1) return;
    if (skipInfo(el) === 2) return;
    for (var i = 0; i < ATTRS.length; i++) {
      var a = ATTRS[i];
      var v = el.getAttribute ? el.getAttribute(a) : null;
      if (!v || v.length < 2 || v.length > MAX_TEXT) continue;
      if (!/[A-Za-z]/.test(v)) continue;
      var exactOnly = (a === 'title' || a === 'alt' || a === 'aria-valuetext' ||
        a === 'aria-placeholder' || a === 'data-tooltip' || a === 'data-title');
      var out = tr(v, exactOnly);
      if (out !== null && out !== v) {
        st.attrs++;
        var wrote = lastAttrWrite.get(el);
        if (!wrote) { wrote = {}; lastAttrWrite.set(el, wrote); }
        wrote[a] = out;
        el.setAttribute(a, out);
        hits++;
      } else if (out === null && a === 'placeholder') {
        noteMiss(v.trim());
      }
    }
    // <input type="submit|button|reset"> 的 value 是按钮文案；普通文本框的 value 是用户输入，绝不碰。
    if (el.tagName === 'INPUT') {
      var itype = (el.getAttribute('type') || 'text').toLowerCase();
      if (itype === 'submit' || itype === 'button' || itype === 'reset') {
        var iv = el.getAttribute('value');
        if (iv && iv.length >= 2 && iv.length <= MAX_TEXT && /[A-Za-z]/.test(iv)) {
          var iOut = tr(iv, true);
          if (iOut !== null && iOut !== iv) {
            st.attrs++;
            var iwrote = lastAttrWrite.get(el);
            if (!iwrote) { iwrote = {}; lastAttrWrite.set(el, iwrote); }
            iwrote.value = iOut;
            el.setAttribute('value', iOut);
            hits++;
          }
        }
      }
    }
  }

  // --- shadow DOM / same-origin iframes / batching ---
  var obs = new MutationObserver(onMutations);
  var observedRoots = new WeakSet();
  var frameSeen = new WeakSet();
  var adoptedDocs = new WeakSet();
  var textQueue = new Set();
  var elQueue = new Set();
  var attrQueue = new Set();
  var scheduled = false;
  var rafId = 0;
  var timerId = 0;
  var raf = window.requestAnimationFrame ? window.requestAnimationFrame.bind(window) : null;
  var caf = window.cancelAnimationFrame ? window.cancelAnimationFrame.bind(window) : null;

  function observeRoot(root) {
    if (!root || observedRoots.has(root)) return;
    observedRoots.add(root);
    try { obs.observe(root, OBSERVE_OPTS); } catch (e) {}
  }

  // A shadow root attached after boot is invisible to MutationObserver, so we adopt it at
  // creation time (this also reaches closed roots, whose handle only exists inside the page).
  function hookAttachShadow(win) {
    try {
      var proto = win && win.Element && win.Element.prototype;
      if (!proto || !proto.attachShadow || proto.attachShadow.__capyCnHooked) return;
      var orig = proto.attachShadow;
      var patched = function (init) {
        var root = orig.apply(this, arguments);
        try {
          if (root && root.nodeType === 11) { observeRoot(root); walk(root); }
        } catch (e) {}
        return root;
      };
      patched.__capyCnHooked = 1;
      proto.attachShadow = patched;
    } catch (e) {}
  }

  function onMutations(muts) {
    for (var i = 0; i < muts.length; i++) {
      var mu = muts[i];
      try {
        if (mu.type === 'childList') {
          var added = mu.addedNodes;
          for (var j = 0; j < added.length; j++) {
            var nd = added[j];
            if (nd.nodeType === 3) textQueue.add(nd);
            else if (nd.nodeType === 1) elQueue.add(nd);
          }
        } else if (mu.type === 'characterData') {
          if (mu.target && mu.target.nodeType === 3) textQueue.add(mu.target);
        } else if (mu.type === 'attributes') {
          var t = mu.target;
          if (!t || t.nodeType !== 1) continue;
          if (STRUCT_SET[mu.attributeName]) invalidate(t);
          // Ignore the echo of our own setAttribute call.
          if (ATTR_SET[mu.attributeName]) {
            var wrote = lastAttrWrite.get(t);
            if (!wrote || wrote[mu.attributeName] !== t.getAttribute(mu.attributeName)) attrQueue.add(t);
          }
        }
      } catch (e) { st.errors++; }
    }
    if (textQueue.size || elQueue.size || attrQueue.size) schedule();
  }

  function schedule() {
    if (scheduled) return;
    scheduled = true;
    if (raf) { try { rafId = raf(flush); } catch (e) { rafId = 0; } }
    // Safety net: requestAnimationFrame does not fire for hidden documents (background window).
    try { timerId = setTimeout(flush, raf ? 120 : 0); } catch (e) { timerId = 0; }
  }

  function flush() {
    if (!scheduled) return;
    scheduled = false;
    if (rafId && caf) { try { caf(rafId); } catch (e) {} }
    rafId = 0;
    if (timerId) { clearTimeout(timerId); timerId = 0; }
    st.flushes++;

    var texts = [], els = [], attrs = [];
    textQueue.forEach(function (n) { texts.push(n); });
    elQueue.forEach(function (n) { els.push(n); });
    attrQueue.forEach(function (n) { attrs.push(n); });
    textQueue.clear(); elQueue.clear(); attrQueue.clear();

    for (var i = 0; i < attrs.length; i++) {
      try { if (attrs[i].isConnected !== false) processAttrs(attrs[i]); } catch (e) { st.errors++; }
    }
    for (var k = 0; k < texts.length; k++) {
      try { processText(texts[k]); } catch (e) { st.errors++; }
    }
    for (var m = 0; m < els.length; m++) {
      try { walk(els[m]); } catch (e) { st.errors++; }
    }
  }

  // Same-origin iframes only: a cross-origin contentDocument is null and we stay out of it.
  function attachFrame(el) {
    if (!frameSeen.has(el)) {
      frameSeen.add(el);
      try { el.addEventListener('load', function onFrameLoad() { adoptFrame(el); }); } catch (e) {}
    }
    adoptFrame(el);
  }

  function adoptFrame(el) {
    var doc = null;
    try { doc = el.contentDocument; } catch (e) { return; }
    if (!doc || adoptedDocs.has(doc)) return;
    adoptedDocs.add(doc);
    observeRoot(doc);
    try { if (doc.documentElement) doc.documentElement.lang = 'zh-CN'; } catch (e) {}
    try {
      if (doc.defaultView) {
        doc.defaultView.addEventListener('keydown', onKeyDown, true);
        hookAttachShadow(doc.defaultView);
      }
    } catch (e) {}
    walk(doc);
  }

  function walk(root) {
    if (!root) return;
    var t = root.nodeType;
    if (t === 3) { processText(root); return; }
    if (t !== 1 && t !== 9 && t !== 11) return;
    if (t === 1) {
      // A node moved elsewhere inherits a new ancestor chain: its memoized verdict is stale.
      if (skipMemo.has(root) && skipParent.get(root) !== root.parentElement) invalidate(root);
      if (done.has(root)) return;
      if (root.nodeName === 'IFRAME') { attachFrame(root); return; }
      var code = skipInfo(root);
      if (code === 2) { st.skippedSubtree++; return; }
      st.elements++;
      processAttrs(root);
      if (root.shadowRoot) { observeRoot(root.shadowRoot); walk(root.shadowRoot); }
    }
    var tw;
    try {
      var doc = (t === 9) ? root : (root.ownerDocument || document);
      tw = doc.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
        acceptNode: function (n) {
          if (n.nodeType === 3) {
            return /[A-Za-z]/.test(n.nodeValue || '') ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
          }
          if (n.nodeType === 1) {
            if (done.has(n)) return NodeFilter.FILTER_REJECT;
            if (n.nodeName === 'IFRAME') { attachFrame(n); return NodeFilter.FILTER_REJECT; }
            if (SKIP_TAGS[n.nodeName]) { st.skippedSubtree++; return NodeFilter.FILTER_REJECT; }
            if (skipInfo(n) === 2) { st.skippedSubtree++; return NodeFilter.FILTER_REJECT; }
            return NodeFilter.FILTER_ACCEPT;
          }
          return NodeFilter.FILTER_SKIP;
        }
      });
    } catch (e) { return; }
    var n;
    while ((n = tw.nextNode())) {
      if (n.nodeType === 3) {
        try { processText(n); } catch (e) { st.errors++; }
        continue;
      }
      done.add(n);
      st.elements++;
      try { processAttrs(n); } catch (e) { st.errors++; }
      if (n.shadowRoot) { try { observeRoot(n.shadowRoot); walk(n.shadowRoot); } catch (e) {} }
    }
    if (t === 1) done.add(root);
  }

  try { observeRoot(document); } catch (e) {}

  function boot() {
    try { if (document.documentElement) document.documentElement.lang = 'zh-CN'; } catch (e) {}
    hookAttachShadow(window);
    try { if (document.documentElement) walk(document.documentElement); } catch (e) {}
    if (document.body) walk(document.body);
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }

  // --- missing-entry recovery: Ctrl+Alt+K copies the untranslated strings to the clipboard ---
  var hotkeyEnabled = true;

  function toast(msg) {
    try {
      var host = document.body || document.documentElement;
      if (!host) return;
      var old = document.getElementById('__capy-cn-toast');
      if (old && old.parentNode) old.parentNode.removeChild(old);
      var d = document.createElement('div');
      d.id = '__capy-cn-toast';
      d.setAttribute('data-capy-cn-skip', '1');
      d.setAttribute('translate', 'no');
      d.textContent = msg;
      d.style.cssText = 'position:fixed;left:50%;bottom:32px;transform:translateX(-50%);z-index:2147483647;' +
        'max-width:70vw;padding:10px 16px;border-radius:10px;background:rgba(20,20,22,.94);color:#fff;' +
        'font:13px/1.5 system-ui,"Microsoft YaHei",sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.35);' +
        'pointer-events:none;opacity:1;transition:opacity .35s ease;';
      host.appendChild(d);
      setTimeout(function () {
        try {
          d.style.opacity = '0';
          setTimeout(function () { if (d.parentNode) d.parentNode.removeChild(d); }, 400);
        } catch (e) {}
      }, 2600);
    } catch (e) {}
  }

  function copyMissed() {
    var json = JSON.stringify(missed.slice());
    var finish = function (ok) {
      toast(ok ? ('已复制 ' + missed.length + ' 条未翻译文本')
        : ('复制失败，共 ' + missed.length + ' 条未翻译文本（控制台：__capyCn.missedJSON()）'));
      return ok;
    };
    var fallback = function () {
      try {
        var ta = document.createElement('textarea');
        ta.value = json;
        ta.setAttribute('data-capy-cn-skip', '1');
        ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;';
        (document.body || document.documentElement).appendChild(ta);
        ta.select();
        var ok = false;
        try { ok = document.execCommand('copy'); } catch (e) {}
        if (ta.parentNode) ta.parentNode.removeChild(ta);
        return finish(!!ok);
      } catch (e) { return finish(false); }
    };
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(json).then(function () { finish(true); }, function () { fallback(); });
        return true;
      }
    } catch (e) {}
    return fallback();
  }

  function onKeyDown(e) {
    if (!hotkeyEnabled || !e) return;
    if (!e.ctrlKey || !e.altKey || e.shiftKey || e.metaKey) return;
    var k = e.key || '';
    if (k !== 'k' && k !== 'K' && k !== '\u212A' && e.code !== 'KeyK' && e.keyCode !== 75) return;
    try { copyMissed(); } catch (err) {}
    if (e.preventDefault) e.preventDefault();
    if (e.stopPropagation) e.stopPropagation();
  }

  try { window.addEventListener('keydown', onKeyDown, true); } catch (e) {}

  function statsSnapshot() {
    return {
      hits: hits, missed: missed.length, dictSize: DICT_SIZE, exploreSize: EXPLORE_SIZE, ruleCount: RULES.length,
      version: RUNTIME_VERSION, flushes: st.flushes, elementsWalked: st.elements,
      textsSeen: st.texts, attrsTranslated: st.attrs, skipMemoHits: st.memoHits,
      skipMemoMisses: st.memoMisses, subtreesSkipped: st.skippedSubtree, errors: st.errors,
      pending: textQueue.size + elQueue.size + attrQueue.size
    };
  }

  // Readable both as __capyCn.stats.hits and __capyCn.stats().hits.
  var statsFn = function () { return statsSnapshot(); };
  ['hits', 'missed', 'dictSize', 'exploreSize', 'ruleCount', 'version'].forEach(function (k) {
    try {
      Object.defineProperty(statsFn, k, {
        enumerable: true,
        get: function () { return statsSnapshot()[k]; }
      });
    } catch (e) {}
  });

  window.__capyCn = {
    version: RUNTIME_VERSION,
    dictSize: DICT_SIZE,
    exploreSize: EXPLORE_SIZE,
    ruleCount: RULES.length,
    get hits() { return hits; },
    missed: missed,
    tr: tr,
    rescan: function () {
      done = new WeakSet();
      skipMemo = new WeakMap();
      boot();
      return statsSnapshot();
    },
    missedJSON: function () { return JSON.stringify(missed.slice()); },
    copyMissed: copyMissed,
    stats: statsFn,
    meta: META,
    inExplore: inExplore,
    hotkey: {
      get enabled() { return hotkeyEnabled; },
      enable: function () { hotkeyEnabled = true; },
      disable: function () { hotkeyEnabled = false; }
    }
  };
  // 兼容别名：v1.x / v2.x 调试脚本与用户习惯里的旧全局名。
  window.__yiyuZh = window.__capyZh = window.__capyCn;
})();
/* CAPY-CN-ZH:END */
