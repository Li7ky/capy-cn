#!/usr/bin/env node
/*
 * 词典覆盖率审计（只读）
 * ----------------------
 * 扫描本机 Capy 安装目录（默认 %LOCALAPPDATA%\Programs\Capy\resources）里的界面脚本，
 * 用保守的字符串字面量抽取找出「可能出现在界面上、但内置词典没有覆盖」的英文文案，
 * 同时体检词典本身（术语残留、品牌被译、噪声键、未翻译键）。
 *
 * 本脚本不会写入 Capy 安装目录，只读取。
 *
 * 用法：
 *   node scripts/dict/audit.cjs                       # 审计默认安装目录，打印摘要
 *   node scripts/dict/audit.cjs --dir "D:\Capy\resources"
 *   node scripts/dict/audit.cjs --out reports/dict-audit   # 落盘 audit.md + audit-candidates.json
 *   node scripts/dict/audit.cjs --top 100 --json      # 候选项打印到 stdout（JSON）
 *
 * 参数：
 *   --dir <path>         Capy resources 目录（含 renderer/）
 *   --out <dir>          明细输出目录（默认不落盘）
 *   --top <n>            候选 / 问题清单条数（默认 50）
 *   --max-bytes <n>      跳过超过该大小的单文件（默认 8MB）
 *   --exclude <substr>   额外跳过路径中包含该片段的文件（可重复）
 *   --include-asar       额外扫描 resources/app.asar（主进程文案，DOM 翻译器覆盖不到，默认关闭）
 *   --json               以 JSON 打印结果，不打印人读摘要
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const DICT_FILE = path.join(ROOT, 'src', 'dict', 'zh-CN.json');

const DEFAULT_EXCLUDES = [
  `${path.sep}node_modules${path.sep}`,
  `${path.sep}fixtures${path.sep}`,
  `${path.sep}fixture${path.sep}`,
  'design-', // 设计系统演示页 chunk（内置假数据，不是真实界面文案）
  `${path.sep}demo-`,
  `${path.sep}mock-`,
  `${path.sep}storybook`
];

/* ------------------------------------------------------------------ *
 * 1. 保守的字符串字面量抽取
 * ------------------------------------------------------------------ */

const ESCAPES = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', v: '\v', 0: '\0' };

function unescapeChar(src, j) {
  const nx = src[j + 1];
  if (nx === 'u') {
    const hex = src.substr(j + 2, 4);
    if (!/^[0-9a-fA-F]{4}$/.test(hex)) return null;
    return { text: String.fromCharCode(parseInt(hex, 16)), size: 6 };
  }
  if (nx === 'x') {
    const hex = src.substr(j + 2, 2);
    if (!/^[0-9a-fA-F]{2}$/.test(hex)) return null;
    return { text: String.fromCharCode(parseInt(hex, 16)), size: 4 };
  }
  if (nx === '\n') return { text: '', size: 2 };
  return { text: ESCAPES[nx] !== undefined ? ESCAPES[nx] : nx, size: 2 };
}

/**
 * 抽取字符串字面量（"..." / '...' / `...`），跳过含 ${} 的模板串。
 * 返回 [{ value, offset }]，offset 是字面量起始引号在源文本中的位置（用于上下文判断）。
 */
function extractLiterals(src) {
  const out = [];
  const n = src.length;
  let i = 0;
  while (i < n) {
    const q = src[i];
    if (q !== '"' && q !== "'" && q !== '`') {
      i++;
      continue;
    }
    let j = i + 1;
    let buf = '';
    let dynamic = false;
    let closed = false;
    while (j < n) {
      const ch = src[j];
      if (ch === '\\') {
        const esc = unescapeChar(src, j);
        if (!esc) {
          j += 2;
          continue;
        }
        buf += esc.text;
        j += esc.size;
        continue;
      }
      if (ch === q) {
        closed = true;
        break;
      }
      if (q === '`' && ch === '$' && src[j + 1] === '{') dynamic = true;
      if (q !== '`' && ch === '\n') break;
      buf += ch;
      j++;
    }
    if (closed && !dynamic) out.push({ value: buf, offset: i });
    i = j + 1;
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * 2. 界面文案筛选
 * ------------------------------------------------------------------ */

const CODE_WORDS = /\b(?:function|return|switch|case|let|const|var|typeof|void|this|undefined|prototype|break|continue|await|async|class)\b|=>/;
const FILE_EXT = /^[\w.-]+\.(?:js|mjs|cjs|css|json|png|svg|jpe?g|gif|webp|woff2?|ttf|map|html?|md|txt|wasm|ico)$/i;

function isUiCandidate(v) {
  if (v.length < 2 || v.length > 80) return false;
  const letters = (v.match(/[A-Za-z]/g) || []).length;
  if (letters < 2) return false;
  if (!/[A-Z]/.test(v)) return false; // 英文界面文案都是句首大写；这条能滤掉整串 tailwind 类名
  if (/[\u4e00-\u9fff\u3040-\u30ff]/.test(v)) return false;
  if (!/^[A-Za-z0-9"'(]/.test(v)) return false;
  if (/[{};<>\\|`^~]/.test(v)) return false;
  if (CODE_WORDS.test(v)) return false;
  if (/\w\(/.test(v)) return false; // 函数调用 / CSS 函数
  if (/^[a-z0-9._-]+$/.test(v)) return false; // 全小写 token / class / id
  if (/\s{2,}/.test(v)) return false;
  if (/[A-Za-z]{25,}/.test(v)) return false; // 超长无空格 token
  if (/\d\.\d\.\d/.test(v)) return false; // 版本号
  if (FILE_EXT.test(v)) return false;
  if (/^https?:\/\//i.test(v) || /^www\./i.test(v)) return false;
  if (v.includes('/') && !/\s/.test(v)) return false; // 路径 / URL 片段
  if (/^[0-9a-f]{12,}$/i.test(v)) return false; // 哈希
  if (/[A-Za-z0-9+/]{20,}={0,2}$/.test(v) && !/\s/.test(v)) return false; // base64
  if (!/\s/.test(v) && !/^[A-Z][a-z]/.test(v)) return false; // 单个小写开头的词
  return true;
}

// 出现位置前 60 个字符若是这些属性名，说明该串几乎肯定是界面文案
const UI_CONTEXT = /(?:children|placeholder|label|title|aria-label|aria-description|aria-valuetext|alt|tooltip|description|heading|subtitle|summary|hint|emptyState|emptyText|confirmText|cancelText|bodyText)\s*:\s*$/;
const IDENT_BEFORE = /([A-Za-z_$][\w$]*)\s*[:=]\s*$/;

function uiContextScore(src, offset) {
  const before = src.slice(Math.max(0, offset - 60), offset);
  const m = IDENT_BEFORE.exec(before);
  return m && UI_CONTEXT.test(m[1] + ':') ? 1 : 0;
}

/* ------------------------------------------------------------------ *
 * 3. 词典体检规则
 * ------------------------------------------------------------------ */

// 构建期已经统一过、不应再出现在译文里的术语
// 常见技术缩写：出现在中文译文里是正常的，不算「未本地化」
const ACRONYMS = [
  'API', 'CLI', 'SDK', 'URL', 'URI', 'HTTP', 'HTTPS', 'JSON', 'YAML', 'TOML', 'MCP', 'SSO', 'OAuth', 'OIDC',
  'SAML', 'GPU', 'CPU', 'RAM', 'VM', 'OS', 'UI', 'UX', 'DB', 'SSH', 'TLS', 'SSL', 'DNS', 'CDN', 'E2E', 'TTL',
  'JWT', 'BYOK', 'OTP', 'ASCII', 'UTC', 'PNG', 'WebP', 'GiB', 'MB', 'GB', 'KB', 'TB', 'ID', 'AI', 'PR', 'CI',
  'CD', 'HTML', 'CSS', 'TTS', 'STT', 'PDF', 'CSV', 'XML', 'SQL', 'ION', 'LLM', 'TUI', 'P95', 'P99', 'STDIO',
  'Enter', 'Ctrl', 'Alt', 'Shift', 'Cmd', 'Esc', 'Tab', 'Space', 'Backspace', 'Delete', 'Return', 'WebSocket',
  'Webhook', 'Markdown', 'Git', 'Shell', 'Props', 'props', 'URL', 'Home', 'Homebrew', 'npm', 'pnpm', 'npx'
];

const BANNED_TERMS = [
  '线程', '话题', '积分', '卡比', '卡皮', '船长', '工作空间', '存储库',
  '选项卡', '松弛', '克洛德', '双子座', '信用额度', '合并请求请求', '模态'
];

// 品牌 / 模型名 / 主题名：一律保持英文（构建期不翻译，且人工条目里按原样保留）
const BRANDS = [
  'Capy', 'Claude', 'GPT', 'Gemini', 'DeepSeek', 'GitHub', 'Vercel', 'Scrapybara', 'OpenAI', 'Anthropic',
  'Grok', 'SuperGrok', 'Qwen', 'Kimi', 'MiniMax', 'Codex', 'Copilot', 'Cursor', 'Slack', 'Linear', 'Notion',
  'Docker', 'Kubernetes', 'PostHog', 'Fireworks', 'DeepInfra', 'Cloudflare', 'Azure', 'AWS', 'Google', 'Microsoft',
  'Amazon', 'Xiaomi', 'Bing', 'Okta', 'Auth0', 'OneLogin', 'JumpCloud', 'Keycloak', 'Tailscale', 'Tailnet',
  'Ollama', 'OpenRouter', 'OpenCode', 'Neon', 'Supabase', 'Stripe', 'Zoom', 'Particle', 'Revyl', 'Baseten',
  'Hunyuan', 'LongCat', 'Hyper', 'Ultra', 'Pro', 'Flash', 'Opus', 'Sonnet', 'Haiku', 'Fable', 'Swarm', 'MCP',
  'VS Code', 'Modal', 'Drive', 'Capy Drive', 'NVIDIA', 'Apple', 'Windows', 'macOS', 'Linux', 'Android', 'iOS'
];

function reviewDictionary(dict) {
  const termHits = [];
  const untranslated = [];
  const mixed = [];
  const noise = [];

  const brandLower = BRANDS.map((b) => b.toLowerCase());

  for (const [k, v] of Object.entries(dict)) {
    if (typeof v !== 'string' || !v) continue;
    for (const term of BANNED_TERMS) {
      if (v.includes(term)) termHits.push({ key: k, value: v, term });
    }
    const identity = v.trim() === k.trim();
    if (identity) {
      if (!brandLower.some((b) => k.toLowerCase() === b || k.toLowerCase().startsWith(b + ' '))) {
        untranslated.push({ key: k, value: v });
      }
      continue;
    }
    const latin = (v.match(/[A-Za-z][A-Za-z0-9.]{2,}/g) || []);
    const acronymLower = ACRONYMS.map((a) => a.toLowerCase());
    const stray = latin.filter((w) => {
      const lw = w.toLowerCase();
      if (brandLower.some((b) => b.includes(lw))) return false;
      if (acronymLower.includes(lw)) return false;
      return true;
    });
    if (stray.length) mixed.push({ key: k, value: v, latin: stray.slice(0, 4) });
    if (isNoiseKey(k)) noise.push({ key: k, value: v });
  }
  return { termHits, untranslated, mixed, noise };
}

function isNoiseKey(k) {
  if (k.length < 2) return true;
  if (/^[A-Z]{2,}-\d+$/.test(k)) return true; // issue key，如 FAN-12
  if (/@/.test(k) && /\.[a-z]{2,}$/i.test(k)) return true; // 邮箱
  if (/\*\*/.test(k) || (/,\*?\*?\//.test(k) && !/\s/.test(k))) return true; // glob / 文件列表
  if (/^\S+\.(?:yaml|yml|json|toml|lock|md|js|ts|css|html)$/i.test(k)) return true; // 文件名
  if (/^\s|\s$/.test(k)) return true; // 首尾空格（运行时也会 trim，永远匹配不到）
  if (/^[^A-Za-z0-9\u4e00-\u9fff]+$/.test(k)) return true; // 纯标点
  if (!/[A-Za-z\u4e00-\u9fff]/.test(k)) return true;
  return false;
}

// 候选分桶：判读「这条到底要不要翻译」
const COMMON_WORD = /\b(?:Server|Cloud|App|Application|Model|Team|Tool|Token|Key|User|Plan|Page|View|Mode|Space|Deck|Docs?|Settings?|Account|Billing|Pricing|Device|Machine|Agent|Thread|Issue|Project|Drive|Memory|Skill|Plugin|Vision|Image|Video|Audio|File|Data|Store|Pool|Dock|Run|Code|Chat|Search|Login|Dashboard|Status|Error|Warning|Setup|Start|Stop|Select|Enable|Disable|Add|Remove|Update|Delete|Create|Open|Close|Save|Copy|Share|Sync|Test|Build|Deploy|Install|Connect|Link|Home|Back|Next|Done|Edit)\b/i;

function classifyCandidate(key, brands) {
  if (/^\s|\s$/.test(key)) return 'fragment';
  if (/(?:\u2026|\.\.\.)$/.test(key) && key.length < 12) return 'fragment';
  const tokens = key.replace(/[()[\]{}"']/g, ' ').split(/\s+/).filter(Boolean);
  const brandSet = new Set(brands.map((b) => b.toLowerCase()));
  const allBrandish = tokens.length > 0 && tokens.every((t) => {
    const clean = t.replace(/[.,:;!?…]+$/, '');
    if (!clean) return true;
    if (brandSet.has(clean.toLowerCase())) return true;
    if (/^[A-Z0-9]{2,}[0-9.]*$/.test(clean)) return true; // 缩写 / 模型编号
    if (/^[a-z0-9-]+$/.test(clean) && /[-./]/.test(clean)) return true; // 标识符
    return false;
  });
  if (allBrandish && !COMMON_WORD.test(key)) return 'keepEnglish';
  if (/\d/.test(key) || /[$%]|#\d/.test(key)) return 'dynamic';
  return 'prose';
}

/* ------------------------------------------------------------------ *
 * 4. 扫描
 * ------------------------------------------------------------------ */

function walk(dir, out) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (e) {
    return out;
  }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(?:js|mjs|cjs|html)$/i.test(e.name)) out.push(p);
  }
  return out;
}

function defaultCapyDir() {
  const base = process.env.LOCALAPPDATA || path.join(process.env.HOME || process.env.USERPROFILE || '', 'AppData', 'Local');
  return path.join(base, 'Programs', 'Capy', 'resources');
}

function parseArgs(argv) {
  const opts = {
    dir: null,
    out: null,
    top: 50,
    maxBytes: 8 * 1024 * 1024,
    excludes: [],
    includeAsar: false,
    json: false
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dir') opts.dir = argv[++i];
    else if (a === '--out') opts.out = argv[++i];
    else if (a === '--top') opts.top = Number(argv[++i]) || opts.top;
    else if (a === '--max-bytes') opts.maxBytes = Number(argv[++i]) || opts.maxBytes;
    else if (a === '--exclude') opts.excludes.push(argv[++i]);
    else if (a === '--include-asar') opts.includeAsar = true;
    else if (a === '--json') opts.json = true;
    else if (a === '--help' || a === '-h') {
      console.log(fs.readFileSync(__filename, 'utf8').split('*/')[0]);
      process.exit(0);
    }
  }
  return opts;
}

function loadDict() {
  if (!fs.existsSync(DICT_FILE)) return { dict: {}, rules: [], meta: null };
  const built = JSON.parse(fs.readFileSync(DICT_FILE, 'utf8'));
  const rules = (built.rules || []).map(([pattern, flags, replacement]) => {
    try {
      return { re: new RegExp(pattern, flags || ''), replacement };
    } catch (e) {
      return null;
    }
  }).filter(Boolean);
  return { dict: built.dict || {}, rules, meta: built.meta || null };
}

function run(opts) {
  const resourcesDir = path.resolve(opts.dir || defaultCapyDir());
  if (!fs.existsSync(resourcesDir)) {
    throw new Error(`找不到 Capy 安装目录：${resourcesDir}（用 --dir 指定 resources 目录）`);
  }

  const { dict, rules, meta } = loadDict();
  const excludes = DEFAULT_EXCLUDES.concat(opts.excludes);

  let files = walk(resourcesDir, []).filter((f) => {
    if (excludes.some((x) => f.includes(x))) return false;
    try {
      return fs.statSync(f).size <= opts.maxBytes;
    } catch (e) {
      return false;
    }
  });
  files.sort();

  const candidates = new Map(); // key -> { count, ctx, files:Set }
  let literalCount = 0;
  let totalBytes = 0;
  const fileStats = [];

  for (const file of files) {
    let src;
    try {
      src = fs.readFileSync(file, 'utf8');
    } catch (e) {
      continue;
    }
    totalBytes += src.length;
    const lits = extractLiterals(src);
    literalCount += lits.length;
    let localCandidates = 0;
    for (const { value, offset } of lits) {
      if (!isUiCandidate(value)) continue;
      localCandidates++;
      const rec = candidates.get(value) || { count: 0, ctx: 0, files: new Set() };
      rec.count++;
      rec.ctx += uiContextScore(src, offset);
      rec.files.add(path.relative(resourcesDir, file));
      candidates.set(value, rec);
    }
    fileStats.push({ file: path.relative(resourcesDir, file), bytes: src.length, candidates: localCandidates });
  }

  let asarNote = null;
  if (opts.includeAsar) {
    const asar = path.join(resourcesDir, 'app.asar');
    if (fs.existsSync(asar)) {
      // asar 是不压缩的归档，直接按 latin1 读出来抽串即可（只读）
      const src = fs.readFileSync(asar).toString('latin1');
      totalBytes += src.length;
      const lits = extractLiterals(src);
      literalCount += lits.length;
      for (const { value, offset } of lits) {
        if (!isUiCandidate(value)) continue;
        const rec = candidates.get(value) || { count: 0, ctx: 0, files: new Set() };
        rec.count++;
        rec.ctx += uiContextScore(src, offset);
        rec.files.add('app.asar');
        candidates.set(value, rec);
      }
      asarNote = `app.asar 已计入（${(src.length / 1e6).toFixed(1)}MB，主进程文案，DOM 运行时通常翻不到）`;
    }
  }

  const rows = [];
  for (const [key, rec] of candidates) {
    const exact = dict[key] !== undefined;
    let byRule = false;
    if (!exact) {
      for (const r of rules) {
        r.re.lastIndex = 0;
        if (r.re.test(key)) {
          byRule = true;
          break;
        }
      }
    }
    rows.push({ key, count: rec.count, ctx: rec.ctx, files: rec.files.size, covered: exact ? 'dict' : byRule ? 'rule' : 'none' });
  }

  const coveredDict = rows.filter((r) => r.covered === 'dict');
  const coveredRule = rows.filter((r) => r.covered === 'rule');
  const uncovered = rows.filter((r) => r.covered === 'none');

  const occTotal = rows.reduce((s, r) => s + r.count, 0);
  const occCovered = coveredDict.reduce((s, r) => s + r.count, 0) + coveredRule.reduce((s, r) => s + r.count, 0);

  for (const r of uncovered) r.bucket = classifyCandidate(r.key, BRANDS);
  const buckets = { prose: 0, dynamic: 0, keepEnglish: 0, fragment: 0 };
  for (const r of uncovered) buckets[r.bucket]++;

  uncovered.sort((a, b) => b.ctx - a.ctx || b.count - a.count || a.key.localeCompare(b.key));
  const actionable = uncovered.filter((r) => r.bucket === 'prose' || r.bucket === 'dynamic');
  actionable.sort((a, b) => b.ctx - a.ctx || b.count - a.count || a.key.localeCompare(b.key));

  const review = reviewDictionary(dict);
  const dictKeys = Object.keys(dict);
  const seenKeys = new Set(rows.map((r) => r.key));
  const neverSeen = dictKeys.filter((k) => !seenKeys.has(k));

  const result = {
    generatedAt: new Date().toISOString(),
    resourcesDir,
    dictFile: DICT_FILE,
    dictMeta: meta,
    asarNote,
    scan: {
      files: files.length,
      megabytes: +(totalBytes / 1e6).toFixed(1),
      literals: literalCount,
      candidates: rows.length,
      coveredByDict: coveredDict.length,
      coveredByRule: coveredRule.length,
      uncovered: uncovered.length,
      coverageByDistinct: rows.length ? +((100 * (coveredDict.length + coveredRule.length)) / rows.length).toFixed(2) : 0,
      coverageByOccurrence: occTotal ? +((100 * occCovered) / occTotal).toFixed(2) : 0,
      buckets
    },
    buckets,
    topUncovered: actionable.slice(0, opts.top),
    topProse: actionable.filter((r) => r.bucket === 'prose').slice(0, opts.top),
    topDynamic: actionable.filter((r) => r.bucket === 'dynamic').slice(0, opts.top),
    uncoveredCount: uncovered.length,
    uncoveredAll: actionable,
    dictionaryReview: {
      entries: dictKeys.length,
      bannedTerms: review.termHits,
      untranslated: review.untranslated,
      mixedLatin: review.mixed,
      noiseKeys: review.noise,
      neverSeenInUiCount: neverSeen.length,
      neverSeenInUi: neverSeen.slice(0, 200)
    },
    files: fileStats.filter((f) => f.candidates > 0).sort((a, b) => b.candidates - a.candidates).slice(0, 20)
  };
  return result;
}

/* ------------------------------------------------------------------ *
 * 5. 输出
 * ------------------------------------------------------------------ */

function renderMarkdown(r, top) {
  const s = r.scan;
  const lines = [];
  lines.push('# 词典覆盖率审计报告');
  lines.push('');
  lines.push(`- 生成时间：${r.generatedAt}`);
  lines.push(`- 扫描目录：\`${r.resourcesDir}\``);
  lines.push(`- 词典：\`${path.relative(ROOT, r.dictFile)}\`（${r.dictMeta ? r.dictMeta.entries + ' 条 / ' + r.dictMeta.rules + ' 规则' : '未构建'}）`);
  if (r.asarNote) lines.push(`- 备注：${r.asarNote}`);
  lines.push('');
  lines.push('## 一、扫描与覆盖率');
  lines.push('');
  lines.push('| 指标 | 数值 |');
  lines.push('| --- | --- |');
  lines.push(`| 扫描文件 | ${s.files} 个（${s.megabytes}MB） |`);
  lines.push(`| 字符串字面量 | ${s.literals} |`);
  lines.push(`| UI 形态候选（去重） | ${s.candidates} |`);
  lines.push(`| 词典精确命中 | ${s.coveredByDict}（${s.coverageByDistinct}% 去重口径） |`);
  lines.push(`| 规则命中 | ${s.coveredByRule} |`);
  lines.push(`| **未覆盖** | **${s.uncovered}**（按出现次数计覆盖率 ${s.coverageByOccurrence}%） |`);
  lines.push('');
  if (s.buckets) {
    lines.push(`未覆盖候选分桶：可直接入典的散文/标签 ${s.buckets.prose}，需要规则覆盖的动态文案 ${s.buckets.dynamic}，品牌/型号（应保持英文）${s.buckets.keepEnglish}，拼接碎片 ${s.buckets.fragment}。下表只列前两类。`);
    lines.push('');
  }
  lines.push(`## 二、未覆盖候选 Top ${top}`);
  lines.push('');
  lines.push('| # | 频次 | UI 上下文 | 文件数 | 候选文案 |');
  lines.push('| --- | --- | --- | --- | --- |');
  r.topUncovered.slice(0, top).forEach((c, i) => {
    lines.push(`| ${i + 1} | ${c.count} | ${c.ctx} | ${c.files} | ${c.key.replace(/\|/g, '\\|')} |`);
  });
  lines.push('');
  lines.push('## 三、词典体检');
  lines.push('');
  lines.push(`- 条目总数：${r.dictionaryReview.entries}`);
  lines.push(`- 术语残留：${r.dictionaryReview.bannedTerms.length}`);
  lines.push(`- 未翻译（原样英文）条目：${r.dictionaryReview.untranslated.length}`);
  lines.push(`- 译文混入非品牌英文：${r.dictionaryReview.mixedLatin.length}`);
  lines.push(`- 疑似噪声键：${r.dictionaryReview.noiseKeys.length}`);
  lines.push(`- 扫描范围内从未出现的键：${r.dictionaryReview.neverSeenInUiCount}`);
  lines.push('');
  const section = (title, items, fmt) => {
    if (!items.length) return;
    lines.push(`### ${title}`);
    lines.push('');
    for (const it of items.slice(0, top)) lines.push(`- ${fmt(it)}`);
    lines.push('');
  };
  section('术语残留', r.dictionaryReview.bannedTerms, (x) => `\`${x.key}\` → ${x.value}（含「${x.term}」）`);
  section('未翻译条目', r.dictionaryReview.untranslated, (x) => `\`${x.key}\``);
  section('译文混入非品牌英文', r.dictionaryReview.mixedLatin, (x) => `\`${x.key}\` → ${x.value}（${x.latin.join(', ')}）`);
  section('疑似噪声键', r.dictionaryReview.noiseKeys, (x) => `\`${x.key}\` → ${x.value}`);
  return lines.join('\n') + '\n';
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const result = run(opts);
  if (opts.json) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  if (opts.out) {
    fs.mkdirSync(opts.out, { recursive: true });
    fs.writeFileSync(path.join(opts.out, 'dict-audit.md'), renderMarkdown(result, opts.top));
    fs.writeFileSync(path.join(opts.out, 'dict-audit-candidates.json'), JSON.stringify({
      generatedAt: result.generatedAt,
      scan: result.scan,
      topUncovered: result.uncoveredAll,
      dictionaryReview: result.dictionaryReview
    }, null, 2));
    console.log('明细已写入', opts.out);
  }
  const s = result.scan;
  console.log(`扫描：${s.files} 个文件 / ${s.megabytes}MB / ${s.literals} 个字面量`);
  console.log(`候选：${s.candidates} 个（词典命中 ${s.coveredByDict}，规则命中 ${s.coveredByRule}，未覆盖 ${s.uncovered}）`);
  console.log(`覆盖率：去重 ${s.coverageByDistinct}% / 按出现次数 ${s.coverageByOccurrence}%`);
  console.log(`词典体检：术语残留 ${result.dictionaryReview.bannedTerms.length}，未翻译 ${result.dictionaryReview.untranslated.length}，混入英文 ${result.dictionaryReview.mixedLatin.length}，噪声键 ${result.dictionaryReview.noiseKeys.length}`);
  console.log(`\n未覆盖候选 Top ${opts.top}：`);
  for (const c of result.topUncovered.slice(0, opts.top)) {
    console.log(`${String(c.count).padStart(4)}  ctx=${String(c.ctx).padStart(3)}  ${c.key}`);
  }
}

if (require.main === module) {
  try {
    main();
  } catch (e) {
    console.error('审计失败：' + e.message);
    process.exit(1);
  }
}

module.exports = { extractLiterals, isUiCandidate, reviewDictionary, isNoiseKey };
