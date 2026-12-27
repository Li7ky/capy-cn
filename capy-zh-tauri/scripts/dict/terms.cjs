// 术语表（唯一事实来源）
// ----------------------
// build-dict.cjs 用它归一机翻译文，normalize-terms.cjs 用它改人工词条，
// audit.cjs / check-terms 用它体检。改术语只改这里，别在别处再抄一份。
//
// 规则：
//   1. 品牌与模型名一律保持英文（BRANDS），任何人误译成中文都算错。
//   2. 产品概念只有一个中文说法（TERMS 右列），左列是禁止/待替换写法。
//   3. 机翻常见的技术词汇劣化也在这里收口（存储库→仓库 之类）。
'use strict';

// 品牌 / 模型 / 平台名：必须原文出现，不得音译或意译
const BRANDS = [
  'Capy', 'Claude', 'GPT', 'Gemini', 'DeepSeek', 'GitHub', 'Vercel', 'Scrapybara', 'OpenAI', 'Anthropic',
  'Grok', 'SuperGrok', 'Qwen', 'Kimi', 'MiniMax', 'Codex', 'Copilot', 'Cursor', 'Slack', 'Linear', 'Notion',
  'Docker', 'Kubernetes', 'PostHog', 'Fireworks', 'DeepInfra', 'Cloudflare', 'Azure', 'AWS', 'Google', 'Microsoft',
  'Amazon', 'Xiaomi', 'Bing', 'Okta', 'Auth0', 'OneLogin', 'JumpCloud', 'Keycloak', 'Tailscale', 'Tailnet',
  'Ollama', 'OpenRouter', 'OpenCode', 'Neon', 'Supabase', 'Stripe', 'Zoom', 'Particle', 'Revyl', 'Baseten',
  'Hunyuan', 'LongCat', 'VS Code', 'Modal', 'NVIDIA', 'Apple', 'Windows', 'macOS', 'Linux', 'Android', 'iOS',
  'Node.js', 'Next.js', 'Vue.js', 'Nuxt.js', 'Tembo', 'Postgres', 'Redis', 'Prisma', 'Drizzle', 'Vite',
  'Turborepo', 'FUSE', 'Vault', 'Fly', 'Railway', 'Grafana', 'Sentry', 'Datadog', 'Resend', 'Twilio', 'Stripe',
  'DeepWiki'
];

// 概念术语：唯一正确说法
const TERMS = [
  { word: 'AI 智能体', want: '智能体', note: 'agent' },
  { word: '子智能体', want: '子智能体', note: 'subagent' },
  { word: '会话', want: '会话', note: 'thread / conversation' },
  { word: '点数', want: '点数', note: 'credits' },
  { word: '队长', want: '队长', note: 'Captain' },
  { word: '队员', want: '队员', note: 'crew member' },
  { word: '工作区', want: '工作区', note: 'workspace' },
  { word: '仓库', want: '仓库', note: 'repository' },
  { word: '标签页', want: '标签页', note: 'tab' },
  { word: '议题', want: '议题', note: 'issue' },
  { word: '拉取请求', want: '拉取请求', note: 'pull request' },
  { word: '合并请求', want: '拉取请求', note: 'GitLab 说法，Capy 用 pull request' },
  { word: '团队', want: '团队', note: 'team' }
];

// 机翻里会被替换掉的错误写法 -> 正确写法（按顺序执行，长词在前）
// 只作用于译文，不动英文键。
const REPLACE = [
  // 品牌误译
  ['卡皮·麦克斯', 'Capy Max'], ['卡比', 'Capy'], ['卡皮', 'Capy'], ['凯比', 'Capy'],
  ['克劳德', 'Claude'], ['克洛德', 'Claude'], ['格罗克', 'Grok'], ['格洛克', 'Grok'],
  ['超级格罗克', 'SuperGrok'], ['深度搜索', 'DeepSeek'], ['双子座', 'Gemini'], ['法典', 'Codex'],
  ['基米', 'Kimi'], ['开放人工智能', 'OpenAI'], ['人择', 'Anthropic'], ['人为智能', 'Anthropic'],
  ['天蓝色', 'Azure'], ['松弛', 'Slack'], ['线性', 'Linear'], ['云耀', 'Cloudflare'],
  ['韦尔塞尔', 'Vercel'], ['维塞尔', 'Vercel'], ['邮差猪', 'PostHog'], ['码头工人', 'Docker'],
  ['飞涨', 'Zoom'], ['烟花', 'Fireworks'], ['深基础设施', 'DeepInfra'], ['迷你最大', 'MiniMax'],
  ['最小最大', 'MiniMax'], ['超级格洛克', 'SuperGrok'], ['双子星', 'Gemini'],
  ['超级Grok', 'SuperGrok'], ['人为 API', 'Anthropic API'], ['人为API', 'Anthropic API'],
  ['条纹', 'Stripe'], ['条带', 'Stripe'], ['模态', 'Modal'], ['奎文', 'Qwen'], ['凯比', 'Capy'],
  // 概念术语
  ['船长', '队长'], ['舰长', '队长'], ['船员', '队员'],
  ['新话题', '新建会话'], ['线程', '会话'], ['话题', '会话'],
  ['积分', '点数'],
  ['信用额度', '额度'], ['信用限额', '额度上限'], ['信用优惠', '点数优惠'], ['信用来源', '点数来源'], ['信用', '点数'],
  ['工作空间', '工作区'], ['存储库', '仓库'], ['选项卡', '标签页'], ['帐户', '账户'], ['帐号', '账号'],
  ['合并请求请求', '拉取请求'], ['拉取请求卡', 'PR 卡片'],
  ['子代理', '子智能体'], ['代理人', '智能体'], ['代理程序', '智能体程序'],
  ['模态工作区', 'Modal 工作区'], ['修改器点击', '按住修饰键单击'], ['聊天和问题中', '聊天和议题中'],
  ['编码代理', '编程智能体'],
  ['VS代码', 'VS Code'], ['Claude 代码', 'Claude Code'], ['谷歌', 'Google'],
  ['计算机', '电脑'], ['闪存', 'Flash'], ['闪光灯', 'Flash'],
  // 机型 / 系列
  ['作品 5.5', 'Opus 5.5'], ['作品 5', 'Opus 5'], ['十四行诗 5.5', 'Sonnet 5.5'],
  ['俳句 5.5', 'Haiku 5.5'], ['寓言 5.2', 'Fable 5.2'], ['寓言 5.1', 'Fable 5.1'], ['寓言 5', 'Fable 5']
];

// 代理(agent) 会与「代理服务器」(proxy) 撞车：这些短语先保护起来，替换后再还原。
const PROXY_PHRASES = [
  '代理服务器', '反向代理', '正向代理', '网络代理', 'HTTP 代理', 'HTTPS 代理', 'HTTP代理', 'HTTPS代理',
  '代理地址', '代理端口', '系统代理', '代理链', '代理配置', '信任代理', '代理认证', '代理自动'
];
const MASK = '\u0000P';

function maskProxy(s) {
  let out = s;
  for (let i = 0; i < PROXY_PHRASES.length; i++) out = out.split(PROXY_PHRASES[i]).join(MASK + i + MASK);
  return out;
}

function unmaskProxy(s) {
  return s.replace(new RegExp(MASK + '(\\d+)' + MASK, 'g'), (_, i) => PROXY_PHRASES[Number(i)]);
}

function normalize(text) {
  if (typeof text !== 'string' || !text) return text;
  let out = maskProxy(text);
  for (const [from, to] of REPLACE) out = out.split(from).join(to);
  out = unmaskProxy(out);
  out = out.split('代理').join('智能体');
  return out.replace(/\s{2,}/g, ' ').trim();
}

// 体检用：译文里出现即算术语错误的写法（右列是期望说法）
const BANNED = [
  { word: '线程', want: '会话' },
  { word: '话题', want: '会话' },
  { word: '积分', want: '点数' },
  { word: '信用额度', want: '额度' },
  { word: '卡比', want: 'Capy' },
  { word: '卡皮', want: 'Capy' },
  { word: '船长', want: '队长' },
  { word: '船员', want: '队员' },
  { word: '工作空间', want: '工作区' },
  { word: '存储库', want: '仓库' },
  { word: '选项卡', want: '标签页' },
  { word: '合并请求', want: '拉取请求' },
  { word: '代理人', want: '智能体' }
];

// 已经过时、容易被规则误伤的说法（用于回归测试时自查）
function normalizeKey(k) {
  return typeof k === 'string' ? k.replace(/\s+/g, ' ').trim() : k;
}

module.exports = { BRANDS, TERMS, REPLACE, PROXY_PHRASES, BANNED, normalize, normalizeKey };
