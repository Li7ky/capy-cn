'use strict';
const fs = require('fs');
const path = require('path');

const TEMPLATE_PATH = path.join(__dirname, '..', 'runtime', 'translator.template.js');
const START_MARK = '/* CAPY-ZH-CN:START';
const END_MARK = '/* CAPY-ZH-CN:END */';
const BLOCK_RE = /(?:\r?\n)?\/\* CAPY-ZH-CN:START[\s\S]*?\/\* CAPY-ZH-CN:END \*\/\r?\n?/;

function buildRuntimeSource(dict, rules, meta) {
  const tpl = fs.readFileSync(TEMPLATE_PATH, 'utf8');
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

module.exports = { buildRuntimeSource, hasInjection, stripInjection, parseInjectedMeta, START_MARK, END_MARK, TEMPLATE_PATH };
