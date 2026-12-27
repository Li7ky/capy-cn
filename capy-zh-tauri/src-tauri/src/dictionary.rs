use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::PathBuf;

const BASE_DICT_JSON: &str = include_str!("../dict/zh-CN.json");

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct DictMeta {
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub version: Option<String>,
    #[serde(rename = "generatedAt", default)]
    pub generated_at: Option<String>,
    #[serde(rename = "manualKeys", default)]
    pub manual_keys: Vec<String>,
}

#[derive(Debug, Clone, Default)]
pub struct BaseDict {
    pub meta: DictMeta,
    pub rules: Vec<Value>,
    pub dict: HashMap<String, String>,
    pub explore: HashMap<String, String>,
}

#[derive(Debug)]
pub struct DictionaryStore {
    pub overrides_path: PathBuf,
    pub base: BaseDict,
    pub overrides: HashMap<String, String>,
}

fn load_base() -> BaseDict {
    let parsed: Value = match serde_json::from_str(BASE_DICT_JSON) {
        Ok(v) => v,
        Err(_) => return BaseDict::default(),
    };
    let mut base = BaseDict::default();
    if let Some(meta) = parsed.get("meta") {
        base.meta = serde_json::from_value(meta.clone()).unwrap_or_default();
    }
    if let Some(rules) = parsed.get("rules").and_then(|r| r.as_array()) {
        base.rules = rules.clone();
    }
    if let Some(dict) = parsed.get("dict").and_then(|d| d.as_object()) {
        for (k, v) in dict {
            if let Some(s) = v.as_str() {
                base.dict.insert(k.clone(), s.to_string());
            }
        }
    }
    if let Some(explore) = parsed.get("explore").and_then(|d| d.as_object()) {
        for (k, v) in explore {
            if let Some(s) = v.as_str() {
                base.explore.insert(k.clone(), s.to_string());
            }
        }
    }
    base
}

/// 按 zh-CN.json 文件里的原始顺序读出 dict 对象（serde_json::Map 默认会按 key 排序）。
fn base_dict_ordered() -> Vec<(String, String)> {
    struct OrderedDict(Vec<(String, String)>);
    impl<'de> Deserialize<'de> for OrderedDict {
        fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
            struct V;
            impl<'de> serde::de::Visitor<'de> for V {
                type Value = OrderedDict;
                fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
                    f.write_str("dict object")
                }
                fn visit_map<A: serde::de::MapAccess<'de>>(self, mut m: A) -> Result<OrderedDict, A::Error> {
                    let mut out = Vec::new();
                    while let Some((k, v)) = m.next_entry::<String, String>()? {
                        out.push((k, v));
                    }
                    Ok(OrderedDict(out))
                }
            }
            d.deserialize_map(V)
        }
    }
    #[derive(Deserialize)]
    struct Root {
        dict: OrderedDict,
    }
    serde_json::from_str::<Root>(BASE_DICT_JSON)
        .map(|r| r.dict.0)
        .unwrap_or_default()
}

impl DictionaryStore {
    pub fn new(overrides_path: PathBuf) -> Self {
        let mut store = DictionaryStore {
            overrides_path,
            base: load_base(),
            overrides: HashMap::new(),
        };
        store.load_overrides();
        store
    }

    fn load_overrides(&mut self) {
        self.overrides.clear();
        if let Ok(text) = fs::read_to_string(&self.overrides_path) {
            if let Ok(v) = serde_json::from_str::<Value>(&text) {
                if let Some(entries) = v.get("entries").and_then(|e| e.as_object()) {
                    for (k, val) in entries {
                        if let Some(s) = val.as_str() {
                            self.overrides.insert(k.clone(), s.to_string());
                        }
                    }
                }
            }
        }
    }

    fn tmp_path(&self) -> PathBuf {
        let mut s = self.overrides_path.clone().into_os_string();
        s.push(".tmp");
        PathBuf::from(s)
    }

    fn save_overrides(&self) -> std::io::Result<()> {
        if let Some(dir) = self.overrides_path.parent() {
            fs::create_dir_all(dir)?;
        }
        let mut entries = Map::new();
        let mut keys: Vec<_> = self.overrides.keys().collect();
        keys.sort();
        for k in keys {
            entries.insert(k.clone(), Value::String(self.overrides[k].clone()));
        }
        let body = serde_json::to_string_pretty(&serde_json::json!({ "entries": Value::Object(entries) }))
            .unwrap_or_else(|_| "{\"entries\":{}}".to_string());
        let tmp = self.tmp_path();
        match fs::write(&tmp, body.as_bytes()).and_then(|_| fs::rename(&tmp, &self.overrides_path)) {
            Ok(()) => Ok(()),
            Err(e) => {
                let _ = fs::remove_file(&tmp);
                fs::write(&self.overrides_path, body).map_err(|_| e)
            }
        }
    }

    fn manual_keys(&self) -> HashSet<&str> {
        self.base.meta.manual_keys.iter().map(|s| s.as_str()).collect()
    }

    pub fn effective_dictionary(&self) -> HashMap<String, String> {
        let mut out = self.base.dict.clone();
        for (k, v) in &self.overrides {
            if v.is_empty() {
                out.remove(k);
            } else {
                out.insert(k.clone(), v.clone());
            }
        }
        out
    }

    /// 规范化序列化（键排序），hash 只在本工具内比较，保证稳定即可。
    fn canonical_dict_json(&self) -> String {
        canonical_map_json(&self.effective_dictionary())
    }

    pub fn meta(&self) -> Value {
        serde_json::json!({
            "name": self.base.meta.name.clone().unwrap_or_else(|| "Capy 简体中文词典".to_string()),
            "version": self.base.meta.version.clone().unwrap_or_else(|| "1.0.0".to_string()),
            "generatedAt": self.base.meta.generated_at,
            "entries": self.effective_dictionary().len(),
            "baseEntries": self.base.dict.len(),
            "manualEntries": self.base.meta.manual_keys.len(),
            "customEntries": self.overrides.len(),
            "rules": self.base.rules.len(),
            "exploreEntries": self.base.explore.len(),
        })
    }

    /// 旧 Electron 版 state.json 里的 dictHash 算法：sha256(JSON.stringify([effectiveDictionary(), rules]))。
    /// 仅用于升级迁移判断，避免 Tauri 版首次启动时把旧 state 误判成「词典已更新」。
    pub fn legacy_hash(&self) -> String {
        let mut out: Vec<(String, String)> = Vec::new();
        let mut seen: HashSet<String> = HashSet::new();
        for (k, v) in base_dict_ordered() {
            seen.insert(k.clone());
            match self.overrides.get(&k) {
                Some(ov) if ov.is_empty() => {}
                Some(ov) => out.push((k, ov.clone())),
                None => out.push((k, v)),
            }
        }
        let mut extra: Vec<&String> = self.overrides.keys().filter(|k| !seen.contains(*k)).collect();
        extra.sort();
        for k in extra {
            let v = &self.overrides[k];
            if !v.is_empty() {
                out.push((k.clone(), v.clone()));
            }
        }
        let mut s = String::from("[{");
        for (i, (k, v)) in out.iter().enumerate() {
            if i > 0 {
                s.push(',');
            }
            s.push_str(&serde_json::to_string(k).unwrap_or_default());
            s.push(':');
            s.push_str(&serde_json::to_string(v).unwrap_or_default());
        }
        s.push_str("},");
        s.push_str(&serde_json::to_string(&self.base.rules).unwrap_or_default());
        s.push(']');
        let mut h = Sha256::new();
        h.update(s.as_bytes());
        hex_lower(&h.finalize())
    }

    pub fn hash(&self) -> String {
        let mut h = Sha256::new();
        h.update(b"[");
        h.update(self.canonical_dict_json().as_bytes());
        h.update(b",");
        h.update(serde_json::to_string(&self.base.rules).unwrap_or_default().as_bytes());
        h.update(b",");
        h.update(canonical_map_json(&self.base.explore).as_bytes());
        h.update(b"]");
        hex_lower(&h.finalize())
    }

    pub fn search(&self, query: &str, filter: &str, page: i64, page_size: i64) -> Value {
        let manual = self.manual_keys();
        let merged = self.effective_dictionary();
        let q = query.trim().to_lowercase();
        let mut rows: Vec<(String, String, &'static str)> = Vec::new();
        for (en, zh) in &merged {
            let source: &'static str = if self.overrides.contains_key(en) {
                "custom"
            } else if manual.contains(en.as_str()) {
                "manual"
            } else {
                "auto"
            };
            if filter != "all" && source != filter {
                continue;
            }
            if !q.is_empty()
                && !en.to_lowercase().contains(&q)
                && !zh.to_lowercase().contains(&q)
            {
                continue;
            }
            rows.push((en.clone(), zh.clone(), source));
        }
        // sort_by_cached_key：排序键每行只算一次，不用在每次比较里重算
        rows.sort_by_cached_key(|r| (sort_key(&r.0), r.0.to_lowercase()));
        let total = rows.len() as i64;
        let page_size = if page_size > 0 { page_size } else { 60 };
        let pages = ((total + page_size - 1) / page_size).max(1);
        let p = page.clamp(1, pages);
        let start = ((p - 1) * page_size) as usize;
        let end = (start + page_size as usize).min(rows.len());
        let page_rows: Vec<Value> = rows[start..end]
            .iter()
            .map(|(en, zh, src)| serde_json::json!({ "en": en, "zh": zh, "source": src }))
            .collect();
        serde_json::json!({
            "total": total,
            "page": p,
            "pages": pages,
            "pageSize": page_size,
            "rows": page_rows,
        })
    }

    pub fn set_override(&mut self, en: &str, zh: &str) -> Result<Value, String> {
        let key = en.trim().to_string();
        let val = zh.trim().to_string();
        if key.is_empty() {
            return Err("英文原文不能为空".to_string());
        }
        if val.is_empty() {
            return Err("中文译文不能为空".to_string());
        }
        if key.chars().count() > 400 || val.chars().count() > 400 {
            return Err("词条过长（最多 400 字符）".to_string());
        }
        self.overrides.insert(key.clone(), val.clone());
        self.save_overrides()
            .map_err(|e| format!("保存自定义词条失败：{}", e))?;
        Ok(serde_json::json!({ "en": key, "zh": val }))
    }

    pub fn remove_override(&mut self, en: &str) {
        if self.overrides.remove(en).is_some() {
            let _ = self.save_overrides();
        }
    }

    pub fn set_overrides_batch(&mut self, entries: &[Value]) -> Value {
        let mut before = self.effective_dictionary();
        let (mut added, mut updated, mut skipped, mut failed) = (0i64, 0i64, 0i64, 0i64);
        let mut errors: Vec<String> = Vec::new();
        let mut changed = false;
        for item in entries {
            let en = item
                .get("en")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
            let zh = item
                .get("zh")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
            if en.is_empty() || zh.is_empty() {
                failed += 1;
                continue;
            }
            if before.get(&en).map(|s| s.as_str()) == Some(zh.as_str()) {
                skipped += 1;
                continue;
            }
            if en.chars().count() > 400 || zh.chars().count() > 400 {
                failed += 1;
                if errors.len() < 5 {
                    errors.push(format!("{}：词条过长（最多 400 字符）", en));
                }
                continue;
            }
            let existed = before.contains_key(&en);
            self.overrides.insert(en.clone(), zh.clone());
            before.insert(en, zh);
            changed = true;
            if existed {
                updated += 1;
            } else {
                added += 1;
            }
        }
        if changed {
            let _ = self.save_overrides();
        }
        serde_json::json!({
            "added": added, "updated": updated, "skipped": skipped, "failed": failed,
            "errors": errors,
        })
    }

    pub fn remove_overrides(&mut self, keys: &[String]) -> usize {
        let mut removed = 0;
        for k in keys {
            if self.overrides.remove(k).is_some() {
                removed += 1;
            }
        }
        if removed > 0 {
            let _ = self.save_overrides();
        }
        removed
    }
}

fn canonical_map_json(map: &HashMap<String, String>) -> String {
    let mut keys: Vec<_> = map.keys().collect();
    keys.sort();
    let mut s = String::with_capacity(map.len() * 24 + 2);
    s.push('{');
    for (i, k) in keys.iter().enumerate() {
        if i > 0 {
            s.push(',');
        }
        s.push_str(&serde_json::to_string(k).unwrap_or_default());
        s.push(':');
        s.push_str(&serde_json::to_string(&map[*k]).unwrap_or_default());
    }
    s.push('}');
    s
}

fn hex_lower(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut s = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        s.push(HEX[(b >> 4) as usize] as char);
        s.push(HEX[(b & 0x0f) as usize] as char);
    }
    s
}

fn sort_key(s: &str) -> String {
    s.trim_start_matches(|c: char| {
        !(c.is_ascii_alphanumeric() || ('\u{4e00}'..='\u{9fff}').contains(&c))
    })
    .to_lowercase()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_store(tag: &str) -> DictionaryStore {
        let n = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let path = std::env::temp_dir().join(format!(
            "capyzh-test-{}-{}-{}.json",
            tag,
            std::process::id(),
            n
        ));
        let _ = fs::remove_file(&path);
        DictionaryStore::new(path)
    }

    #[test]
    fn base_dictionary_loads() {
        let store = temp_store("base");
        let meta = store.meta();
        assert_eq!(meta["entries"], 10994);
        assert_eq!(meta["rules"], 297);
        assert_eq!(meta["manualEntries"], 4600);
        assert_eq!(meta["exploreEntries"], 6);
        assert_eq!(store.base.explore.get("Box").map(|s| s.as_str()), Some("Box"));
        assert_eq!(store.base.explore.get("Port").map(|s| s.as_str()), Some("Port"));
        assert_eq!(store.base.explore.get("Previous").map(|s| s.as_str()), Some("上一页"));
        assert_eq!(store.base.explore.get("Runs").map(|s| s.as_str()), Some("运行位置"));
        assert_eq!(store.base.dict.get("Box").map(|s| s.as_str()), Some("盒子"));
        assert_eq!(store.base.dict.get("Port").map(|s| s.as_str()), Some("端口"));
        assert_eq!(meta["customEntries"], 0);
    }

    #[test]
    fn search_filters_and_paginates() {
        let store = temp_store("search");
        let manual = store.search("", "manual", 1, 50);
        let rows = manual["rows"].as_array().unwrap();
        assert_eq!(rows.len(), 50);
        assert!(rows.iter().all(|r| r["source"] == "manual"));
        let hit = store.search("new thread", "all", 1, 50);
        assert!(hit["rows"]
            .as_array()
            .unwrap()
            .iter()
            .any(|r| r["en"] == "New thread"));
        let page1 = store.search("", "all", 1, 50);
        let page2 = store.search("", "all", 2, 50);
        assert_eq!(page2["page"], 2);
        assert_ne!(page2["rows"][0]["en"], page1["rows"][0]["en"]);
    }

    #[test]
    fn overrides_apply_persist_and_remove() {
        let mut store = temp_store("override");
        let before = store.hash();
        store.set_override("New thread", "新会话").unwrap();
        assert_eq!(
            store.effective_dictionary().get("New thread").map(|s| s.as_str()),
            Some("新会话")
        );
        assert_eq!(store.meta()["customEntries"], 1);
        assert_ne!(store.hash(), before);
        let reloaded = DictionaryStore::new(store.overrides_path.clone());
        assert_eq!(
            reloaded.overrides.get("New thread").map(|s| s.as_str()),
            Some("新会话")
        );
        store.remove_override("New thread");
        assert_eq!(store.meta()["customEntries"], 0);
        assert_eq!(
            store.effective_dictionary().get("New thread").map(|s| s.as_str()),
            Some("新建会话")
        );
        let _ = fs::remove_file(&store.overrides_path);
    }

    #[test]
    fn batch_override_summary() {
        let mut store = temp_store("batch");
        let entries = vec![
            json!({"en": "New thread", "zh": "新建会话"}),
            json!({"en": "Brand new key", "zh": "全新词条"}),
            json!({"en": "Settings", "zh": "设定"}),
            json!({"en": "", "zh": "空键"}),
        ];
        let s = store.set_overrides_batch(&entries);
        assert_eq!(s["added"], 1);
        assert_eq!(s["updated"], 1);
        assert_eq!(s["skipped"], 1);
        assert_eq!(s["failed"], 1);
        assert_eq!(
            store.remove_overrides(&["Brand new key".to_string(), "Settings".to_string()]),
            2
        );
        let _ = fs::remove_file(&store.overrides_path);
    }

    #[test]
    fn legacy_hash_matches_electron_state() {
        let store = temp_store("legacy");
        assert_eq!(
            store.legacy_hash(),
            "a6c417b73a476af95b9cddda07b31cf5b0c892d1086f9bf409287ef27781f070"
        );
    }
}
