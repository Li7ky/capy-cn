'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const BASE_DICT_PATH = path.join(__dirname, '..', 'dict', 'zh-CN.json');

class DictionaryStore {
  constructor(overridesPath) {
    this.overridesPath = overridesPath;
    this.base = { meta: {}, rules: [], dict: {} };
    this.overrides = { entries: {} };
    this.load();
  }

  load() {
    try { this.base = JSON.parse(fs.readFileSync(BASE_DICT_PATH, 'utf8')); }
    catch (e) { this.base = { meta: { entries: 0, rules: 0 }, rules: [], dict: {} }; }
    try { this.overrides = JSON.parse(fs.readFileSync(this.overridesPath, 'utf8')) || { entries: {} }; }
    catch (e) { this.overrides = { entries: {} }; }
    if (!this.overrides.entries || typeof this.overrides.entries !== 'object') this.overrides.entries = {};
  }

  saveOverrides() {
    fs.mkdirSync(path.dirname(this.overridesPath), { recursive: true });
    fs.writeFileSync(this.overridesPath, JSON.stringify(this.overrides, null, 2), 'utf8');
  }

  manualKeys() { return new Set(this.base.meta.manualKeys || []); }

  effectiveDictionary() {
    const out = Object.assign({}, this.base.dict);
    for (const [k, v] of Object.entries(this.overrides.entries)) {
      if (typeof v !== 'string') continue;
      if (v === '') { delete out[k]; continue; }
      out[k] = v;
    }
    return out;
  }

  meta() {
    const base = this.base.meta || {};
    const customKeys = Object.keys(this.overrides.entries);
    return {
      name: base.name || 'Capy 简体中文词典',
      version: base.version || '1.0.0',
      generatedAt: base.generatedAt || null,
      entries: Object.keys(this.effectiveDictionary()).length,
      baseEntries: Object.keys(this.base.dict || {}).length,
      manualEntries: (base.manualKeys || []).length,
      customEntries: customKeys.length,
      rules: (this.base.rules || []).length
    };
  }

  hash() {
    const h = crypto.createHash('sha256');
    h.update(JSON.stringify([this.effectiveDictionary(), this.base.rules || []]));
    return h.digest('hex');
  }

  search({ query = '', filter = 'all', page = 1, pageSize = 60 } = {}) {
    const manual = this.manualKeys();
    const autoKeys = Object.keys(this.overrides.entries);
    const autoSet = new Set(autoKeys);
    const merged = this.effectiveDictionary();
    const q = String(query || '').trim().toLowerCase();
    let rows = [];
    for (const [en, zh] of Object.entries(merged)) {
      let source = manual.has(en) ? 'manual' : 'auto';
      if (autoSet.has(en)) source = 'custom';
      if (filter !== 'all' && source !== filter) continue;
      if (q && !en.toLowerCase().includes(q) && !String(zh).toLowerCase().includes(q)) continue;
      rows.push({ en, zh, source });
    }
    const sortKey = (s) => String(s).replace(/^[^A-Za-z0-9\u4e00-\u9fff]+/, '').toLowerCase();
    rows.sort((a, b) => sortKey(a.en).localeCompare(sortKey(b.en)) || a.en.localeCompare(b.en));
    const total = rows.length;
    const pages = Math.max(1, Math.ceil(total / pageSize));
    const p = Math.min(Math.max(1, page), pages);
    return { total, page: p, pages, pageSize, rows: rows.slice((p - 1) * pageSize, p * pageSize) };
  }

  setOverride(en, zh) {
    const key = String(en || '').trim();
    const val = String(zh || '').trim();
    if (!key) throw new Error('英文原文不能为空');
    if (!val) throw new Error('中文译文不能为空');
    if (key.length > 400 || val.length > 400) throw new Error('词条过长（最多 400 字符）');
    this.overrides.entries[key] = val;
    this.saveOverrides();
    return { en: key, zh: val };
  }

  removeOverride(en) {
    const key = String(en || '');
    if (Object.prototype.hasOwnProperty.call(this.overrides.entries, key)) {
      delete this.overrides.entries[key];
      this.saveOverrides();
    }
    return { removed: true };
  }

  getOverrides() { return Object.assign({}, this.overrides.entries); }
}

module.exports = { DictionaryStore };
