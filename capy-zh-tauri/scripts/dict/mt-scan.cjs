// 快速扫描机翻词条里的典型 MT 毛边：叠字、叠标点、半角/全角混用、首尾空格。
const d = require('../../src-tauri/dict/zh-CN.json');
const manual = new Set(d.meta.manualKeys);
const issues = { dupChar: [], dupPunct: [], edgeSpace: [], halfWidthPunct: [] };
const dupRe = /([\u4e00-\u9fff])\1/;
const dupPunctRe = /([，。！？；：、])\1/;
for (const [k, v] of Object.entries(d.dict)) {
  if (manual.has(k)) continue;
  if (dupRe.test(v)) issues.dupChar.push([k, v]);
  if (dupPunctRe.test(v)) issues.dupPunct.push([k, v]);
  if (/^\s|\s$/.test(v)) issues.edgeSpace.push([k, v]);
  if (/[A-Za-z0-9\u4e00-\u9fff]\s*[,;:!?](?=\s|$)/.test(v) && /[,;:!?]/.test(v) && !/https?:|\d{1,3}\.\d{1,3}/.test(v)) issues.halfWidthPunct.push([k, v]);
}
for (const [name, list] of Object.entries(issues)) {
  console.log(`\n=== ${name}: ${list.length} ===`);
  list.slice(0, 20).forEach(([k, v]) => console.log(' ', JSON.stringify(k), '->', JSON.stringify(v)));
}
