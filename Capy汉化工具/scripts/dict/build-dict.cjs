// Build src/dict/zh-CN.json from manual dictionaries + normalized machine translation cache.
// Usage: node build-dict.cjs
const fs = require('fs');
const path = require('path');
const dictDir = __dirname;
const outFile = path.join(dictDir, '..', '..', 'src', 'dict', 'zh-CN.json');

function readJson(f) { return JSON.parse(fs.readFileSync(path.join(dictDir, f), 'utf8')); }
const manual = Object.assign({}, readJson('manual-core.json'), readJson('manual-extra.json'), readJson('manual-fixes.json'));
const rules = readJson('rules.json');
const mt = fs.existsSync(path.join(dictDir, 'mt-cache.json')) ? readJson('mt-cache.json') : {};

// Terminology normalization applied to machine translations only (manual entries are authoritative).
const REPLACE = [
  ['卡皮·麦克斯', 'Capy Max'], ['卡比', 'Capy'], ['卡皮', 'Capy'],
  ['船长', '队长'], ['船员', '队员'],
  ['新话题', '新建会话'], ['线程', '会话'], ['话题', '会话'],
  ['积分', '点数'],
  ['信用额度', '额度'], ['信用限额', '额度上限'], ['信用优惠', '点数优惠'], ['信用来源', '点数来源'], ['信用', '点数'],
  ['编码代理', '编程智能体'], ['代理和机器人', '智能体与机器人'], ['代理时间', '智能体时长'],
  ['的代理', '的智能体'], ['代理可以', '智能体可以'], ['代理所需', '智能体所需'], ['向代理', '向智能体'],
  ['授予代理', '授予智能体'], ['让代理', '让智能体'], ['代理会', '智能体会'], ['代理将', '智能体将'],
  ['代理时', '智能体时'], ['代理的', '智能体的'], ['代理在', '智能体在'], ['代理已', '智能体已'],
  ['代理使用', '智能体使用'], ['此代理', '此智能体'], ['该代理', '该智能体'], ['代理程序', '智能体程序'],
  ['VS代码', 'VS Code'], ['Claude 代码', 'Claude Code'], ['谷歌', 'Google'],
  ['存储库', '仓库'], ['帐户', '账户'], ['帐号', '账号'],
  ['模态工作区', 'Modal 工作区'], ['合并请求请求', '合并请求'], ['选项卡', '标签页'], ['拉取请求卡', 'PR 卡片'],
  ['工作空间', '工作区'], ['修改器点击', '按住修饰键单击'], ['聊天和问题中', '聊天和议题中'],
  ['线索', '会话'], ['闪存', 'Flash'], ['闪光灯', 'Flash'],
  // model & brand names mistranslated by MT
  ['克劳德', 'Claude'], ['格罗克', 'Grok'], ['格洛克', 'Grok'], ['超级格罗克', 'SuperGrok'], ['深度搜索', 'DeepSeek'],
  ['双子座', 'Gemini'], ['法典', 'Codex'], ['基米', 'Kimi'], ['开放人工智能', 'OpenAI'], ['人择', 'Anthropic'],
  ['天蓝色', 'Azure'], ['松弛', 'Slack'], ['线性', 'Linear'], ['云耀', 'Cloudflare'], ['韦尔塞尔', 'Vercel'],
  ['邮差猪', 'PostHog'], ['码头工人', 'Docker'], ['飞涨', 'Zoom'], ['烟花', 'Fireworks'], ['深基础设施', 'DeepInfra'],
  ['迷你最大', 'MiniMax'], ['最小最大', 'MiniMax'],
  // remaining model family literals
  ['作品 5.5', 'Opus 5.5'], ['作品 5', 'Opus 5'], ['十四行诗 5.5', 'Sonnet 5.5'], ['俳句 5.5', 'Haiku 5.5'], ['寓言 5.2', 'Fable 5.2'], ['寓言 5.1', 'Fable 5.1'], ['寓言 5', 'Fable 5']
];

function normalize(s) {
  let out = s;
  for (const [from, to] of REPLACE) out = out.split(from).join(to);
  return out.replace(/\s{2,}/g, ' ').trim();
}

// Model identifiers such as "Claude Opus 5.5" or "DeepSeek V4.1 Flash 1214" must stay in English.
function looksLikeModelName(k) {
  if (k.length > 64 || !/\d/.test(k)) return false;
  return /\b(Claude|GPT|Grok|Gemini|Qwen|MiMo|DeepSeek|Hy\d|MiniMax|Kimi|GLM|Llama|Mistral|Codex|Opus|Sonnet|Haiku|Flash|Pro|Mini|Nano|Cyber|Luna|Terra|Sol|Astra|Fable)\b/i.test(k);
}

function isJunkAutoEntry(k, v) {
  if (k.length > 150) return true;
  if (/^[^A-Za-z0-9\u4e00-\u9fff]/.test(k)) return true;
  if (/[{}<>=;\\`]|=>|\bthis\.|\bconsole\.|\bdocument\.|\bwindow\.|\bfunction\b|\bprototype\b|_emit|Error\(|&&|\|\||!==|===/.test(k)) return true;
  if (/错误\(|\b[a-z]\)[,;.]/.test(v)) return true;
  if (/^[,.;:)\]}]/.test(k)) return true;
  return false;
}

const auto = {};
let dropped = 0, normalized = 0, modelsKept = 0, junk = 0;
for (const [k, v] of Object.entries(mt)) {
  if (!v || typeof v !== 'string') { dropped++; continue; }
  if (looksLikeModelName(k)) { modelsKept++; continue; }
  if (isJunkAutoEntry(k, v)) { junk++; continue; }
  const nv = normalize(v);
  if (!nv || nv === k || !/[\u4e00-\u9fff]/.test(nv)) { dropped++; continue; }
  auto[k] = nv;
  if (nv !== v) normalized++;
}

// Merge order: auto (lowest) < manual-core < manual-extra < manual-fixes
const dict = Object.assign({}, auto);
for (const [k, v] of Object.entries(manual)) {
  if (typeof v !== 'string' || !v.trim()) continue;
  dict[k] = v; // identity entries (brand names) are kept so they are not reported as misses
}

const sorted = {};
for (const k of Object.keys(dict).sort((a, b) => a.localeCompare(b))) sorted[k] = dict[k];

const meta = {
  name: 'Capy 简体中文词典',
  version: '1.0.0',
  generatedAt: new Date().toISOString(),
  entries: Object.keys(sorted).length,
  rules: rules.length,
  manualEntries: Object.keys(manual).length,
  machineEntries: Object.keys(auto).filter(k => manual[k] === undefined).length,
  manualKeys: Object.keys(manual).filter(k => sorted[k] === manual[k])
};
fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, JSON.stringify({ meta, rules, dict: sorted }, null, 0));
console.log('built', outFile);
console.log('entries:', meta.entries, '| manual:', meta.manualEntries, '| machine:', meta.machineEntries, '| rules:', rules.length, '| dropped MT:', dropped, '| normalized:', normalized, '| model names kept:', modelsKept, '| junk skipped:', junk);
