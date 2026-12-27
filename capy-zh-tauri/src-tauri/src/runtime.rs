use regex::Regex;
use serde_json::Value;
use std::sync::OnceLock;

const TEMPLATE: &str = include_str!("../translator.template.js");
pub const START_MARK: &str = "/* CAPY-CN-ZH:START";
pub const END_MARK: &str = "/* CAPY-CN-ZH:END */";
/// 历史品牌注入的标记：「Capy汉化工具」v1.x 与「译屿」v2.x。
/// 检测 / 还原 / 元数据解析必须继续认它们，否则老用户升级后状态会误判、还原会留残块。
pub const LEGACY_START_MARKS: [&str; 2] = ["/* CAPY-ZH-CN:START", "/* YIYU-ZH:START"];
pub const LEGACY_END_MARKS: [&str; 2] = ["/* CAPY-ZH-CN:END */", "/* YIYU-ZH:END */"];
pub const RUNTIME_VERSION: &str = "3.0.0";

fn block_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    // 贪婪匹配到最后一个 END 标记：注入块总在文件末尾，词条内容里出现
    // 伪造的 END 字面量时不会把运行时截断在中间。三代品牌标记都认。
    RE.get_or_init(|| {
        Regex::new(
            r"(?:\r?\n)?/\* (?:CAPY-CN-ZH|YIYU-ZH|CAPY-ZH-CN):START[\s\S]*/\* (?:CAPY-CN-ZH|YIYU-ZH|CAPY-ZH-CN):END \*/\r?\n?",
        )
        .unwrap()
    })
}

fn version_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"/\* (?:CAPY-CN-ZH|YIYU-ZH|CAPY-ZH-CN):START \| runtime v([\w.\-]+)").unwrap()
    })
}

fn entries_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r#""entries":(\d+)"#).unwrap())
}

fn template_version(source: &str) -> Option<String> {
    version_re().captures(source).map(|c| c[1].to_string())
}

/// 把词条/规则/元数据/探索上下文词条嵌进模板。< 统一转义为 <，避免注入块被 </script 截断；
/// 生成代码是 JS 字符串字面量，运行时值不变。
pub fn build_runtime_source(
    dict: &Value,
    rules: &Value,
    meta: &Value,
    explore: &Value,
) -> Result<String, String> {
    let found = template_version(TEMPLATE);
    if found.as_deref() != Some(RUNTIME_VERSION) {
        return Err(format!(
            "中文运行时版本不一致：模板标记为 v{}，代码要求 v{}",
            found.as_deref().unwrap_or("未知"),
            RUNTIME_VERSION
        ));
    }
    if contains_script_close(TEMPLATE) {
        return Err("中文运行时模板中含有 </script，无法安全内联".to_string());
    }
    let embed = |v: &Value| -> String {
        serde_json::to_string(v).unwrap_or_else(|_| "{}".to_string()).replace('<', "\\u003c")
    };
    let out = TEMPLATE
        .replacen("/*__META__*/{}", &embed(meta), 1)
        .replacen("/*__DICT__*/{}", &embed(dict), 1)
        .replacen("/*__EXPLORE__*/{}", &embed(explore), 1)
        .replacen("/*__RULES__*/[]", &embed(rules), 1);
    if contains_script_close(&out) {
        return Err("生成的中文运行时包含 </script，已中止以保护 Capy 界面脚本".to_string());
    }
    Ok(out)
}

fn contains_script_close(s: &str) -> bool {
    s.to_lowercase().contains("</script")
}

pub fn has_injection(content: &str) -> bool {
    let has_start = content.contains(START_MARK)
        || LEGACY_START_MARKS.iter().any(|m| content.contains(m));
    let has_end = content.contains(END_MARK)
        || LEGACY_END_MARKS.iter().any(|m| content.contains(m));
    has_start && has_end
}

pub fn strip_injection(content: &str) -> String {
    let stripped = block_re().replace_all(content, "");
    let re = Regex::new(r"\n+$").unwrap();
    re.replace(&stripped, "\n").to_string()
}

pub fn parse_injected_meta(content: &str) -> Option<serde_json::Value> {
    // 只在注入块内部解析：原版 bundle 里可能出现 "entries":<数字> 字面量，
    // 全文搜索会抓到块外的错误匹配。新旧两种品牌标记都认。
    let start = std::iter::once(START_MARK)
        .chain(LEGACY_START_MARKS.iter().copied())
        .filter_map(|m| content.find(m))
        .min()?;
    let tail = &content[start..];
    let end_pos = std::iter::once(END_MARK)
        .chain(LEGACY_END_MARKS.iter().copied())
        .filter_map(|m| tail.find(m).map(|i| i + m.len()))
        .min()?;
    let block = &tail[..end_pos];
    let m = version_re().captures(block)?;
    let runtime_version = m.get(1)?.as_str().to_string();
    let entries = entries_re()
        .captures(block)
        .and_then(|c| c.get(1))
        .and_then(|e| e.as_str().parse::<u64>().ok());
    Some(serde_json::json!({
        "runtimeVersion": runtime_version,
        "entries": entries,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn sample_runtime() -> String {
        build_runtime_source(
            &json!({"New thread": "新建会话"}),
            &json!([]),
            &json!({"version": RUNTIME_VERSION, "entries": 1, "rules": 0}),
            &json!({"Box": "Box"}),
        )
        .unwrap()
    }

    #[test]
    fn runtime_source_embeds_dict_and_marks() {
        let src = sample_runtime();
        assert!(src.contains(START_MARK));
        assert!(src.contains(END_MARK));
        assert!(src.contains("新建会话"));
        assert!(src.contains("\"Box\":\"Box\""));
        assert!(!src.to_lowercase().contains("</script"));
    }

    #[test]
    fn injection_roundtrip_restores_original() {
        let original = "console.log('capy');\n";
        let patched = format!("{}\n\n{}\n", original.trim_end(), sample_runtime());
        assert!(has_injection(&patched));
        let stripped = strip_injection(&patched);
        assert_eq!(stripped, original);
        assert!(!has_injection(&stripped));
    }

    #[test]
    fn parse_meta_reads_version_and_entries() {
        let patched = format!("orig\n\n{}\n", sample_runtime());
        let meta = parse_injected_meta(&patched).unwrap();
        assert_eq!(meta["runtimeVersion"], RUNTIME_VERSION);
        assert_eq!(meta["entries"], 1);
    }

    #[test]
    fn legacy_brand_blocks_are_detected_stripped_and_parsed() {
        // v1.x「Capy汉化工具」(CAPY-ZH-CN) 与 v2.x「译屿」(YIYU-ZH) 的旧标记块：
        // 检测、剥离、元数据解析都必须兼容，否则老用户升级后状态误判、还原留残块。
        for (brand, ver) in [("CAPY-ZH-CN", "1.3.0"), ("YIYU-ZH", "2.0.0")] {
            let legacy_runtime = sample_runtime()
                .replace("CAPY-CN-ZH", brand)
                .replace("runtime v3.0.0", &format!("runtime v{}", ver));
            let patched = format!("orig\n\n{}\n", legacy_runtime);
            assert!(has_injection(&patched), "{} 未被识别", brand);
            let meta = parse_injected_meta(&patched).unwrap();
            assert_eq!(meta["runtimeVersion"], ver);
            assert_eq!(meta["entries"], 1);
            assert_eq!(strip_injection(&patched), "orig\n");
            assert!(!has_injection(&strip_injection(&patched)));
        }
    }

    #[test]
    fn strip_keeps_content_after_fake_end_marker() {
        let runtime = build_runtime_source(
            &json!({"x": "/* CAPY-ZH-CN:END */"}),
            &json!([]),
            &json!({"version": RUNTIME_VERSION, "entries": 1}),
            &json!({}),
        )
        .unwrap();
        let patched = format!("orig\n\n{}\n", runtime);
        assert_eq!(strip_injection(&patched), "orig\n");
    }
}
