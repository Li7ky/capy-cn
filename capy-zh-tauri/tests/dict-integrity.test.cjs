'use strict';
// 词典体检：scripts/dict/check-dict.cjs 的规则本身，以及它在当前真实词典上的结论。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const checker = require('../scripts/dict/check-dict.cjs');
const BASE = require('../src-tauri/dict/zh-CN.json');

const SCRIPT = path.join(__dirname, '..', 'scripts', 'dict', 'check-dict.cjs');
const ENTRY_RE = /[\u4e00-\u9fff]/;

function tmpDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'capyzh-integrity-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function writeJson(file, data) {
  fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8');
  return file;
}

function rulesOf(result) {
  return new Set(result.errors.map((e) => e.rule));
}

test('当前词典通过体检：无未登记错误，统计在阈值内', () => {
  const result = checker.runChecks(checker.DEFAULT_PATHS);
  assert.deepEqual(result.errors, [], `体检不通过：${JSON.stringify(result.errors.slice(0, 5))}`);
  assert.deepEqual(result.overThreshold, []);
  assert.equal(result.ok, true);
  assert.equal(result.fatal, null);

  const s = result.stats;
  assert.equal(s.total, Object.keys(BASE.dict).length);
  assert.equal(s.manual + s.machine, s.total);
  assert.equal(s.manual, BASE.meta.manualKeys.length);
  assert.equal(s.rules, BASE.rules.length);
  assert.equal(s.stale, 0);
  assert.ok(s.manualRatio > 0 && s.manualRatio < 1);
});

test('真实词典逐条复核：术语、品牌、空白、换行、规则都干净', () => {
  const knownKeys = new Set(checker.KNOWN_ISSUES.map((b) => b.key));
  for (const [key, value] of Object.entries(BASE.dict)) {
    assert.equal(typeof value, 'string', `译文不是字符串：${key}`);
    assert.ok(key.trim(), `键为空：${JSON.stringify(key)}`);
    assert.equal(key, key.trim(), `键首尾有空白：${JSON.stringify(key)}`);
    assert.ok(value.trim(), `译文为空：${key}`);
    assert.equal(
      (key.match(/\n/g) || []).length,
      (value.match(/\n/g) || []).length,
      `换行数不一致：${key}`
    );
    for (const term of checker.BANNED_TERMS) {
      assert.equal(value.includes(term.word), false, `违禁术语「${term.word}」出现在「${key}」`);
    }
    // 品牌汉化问题允许存在于已登记的已知问题里，其余条目必须干净
    if (!knownKeys.has(key)) {
      for (const alias of checker.BRAND_ALIASES) {
        assert.equal(checker.brandAliasHit(value, alias.alias), false, `品牌被汉化成「${alias.alias}」：${key}`);
      }
    }
  }

  for (const rule of BASE.rules) {
    assert.equal(Array.isArray(rule), true);
    assert.equal(rule.length >= 3, true);
    assert.doesNotThrow(() => new RegExp(rule[0], rule[1] || ''), `规则编译失败：${rule[0]}`);
    assert.ok(rule[2].trim(), `规则替换串为空：${rule[0]}`);
    for (const term of checker.BANNED_TERMS) {
      assert.equal(rule[2].includes(term.word), false, `规则替换串出现「${term.word}」：${rule[0]}`);
    }
  }

  // 译文必须真的含中文（与原文完全相同、且不是品牌保留项的已由体检器单独统计）
  const all = Object.entries(BASE.dict);
  const translated = all.filter(([k, v]) => v !== k);
  assert.ok(translated.length / all.length > 0.95, '人工+机翻覆盖率过低');
  const withoutCjk = translated.filter(([, v]) => !ENTRY_RE.test(v));
  assert.ok(withoutCjk.length / all.length < 0.01, `译文不含中文的条目过多：${JSON.stringify(withoutCjk.slice(0, 5))}`);
});

test('脚本与人工词典不含重复键', () => {
  const files = ['src-tauri/dict/zh-CN.json', 'scripts/dict/rules.json'];
  for (const rel of files) {
    const raw = fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
    assert.deepEqual(checker.findDuplicateKeys(raw), [], `${rel} 存在重复键`);
  }
});

test('findDuplicateKeys 只抓同一对象内的重复键', () => {
  const dups = checker.findDuplicateKeys('{"a":1,"a":2,"b":{"c":1,"c":2},"d":[ "x", "x" ]}');
  assert.deepEqual(dups.sort(), ['a', 'c']);

  assert.deepEqual(checker.findDuplicateKeys('{"a":1,"b":2}'), []);
  // 数组里重复的字符串不是键
  assert.deepEqual(checker.findDuplicateKeys('["dup","dup"]'), []);
  // 不同对象里同名键不算冲突
  assert.deepEqual(checker.findDuplicateKeys('{"o1":{"k":1},"o2":{"k":2}}'), []);
  // 带转义的键也能正确识别
  assert.deepEqual(checker.findDuplicateKeys('{"a\\"b":1,"a\\"b":2}'), ['a"b']);
});

test('mixedAnomaly 只报告原文里没有的拉丁词', () => {
  assert.deepEqual(checker.mixedAnomaly('New thread', '新建会话'), []);
  assert.deepEqual(checker.mixedAnomaly('Open in VS Code', '在 VS Code 中打开'), []);
  assert.deepEqual(checker.mixedAnomaly('Open project', '打开 GitHub 项目'), [], '品牌白名单内的拉丁词不算异常');
  assert.deepEqual(checker.mixedAnomaly('Open project', '打开 Phabricator 项目'), ['Phabricator']);
  // 纯缩写与型号不参与统计
  assert.deepEqual(checker.mixedAnomaly('Model list', '模型列表 API'), []);
});

test('brandAliasHit 放行「多模态 / 模态框」这类普通词，仍拦截 Modal 品牌误译', () => {
  assert.equal(checker.brandAliasHit('多模态输入', '模态'), false);
  assert.equal(checker.brandAliasHit('自定义模态框代码', '模态'), false);
  assert.equal(checker.brandAliasHit('打开模态窗口', '模态'), true);
  assert.equal(checker.brandAliasHit('松弛', '松弛'), true);
});

test('探索上下文词典与源文件同步，且只在 explore 段出现', () => {
  const overrides = require('../scripts/dict/explore-overrides.json');
  assert.ok(BASE.explore && typeof BASE.explore === 'object');
  assert.deepEqual(BASE.explore, overrides);
  assert.equal(BASE.meta.exploreEntries, Object.keys(overrides).length);
  // 全局词义保持不变，冲突只在探索页由 explore 段覆盖
  assert.equal(BASE.dict.Box, '盒子');
  assert.equal(BASE.dict.Port, '端口');
  assert.equal(BASE.explore.Box, 'Box');
  assert.equal(BASE.explore.Port, 'Port');
  assert.equal(BASE.explore.Previous, '上一页');
  assert.equal(BASE.dict.Previous, '上一步');
});

test('超长译文只统计短原文：长描述不触发膨胀阈值', () => {
  const longKey = Object.keys(BASE.dict).find((k) => k.length > 400);
  assert.ok(longKey, '词典里应有探索目录的长描述');
  assert.ok(BASE.dict[longKey].length > 60);
  const result = checker.runChecks(checker.DEFAULT_PATHS);
  assert.equal(result.stats.longTranslation, 0);
});

test('体检器能在人造坏数据上抓到每一类问题', (t) => {
  const dir = tmpDir(t);
  const dictFile = path.join(dir, 'zh-CN.json');
  const rulesFile = path.join(dir, 'rules.json');
  const manualFile = path.join(dir, 'manual-core.json');

  const brokenDict = {
    meta: { entries: 9, rules: 1, manualEntries: 2, manualKeys: ['New thread', 'Only in manual'] },
    rules: [['^Search (.+)$', '', '搜索 $1']],
    dict: {
      'New thread': '新建会话',
      'Only in built': '只在构建产物里',
      'Thread list': '线程列表',
      'Slack': '松弛',
      'Qwen': '奎文',
      'Empty value': '',
      'Trailing key ': '尾部空格的键',
      'Multi\nline': '单行译文',
      'Spaced value': '重复键的宿主',
      'Padded value': '  前后有空白  ',
      'Carriage value': '带回车\r的译文'
    }
  };
  // 手工写入一份带重复键的 JSON（JSON.parse 会静默保留最后一个，所以必须靠文本扫描）
  const raw = JSON.stringify(brokenDict, null, 2).replace(
    '"Spaced value": "重复键的宿主"',
    '"Spaced value": "重复键的宿主",\n    "Spaced value": "重复键"'
  );
  fs.writeFileSync(dictFile, raw, 'utf8');
  writeJson(rulesFile, [['^(unclosed$', '', '替换串']]);
  writeJson(manualFile, {
    'New thread': '新建会话',
    'Only in manual': '只写在人工源里',
    'Padded manual': ' 人工源首尾有空白 '
  });

  const result = checker.runChecks(
    { dict: dictFile, rules: rulesFile, manual: [manualFile], mtCache: null },
    { baseline: [] }
  );

  assert.equal(result.ok, false);
  const rules = rulesOf(result);
  for (const expected of [
    'banned-term',
    'brand-alias',
    'brand-latin',
    'empty-value',
    'key-whitespace',
    'value-whitespace',
    'value-cr',
    'value-newline',
    'duplicate-key',
    'stale-build',
    'rule-pattern'
  ]) {
    assert.ok(rules.has(expected), `体检器没有抓到 ${expected}，实际：${[...rules].join(',')}`);
  }

  // 每个坏键都能被指出来
  const flaggedKeys = new Set(result.errors.map((e) => e.key));
  for (const key of ['Thread list', 'Slack', 'Qwen', 'Empty value', 'Trailing key ', 'Multi\nline', 'Carriage value']) {
    assert.ok(flaggedKeys.has(key), `没有指出坏键：${JSON.stringify(key)}`);
  }
  assert.ok(flaggedKeys.has('Only in manual'), '人工源里新增但未构建的键应被指出');
  assert.ok(flaggedKeys.has('Spaced value'), '重复键应被指出');
  assert.ok(flaggedKeys.has('Padded value'), '构建产物译文首尾空白应被指出');
  assert.ok(flaggedKeys.has('Padded manual'), '人工源译文首尾空白应被指出');
});

test('已知问题基线已收空，严格模式下真实词典同样通过', () => {
  assert.deepEqual(checker.KNOWN_ISSUES, [], '存量债已清完，基线应保持空数组');

  const normal = checker.runChecks(checker.DEFAULT_PATHS);
  const strict = checker.runChecks(checker.DEFAULT_PATHS, { strict: true });
  assert.equal(normal.ok, true);
  assert.deepEqual(normal.baselined, []);
  assert.equal(strict.ok, true, '债务清零后 --strict 不应再判失败');
  assert.deepEqual(strict.strictFailures, []);
});

test('基线机制本身仍生效：登记的问题在常规模式只提示、严格模式判失败', (t) => {
  const dir = tmpDir(t);
  const dictFile = path.join(dir, 'zh-CN.json');
  const manualFile = path.join(dir, 'manual-core.json');
  writeJson(dictFile, {
    meta: { entries: 1, rules: 0, manualEntries: 1, manualKeys: ['Thread list'] },
    rules: [],
    dict: { 'Thread list': '线程列表' }
  });
  writeJson(manualFile, { 'Thread list': '会话列表' });

  // 人造两类债：构建产物里的违禁术语，以及构建产物落后于人工源
  const baseline = [
    { file: 'src-tauri/dict/zh-CN.json', key: 'Thread list', rule: 'banned-term', note: '故意保留的术语债' },
    { file: 'src-tauri/dict/zh-CN.json', key: 'Thread list', rule: 'stale-build', note: '故意不重新构建' }
  ];
  const paths = { dict: dictFile, rules: null, manual: [manualFile], mtCache: null };

  const normal = checker.runChecks(paths, { baseline });
  assert.equal(normal.ok, true, '登记过的问题在常规模式下不判失败');
  assert.equal(normal.baselined.length, 2, '构建产物与人工源各报一次，都应进基线');

  const strict = checker.runChecks(paths, { baseline, strict: true });
  assert.equal(strict.ok, false, '同一问题在严格模式下应判失败');
  assert.ok(strict.strictFailures.length >= 1);
});

test('体检报告是人类可读的表格且带结论文本', () => {
  const report = checker.formatReport(checker.runChecks(checker.DEFAULT_PATHS));
  assert.match(report, /词典体检报告/);
  assert.match(report, /总条目\s+\d+/);
  assert.match(report, /人工 \/ 机翻\s+\d+ \/ \d+/);
  assert.match(report, /疑似未翻译/);
  assert.match(report, /结论：PASS/);
});

test('命令行入口在真实词典上退出码为 0', () => {
  const run = spawnSync(process.execPath, [SCRIPT], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr || run.stdout);
  assert.match(run.stdout, /结论：PASS/);

  const strict = spawnSync(process.execPath, [SCRIPT, '--strict'], { encoding: 'utf8' });
  assert.equal(strict.status, 0, strict.stderr || strict.stdout);
  assert.match(strict.stdout, /结论：PASS/);

  const json = spawnSync(process.execPath, [SCRIPT, '--json'], { encoding: 'utf8' });
  assert.equal(json.status, 0);
  assert.equal(JSON.parse(json.stdout).ok, true);
});
