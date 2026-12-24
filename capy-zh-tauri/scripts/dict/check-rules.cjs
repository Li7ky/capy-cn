#!/usr/bin/env node
// 规则回归检查：拿 rules-cases.json 的正反例，按运行时的真实顺序验证 rules.json。
//
//   node check-rules.cjs           # 常规检查
//   node check-rules.cjs --json    # 机器可读输出
//
// 运行时语义（见 src/runtime/translator.template.js 的 tr()）：
//   先查词典精确命中，未命中再按顺序试规则，第一条「命中且替换后文本有变化」的规则生效。
// 因此这里也用同样的顺序，且要求：正例得到期望译文、反例一个字都不改。
'use strict';

const fs = require('fs');
const path = require('path');

const DIR = __dirname;
const rules = JSON.parse(fs.readFileSync(path.join(DIR, 'rules.json'), 'utf8'));
const cases = JSON.parse(fs.readFileSync(path.join(DIR, 'rules-cases.json'), 'utf8'));

const compiled = [];
const bad = [];
rules.forEach((rule, idx) => {
  if (!Array.isArray(rule) || rule.length < 3) {
    bad.push(`#${idx + 1} 形状错误`);
    return;
  }
  try {
    compiled.push({ idx, raw: rule, re: new RegExp(rule[0], rule[1] || ''), to: rule[2] });
  } catch (e) {
    bad.push(`#${idx + 1} 无法编译：${rule[0]}`);
  }
});

// 与运行时一致：按顺序找到第一条「命中且产生变化」的规则
function apply(text) {
  for (const r of compiled) {
    r.re.lastIndex = 0;
    if (!r.re.test(text)) continue;
    r.re.lastIndex = 0;
    const out = text.replace(r.re, r.to);
    if (out !== text) return { out, rule: r.raw[0] };
  }
  return { out: text, rule: null };
}

const failures = [];
for (const [input, expected] of cases.positive) {
  const { out, rule } = apply(input);
  if (out !== expected) {
    failures.push({ kind: 'positive', input, expected, got: out, rule });
  }
}
for (const input of cases.negative) {
  const { out, rule } = apply(input);
  if (out !== input) {
    failures.push({ kind: 'negative', input, expected: input, got: out, rule });
  }
}

// 结构性约束：全部锚定，避免在长句里乱替换
const unanchored = compiled.filter((r) => !/^\^[\s\S]*\$$/.test(r.raw[0])).map((r) => r.raw[0]);
const dupes = [];
const seen = new Set();
for (const r of compiled) {
  if (seen.has(r.raw[0])) dupes.push(r.raw[0]);
  seen.add(r.raw[0]);
}
// 替换串里不该出现违禁术语（术语表外的最小集，防回归）
const TERM_HITS = /线程|话题|积分|卡比|卡皮|船长|船员/;
const termHits = compiled.filter((r) => TERM_HITS.test(r.to)).map((r) => `${r.raw[0]} → ${r.to}`);

const result = {
  rules: rules.length,
  positive: cases.positive.length,
  negative: cases.negative.length,
  failures,
  bad,
  unanchored,
  dupes,
  termHits
};

if (process.argv.includes('--json')) {
  console.log(JSON.stringify(result, null, 2));
} else {
  console.log(`规则 ${result.rules} 条 | 正例 ${result.positive} | 反例 ${result.negative}`);
  if (bad.length) {
    console.log('\n规则本身有问题：');
    for (const b of bad) console.log('  -', b);
  }
  if (unanchored.length) {
    console.log('\n未锚定的规则（会误伤长句）：');
    for (const u of unanchored) console.log('  -', u);
  }
  if (dupes.length) {
    console.log('\n重复规则：');
    for (const d of dupes) console.log('  -', d);
  }
  if (termHits.length) {
    console.log('\n替换串含违禁术语：');
    for (const t of termHits) console.log('  -', t);
  }
  if (failures.length) {
    console.log('\n用例失败：');
    for (const f of failures) {
      console.log(`  - [${f.kind}] ${JSON.stringify(f.input)} 期望 ${JSON.stringify(f.expected)}，实际 ${JSON.stringify(f.got)}${f.rule ? `（命中 ${f.rule}）` : '（无规则命中）'}`);
    }
  }
  const ok = !failures.length && !bad.length && !unanchored.length && !dupes.length && !termHits.length;
  console.log(ok ? '\n规则检查通过' : `\n规则检查失败：${failures.length} 个用例、${bad.length + unanchored.length + dupes.length + termHits.length} 个结构问题`);
}

const ok = !failures.length && !bad.length && !unanchored.length && !dupes.length && !termHits.length;
if (require.main === module) process.exit(ok ? 0 : 1);
module.exports = { apply, result };
