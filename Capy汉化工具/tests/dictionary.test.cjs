'use strict';
// src/core/dictionary.cjs：词典合并、覆盖、筛选、搜索、分页与哈希。
// 所有 overrides 都写到临时目录，绝不触碰真实的 %APPDATA%\Capy汉化工具\overrides.json。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { DictionaryStore } = require('../src/core/dictionary.cjs');
const BASE = require('../src/dict/zh-CN.json');

const MANUAL_KEYS = new Set(BASE.meta.manualKeys || []);
const BASE_ENTRIES = Object.keys(BASE.dict).length;
const MANUAL_KEY = BASE.meta.manualKeys.find((k) => BASE.dict[k] && k.length <= 16 && BASE.dict[k] !== k);
const AUTO_KEY = Object.keys(BASE.dict).find((k) => !MANUAL_KEYS.has(k) && k.length <= 16 && BASE.dict[k] !== k);

function tmpDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'capyzh-dict-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function makeStore(t, overrides) {
  const dir = tmpDir(t);
  const file = path.join(dir, 'overrides.json');
  if (overrides !== undefined) fs.writeFileSync(file, JSON.stringify(overrides, null, 2), 'utf8');
  return { store: new DictionaryStore(file), file, dir };
}

test('内置词典可读：条目数、规则数与 meta 自洽', (t) => {
  const { store } = makeStore(t);
  const meta = store.meta();
  assert.equal(Object.keys(store.effectiveDictionary()).length, BASE_ENTRIES);
  assert.equal(meta.entries, BASE_ENTRIES);
  assert.equal(meta.baseEntries, BASE_ENTRIES);
  assert.equal(meta.rules, BASE.rules.length);
  assert.equal(meta.manualEntries, BASE.meta.manualKeys.length);
  assert.equal(store.getOverrides().constructor, Object);
  assert.deepEqual(store.getOverrides(), {});
});

test('overrides 覆盖内置译文后立即生效并落盘', (t) => {
  const { store, file } = makeStore(t);
  const before = store.effectiveDictionary()[MANUAL_KEY];
  assert.ok(before);

  store.setOverride(MANUAL_KEY, '自定义译文');
  assert.equal(store.effectiveDictionary()[MANUAL_KEY], '自定义译文');
  assert.equal(store.meta().entries, BASE_ENTRIES);
  assert.equal(store.meta().customEntries, 1);

  // 落盘：新实例读回同一份 overrides
  const reloaded = new DictionaryStore(file);
  assert.equal(reloaded.effectiveDictionary()[MANUAL_KEY], '自定义译文');
  assert.deepEqual(reloaded.getOverrides(), { [MANUAL_KEY]: '自定义译文' });
});

test('overrides 可以新增内置词典里没有的词条', (t) => {
  const { store } = makeStore(t);
  store.setOverride('A brand new label', '一条全新文案');
  const dict = store.effectiveDictionary();
  assert.equal(dict['A brand new label'], '一条全新文案');
  assert.equal(store.meta().entries, BASE_ENTRIES + 1);
  assert.equal(store.meta().customEntries, 1);
});

test('overrides 的空字符串表示删除词条', (t) => {
  const { store } = makeStore(t, { entries: { [MANUAL_KEY]: '' } });
  const dict = store.effectiveDictionary();
  assert.equal(Object.prototype.hasOwnProperty.call(dict, MANUAL_KEY), false);
  assert.equal(store.meta().entries, BASE_ENTRIES - 1);
  // 删除的键不会再出现在搜索里
  const found = store.search({ query: MANUAL_KEY, pageSize: 5000 });
  assert.equal(found.rows.some((r) => r.en === MANUAL_KEY), false);
});

test('overrides 里的非字符串值被忽略，不污染词典', (t) => {
  const { store } = makeStore(t, { entries: { [MANUAL_KEY]: 123, [AUTO_KEY]: null } });
  const dict = store.effectiveDictionary();
  assert.equal(dict[MANUAL_KEY], BASE.dict[MANUAL_KEY]);
  assert.equal(dict[AUTO_KEY], BASE.dict[AUTO_KEY]);
  assert.equal(store.meta().entries, BASE_ENTRIES);
});

test('overrides 文件损坏时回退到空覆盖而不是崩溃', (t) => {
  const dir = tmpDir(t);
  const file = path.join(dir, 'overrides.json');
  fs.writeFileSync(file, '{ broken json', 'utf8');
  const store = new DictionaryStore(file);
  assert.deepEqual(store.getOverrides(), {});
  assert.equal(store.meta().entries, BASE_ENTRIES);
});

test('搜索支持 manual / auto / custom 三种筛选', (t) => {
  const { store } = makeStore(t);
  store.setOverride('Custom only label', '仅自定义词条');
  store.setOverride(MANUAL_KEY, '被自定义覆盖的人工词条');

  const manual = store.search({ filter: 'manual', pageSize: 100000 });
  assert.equal(manual.total, BASE.meta.manualKeys.length - 1, '被覆盖的人工词条应标为 custom');
  assert.ok(manual.rows.every((r) => r.source === 'manual'));

  const auto = store.search({ filter: 'auto', pageSize: 100000 });
  assert.ok(auto.total > 0);
  assert.ok(auto.rows.every((r) => r.source === 'auto'));
  assert.equal(manual.total + auto.total + 2, BASE_ENTRIES + 1);

  const custom = store.search({ filter: 'custom', pageSize: 100000 });
  assert.equal(custom.total, 2);
  assert.deepEqual(custom.rows.map((r) => r.en).sort(), ['Custom only label', MANUAL_KEY].sort());
  assert.ok(custom.rows.some((r) => r.source === 'custom'));
});

test('筛选在没有任何自定义词条时返回空结果', (t) => {
  const { store } = makeStore(t);
  const custom = store.search({ filter: 'custom' });
  assert.equal(custom.total, 0);
  assert.deepEqual(custom.rows, []);
  assert.equal(custom.pages, 1);
});

test('搜索命中英文原文与中文译文，且不区分大小写', (t) => {
  const { store } = makeStore(t);
  const english = store.search({ query: MANUAL_KEY.toLowerCase(), pageSize: 100000 });
  assert.ok(english.total >= 1);
  assert.ok(english.rows.some((r) => r.en === MANUAL_KEY));

  const chinese = store.search({ query: BASE.dict[MANUAL_KEY], pageSize: 100000 });
  assert.ok(chinese.total >= 1);
  assert.ok(chinese.rows.some((r) => r.en === MANUAL_KEY));

  // 带首尾空白的查询会被 trim
  const padded = store.search({ query: `   ${BASE.dict[MANUAL_KEY]}   `, pageSize: 100000 });
  assert.equal(padded.total, chinese.total);

  // 无命中
  const none = store.search({ query: 'zzz-no-such-entry-zzz' });
  assert.equal(none.total, 0);
  assert.equal(none.pages, 1);
});

test('分页：越界页码被夹取到边界，最后一页不越界', (t) => {
  const { store } = makeStore(t);
  const total = store.search({ pageSize: 100000 }).total;
  const pageSize = 10;
  const pages = Math.ceil(total / pageSize);

  const first = store.search({ page: 1, pageSize });
  assert.equal(first.page, 1);
  assert.equal(first.pages, pages);
  assert.equal(first.total, total);
  assert.equal(first.rows.length, pageSize);

  const last = store.search({ page: pages, pageSize });
  assert.equal(last.page, pages);
  const expectedLastRows = total - (pages - 1) * pageSize;
  assert.equal(last.rows.length, expectedLastRows);

  const overflow = store.search({ page: 99999, pageSize });
  assert.equal(overflow.page, pages, '页码超过总页数时夹到最后一页');
  assert.equal(overflow.rows.length, expectedLastRows);

  const underflow = store.search({ page: -3, pageSize });
  assert.equal(underflow.page, 1, '页码小于 1 时夹到第一页');

  const zeroPage = store.search({ page: 0, pageSize });
  assert.equal(zeroPage.page, 1);

  // 默认 pageSize = 60
  assert.equal(store.search({}).pageSize, 60);
});

test('setOverride 校验：空键、空值、超长都报错且不写入', (t) => {
  const { store } = makeStore(t);

  assert.throws(() => store.setOverride('', '你好'), /英文原文不能为空/);
  assert.throws(() => store.setOverride('   ', '你好'), /英文原文不能为空/);
  assert.throws(() => store.setOverride(MANUAL_KEY, ''), /中文译文不能为空/);
  assert.throws(() => store.setOverride(MANUAL_KEY, '   '), /中文译文不能为空/);
  assert.throws(() => store.setOverride('a'.repeat(401), '你好'), /词条过长/);
  assert.throws(() => store.setOverride(MANUAL_KEY, '字'.repeat(401)), /词条过长/);

  assert.deepEqual(store.getOverrides(), {}, '失败的写入不应留下痕迹');
  assert.equal(store.meta().entries, BASE_ENTRIES);

  // 正好 400 字符允许
  const ok = store.setOverride('b'.repeat(400), '字'.repeat(400));
  assert.equal(ok.en.length, 400);
  assert.equal(store.getOverrides()['b'.repeat(400)].length, 400);
});

test('setOverride 会去掉键与值的首尾空白', (t) => {
  const { store } = makeStore(t);
  const result = store.setOverride('  Spaced key  ', '  带空白的值  ');
  assert.deepEqual(result, { en: 'Spaced key', zh: '带空白的值' });
  assert.equal(store.effectiveDictionary()['Spaced key'], '带空白的值');
});

test('removeOverride 删除覆盖并落盘，未覆盖的键不报错', (t) => {
  const { store, file } = makeStore(t);
  store.setOverride(MANUAL_KEY, '临时覆盖');
  assert.equal(store.effectiveDictionary()[MANUAL_KEY], '临时覆盖');

  store.removeOverride(MANUAL_KEY);
  assert.equal(store.effectiveDictionary()[MANUAL_KEY], BASE.dict[MANUAL_KEY]);
  assert.deepEqual(new DictionaryStore(file).getOverrides(), {});

  assert.doesNotThrow(() => store.removeOverride('never-overridden-key'));
  assert.deepEqual(store.getOverrides(), {});
});

test('hash() 随 overrides 变化，并在同一份数据上保持稳定', (t) => {
  const { store, file } = makeStore(t);
  const h0 = store.hash();
  assert.match(h0, /^[0-9a-f]{64}$/);
  assert.equal(store.hash(), h0, '同样数据必须得到同样的哈希');

  store.setOverride(MANUAL_KEY, '哈希会变');
  const h1 = store.hash();
  assert.notEqual(h1, h0, '覆盖生效后哈希必须变化');

  // 重复写入同一对键值：有效词典没变，哈希也不该变
  store.setOverride(MANUAL_KEY, '哈希会变');
  assert.equal(store.hash(), h1);

  store.removeOverride(MANUAL_KEY);
  assert.equal(store.hash(), h0, '撤销覆盖后应回到原始哈希');

  // 跨实例一致（用于判断「词典有更新，可重新应用」）
  assert.equal(new DictionaryStore(file).hash(), h0);
});
