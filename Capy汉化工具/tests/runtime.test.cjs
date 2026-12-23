'use strict';
// src/core/runtime.cjs：运行时构建、注入标记识别、剥离与元信息解析。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');

const runtime = require('../src/core/runtime.cjs');
const BASE_DICT = require('../src/dict/zh-CN.json');

const SAMPLE_DICT = {
  'New thread': '新建会话',
  'Threads': '会话',
  'Capy': 'Capy',
  'Say "hi"': '说 "你好"\\'
};
const SAMPLE_RULES = [
  ['^Search (.+)$', '', '搜索 $1'],
  ['^(\\d+)s$', 'i', '$1 秒']
];
const SAMPLE_META = { version: '1.0.0', entries: 4, rules: 2 };

function sha256(s) {
  return crypto.createHash('sha256').update(s, 'utf8').digest('hex');
}

function tmpDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'capyzh-runtime-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// 与 capy.cjs apply() 写入文件的方式完全一致：原文尾部补一个换行，再接一个空行与注入块。
function inject(original, source) {
  return original.replace(/\s*$/, '\n') + '\n' + source + '\n';
}

test('buildRuntimeSource 产出完整注入标记、全部词条与规则', () => {
  const source = runtime.buildRuntimeSource(SAMPLE_DICT, SAMPLE_RULES, SAMPLE_META);

  assert.ok(source.startsWith('/* CAPY-ZH-CN:START'), '注入块必须以 START 标记开头');
  // 标记里的版本号必须与代码导出的运行时版本一致，否则 parseInjectedMeta 读到的就是假版本
  assert.ok(
    source.startsWith(`/* CAPY-ZH-CN:START | runtime v${runtime.RUNTIME_VERSION}`),
    'START 标记的版本号必须等于 runtime.RUNTIME_VERSION'
  );
  assert.match(source, /\/\* CAPY-ZH-CN:END \*\/\s*$/, '注入块必须以 END 标记结尾');
  assert.equal(runtime.hasInjection(source), true);

  // 词条、规则、元信息逐字进产物（JSON.stringify 口径）
  assert.ok(source.includes(JSON.stringify(SAMPLE_DICT)), '缺少完整词条 JSON');
  assert.ok(source.includes(JSON.stringify(SAMPLE_RULES)), '缺少完整规则 JSON');
  assert.ok(source.includes(JSON.stringify(SAMPLE_META)), '缺少完整元信息 JSON');
  for (const key of Object.keys(SAMPLE_DICT)) {
    assert.ok(source.includes(JSON.stringify(key)), `词条键 ${key} 未进入运行时`);
  }
  // 含引号与反斜杠的译文同样必须原样进入（JSON.stringify 口径）
  assert.ok(source.includes(JSON.stringify(SAMPLE_DICT['Say "hi"'])), '转义字符在注入时被改写');

  // 模板占位符必须被替换干净
  assert.doesNotMatch(source, /\/\*__META__\*\//);
  assert.doesNotMatch(source, /\/\*__DICT__\*\//);
  assert.doesNotMatch(source, /\/\*__RULES__\*\//);

  // 注入后的脚本必须仍是合法 JS（否则 Capy 加载时会整段崩掉）
  assert.doesNotThrow(() => new vm.Script(source, { filename: 'acquisition.injected.js' }));
});

test('buildRuntimeSource 对真实词典可用：条目数与 meta.entries 一致', () => {
  const dict = BASE_DICT.dict;
  const rules = BASE_DICT.rules;
  const entries = Object.keys(dict).length;
  const source = runtime.buildRuntimeSource(dict, rules, {
    version: '1.0.0', entries, rules: rules.length
  });

  assert.equal(runtime.hasInjection(source), true);
  const meta = runtime.parseInjectedMeta(source);
  assert.deepEqual(meta, { runtimeVersion: runtime.RUNTIME_VERSION, entries });
  assert.ok(source.includes(JSON.stringify(dict)));
  assert.doesNotThrow(() => new vm.Script(source));
});

test('stripInjection 与原文逐字节一致（LF、单尾换行）', () => {
  const source = runtime.buildRuntimeSource(SAMPLE_DICT, SAMPLE_RULES, SAMPLE_META);
  const originals = [
    'line one\nline two\n',
    '// header\nfunction a() {}\n',
    '\n\nleading blank lines\nbody\n'
  ];
  for (const original of originals) {
    const patched = inject(original, source);
    assert.equal(runtime.hasInjection(patched), true);
    assert.equal(runtime.stripInjection(patched), original);
    // 幂等：再注入再剥离仍是同一份原文
    assert.equal(runtime.stripInjection(inject(runtime.stripInjection(patched), source)), original);
  }
});

test('stripInjection 在 CRLF 原文上保留正文，仅把文件末尾换行规范成 LF', () => {
  const source = runtime.buildRuntimeSource(SAMPLE_DICT, SAMPLE_RULES, SAMPLE_META);
  const original = 'var a = 1;\r\nvar b = 2;\r\n';
  const patched = inject(original, source);
  const back = runtime.stripInjection(patched);

  // 正文（含全部 CRLF）逐字保留
  assert.equal(back, 'var a = 1;\r\nvar b = 2;\n');
  // 与原文相比只差文件末尾的一个字节（\r 被规范化掉），行数不变
  assert.equal(back.length, original.length - 1);
  assert.equal(back.split('\n').length, original.split('\n').length);
  // 再走一轮必须稳定，不会继续丢字节
  assert.equal(runtime.stripInjection(inject(back, source)), back);
});

test('stripInjection 处理注入块在文件末尾没有换行的情况', () => {
  const source = runtime.buildRuntimeSource(SAMPLE_DICT, SAMPLE_RULES, SAMPLE_META);
  const original = 'tail without newline';
  const patched = inject(original, source).trimEnd(); // 去掉整份文件最后的换行
  assert.equal(patched.endsWith('/* CAPY-ZH-CN:END */'), true);
  assert.equal(runtime.stripInjection(patched), original + '\n');
});

test('stripInjection 处理「文件里只有注入块」', () => {
  const source = runtime.buildRuntimeSource(SAMPLE_DICT, SAMPLE_RULES, SAMPLE_META);
  assert.equal(runtime.stripInjection(source), '');
  assert.equal(runtime.stripInjection(source.trimEnd()), '');
  assert.match(runtime.stripInjection('\n' + source + '\n'), /^\s*$/, '只应剩下换行，不应剩下标记片段');
});

test('parseInjectedMeta 未注入时返回 null，注入后可读到版本与条目数', () => {
  const source = runtime.buildRuntimeSource(SAMPLE_DICT, SAMPLE_RULES, SAMPLE_META);
  assert.equal(runtime.parseInjectedMeta('function boot() {}\n'), null);
  assert.equal(runtime.parseInjectedMeta('/* CAPY-ZH-CN:END */\n'), null);
  assert.equal(runtime.hasInjection('function boot() {}\n'), false);

  const meta = runtime.parseInjectedMeta(source);
  assert.equal(meta.runtimeVersion, runtime.RUNTIME_VERSION);
  assert.equal(meta.entries, 4);
});

test('注入块被手工破坏时守卫能发现（临时文件模拟）', (t) => {
  const dir = tmpDir(t);
  const source = runtime.buildRuntimeSource(SAMPLE_DICT, SAMPLE_RULES, SAMPLE_META);
  const original = 'var untouched = true;\n';
  const acqPath = path.join(dir, 'acquisition.v1.js');

  // 1) 正常注入：回读后 hasInjection 与 SHA-256 校验都通过
  const patched = inject(original, source);
  fs.writeFileSync(acqPath, patched, 'utf8');
  const expected = sha256(patched);
  const read = fs.readFileSync(acqPath, 'utf8');
  assert.equal(runtime.hasInjection(read), true);
  assert.equal(sha256(read), expected);

  const verifies = (content, want) => runtime.hasInjection(content) && sha256(content) === want;

  // 2) 抹掉 END 标记：hasInjection 必须变 false，且 stripInjection 不会偷偷截断内容
  const noEnd = patched.replace('/* CAPY-ZH-CN:END */', '');
  fs.writeFileSync(acqPath, noEnd, 'utf8');
  const broken = fs.readFileSync(acqPath, 'utf8');
  assert.equal(runtime.hasInjection(broken), false, '缺失 END 标记时守卫必须报警');
  assert.equal(verifies(broken, expected), false, '被破坏的文件不能通过写入校验');
  const stripped = runtime.stripInjection(broken);
  assert.ok(stripped.includes('CAPY-ZH-CN:START'), '半个注入块不应被静默剥离');
  assert.ok(stripped.includes('var META ='), '注入块正文不应被截断');
  assert.equal(stripped, broken.replace(/\n+$/, '\n'), '未闭合的注入块只能做尾部换行规范化');

  // 3) 抹掉 START 标记：同样必须被发现
  const noStart = patched.replace(/\/\* CAPY-ZH-CN:START[^\n]*\n/, '');
  assert.equal(runtime.hasInjection(noStart), false);

  // 4) 只改一个译文（标记完整）：哈希校验必须失败
  const tampered = patched.replace('"Threads":"会话"', '"Threads":"线程"');
  assert.notEqual(tampered, patched);
  assert.equal(runtime.hasInjection(tampered), true);
  assert.equal(verifies(tampered, expected), false, '被篡改的注入块必须被 SHA-256 校验拦截');

  // 5) 文件只剩注入块：剥离后为空串，不会留下半个标记
  assert.equal(runtime.stripInjection(source), '');
});
