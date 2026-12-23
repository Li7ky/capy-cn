/* CAPY-ZH-CN:START | runtime v1.0.0 — injected by Capy汉化工具. Do not edit inside this block. */
/* CAPY-ZH-CN runtime v1.0.0 — translates Capy desktop UI text in the renderer DOM without touching application logic. */
(function () {
  'use strict';
  if (window.__capyZh) return;

  var META = /*__META__*/{};
  var DICT = /*__DICT__*/{};
  var RULES_RAW = /*__RULES__*/[];

  var RULES = [];
  for (var ri = 0; ri < RULES_RAW.length; ri++) {
    try { RULES.push([new RegExp(RULES_RAW[ri][0], RULES_RAW[ri][1] || ''), RULES_RAW[ri][2]]); } catch (e) {}
  }

  var LOW = {};
  for (var lk in DICT) {
    if (lk.length <= 48) {
      var low = lk.toLowerCase();
      if (LOW[low] === undefined) LOW[low] = DICT[lk];
      else if (LOW[low] !== DICT[lk]) LOW[low] = null;
    }
  }

  var SKIP_TAGS = {
    SCRIPT: 1, STYLE: 1, NOSCRIPT: 1, TEXTAREA: 1, CODE: 1, PRE: 1, KBD: 1, SAMP: 1, SVG: 1, MATH: 1,
    CANVAS: 1, IFRAME: 1, OBJECT: 1, EMBED: 1, VIDEO: 1, AUDIO: 1, TEMPLATE: 1, META: 1, LINK: 1, BR: 1, HR: 1
  };
  var MD_SELECTOR = '[data-markdown-block],[data-markdown-plain],[data-markdown-inline-code],[data-markdown-heading]';
  var HARD_SELECTOR = '.cm-editor,.cm-content,.monaco-editor,.xterm,.ProseMirror,.CodeMirror,.notranslate,' +
    '[contenteditable="true"],[contenteditable=""],[contenteditable="plaintext-only"],[data-capy-zh-skip]';

  var ATTRS = ['placeholder', 'aria-label', 'title', 'alt', 'data-placeholder', 'aria-description', 'aria-valuetext'];
  var hits = 0;
  var missed = [];
  var missedSet = {};
  var MAX_MISSED = 1500;

  function noteMiss(core) {
    if (missed.length >= MAX_MISSED) return;
    if (core.length < 2 || core.length > 90) return;
    if (!/^[A-Z][A-Za-z0-9 ,.'!?()\/&:%+\-]+$/.test(core)) return;
    if (missedSet[core]) return;
    missedSet[core] = 1;
    missed.push(core);
  }

  function tr(raw, exactOnly) {
    if (!raw) return null;
    var m = /^([ \t\r\n]*)([\s\S]*?)([ \t\r\n]*)$/.exec(raw);
    if (!m) return null;
    var core = m[2];
    if (!core || core.length < 2 || core.length > 320) return null;
    if (!/[A-Za-z]/.test(core)) return null;

    var hit = DICT[core];
    if (hit === undefined) {
      var norm = core.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ');
      if (norm !== core) hit = DICT[norm];
      if (hit === undefined && core.length <= 48) {
        var lowHit = LOW[core.toLowerCase()];
        if (lowHit) hit = lowHit;
      }
    }
    if (hit !== undefined && hit !== null) return m[1] + hit + m[3];
    if (exactOnly) return null;
    if (core.length <= 200) {
      for (var i = 0; i < RULES.length; i++) {
        var re = RULES[i][0];
        if (re.test(core)) {
          re.lastIndex = 0;
          var out = core.replace(re, RULES[i][1]);
          if (out !== core) return m[1] + out + m[3];
        }
        re.lastIndex = 0;
      }
    }
    return null;
  }

  function trTitle(raw) {
    var mt = /^(.*?)( \| Capy)$/.exec(raw);
    if (mt) {
      var base = tr(mt[1]);
      if (base !== null) return base + mt[2];
      return null;
    }
    return tr(raw);
  }

  function isSkipped(el, allowMdAlert) {
    var n = el;
    while (n && n.nodeType === 1) {
      if (SKIP_TAGS[n.nodeName]) return true;
      if (n.isContentEditable) return true;
      if (n.hasAttribute && (n.hasAttribute('data-capy-zh-skip') || n.getAttribute('translate') === 'no')) return true;
      if (n.matches && n.matches(HARD_SELECTOR)) return true;
      if (n.matches && n.matches(MD_SELECTOR)) {
        if (!(allowMdAlert && n.hasAttribute && n.hasAttribute('data-markdown-block'))) return true;
      }
      n = n.parentElement;
    }
    return false;
  }

  // Skipped subtrees that should not even receive attribute translation.
  function isHardSkipped(el) {
    var n = el;
    while (n && n.nodeType === 1) {
      if (SKIP_TAGS[n.nodeName]) return true;
      if (n.isContentEditable) return true;
      if (n.hasAttribute && (n.hasAttribute('data-capy-zh-skip') || n.getAttribute('translate') === 'no')) return true;
      if (n.matches && n.matches(HARD_SELECTOR)) return true;
      n = n.parentElement;
    }
    return false;
  }

  function processText(node) {
    if (!node || node.nodeType !== 3) return;
    var raw = node.nodeValue;
    if (!raw || raw.length < 2 || raw.length > 420) return;
    if (!/[A-Za-z]/.test(raw)) return;
    var p = node.parentNode;
    if (!p || p.nodeType !== 1) return;
    var isTitle = p.nodeName === 'TITLE';
    var allowMdAlert = !!(p.closest && p.closest('[data-markdown-alert-title]'));
    if (!isTitle && isSkipped(p, allowMdAlert)) return;
    var out = isTitle ? trTitle(raw) : tr(raw, false);
    if (out !== null && out !== raw) {
      node.nodeValue = out;
      hits++;
    } else if (!isTitle && out === null) {
      var trimmed = raw.trim();
      if (trimmed && /[A-Za-z]{2}/.test(trimmed) && trimmed.length <= 90) noteMiss(trimmed);
    }
  }

  function processAttrs(el) {
    if (!el || el.nodeType !== 1) return;
    var allowMdAlert = false;
    for (var i = 0; i < ATTRS.length; i++) {
      var a = ATTRS[i];
      var v = el.getAttribute ? el.getAttribute(a) : null;
      if (!v || v.length < 2 || v.length > 320) continue;
      if (!/[A-Za-z]/.test(v)) continue;
      var exactOnly = (a === 'title' || a === 'alt' || a === 'aria-valuetext');
      var out = tr(v, exactOnly);
      if (out !== null && out !== v) {
        el.setAttribute(a, out);
        hits++;
      } else if (out === null && a === 'placeholder') {
        noteMiss(v.trim());
      }
    }
  }

  function walk(root) {
    if (!root) return;
    if (root.nodeType === 3) { processText(root); return; }
    if (root.nodeType !== 1 && root.nodeType !== 9 && root.nodeType !== 11) return;
    if (root.nodeType === 1) {
      if (isHardSkipped(root)) return;
      processAttrs(root);
    }
    // Note: markdown content keeps its text untranslated (processText checks isSkipped),
    // but toolbar buttons inside it still receive aria-label / title translation.
    var tw = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode: function (n) {
        if (n.nodeType === 3) return NodeFilter.FILTER_ACCEPT;
        if (n.nodeType === 1) {
          if (SKIP_TAGS[n.nodeName]) return NodeFilter.FILTER_REJECT;
          if (isHardSkipped(n)) return NodeFilter.FILTER_REJECT;
          return NodeFilter.FILTER_ACCEPT;
        }
        return NodeFilter.FILTER_SKIP;
      }
    });
    var n;
    while ((n = tw.nextNode())) {
      if (n.nodeType === 3) processText(n);
      else if (n.nodeType === 1) processAttrs(n);
    }
  }

  var obs = new MutationObserver(function (muts) {
    for (var i = 0; i < muts.length; i++) {
      var mu = muts[i];
      if (mu.type === 'childList') {
        var added = mu.addedNodes;
        for (var j = 0; j < added.length; j++) {
          var nd = added[j];
          if (nd.nodeType === 3) processText(nd);
          else if (nd.nodeType === 1) walk(nd);
        }
      } else if (mu.type === 'characterData') {
        processText(mu.target);
      } else if (mu.type === 'attributes') {
        if (mu.target && mu.target.nodeType === 1) processAttrs(mu.target);
      }
    }
  });

  try {
    obs.observe(document.documentElement, {
      childList: true, subtree: true, characterData: true,
      attributes: true, attributeFilter: ATTRS
    });
  } catch (e) {}

  function boot() {
    try { document.documentElement.lang = 'zh-CN'; } catch (e) {}
    if (document.documentElement) walk(document.documentElement);
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }

  window.__capyZh = {
    version: META.version || '1.0.0',
    dictSize: Object.keys(DICT).length,
    ruleCount: RULES.length,
    get hits() { return hits; },
    missed: missed,
    tr: tr,
    rescan: boot
  };
})();
/* CAPY-ZH-CN:END */
