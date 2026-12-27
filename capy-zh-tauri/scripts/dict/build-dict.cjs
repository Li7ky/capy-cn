// 构建 src-tauri/dict/zh-CN.json：人工词典 + 术语归一后的机翻缓存。
//
//   node build-dict.cjs                  # 构建（可复现：同样的源一定产出同样的文件）
//   node build-dict.cjs --report out.json # 额外落一份噪声/归一明细，供审计与下一轮补词用
//
// 优先级：auto(机翻) < manual-core < manual-extra < manual-fixes < explore-zh。
// 人工词条永远原样保留（不套术语归一、不被噪声过滤删除），构建只负责质检机翻。
// explore-overrides.json 不进主词典，单独写入 explore 段：运行时在探索页优先查它，
// 用来解决 Box / Port / Previous / Next 这类与全局词义冲突的上下文词条。
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const terms = require('./terms.cjs');

const dictDir = __dirname;
const outFile = path.join(dictDir, '..', '..', 'src-tauri', 'dict', 'zh-CN.json');

function readJson(f) { return JSON.parse(fs.readFileSync(path.join(dictDir, f), 'utf8')); }
function sha256(s) { return crypto.createHash('sha256').update(s).digest('hex'); }

const sources = {
  'manual-core.json': readJson('manual-core.json'),
  'manual-extra.json': readJson('manual-extra.json'),
  'manual-fixes.json': readJson('manual-fixes.json'),
  'explore-zh.json': readJson('explore-zh.json'),
  'explore-overrides.json': readJson('explore-overrides.json'),
  'rules.json': readJson('rules.json')
};
const mt = fs.existsSync(path.join(dictDir, 'mt-cache.json')) ? readJson('mt-cache.json') : {};

const manual = Object.assign(
  {},
  sources['manual-core.json'],
  sources['manual-extra.json'],
  sources['manual-fixes.json'],
  sources['explore-zh.json']
);
const explore = sources['explore-overrides.json'];
const rules = sources['rules.json'];

// 白名单：命中噪声规则但确定要保留的键（技术名词、占位说明等）。
// 人工词条不需要列在这里——它们本来就不走过滤。
const WHITELIST = new Set([
  'Node.js', 'Next.js', 'Vue.js', 'Nuxt.js', 'OpenAI', 'DuckDuckGo', 'GitHub', 'GitLab', 'DeepSeek', 'Postgres', 'TypeScript', 'JavaScript', 'e.g.', 'i.e.', 'etc.', 'OK', 'v1.0.0',
  'Ctrl+C', 'Cmd+K', 'Esc', 'N/A', 'IPv4', 'IPv6', 'SHA-256', 'UTF-8'
]);

// 机翻把垃圾站/赌博站的推广串塞进译文里（已发现 1 例：亚搏体育app），一律丢弃。
const SPAM = /亚搏|体育app|体育App|赌博|博彩|威尼斯人|澳门赌|娱乐城|棋牌|电子游艺|彩票|菠菜|开奖|赌场|老虎机|时时彩|百家乐|注册即送|首充|返水|加微信|加V信/;

// 品牌/模型名保持英文：identity 条目要保留，运行时才不会把它们报成「缺失词条」
const BRAND_KEYS = new Set(terms.BRANDS.filter((b) => !b.includes(" ")).map((b) => b.toLowerCase()));

// 模型标识（Claude Opus 5.5 / DeepSeek V4.1 Flash 1214 …）必须保持英文
function looksLikeModelName(k) {
  if (k.length > 64 || !/\d/.test(k)) return false;
  return /\b(Claude|GPT|Grok|Gemini|Qwen|MiMo|DeepSeek|Hy\d|MiniMax|Kimi|GLM|Llama|Mistral|Codex|Opus|Sonnet|Haiku|Flash|Pro|Mini|Nano|Cyber|Luna|Terra|Sol|Astra|Fable)\b/i.test(k);
}

const TECH_DOTTED = /\b(?:Node|Next|Vue|Nuxt|Deno|Bun)\.js\b|\be\.g\.|\bi\.e\.|\betc\./;

// 噪声判定：返回原因字符串，命中即从机翻里丢弃。宁可漏判，不可误杀真实界面文案。
function junkReason(k, v) {
  if (WHITELIST.has(k)) return null;
  if (k.length > 200) return 'too-long';
  if (/^\s|\s$/.test(k)) return 'edge-space';
  if (/^[,;:)\]}]/.test(k)) return 'lead-punct';
  if (/[\u2028\u2029\r\n]|\\n|\\t/.test(k)) return 'escape';
  // 测试夹具与议题编号（FAN-12、SCO-6142）从来不是界面文案
  if (/^[A-Z]{2,}-\d+$/.test(k)) return 'issue-key';
  if (/\b(?:Expected:|toEqual|assert\.|moved it to|fixture)\b/.test(k)) return 'fixture';
  // 代码语法
  if (/=>|\+\+|&&|\|\||===|!==|\$\{|\bnew [A-Z]\w*\(|\.\.\./.test(k)) return 'code-syntax';
  if (/[{}]/.test(k)) return 'code-braces';
  if (/\b(?:undefined|NaN|TypeError|ReferenceError|SyntaxError|prototype|__proto__|hasOwnProperty)\b/.test(k)) return 'code-ident';
  if (/\b(?:console|window|document|Promise|Buffer|process|require|module|exports)\.\w/.test(k)) return 'code-ident';
  // 属性链 / 方法调用 / 标识符
  if (!TECH_DOTTED.test(k) && /\b[A-Za-z_$][\w$]*\.[A-Za-z_$][\w$]*/.test(k)) return 'dotted-ident';
  if (/\b[A-Za-z_$][\w$]*\([^)\s]*\)/.test(k)) return 'code-call';
  if (/^[A-Z0-9_]{8,}$/.test(k)) return 'screaming-snake';
  if (!/\s/.test(k) && /^[A-Z][a-z0-9]+(?:[A-Z][a-z0-9]*){2,}$/.test(k)) return 'camel-ident';
  if (!/\s/.test(k) && /_/.test(k) && /[a-z][A-Z]?/.test(k)) return 'snake-ident';
  // 路径 / 网址 / 邮箱 / 文件名 / SVG
  if (/https?:\/\/|^www\.|@[A-Za-z0-9-]+\.[a-z]{2,}\b|[A-Za-z]:\\|(?:^|\s)[~/]\S/.test(k)) return 'path-url';
  if (/^[\w.-]+\.(?:js|mjs|cjs|ts|tsx|jsx|json|ya?ml|toml|md|css|html?|txt|wasm|lock|env|svg|png)$/i.test(k)) return 'filename';
  if (/^M[\d.,\s-]+[A-Za-z]?[\d.,\s-]*/.test(k)) return 'svg-path';
  // 占位符必须原样出现在译文里，否则翻译时丢参数会直接显示错内容
  const ph = k.match(/%(\d+\$)?[sdif]|\{\d+\}/g);
  if (ph && ph.some((p) => !v.includes(p))) return 'lost-placeholder';
  // 垃圾推广串
  if (SPAM.test(v) || SPAM.test(k)) return 'spam';
  // 译文里残留代码
  if (/=>|\b[a-z][\w$]*\(\s*\)|\bundefined\b|\bNaN\b/.test(v)) return 'value-code';
  return null;
}

const reasons = {};
const droppedSamples = [];
function drop(reason, k, v) {
  reasons[reason] = (reasons[reason] || 0) + 1;
  if (droppedSamples.length < 400) droppedSamples.push({ key: k, value: v, reason });
}

const auto = {};
let normalized = 0, modelsKept = 0;
for (const [k, v] of Object.entries(mt)) {
  if (!v || typeof v !== 'string') { drop('empty-value', k, v); continue; }
  if (looksLikeModelName(k)) { modelsKept++; continue; }
  const reason = junkReason(k, v);
  if (reason) { drop(reason, k, v); continue; }
  const nv = terms.normalize(v);
  if (!nv || nv === k || !/[\u4e00-\u9fff]/.test(nv)) { drop('not-translated', k, v); continue; }
  auto[k] = nv;
  if (nv !== v) normalized++;
}

const dict = Object.assign({}, auto);
for (const [k, v] of Object.entries(manual)) {
  if (typeof v !== 'string' || !v.trim()) continue;
  dict[k] = v; // 品牌原名等 identity 条目也保留，避免被运行时当成缺失词条
}

const sorted = {};
for (const k of Object.keys(dict).sort((a, b) => a.localeCompare(b))) sorted[k] = dict[k];

// 源数据指纹：同样输入 → 同样的 digest，用来替代「生成时间」做溯源，保证构建可复现
const digest = sha256(JSON.stringify([sources, mt]));
const manualKeys = Object.keys(manual).filter((k) => sorted[k] === manual[k]);

const meta = {
  name: '译屿 · Capy 简体中文词典',
  version: '1.1.0',
  sourceDigest: digest,
  entries: Object.keys(sorted).length,
  rules: rules.length,
  manualEntries: Object.keys(manual).length,
  machineEntries: Object.keys(auto).filter((k) => manual[k] === undefined).length,
  exploreEntries: Object.keys(explore).length,
  manualKeys
};
fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, JSON.stringify({ meta, rules, explore, dict: sorted }, null, 0));

const dropped = Object.values(reasons).reduce((a, b) => a + b, 0);
console.log('built', path.relative(process.cwd(), outFile));
console.log(`entries: ${meta.entries} | manual: ${meta.manualEntries} | machine: ${meta.machineEntries} | rules: ${rules.length} | explore: ${meta.exploreEntries}`);
console.log(`mt: kept ${Object.keys(auto).length} / normalized ${normalized} / model-names ${modelsKept} / dropped ${dropped}`);
if (dropped) {
  const top = Object.entries(reasons).sort((a, b) => b[1] - a[1]).map(([r, n]) => `${r}=${n}`).join(' ');
  console.log('dropped by reason:', top);
}

const reportIdx = process.argv.indexOf('--report');
if (reportIdx !== -1) {
  const out = process.argv[reportIdx + 1];
  fs.writeFileSync(out, JSON.stringify({ digest, meta, reasons, dropped: droppedSamples }, null, 1));
  console.log('report written', out);
}
