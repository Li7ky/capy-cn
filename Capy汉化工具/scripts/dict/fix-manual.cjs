#!/usr/bin/env node
// 人工词典整理：去重、术语归一、垃圾串检查。只改 scripts/dict/manual-*.json。
//
//   node fix-manual.cjs            # 体检模式：只报告要改什么，不改文件
//   node fix-manual.cjs --write    # 实际改写（保持键顺序与行尾风格）
//   node fix-manual.cjs --check    # CI 用：有任何待修项就退出码 1
//
// 重复键：JSON.parse 会静默保留最后一个，这里保留第一处（值目前两处一致）并删掉后面的。
// 术语：统一走 terms.cjs，和构建期机翻归一用同一张表。
'use strict';

const fs = require('fs');
const path = require('path');
const terms = require('./terms.cjs');

const dictDir = __dirname;
const FILES = ['manual-core.json', 'manual-extra.json', 'manual-fixes.json'];
const SPAM = /亚搏|体育app|体育App|赌博|博彩|威尼斯人|澳门赌|娱乐城|棋牌|电子游艺|彩票|菠菜|开奖|赌场|老虎机|时时彩|百家乐|注册即送|首充|返水|加微信|加V信/;

function readFile(f) {
  const raw = fs.readFileSync(path.join(dictDir, f), 'utf8');
  return { raw, crlf: raw.includes('\r\n') };
}

function analyze(f) {
  const { raw, crlf } = readFile(f);
  const text = raw.split('\r\n').join('\n');
  const lineRe = /^ {2}("(?:[^"\\]|\\.)*"): (.*?)(,?)$/;
  const keys = [];
  const values = new Map();
  const duplicates = [];
  let dropped = 0;

  for (const line of text.split('\n')) {
    const m = lineRe.exec(line);
    if (!m) continue;
    const key = JSON.parse(m[1]);
    const value = JSON.parse(m[2]);
    if (values.has(key)) {
      duplicates.push({ key, kept: values.get(key), removed: value });
      continue;
    }
    values.set(key, value);
    keys.push(key);
  }

  const termChanges = [];
  const spamHits = [];
  const out = {};
  for (const key of keys) {
    let value = values.get(key);
    if (SPAM.test(value) || SPAM.test(key)) spamHits.push({ key, value });
    const fixed = terms.normalize(value);
    if (fixed !== value) {
      termChanges.push({ key, from: value, to: fixed });
      value = fixed;
    }
    out[key] = value;
  }

  return { file: f, crlf, keys, out, duplicates, termChanges, spamHits, dropped };
}

function render(entry) {
  const body = entry.keys.map((k) => `  ${JSON.stringify(k)}: ${JSON.stringify(entry.out[k])}`).join(',\n');
  const json = `{\n${body}\n}`;
  return entry.crlf ? json.replace(/\n/g, '\r\n') + '\r\n' : json + '\n';
}

function main() {
  const write = process.argv.includes('--write');
  const check = process.argv.includes('--check');
  let issues = 0;
  const report = [];

  for (const f of FILES) {
    const entry = analyze(f);
    const n = entry.duplicates.length + entry.termChanges.length + entry.spamHits.length;
    issues += n;
    report.push(
      `${f}: ${entry.keys.length} 条 | 重复键 ${entry.duplicates.length} | 术语待归一 ${entry.termChanges.length} | 垃圾串 ${entry.spamHits.length}`
    );
    for (const d of entry.duplicates) report.push(`  - [重复] ${d.key}（保留 ${JSON.stringify(d.kept)}，删除 ${JSON.stringify(d.removed)}）`);
    for (const c of entry.termChanges) report.push(`  - [术语] ${c.key}: ${c.from} → ${c.to}`);
    for (const s of entry.spamHits) report.push(`  - [垃圾] ${s.key}: ${s.value}`);
    if (write && n) {
      fs.writeFileSync(path.join(dictDir, f), render(entry));
      report.push(`  → 已写回 ${f}`);
    }
  }

  console.log(report.join('\n'));
  console.log(issues ? `\n待修 ${issues} 项${write ? '（已写回）' : '（用 --write 写回）'}` : '\n人工词典干净');
  if (check && issues) process.exit(1);
}

if (require.main === module) main();

module.exports = { analyze, render, FILES };
