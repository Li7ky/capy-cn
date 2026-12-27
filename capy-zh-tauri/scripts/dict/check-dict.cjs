#!/usr/bin/env node
// 词典体检器：纯 Node、离线、只读。供 CI / npm run dict:check / 测试调用。
//
//   node scripts/dict/check-dict.cjs            # 常规体检（忽略已登记的已知问题）
//   node scripts/dict/check-dict.cjs --strict   # 严格模式：已知问题同样判失败
//   node scripts/dict/check-dict.cjs --json     # 机器可读输出
//
// 退出码：0 = 通过；1 = 存在错误或统计超阈值；2 = 用法/读取错误。
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const terms = require('./terms.cjs');

const DEFAULT_PATHS = {
  dict: path.join(ROOT, 'src-tauri', 'dict', 'zh-CN.json'),
  rules: path.join(ROOT, 'scripts', 'dict', 'rules.json'),
  mtCache: path.join(ROOT, 'scripts', 'dict', 'mt-cache.json'),
  exploreOverrides: path.join(ROOT, 'scripts', 'dict', 'explore-overrides.json'),
  manual: ['manual-core.json', 'manual-extra.json', 'manual-fixes.json', 'explore-zh.json'].map((f) =>
    path.join(ROOT, 'scripts', 'dict', f)
  )
};

// 术语违禁表：这些中文写法一律不合格（Capy 界面统一用右列说法）。
const BANNED_TERMS = [
  { word: '线程', want: '会话' },
  { word: '话题', want: '会话' },
  { word: '积分', want: '点数' },
  { word: '卡比', want: 'Capy' },
  { word: '卡皮', want: 'Capy' },
  { word: '船长', want: '队长' },
  { word: '船员', want: '队员' }
];

// 品牌/模型名的中文误译写法：出现在译文里即视为把品牌翻成了中文。
const BRAND_ALIASES = [
  { alias: '卡比', brand: 'Capy' },
  { alias: '卡皮', brand: 'Capy' },
  { alias: '凯比', brand: 'Capy' },
  { alias: '克劳德', brand: 'Claude' },
  { alias: '格罗克', brand: 'Grok' },
  { alias: '格洛克', brand: 'Grok' },
  { alias: '超级格罗克', brand: 'SuperGrok' },
  { alias: '双子座', brand: 'Gemini' },
  { alias: '深度搜索', brand: 'DeepSeek' },
  { alias: '线性', brand: 'Linear' },
  { alias: '松弛', brand: 'Slack' },
  { alias: '韦尔塞尔', brand: 'Vercel' },
  { alias: '维塞尔', brand: 'Vercel' },
  { alias: '谷歌', brand: 'Google' },
  { alias: '天蓝色', brand: 'Azure' },
  { alias: '码头工人', brand: 'Docker' },
  { alias: '人择', brand: 'Anthropic' },
  { alias: '人为', brand: 'Anthropic' },
  { alias: '开放人工智能', brand: 'OpenAI' },
  { alias: '法典', brand: 'Codex' },
  { alias: '邮差猪', brand: 'PostHog' },
  { alias: '飞涨', brand: 'Zoom' },
  { alias: '烟花', brand: 'Fireworks' },
  { alias: '迷你最大', brand: 'MiniMax' },
  { alias: '最小最大', brand: 'MiniMax' },
  { alias: '基米', brand: 'Kimi' },
  { alias: '云耀', brand: 'Cloudflare' },
  { alias: '条纹', brand: 'Stripe' },
  { alias: '条带', brand: 'Stripe' },
  { alias: '模态', brand: 'Modal' },
  { alias: '奎文', brand: 'Qwen' }
];

// 品牌误译的合法词形：这些词里的「模态」是普通词汇（multimodal / modal dialog），不是 Modal 品牌。
const BRAND_ALIAS_ALLOW = {
  '模态': ['多模态', '模态框']
};

function brandAliasHit(value, alias) {
  let v = value;
  for (const ok of BRAND_ALIAS_ALLOW[alias] || []) v = v.split(ok).join('');
  return v.includes(alias);
}

// 必须保持拉丁写法的品牌与模型名。译文里出现中文覆盖即为错误。
// 品牌清单以 terms.cjs 为唯一事实来源，这里只补体检器额外关心的几个缩写/平台名。
const BRANDS = [
  ...new Set([
    ...terms.BRANDS,
    'Capy Max', 'Claude Code', 'MCP', 'Figma', 'Electron', 'Opus', 'Sonnet', 'Haiku', 'Fable',
    'Llama', 'Mistral', 'Cursor', 'VS Code', 'AI', 'API', 'Base64', 'Git', 'Google Cloud', 'Google Workspace',
    'URL', 'HTTP', 'OAuth'
  ])
];

// 译文里允许原样出现的拉丁词（技术缩写、平台名、单位），不参与「中英混排异常」统计。
const LATIN_ALLOW = new Set(
  `Capy Claude GPT OpenAI Anthropic Gemini DeepSeek GitHub Vercel Slack Linear Docker Kubernetes Azure Google
  MCP Stripe Notion Figma Zoom PostHog MiniMax Kimi Grok SuperGrok Codex Cloudflare Modal Llama Mistral Qwen
  Cursor Electron Opus Sonnet Haiku Fable PR API URL URI JSON YAML TOML XML HTML CSS JS TS TSX JSX AI SDK CLI
  CPU GPU RAM VM ID UUID OK PDF PNG JPEG SVG GIF WebP CSV ISO UTC GMT DNS TLS SSH HTTP HTTPS SQL OAuth SSO
  TOTP MFA macOS Windows Linux Ubuntu Node npm pnpm yarn Bun Chrome Firefox Safari Edge iOS Android Telegram
  Discord WhatsApp Email Markdown LaTeX ASCII UTF Unicode Pixel Datadog Sentry Linear Slack Canva
  Word PowerPoint Excel`
    .split(/\s+/)
    .filter(Boolean)
);

const THRESHOLDS = {
  untranslated: 0.02,
  longTranslation: 0.015,
  mixed: 0.03,
  maxTranslationLength: 60
};

// 已登记的已知问题：当前词典里确实存在、但属于第 3 波词典线程地盘的缺陷。
// 这里的条目不判失败，只在报告里列出；修完对应的键后应把该行删掉，最终应为空数组。
// 形式一：{ file, key, rule } 精确匹配单条；形式二：{ file, rule, maxCount } 允许存量债务，
// 超出 maxCount 的部分仍然报错（防止重复键继续增长）。
const KNOWN_ISSUES = [
  // 第 3 波词典线程已清完全部存量债（2026-12-23）：重复键 0、术语残留 0、品牌误译 0。
  // 这里保持空数组；再出现新债时应先修数据，而不是往这里加条目。
];

function loadJson(file) {
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (e) {
    return { ok: false, error: `无法读取 ${file}: ${e.message}` };
  }
  try {
    return { ok: true, raw, data: JSON.parse(raw) };
  } catch (e) {
    return { ok: false, error: `JSON 解析失败 ${file}: ${e.message}` };
  }
}

// 在原始 JSON 文本里找同一对象内的重复键（JSON.parse 会静默保留最后一个）。
function findDuplicateKeys(raw) {
  const dups = [];
  const stack = [];
  let i = 0;
  while (i < raw.length) {
    const ch = raw[i];
    if (ch === '"') {
      let j = i + 1;
      let body = '';
      while (j < raw.length) {
        const c = raw[j];
        if (c === '\\') { body += raw.slice(j, j + 2); j += 2; continue; }
        if (c === '"') break;
        body += c;
        j++;
      }
      let key;
      try { key = JSON.parse('"' + body + '"'); } catch (e) { key = body; }
      let k = j + 1;
      while (k < raw.length && /\s/.test(raw[k])) k++;
      if (raw[k] === ':' && stack.length) {
        const top = stack[stack.length - 1];
        if (top.has(key)) dups.push(key);
        else top.add(key);
      }
      i = j + 1;
      continue;
    }
    if (ch === '{') stack.push(new Set());
    else if (ch === '}') stack.pop();
    i++;
  }
  return dups;
}

function countNewlines(s) {
  return (s.match(/\n/g) || []).length;
}

function isIdentityBrand(key, value) {
  const k = key.trim().toLowerCase();
  if (k !== value.trim().toLowerCase()) return false;
  return BRANDS.some((b) => b.toLowerCase() === k);
}

function hasCjk(s) {
  return /[\u4e00-\u9fff]/.test(s);
}

function latinTokens(s) {
  return (s.match(/[A-Za-z][A-Za-z0-9.+#_-]*/g) || []).map((t) => t.replace(/[._-]+$/, ''));
}

function mixedAnomaly(key, value) {
  if (!hasCjk(value)) return [];
  const keyLower = key.toLowerCase();
  return latinTokens(value).filter((t) => {
    if (t.length < 2) return false;
    if (LATIN_ALLOW.has(t)) return false;
    const lower = t.toLowerCase();
    if (keyLower.includes(lower)) return false;
    // 纯大写缩写（CPU/PR/USD）与带数字的型号（gpt-5.3）通常没问题
    if (/^[A-Z0-9]{2,}$/.test(t)) return false;
    return true;
  });
}

function brandKeyMissingLatin(key, value) {
  const k = key.trim().toLowerCase();
  const hit = BRANDS.find((b) => b.toLowerCase() === k);
  if (!hit) return null;
  return value.toLowerCase().includes(hit.toLowerCase()) ? null : hit;
}

function issueKey(file, key, rule) {
  return `${file}|${key}|${rule}`;
}

function runChecks(paths = DEFAULT_PATHS, options = {}) {
  const baseline = options.baseline === undefined ? KNOWN_ISSUES : options.baseline;
  const strict = !!options.strict;
  const baselineMap = new Map();
  const baselineGroups = new Map();
  for (const b of baseline) {
    if (typeof b.maxCount === 'number') {
      baselineGroups.set(`${b.file}|${b.rule}`, { remaining: b.maxCount, note: b.note || '' });
    } else {
      baselineMap.set(issueKey(b.file, b.key, b.rule), b);
    }
  }

  const errors = [];
  const warnings = [];
  const strictFailures = [];
  const baselined = [];
  const stats = {};

  const add = (severity, file, rule, key, detail) => {
    const item = { severity, file, rule, key, detail };
    let hit = baselineMap.get(issueKey(file, key, rule));
    if (!hit) {
      const group = baselineGroups.get(`${file}|${rule}`);
      if (group && group.remaining > 0) {
        group.remaining--;
        hit = { note: group.note };
      }
    }
    if (!hit) {
      if (severity === 'error') errors.push(item);
      else warnings.push(item);
      return;
    }
    if (strict) {
      strictFailures.push(Object.assign({}, item, { note: hit.note || '' }));
      warnings.push(Object.assign({}, item, { note: hit.note || '' }));
    } else {
      baselined.push(Object.assign({}, item, { note: hit.note || '' }));
    }
  };

  const dictLoad = loadJson(paths.dict);
  if (!dictLoad.ok) {
    return { ok: false, fatal: dictLoad.error, errors, warnings, strictFailures, baselined, stats, thresholds: THRESHOLDS };
  }
  const built = dictLoad.data;
  const relative = (f) => path.relative(ROOT + path.sep, f).split(path.sep).join('/');

  if (!built || typeof built !== 'object' || typeof built.dict !== 'object') {
    return { ok: false, fatal: 'zh-CN.json 缺少 dict 字段', errors, warnings, strictFailures, baselined, stats, thresholds: THRESHOLDS };
  }
  if (!Array.isArray(built.rules)) {
    return { ok: false, fatal: 'zh-CN.json 缺少 rules 数组', errors, warnings, strictFailures, baselined, stats, thresholds: THRESHOLDS };
  }

  const dictEntries = built.dict;

  // --- 逐条检查构建产物 ---
  let untranslated = 0;
  let longTranslation = 0;
  let mixed = 0;
  let nonCjk = 0;
  for (const [key, value] of Object.entries(dictEntries)) {
    if (!key.trim()) add('error', 'src-tauri/dict/zh-CN.json', 'empty-key', key, '键为空');
    if (key !== key.trim()) add('error', 'src-tauri/dict/zh-CN.json', 'key-whitespace', key, '键首尾有空白');
    if (typeof value !== 'string') {
      add('error', 'src-tauri/dict/zh-CN.json', 'value-type', key, '译文不是字符串');
      continue;
    }
    if (!value.trim()) add('error', 'src-tauri/dict/zh-CN.json', 'empty-value', key, '译文为空');
    if (value !== value.trim()) add('error', 'src-tauri/dict/zh-CN.json', 'value-whitespace', key, '译文首尾有空白');
    if (value.includes('\r')) add('error', 'src-tauri/dict/zh-CN.json', 'value-cr', key, '译文含 \\r');
    if (countNewlines(value) !== countNewlines(key)) {
      add('error', 'src-tauri/dict/zh-CN.json', 'value-newline', key, '译文换行数与原文不一致');
    }
    for (const t of BANNED_TERMS) {
      if (value.includes(t.word)) {
        add('error', 'src-tauri/dict/zh-CN.json', 'banned-term', key, `出现「${t.word}」，应为「${t.want}」`);
      }
    }
    for (const b of BRAND_ALIASES) {
      if (brandAliasHit(value, b.alias)) {
        add('error', 'src-tauri/dict/zh-CN.json', 'brand-alias', key, `「${b.alias}」应为 ${b.brand}`);
      }
    }
    const missingBrand = brandKeyMissingLatin(key, value);
    if (missingBrand) {
      add('error', 'src-tauri/dict/zh-CN.json', 'brand-latin', key, `品牌名 ${missingBrand} 被翻译成中文`);
    }

    if (value === key) {
      if (!isIdentityBrand(key, value)) {
        untranslated++;
        add('warn', 'src-tauri/dict/zh-CN.json', 'untranslated', key, '译文与原文完全相同');
      }
    } else if (!hasCjk(value)) {
      nonCjk++;
      add('warn', 'src-tauri/dict/zh-CN.json', 'no-cjk', key, '译文不含中文');
    }
    // 只有「原文很短、译文却很长」才算膨胀；长描述（探索目录的插件说明等）译文长是正常的。
    if (value.length > THRESHOLDS.maxTranslationLength && key.length <= THRESHOLDS.maxTranslationLength) {
      longTranslation++;
      add('warn', 'src-tauri/dict/zh-CN.json', 'long-translation', key, `译文 ${value.length} 字符`);
    }
    if (mixedAnomaly(key, value).length) mixed++;
  }

  // --- 重复键（原始文本扫描，逐文件） ---
  for (const dup of findDuplicateKeys(dictLoad.raw)) {
    add('error', 'src-tauri/dict/zh-CN.json', 'duplicate-key', dup, '同一对象内重复出现');
  }

  // --- 人工词典源文件 ---
  const manualMerged = {};
  const manualFiles = [];
  const manualDupErrors = [];
  for (const file of paths.manual) {
    const rel = relative(file);
    const load = loadJson(file);
    if (!load.ok) {
      add('error', rel, 'manual-read', rel, load.error);
      continue;
    }
    if (!load.data || typeof load.data !== 'object' || Array.isArray(load.data)) {
      add('error', rel, 'manual-shape', rel, '人工词典应为 {原文: 译文} 对象');
      continue;
    }
    manualFiles.push({ file: rel, entries: Object.keys(load.data).length });
    for (const [key, value] of Object.entries(load.data)) {
      if (typeof value !== 'string') {
        add('error', rel, 'value-type', key, '译文不是字符串');
        continue;
      }
      if (!key.trim()) add('error', rel, 'empty-key', key, '键为空');
      if (key !== key.trim()) add('error', rel, 'key-whitespace', key, '键首尾有空白');
      if (!value.trim()) add('error', rel, 'empty-value', key, '译文为空');
      if (value !== value.trim()) add('error', rel, 'value-whitespace', key, '译文首尾有空白');
      if (value.includes('\r')) add('error', rel, 'value-cr', key, '译文含 \\r');
      if (countNewlines(value) !== countNewlines(key)) {
        add('error', rel, 'value-newline', key, '译文换行数与原文不一致');
      }
      for (const t of BANNED_TERMS) {
        if (value.includes(t.word)) add('error', rel, 'banned-term', key, `出现「${t.word}」，应为「${t.want}」`);
      }
      for (const b of BRAND_ALIASES) {
        if (brandAliasHit(value, b.alias)) add('error', rel, 'brand-alias', key, `「${b.alias}」应为 ${b.brand}`);
      }
      const missingBrand = brandKeyMissingLatin(key, value);
      if (missingBrand) add('error', rel, 'brand-latin', key, `品牌名 ${missingBrand} 被翻译成中文`);
    }
    for (const dup of findDuplicateKeys(load.raw)) {
      manualDupErrors.push({ file: rel, key: dup });
      add('error', rel, 'duplicate-key', dup, '同一对象内重复出现');
    }
    Object.assign(manualMerged, load.data);
  }

  // --- 构建产物是否与人工源同步 ---
  let stale = 0;
  for (const [key, value] of Object.entries(manualMerged)) {
    if (typeof value !== 'string' || !value.trim()) continue;
    if (!Object.prototype.hasOwnProperty.call(dictEntries, key)) {
      stale++;
      add('error', 'src-tauri/dict/zh-CN.json', 'stale-build', key, '人工词条未出现在构建产物里，请运行 npm run dict:build');
    } else if (dictEntries[key] !== value) {
      stale++;
      add('error', 'src-tauri/dict/zh-CN.json', 'stale-build', key, '构建产物与人工源不一致，请运行 npm run dict:build');
    }
  }

  // --- 探索上下文词典（explore 段）：只在探索页生效，解决与全局词义冲突的词条 ---
  const exploreEntries = built.explore;
  let exploreCount = 0;
  if (exploreEntries !== undefined && (typeof exploreEntries !== 'object' || exploreEntries === null || Array.isArray(exploreEntries))) {
    add('error', 'src-tauri/dict/zh-CN.json', 'explore-shape', 'explore', 'explore 段应为 {原文: 译文} 对象');
  } else if (exploreEntries) {
    for (const [key, value] of Object.entries(exploreEntries)) {
      exploreCount++;
      if (typeof value !== 'string') {
        add('error', 'src-tauri/dict/zh-CN.json', 'value-type', key, '译文不是字符串');
        continue;
      }
      if (!key.trim()) add('error', 'src-tauri/dict/zh-CN.json', 'empty-key', key, '键为空');
      if (key !== key.trim()) add('error', 'src-tauri/dict/zh-CN.json', 'key-whitespace', key, '键首尾有空白');
      if (!value.trim()) add('error', 'src-tauri/dict/zh-CN.json', 'empty-value', key, '译文为空');
      if (value !== value.trim()) add('error', 'src-tauri/dict/zh-CN.json', 'value-whitespace', key, '译文首尾有空白');
      if (value.includes('\r')) add('error', 'src-tauri/dict/zh-CN.json', 'value-cr', key, '译文含 \\r');
      if (countNewlines(value) !== countNewlines(key)) {
        add('error', 'src-tauri/dict/zh-CN.json', 'value-newline', key, '译文换行数与原文不一致');
      }
      for (const t of BANNED_TERMS) {
        if (value.includes(t.word)) add('error', 'src-tauri/dict/zh-CN.json', 'banned-term', key, `出现「${t.word}」，应为「${t.want}」`);
      }
      for (const b of BRAND_ALIASES) {
        if (brandAliasHit(value, b.alias)) add('error', 'src-tauri/dict/zh-CN.json', 'brand-alias', key, `「${b.alias}」应为 ${b.brand}`);
      }
    }
  }
  if (paths.exploreOverrides) {
    const rel = relative(paths.exploreOverrides);
    const load = loadJson(paths.exploreOverrides);
    if (!load.ok) {
      add('error', rel, 'explore-read', rel, load.error);
    } else if (!load.data || typeof load.data !== 'object' || Array.isArray(load.data)) {
      add('error', rel, 'explore-shape', rel, '上下文词典应为 {原文: 译文} 对象');
    } else {
      for (const [key, value] of Object.entries(load.data)) {
        if (typeof value !== 'string') {
          add('error', rel, 'value-type', key, '译文不是字符串');
          continue;
        }
        if (!key.trim()) add('error', rel, 'empty-key', key, '键为空');
        if (key !== key.trim()) add('error', rel, 'key-whitespace', key, '键首尾有空白');
        if (!value.trim()) add('error', rel, 'empty-value', key, '译文为空');
        if (value !== value.trim()) add('error', rel, 'value-whitespace', key, '译文首尾有空白');
        if (value.includes('\r')) add('error', rel, 'value-cr', key, '译文含 \\r');
        if (countNewlines(value) !== countNewlines(key)) {
          add('error', rel, 'value-newline', key, '译文换行数与原文不一致');
        }
        for (const t of BANNED_TERMS) {
          if (value.includes(t.word)) add('error', rel, 'banned-term', key, `出现「${t.word}」，应为「${t.want}」`);
        }
        for (const b of BRAND_ALIASES) {
          if (brandAliasHit(value, b.alias)) add('error', rel, 'brand-alias', key, `「${b.alias}」应为 ${b.brand}`);
        }
        if (!exploreEntries || !Object.prototype.hasOwnProperty.call(exploreEntries, key)) {
          add('error', 'src-tauri/dict/zh-CN.json', 'stale-explore', key, '上下文词条未出现在构建产物里，请运行 npm run dict:build');
        } else if (exploreEntries[key] !== value) {
          add('error', 'src-tauri/dict/zh-CN.json', 'stale-explore', key, '构建产物的 explore 段与源文件不一致，请运行 npm run dict:build');
        }
      }
      for (const dup of findDuplicateKeys(load.raw)) {
        add('error', rel, 'duplicate-key', dup, '同一对象内重复出现');
      }
      for (const key of Object.keys(exploreEntries || {})) {
        if (!Object.prototype.hasOwnProperty.call(load.data, key)) {
          add('error', 'src-tauri/dict/zh-CN.json', 'stale-explore', key, '构建产物的 explore 段多出源文件里没有的词条，请运行 npm run dict:build');
        }
      }
    }
  }

  // --- meta 与规则 ---
  const meta = built.meta || {};
  const total = Object.keys(dictEntries).length;
  const manualKeys = Array.isArray(meta.manualKeys) ? meta.manualKeys : [];
  const manualInDict = manualKeys.filter((k) => Object.prototype.hasOwnProperty.call(dictEntries, k));
  if (meta.entries !== total) {
    add('warn', 'src-tauri/dict/zh-CN.json', 'meta-entries', 'meta.entries', `meta.entries=${meta.entries}，实际 ${total}`);
  }
  if (meta.rules !== built.rules.length) {
    add('error', 'src-tauri/dict/zh-CN.json', 'meta-rules', 'meta.rules', `meta.rules=${meta.rules}，实际 ${built.rules.length}`);
  }
  if (meta.manualEntries !== Object.keys(manualMerged).length) {
    add('warn', 'src-tauri/dict/zh-CN.json', 'meta-manual', 'meta.manualEntries',
      `meta.manualEntries=${meta.manualEntries}，人工源 ${Object.keys(manualMerged).length} 条`);
  }

  const rulesLoad = loadJson(paths.rules);
  let ruleCount = built.rules.length;
  if (paths.rules) {
    if (!rulesLoad.ok) {
      add('error', 'scripts/dict/rules.json', 'rules-read', 'rules.json', rulesLoad.error);
    } else if (!Array.isArray(rulesLoad.data)) {
      add('error', 'scripts/dict/rules.json', 'rules-shape', 'rules.json', '规则文件应为数组');
    } else {
      ruleCount = rulesLoad.data.length;
      rulesLoad.data.forEach((rule, idx) => {
        const where = `#${idx + 1}`;
        if (!Array.isArray(rule) || rule.length < 3) {
          add('error', 'scripts/dict/rules.json', 'rule-shape', where, '规则应为 [pattern, flags, replacement]');
          return;
        }
        const [pattern, flags, replacement] = rule;
        if (typeof pattern !== 'string' || !pattern) {
          add('error', 'scripts/dict/rules.json', 'rule-pattern', where, 'pattern 为空');
          return;
        }
        try { new RegExp(pattern, flags || ''); } catch (e) {
          add('error', 'scripts/dict/rules.json', 'rule-pattern', where, `正则无法编译：${e.message}`);
        }
        if (typeof replacement !== 'string' || !replacement.trim()) {
          add('error', 'scripts/dict/rules.json', 'rule-replacement', where, 'replacement 为空');
          return;
        }
        for (const t of BANNED_TERMS) {
          if (replacement.includes(t.word)) {
            add('error', 'scripts/dict/rules.json', 'banned-term', where, `替换串出现「${t.word}」，应为「${t.want}」`);
          }
        }
        for (const b of BRAND_ALIASES) {
          if (brandAliasHit(replacement, b.alias)) {
            add('error', 'scripts/dict/rules.json', 'brand-alias', where, `替换串「${b.alias}」应为 ${b.brand}`);
          }
        }
      });
      if (built.rules.length !== rulesLoad.data.length) {
        add('error', 'src-tauri/dict/zh-CN.json', 'stale-build', 'rules', '构建产物规则数与 rules.json 不一致，请运行 npm run dict:build');
      }
    }
  }

  // --- 机翻缓存只做统计（构建时会做术语纠偏，不直接进产物） ---
  const mtStats = { entries: 0, bannedHits: 0, available: false };
  if (paths.mtCache && fs.existsSync(paths.mtCache)) {
    const mtLoad = loadJson(paths.mtCache);
    if (mtLoad.ok && mtLoad.data && typeof mtLoad.data === 'object') {
      mtStats.available = true;
      mtStats.entries = Object.keys(mtLoad.data).length;
      for (const value of Object.values(mtLoad.data)) {
        if (typeof value !== 'string') continue;
        if (BANNED_TERMS.some((t) => value.includes(t.word))) mtStats.bannedHits++;
      }
    }
  }

  const manualCount = manualInDict.length;
  stats.total = total;
  stats.manual = manualCount;
  stats.machine = total - manualCount;
  stats.manualRatio = total ? manualCount / total : 0;
  stats.rules = ruleCount;
  stats.explore = exploreCount;
  stats.untranslated = untranslated;
  stats.untranslatedRatio = total ? untranslated / total : 0;
  stats.longTranslation = longTranslation;
  stats.longTranslationRatio = total ? longTranslation / total : 0;
  stats.mixed = mixed;
  stats.mixedRatio = total ? mixed / total : 0;
  stats.nonCjk = nonCjk;
  stats.stale = stale;
  stats.manualFiles = manualFiles;
  stats.mt = mtStats;
  stats.duplicates = manualDupErrors.length + findDuplicateKeys(dictLoad.raw).length;

  const overThreshold = [];
  if (stats.untranslatedRatio > THRESHOLDS.untranslated) overThreshold.push('untranslated');
  if (stats.longTranslationRatio > THRESHOLDS.longTranslation) overThreshold.push('longTranslation');
  if (stats.mixedRatio > THRESHOLDS.mixed) overThreshold.push('mixed');

  return {
    ok: errors.length === 0 && strictFailures.length === 0 && overThreshold.length === 0,
    fatal: null,
    errors,
    warnings,
    strictFailures,
    baselined,
    overThreshold,
    stats,
    thresholds: THRESHOLDS
  };
}

function pct(n) {
  return `${(n * 100).toFixed(2)}%`;
}

function formatReport(result) {
  const lines = [];
  const s = result.stats || {};
  if (result.fatal) {
    lines.push(`词典体检失败：${result.fatal}`);
    return lines.join('\n');
  }
  lines.push('词典体检报告');
  lines.push('─'.repeat(64));
  lines.push(`构建产物  src-tauri/dict/zh-CN.json             ${String(s.total ?? '-').padStart(5)} 条`);
  for (const f of s.manualFiles || []) {
    lines.push(`人工源    ${f.file.padEnd(32)} ${String(f.entries).padStart(5)} 条`);
  }
  if (s.mt) {
    lines.push(`机翻缓存  scripts/dict/mt-cache.json        ${String(s.mt.entries).padStart(5)} 条（仅统计，构建时纠偏）`);
  }
  lines.push('');
  lines.push('规模与构成');
  lines.push(`  总条目        ${s.total}`);
  lines.push(`  人工 / 机翻   ${s.manual} / ${s.machine}（人工占比 ${pct(s.manualRatio)}）`);
  lines.push(`  动态规则      ${s.rules}`);
  lines.push(`  探索上下文    ${s.explore}（仅在探索页优先命中）`);
  lines.push(`  机翻缓存含违禁词 ${s.mt ? s.mt.bannedHits : 0} 条（构建时会被术语纠偏修正）`);
  lines.push('');
  lines.push('质量统计（括号内为阈值）');
  const row = (label, value, ratio, limit) =>
    `  ${label}${' '.repeat(Math.max(1, 14 - label.length * 2))}${String(value).padStart(5)}  ${pct(ratio).padStart(7)}  （阈值 ${pct(limit)}）`;
  lines.push(row('疑似未翻译', s.untranslated, s.untranslatedRatio, result.thresholds.untranslated));
  lines.push(row('超长译文', s.longTranslation, s.longTranslationRatio, result.thresholds.longTranslation));
  lines.push(row('中英混排异常', s.mixed, s.mixedRatio, result.thresholds.mixed));
  lines.push(`  译文不含中文  ${s.nonCjk}（品牌/技术术语保留英文属正常）`);
  lines.push(`  重复键        ${s.duplicates}`);
  lines.push(`  构建产物过期  ${s.stale}`);
  lines.push('');

  const printItems = (title, items) => {
    if (!items.length) return;
    lines.push(`${title}（${items.length}）`);
    for (const it of items.slice(0, 40)) {
      const where = it.file ? `${it.file}` : '';
      const key = it.key ? ` 「${String(it.key).slice(0, 60)}」` : '';
      const note = it.note ? `  ← ${it.note}` : '';
      lines.push(`  - [${it.rule}] ${where}${key}：${it.detail}${note}`);
    }
    if (items.length > 40) lines.push(`  … 其余 ${items.length - 40} 条省略`);
    lines.push('');
  };

  printItems('错误', result.errors);
  if (result.baselined.length) {
    const groups = new Map();
    for (const it of result.baselined) {
      const id = `${it.file}|${it.rule}`;
      if (!groups.has(id)) groups.set(id, { file: it.file, rule: it.rule, note: it.note, keys: [] });
      groups.get(id).keys.push(it.key);
    }
    lines.push(`已知问题（已登记，等待词典线程修复，共 ${result.baselined.length} 条）`);
    for (const g of groups.values()) {
      const sample = g.keys.slice(0, 3).map((k) => `「${String(k).slice(0, 40)}」`).join('');
      lines.push(`  - [${g.rule}] ${g.file} ×${g.keys.length}：${sample}${g.keys.length > 3 ? ' …' : ''}  ← ${g.note}`);
    }
    lines.push('');
  }
  printItems('警告', result.warnings.slice(0, 15));

  if (result.overThreshold.length) {
    lines.push(`统计超阈值：${result.overThreshold.join(', ')}`);
  }
  lines.push(`结论：${result.ok ? 'PASS' : 'FAIL'}`);
  return lines.join('\n');
}

function main(argv) {
  const args = argv.slice(2);
  if (args.includes('--help') || args.includes('-h')) {
    console.log('用法：node scripts/dict/check-dict.cjs [--strict] [--json]');
    console.log('  --strict  已登记的已知问题也判为失败');
    console.log('  --json    输出机器可读 JSON');
    return 0;
  }
  if (args.includes('--list-baseline')) {
    const result = runChecks(DEFAULT_PATHS, { baseline: [], strict: false });
    console.log(JSON.stringify({ errors: result.errors }, null, 2));
    return 0;
  }
  const result = runChecks(DEFAULT_PATHS, { strict: args.includes('--strict') });
  if (args.includes('--json')) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(formatReport(result));
  }
  return result.ok ? 0 : 1;
}

if (require.main === module) {
  try {
    process.exitCode = main(process.argv);
  } catch (e) {
    console.error('词典体检器异常：' + (e && e.stack ? e.stack : e));
    process.exitCode = 2;
  }
}

module.exports = {
  runChecks,
  formatReport,
  findDuplicateKeys,
  mixedAnomaly,
  DEFAULT_PATHS,
  THRESHOLDS,
  KNOWN_ISSUES,
  BANNED_TERMS,
  BRAND_ALIASES,
  BRAND_ALIAS_ALLOW,
  brandAliasHit,
  BRANDS
};
