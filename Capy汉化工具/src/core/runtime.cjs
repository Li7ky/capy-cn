'use strict';
const fs = require('fs');
const path = require('path');

const TEMPLATE_PATH = path.join(__dirname, '..', 'runtime', 'translator.template.js');
const START_MARK = '/* CAPY-ZH-CN:START';
const END_MARK = '/* CAPY-ZH-CN:END */';
const BLOCK_RE = /(?:\r?\n)?\/\* CAPY-ZH-CN:START[\s\S]*?\/\* CAPY-ZH-CN:END \*\/\r?\n?/;

// Single source of truth is the START marker inside the template; this constant must
// match it so the injected block and window.__capyZh.version never disagree.
const RUNTIME_VERSION = '1.1.0';
const VERSION_LINE_RE = /^\/\* CAPY-ZH-CN:START \| runtime v([\w.\-]+)/;

function templateVersion(source) {
  const m = VERSION_LINE_RE.exec(source || '');
  return m ? m[1] : null;
}

function buildRuntimeSource(dict, rules, meta) {
  const tpl = fs.readFileSync(TEMPLATE_PATH, 'utf8');
  const found = templateVersion(tpl);
  if (found !== RUNTIME_VERSION) {
    throw new Error(`中文运行时版本不一致：模板标记为 v${found || '未知'}，代码要求 v${RUNTIME_VERSION}`);
  }
  if (/<\/script/i.test(tpl)) {
    throw new Error('中文运行时模板中含有 </script，无法安全内联');
  }
  // meta 原样嵌入（调用方的 entries / rules / generatedAt 必须逐字进入产物）；
  // 运行时自身的版本以模板 START 标记为准，见上面的一致性校验与 window.__capyZh.version。
  return tpl
    .replace('/*__META__*/{}', () => JSON.stringify(meta))
    .replace('/*__DICT__*/{}', () => JSON.stringify(dict))
    .replace('/*__RULES__*/[]', () => JSON.stringify(rules));
}

function hasInjection(content) {
  return content.includes(START_MARK) && content.includes(END_MARK);
}

function stripInjection(content) {
  return content.replace(BLOCK_RE, '').replace(/\n+$/, '\n');
}

function parseInjectedMeta(content) {
  const m = /\/\* CAPY-ZH-CN:START \| runtime v([\w.\-]+)/.exec(content);
  if (!m) return null;
  const entries = /"entries":(\d+)/.exec(content);
  return { runtimeVersion: m[1], entries: entries ? Number(entries[1]) : null };
}

module.exports = {
  buildRuntimeSource, hasInjection, stripInjection, parseInjectedMeta, templateVersion,
  RUNTIME_VERSION, START_MARK, END_MARK, TEMPLATE_PATH
};
