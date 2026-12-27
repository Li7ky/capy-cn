use crate::dictionary::DictionaryStore;
use crate::runtime;
use serde::Serialize;
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs;
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::process::Command;
#[cfg(windows)]
use std::os::windows::process::CommandExt;
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant, SystemTime};

pub const EXE_NAME: &str = "Capy.exe";
const REL_ASAR: &str = "resources/app.asar";
const TMP_SUFFIX: &str = ".capycn.tmp";
const BAK_SUFFIX: &str = ".capycn.bak";
/// 历史品牌遗留的临时文件后缀：「译屿」v2.x 与「Capy汉化工具」v1.x。
/// 崩溃恢复时要一并认，不然老版本写一半崩掉的临时文件会永远躺在那儿。
const LEGACY_TMP_SUFFIXES: [&str; 2] = [".yiyu.tmp", ".capyzh.tmp"];
const LEGACY_BAK_SUFFIXES: [&str; 2] = [".yiyu.bak", ".capyzh.bak"];
const TMP_SUFFIXES: [&str; 3] = [TMP_SUFFIX, LEGACY_TMP_SUFFIXES[0], LEGACY_TMP_SUFFIXES[1]];
const BAK_SUFFIXES: [&str; 3] = [BAK_SUFFIX, LEGACY_BAK_SUFFIXES[0], LEGACY_BAK_SUFFIXES[1]];
const MIN_ORIGINAL_BYTES: usize = 50000;

pub fn rel_acq() -> PathBuf {
    PathBuf::from("resources").join("renderer").join("acquisition.v1.js")
}

#[derive(Debug, Clone, Serialize)]
pub struct Progress {
    pub step: String,
    pub percent: u32,
    pub message: String,
}

impl Progress {
    pub fn new(step: &str, percent: u32, message: impl Into<String>) -> Self {
        Progress {
            step: step.to_string(),
            percent,
            message: message.into(),
        }
    }
}

pub type ProgressFn<'a> = &'a dyn Fn(Progress);

fn emit(f: Option<ProgressFn<'_>>, p: Progress) {
    if let Some(f) = f {
        f(p);
    }
}

pub fn now_iso() -> String {
    chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}

pub fn sha256_hex(data: &[u8]) -> String {
    let mut h = Sha256::new();
    h.update(data);
    hex_lower(&h.finalize())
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

fn sanitize_version(v: &str) -> String {
    v.chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '.' || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .collect()
}

fn version_tail_re() -> &'static regex::Regex {
    use std::sync::OnceLock;
    static RE: OnceLock<regex::Regex> = OnceLock::new();
    RE.get_or_init(|| regex::Regex::new(r"(\.\d+)\.0$").unwrap())
}

pub fn normalize_version(v: &str) -> String {
    version_tail_re()
        .replace(v, "$1")
        .to_string()
}

// ---------- 进程操作 ----------

/// CREATE_NO_WINDOW：GUI 进程调用控制台程序（tasklist / taskkill / powershell）时不弹出黑框。
#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

fn hidden_command(program: &str) -> Command {
    let mut cmd = Command::new(program);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    cmd
}

fn tasklist_args() -> Vec<String> {
    vec![
        "/FI".into(),
        "IMAGENAME eq Capy.exe".into(),
        "/FO".into(),
        "CSV".into(),
        "/NH".into(),
    ]
}

pub fn list_capy_processes() -> Vec<u32> {
    let out = hidden_command("tasklist")
        .args(tasklist_args())
        .output();
    let Ok(out) = out else { return vec![] };
    if !out.status.success() {
        return vec![];
    }
    String::from_utf8_lossy(&out.stdout)
        .lines()
        .filter(|l| {
            let t = l.trim();
            t.len() >= 10
                && t.get(..10)
                    .map(|p| p.eq_ignore_ascii_case("\"Capy.exe\""))
                    .unwrap_or(false)
        })
        .filter_map(|l| {
            // "Capy.exe","1234","Console","1","123,456 K"
            let mut parts = l.split(',');
            let _name = parts.next()?;
            let pid = parts.next()?.trim().trim_matches('"');
            pid.parse::<u32>().ok()
        })
        .collect()
}

pub fn kill_capy() -> bool {
    let _ = hidden_command("taskkill")
        .args(["/F", "/T", "/IM", "Capy.exe"])
        .output();
    let deadline = Instant::now() + Duration::from_secs(6);
    while Instant::now() < deadline {
        if list_capy_processes().is_empty() {
            return true;
        }
        thread::sleep(Duration::from_millis(250));
    }
    list_capy_processes().is_empty()
}

pub fn launch_capy(dir: &Path) -> bool {
    let exe = dir.join(EXE_NAME);
    if !exe.exists() {
        return false;
    }
    let mut cmd = Command::new(&exe);
    cmd.current_dir(dir);
    cmd.env_remove("ELECTRON_RUN_AS_NODE");
    cmd.stdin(std::process::Stdio::null());
    cmd.stdout(std::process::Stdio::null());
    cmd.stderr(std::process::Stdio::null());
    cmd.spawn().is_ok()
}

// ---------- Capy 安装探测 ----------

fn read_asar_package(asar_path: &Path) -> Option<Value> {
    let mut f = fs::File::open(asar_path).ok()?;
    let mut b = [0u8; 16];
    f.read_exact(&mut b).ok()?;
    let header_string_size = u32::from_le_bytes([b[12], b[13], b[14], b[15]]) as usize;
    if header_string_size == 0 || header_string_size > 64 * 1024 * 1024 {
        return None;
    }
    let mut hb = vec![0u8; header_string_size];
    f.read_exact(&mut hb).ok()?;
    let header: Value = serde_json::from_slice(&hb).ok()?;
    let entry = header.get("files")?.get("package.json")?;
    if entry.get("files").is_some() {
        return None;
    }
    let base = 8u64 + u32::from_le_bytes([b[4], b[5], b[6], b[7]]) as u64;
    let size = entry.get("size")?.as_u64()? as usize;
    let offset = entry.get("offset")?.as_u64()?;
    let mut buf = vec![0u8; size];
    f.seek(SeekFrom::Start(base + offset)).ok()?;
    f.read_exact(&mut buf).ok()?;
    serde_json::from_slice(&buf).ok()
}

fn exe_version(exe_path: &Path) -> Option<String> {
    let p = exe_path.to_string_lossy().replace('\'', "''");
    let out = hidden_command("powershell")
        .args([
            "-NoProfile",
            "-Command",
            &format!("(Get-Item -LiteralPath '{}').VersionInfo.ProductVersion", p),
        ])
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    let s = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if s.is_empty() {
        return None;
    }
    let t = version_tail_re().replace(&s, "$1").to_string();
    if t.is_empty() { None } else { Some(t) }
}

// ---------- 设置 / 状态 ----------

#[derive(Debug, Clone)]
pub struct Settings {
    pub capy_dir: String,
    pub auto_launch_after_apply: bool,
    pub auto_launch_after_restore: bool,
    pub auto_close_capy: bool,
    pub theme: String,
}

impl Default for Settings {
    fn default() -> Self {
        Settings {
            capy_dir: String::new(),
            auto_launch_after_apply: true,
            auto_launch_after_restore: false,
            auto_close_capy: true,
            theme: "system".to_string(),
        }
    }
}

/// status() 每 5s 被前端轮询，界面脚本和备份都是几 MB 的文件。
/// 按 (mtime, len) 做指纹缓存，文件没变就不再读盘/算哈希。
#[derive(Default)]
struct StatusCaches {
    /// path -> (mtime, len, sha256)
    hashes: HashMap<PathBuf, (SystemTime, u64, String)>,
    /// path -> (mtime, len, sha256, 注入元数据)
    scans: HashMap<PathBuf, (SystemTime, u64, String, Option<Value>)>,
    /// dir  -> (mtime, len, version)
    infos: HashMap<PathBuf, (SystemTime, u64, String)>,
}

pub struct CapyLocalizer {
    pub data_dir: PathBuf,
    pub backup_dir: PathBuf,
    pub settings_path: PathBuf,
    pub state_path: PathBuf,
    pub settings: Settings,
    pub dict: Arc<Mutex<DictionaryStore>>,
    caches: Mutex<StatusCaches>,
}

struct Prep {
    dir: PathBuf,
    acq_path: PathBuf,
    version: String,
    was_patched: bool,
    original: String,
    backup_path: PathBuf,
}

fn read_json(path: &Path, fallback: Value) -> Value {
    fs::read_to_string(path)
        .ok()
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or(fallback)
}

fn write_json(path: &Path, data: &Value) -> std::io::Result<()> {
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir)?;
    }
    fs::write(path, serde_json::to_string_pretty(data).unwrap_or_default())
}

const SETTINGS_KEYS: [&str; 5] = [
    "autoLaunchAfterApply",
    "autoLaunchAfterRestore",
    "autoCloseCapy",
    "capyDir",
    "theme",
];
const THEMES: [&str; 3] = ["system", "light", "dark"];

impl CapyLocalizer {
    pub fn new(data_dir: PathBuf, dict: Arc<Mutex<DictionaryStore>>) -> Self {
        let settings_path = data_dir.join("settings.json");
        let state_path = data_dir.join("state.json");
        let backup_dir = data_dir.join("backups");
        let _ = fs::create_dir_all(&backup_dir);
        let raw = read_json(
            &settings_path,
            json!({
                "capyDir": "",
                "autoLaunchAfterApply": true,
                "autoLaunchAfterRestore": false,
                "autoCloseCapy": true,
            }),
        );
        let mut s = Settings::default();
        if let Some(o) = raw.as_object() {
            if let Some(v) = o.get("capyDir").and_then(|v| v.as_str()) {
                s.capy_dir = v.trim().to_string();
            }
            if let Some(v) = o.get("autoLaunchAfterApply").and_then(|v| v.as_bool()) {
                s.auto_launch_after_apply = v;
            }
            if let Some(v) = o.get("autoLaunchAfterRestore").and_then(|v| v.as_bool()) {
                s.auto_launch_after_restore = v;
            }
            if let Some(v) = o.get("autoCloseCapy").and_then(|v| v.as_bool()) {
                s.auto_close_capy = v;
            }
            if let Some(v) = o.get("theme").and_then(|v| v.as_str()) {
                if THEMES.contains(&v) {
                    s.theme = v.to_string();
                }
            }
        }
        CapyLocalizer {
            data_dir,
            backup_dir,
            settings_path,
            state_path,
            settings: s,
            dict,
            caches: Mutex::new(StatusCaches::default()),
        }
    }

    pub fn get_settings(&self) -> Value {
        json!({
            "capyDir": self.settings.capy_dir,
            "autoLaunchAfterApply": self.settings.auto_launch_after_apply,
            "autoLaunchAfterRestore": self.settings.auto_launch_after_restore,
            "autoCloseCapy": self.settings.auto_close_capy,
            "theme": self.settings.theme,
        })
    }

    pub fn save_settings(&mut self, patch: &Value) -> Result<Value, String> {
        if let Some(o) = patch.as_object() {
            for k in SETTINGS_KEYS {
                if let Some(v) = o.get(k) {
                    match k {
                        "capyDir" => {
                            let s = v
                                .as_str()
                                .ok_or_else(|| "capyDir 必须是字符串".to_string())?;
                            let d = s.trim().trim_end_matches(['\\', '/']).to_string();
                            if !d.is_empty() {
                                let dir = PathBuf::from(&d);
                                if !(dir.join(EXE_NAME).exists() && dir.join(rel_acq()).exists()) {
                                    return Err("该目录不是有效的 Capy 安装目录（需包含 Capy.exe 与 resources\\renderer\\acquisition.v1.js）".to_string());
                                }
                            }
                            self.settings.capy_dir = d;
                        }
                        "autoLaunchAfterApply" => {
                            self.settings.auto_launch_after_apply = v.as_bool().unwrap_or(self.settings.auto_launch_after_apply)
                        }
                        "autoLaunchAfterRestore" => {
                            self.settings.auto_launch_after_restore = v.as_bool().unwrap_or(self.settings.auto_launch_after_restore)
                        }
                        "autoCloseCapy" => {
                            self.settings.auto_close_capy = v.as_bool().unwrap_or(self.settings.auto_close_capy)
                        }
                        "theme" => {
                            if let Some(t) = v.as_str() {
                                if THEMES.contains(&t) {
                                    self.settings.theme = t.to_string();
                                }
                            }
                        }
                        _ => {}
                    }
                }
            }
        }
        let body = self.get_settings();
        write_json(&self.settings_path, &body)
            .map_err(|e| format!("保存配置失败：{}", e))?;
        Ok(body)
    }

    pub fn get_state(&self) -> Value {
        read_json(&self.state_path, json!({}))
    }

    pub fn save_state(&self, state: &Value) -> Result<(), String> {
        write_json(&self.state_path, state).map_err(|e| format!("保存状态失败：{}", e))
    }

    fn candidate_dirs(&self) -> Vec<PathBuf> {
        let mut list: Vec<PathBuf> = Vec::new();
        if !self.settings.capy_dir.is_empty() {
            list.push(PathBuf::from(&self.settings.capy_dir));
        }
        let local = std::env::var("LOCALAPPDATA").unwrap_or_else(|_| {
            let home = std::env::var("USERPROFILE").unwrap_or_default();
            PathBuf::from(home)
                .join("AppData")
                .join("Local")
                .to_string_lossy()
                .to_string()
        });
        list.push(PathBuf::from(local).join("Programs").join("Capy"));
        if let Ok(pf) = std::env::var("ProgramFiles") {
            list.push(PathBuf::from(pf).join("Capy"));
        }
        if let Ok(pf) = std::env::var("ProgramFiles(x86)") {
            list.push(PathBuf::from(pf).join("Capy"));
        }
        // 保持 JS 版优先级顺序去重（用户指定目录排最前）
        let mut seen = std::collections::HashSet::new();
        list.retain(|d| seen.insert(d.clone()));
        list
    }

    pub fn find_capy_dir(&self) -> Option<PathBuf> {
        for dir in self.candidate_dirs() {
            if dir.join(EXE_NAME).exists() && dir.join(rel_acq()).exists() {
                return Some(dir);
            }
        }
        None
    }

    fn stamp_of(path: &Path) -> Option<(SystemTime, u64)> {
        let m = fs::metadata(path).ok()?;
        Some((m.modified().ok()?, m.len()))
    }

    fn caches(&self) -> std::sync::MutexGuard<'_, StatusCaches> {
        self.caches.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// 带指纹缓存的 sha256：mtime+len 没变就不再读文件。
    fn file_sha256_cached(&self, path: &Path) -> Option<(u64, String)> {
        let (mtime, len) = Self::stamp_of(path)?;
        if let Some((tm, l, h)) = self.caches().hashes.get(path) {
            if *tm == mtime && *l == len {
                return Some((len, h.clone()));
            }
        }
        let buf = fs::read(path).ok()?;
        let h = sha256_hex(&buf);
        self.caches()
            .hashes
            .insert(path.to_path_buf(), (mtime, len, h.clone()));
        Some((buf.len() as u64, h))
    }

    /// 读界面脚本并解析注入元数据，结果按指纹缓存。
    /// 返回 (size, sha256, injected_meta)。
    fn scan_acq(&self, path: &Path) -> Option<(u64, String, Option<Value>)> {
        let (mtime, len) = Self::stamp_of(path)?;
        if let Some((tm, l, h, inj)) = self.caches().scans.get(path) {
            if *tm == mtime && *l == len {
                return Some((*l, h.clone(), inj.clone()));
            }
        }
        let buf = fs::read(path).ok()?;
        let h = sha256_hex(&buf);
        let content = String::from_utf8_lossy(&buf);
        let inj = runtime::parse_injected_meta(&content);
        self.caches().scans.insert(
            path.to_path_buf(),
            (mtime, len, h.clone(), inj.clone()),
        );
        Some((buf.len() as u64, h, inj))
    }

    fn capy_version(&self, dir: &Path) -> String {
        let asar = dir.join(REL_ASAR);
        let exe = dir.join(EXE_NAME);
        let stamp = Self::stamp_of(&asar).or_else(|| Self::stamp_of(&exe));
        if let Some((tm, l)) = stamp {
            if let Some((tm2, l2, v)) = self.caches().infos.get(dir) {
                if *tm2 == tm && *l2 == l {
                    return v.clone();
                }
            }
        }
        let pkg = read_asar_package(&asar);
        let mut version = pkg
            .as_ref()
            .and_then(|p| p.get("version"))
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        if version.is_none() {
            version = exe_version(&exe);
        }
        let v = version.unwrap_or_else(|| "未知".to_string());
        if let Some((tm, l)) = stamp {
            self.caches()
                .infos
                .insert(dir.to_path_buf(), (tm, l, v.clone()));
        }
        v
    }

    fn is_writable_dir(&self, dir: &Path) -> bool {
        // 目录可写：尝试创建探针文件（固定文件名，崩溃残留会在下次运行时被覆盖清理）
        let probe = dir.join(".capycn-wcheck");
        let dir_ok = fs::File::create(&probe)
            .map(|mut f| {
                let _ = f.write_all(b"x");
                drop(f);
                let _ = fs::remove_file(&probe);
                true
            })
            .unwrap_or(false);
        if !dir_ok {
            return false;
        }
        let acq = dir.join(rel_acq());
        if acq.exists() {
            // 文件可写：只读属性 + 追加打开测试
            if let Ok(meta) = fs::metadata(&acq) {
                if meta.permissions().readonly() {
                    return false;
                }
            }
            if fs::OpenOptions::new().append(true).open(&acq).is_err() {
                return false;
            }
        }
        true
    }

    fn permission_error(&self, dir: &Path) -> String {
        format!(
            "没有写入权限：{} 受保护或文件为只读。请以管理员身份运行本工具，或在“设置”中把 Capy 安装到用户目录（如 %LOCALAPPDATA%\\Programs\\Capy）。",
            dir.display()
        )
    }

    fn backup_file_for(&self, version: &str) -> PathBuf {
        self.backup_dir
            .join(format!("acquisition-{}.js", sanitize_version(version)))
    }

    fn backup_meta_for(&self, version: &str) -> PathBuf {
        self.backup_dir
            .join(format!("acquisition-{}.json", sanitize_version(version)))
    }

    pub fn verify_backup(&self, version: Option<&str>) -> Value {
        let version_key = match version {
            Some(v) if !v.is_empty() => v.to_string(),
            _ => self
                .find_capy_dir()
                .map(|d| self.capy_version(&d))
                .unwrap_or_default(),
        };
        let file = self.backup_file_for(&version_key);
        let meta_path = self.backup_meta_for(&version_key);
        let mut out = json!({
            "version": version_key,
            "path": file.to_string_lossy(),
            "metaPath": meta_path.to_string_lossy(),
            "exists": false,
            "valid": false,
            "sha256": Value::Null,
            "expected": Value::Null,
            "actual": Value::Null,
            "size": Value::Null,
            "savedAt": Value::Null,
            "error": Value::Null,
        });
        let mut meta: Option<Value> = None;
        if let Ok(text) = fs::read_to_string(&meta_path) {
            meta = serde_json::from_str(&text).ok();
        }
        if meta.is_none() {
            out["error"] = json!("缺少备份元数据");
        }
        let mut actual: Option<String> = None;
        let mut size: Option<u64> = None;
        match self.file_sha256_cached(&file) {
            Some((len, hash)) => {
                out["exists"] = json!(true);
                actual = Some(hash);
                size = Some(len);
            }
            None => {
                if out["error"].is_null() {
                    out["error"] = json!("备份文件不存在");
                }
            }
        }
        let actual_str = actual.clone();
        out["actual"] = json!(actual_str);
        out["sha256"] = json!(actual_str);
        out["size"] = json!(size);
        if let Some(m) = &meta {
            out["expected"] = m.get("sha256").cloned().unwrap_or(Value::Null);
            out["savedAt"] = m.get("savedAt").cloned().unwrap_or(Value::Null);
            if let Some(v) = m.get("version").and_then(|v| v.as_str()) {
                out["version"] = json!(v);
            }
            if size.is_none() {
                out["size"] = m.get("size").cloned().unwrap_or(Value::Null);
            }
        }
        let valid = actual_str.is_some()
            && meta.is_some()
            && out["expected"].as_str().is_some()
            && out["expected"].as_str() == actual_str.as_deref();
        out["valid"] = json!(valid);
        if valid {
            out["error"] = Value::Null;
        }
        out
    }

    pub fn status(&self) -> Result<Value, String> {
        let running = !list_capy_processes().is_empty();
        Ok(self.build_status(running))
    }

    fn dict_lock(&self) -> std::sync::MutexGuard<'_, DictionaryStore> {
        self.dict.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn build_status(&self, running: bool) -> Value {
        let dir = self.find_capy_dir();
        let state = self.get_state();
        let dict = self.dict_lock();
        let meta = dict.meta();
        let dict_hash = dict.hash();
        drop(dict);
        let mut result = json!({
            "capy": {
                "installed": dir.is_some(),
                "dir": dir.as_ref().map(|d| d.to_string_lossy().to_string())
                    .unwrap_or_else(|| self.settings.capy_dir.clone()),
                "exePath": dir.as_ref().map(|d| d.join(EXE_NAME).to_string_lossy().to_string())
                    .unwrap_or_default(),
                "version": Value::Null,
                "running": running,
                "status": "not_installed",
                "statusText": "未检测到 Capy",
                "writable": false,
                "fileChanged": false,
                "appliedAt": state.get("appliedAt").cloned().unwrap_or(Value::Null),
                "appliedVersion": state.get("capyVersion").cloned().unwrap_or(Value::Null),
                "patchedEntries": state.get("entries").cloned().unwrap_or(Value::Null),
                "dictChanged": false,
                "backupReady": false,
                "backupVersion": Value::Null,
                "fileSize": Value::Null,
            },
            "dict": meta,
            "tool": {
                "version": env!("CARGO_PKG_VERSION"),
                "dataDir": self.data_dir.to_string_lossy(),
                "backupDir": self.backup_dir.to_string_lossy(),
            },
        });
        let Some(dir) = dir else { return result };
        let c = &mut result["capy"];
        let version = self.capy_version(&dir);
        c["version"] = json!(version);
        c["writable"] = json!(self.is_writable_dir(&dir));

        let acq_path = dir.join(rel_acq());
        let scan = self.scan_acq(&acq_path);
        let file_size = scan.as_ref().map(|s| s.0);
        let current_hash = scan.as_ref().map(|s| s.1.clone());
        let injected = scan.as_ref().and_then(|s| s.2.clone());
        c["fileSize"] = json!(file_size);

        let backup = self.verify_backup(Some(version.as_str()));
        c["backupReady"] = backup["valid"].clone();
        c["backupVersion"] = if backup["exists"].as_bool().unwrap_or(false) {
            backup["version"].clone()
        } else {
            Value::Null
        };

        let state_version = state.get("capyVersion").and_then(|v| v.as_str()).unwrap_or("");
        let version_shifted = !state_version.is_empty()
            && normalize_version(state_version) != normalize_version(&version);

        if injected.is_some() {
            c["patchedEntries"] = injected.as_ref().unwrap()["entries"].clone();
            // 与 JS 版 else-if 链一致：文件被改 > 版本漂移 > 备份缺失 > 词典更新 > 已汉化
            let state_patched = state.get("sha256Patched").and_then(|v| v.as_str());
            let tampered = state_patched
                .map(|sp| current_hash.as_deref() != Some(sp))
                .unwrap_or(false);
            if tampered {
                c["fileChanged"] = json!(true);
                c["status"] = json!("needs_reapply");
                c["statusText"] = json!("界面脚本已被外部修改，建议重新应用");
            } else if version_shifted {
                c["status"] = json!("needs_reapply");
                c["statusText"] = json!("Capy 已更新，需要重新应用");
            } else if !c["backupReady"].as_bool().unwrap_or(false) {
                c["status"] = json!("needs_reapply");
                c["statusText"] = json!("已汉化，但原版备份缺失，建议重新应用以重建备份");
            } else {
                let state_dict = state.get("dictHash").and_then(|v| v.as_str());
                let dict_changed = match state_dict {
                    Some(sd) if sd != dict_hash => sd != self.dict_lock().legacy_hash(),
                    _ => false,
                };
                if dict_changed {
                    c["dictChanged"] = json!(true);
                    c["status"] = json!("dict_changed");
                    c["statusText"] = json!("词典有更新，可重新应用");
                } else {
                    c["status"] = json!("localized");
                    c["statusText"] = if running {
                        json!("已汉化（Capy 正在运行）")
                    } else {
                        json!("已汉化")
                    };
                }
            }
        } else if version_shifted {
            c["status"] = json!("updated");
            c["statusText"] = json!("Capy 已更新，汉化已失效");
        } else if state.get("appliedAt").map(|v| !v.is_null()).unwrap_or(false) {
            let so = state.get("sha256Original").and_then(|v| v.as_str());
            let intact = so.map(|s| s.is_empty()).unwrap_or(true)
                || current_hash.is_none()
                || current_hash.as_deref() == so;
            if !intact {
                c["fileChanged"] = json!(true);
                c["status"] = json!("needs_reapply");
                c["statusText"] = json!("界面脚本已被外部修改（与备份不一致），建议重新应用");
            } else {
                c["status"] = json!("restored");
                c["statusText"] = json!("未汉化（已还原原版）");
            }
        } else if state.get("restoredAt").map(|v| !v.is_null()).unwrap_or(false) {
            c["status"] = json!("restored");
            c["statusText"] = json!("未汉化（已还原原版）");
        } else {
            c["status"] = json!("not_localized");
            c["statusText"] = json!("未汉化");
        }
        result
    }

    // ---------- 应用 / 还原 ----------

    fn try_backup(&self, file: &Path, meta_file: &Path) -> Option<String> {
        if !file.exists() || !meta_file.exists() {
            return None;
        }
        let bm: Value = fs::read_to_string(meta_file)
            .ok()
            .and_then(|t| serde_json::from_str(&t).ok())?;
        let bcontent = fs::read(file).ok()?;
        let expected = bm.get("sha256").and_then(|v| v.as_str())?;
        if expected == sha256_hex(&bcontent) {
            Some(String::from_utf8_lossy(&bcontent).into_owned())
        } else {
            None
        }
    }

    fn suffixed(path: &Path, suffix: &str) -> PathBuf {
        let mut s = path.as_os_str().to_os_string();
        s.push(suffix);
        PathBuf::from(s)
    }

    fn prepare(&self, dir: Option<PathBuf>, on_progress: Option<ProgressFn<'_>>) -> Result<Prep, String> {
        let Some(dir) = dir else {
            return Err("未找到 Capy 安装目录，请先在“设置”中指定".to_string());
        };
        let acq_path = dir.join(rel_acq());
        // 崩溃恢复：上次写入中途退出可能留下 .capycn.tmp/.capycn.bak（或历史品牌的 .yiyu.* / .capyzh.*）。
        // 目标缺失时优先用 .bak 还原（写入前状态），否则用已校验过的 .tmp 补齐。
        if !acq_path.exists() {
            for suf in BAK_SUFFIXES {
                let stray = Self::suffixed(&acq_path, suf);
                if stray.exists() {
                    let _ = fs::rename(&stray, &acq_path);
                    break;
                }
            }
            if !acq_path.exists() {
                for suf in TMP_SUFFIXES {
                    let stray = Self::suffixed(&acq_path, suf);
                    if stray.exists() {
                        let _ = fs::rename(&stray, &acq_path);
                        break;
                    }
                }
            }
        }
        for suf in TMP_SUFFIXES {
            let stray_tmp = Self::suffixed(&acq_path, suf);
            if stray_tmp.exists() {
                let _ = fs::remove_file(&stray_tmp);
            }
        }
        if !acq_path.exists() {
            return Err(format!("找不到 Capy 界面脚本：{}", acq_path.display()));
        }
        if !self.is_writable_dir(&dir) {
            return Err(self.permission_error(&dir));
        }
        let version = self.capy_version(&dir);
        let raw = fs::read_to_string(&acq_path)
            .map_err(|e| format!("读取界面脚本失败：{}", e))?;
        let was_patched = runtime::has_injection(&raw);
        let stripped = if was_patched {
            runtime::strip_injection(&raw)
        } else {
            raw.clone()
        };
        if stripped.len() < MIN_ORIGINAL_BYTES {
            return Err("界面脚本内容异常（体积过小），已中止以保护原文件".to_string());
        }

        let bak = self.backup_file_for(&version);
        let bak_meta = self.backup_meta_for(&version);
        let original_hash = sha256_hex(stripped.as_bytes());

        // 先确定 pristine（原版内容），再决定是否写备份
        let mut pristine: Option<String> = None;
        if let Some(c) = self.try_backup(&bak, &bak_meta) {
            pristine = Some(c);
        }
        if pristine.is_none() {
            // 旧版本备份回退：同 normalizeVersion 或内容哈希一致
            let mut names: Vec<String> = fs::read_dir(&self.backup_dir)
                .map(|rd| {
                    rd.flatten()
                        .map(|e| e.file_name().to_string_lossy().to_string())
                        .filter(|n| n.starts_with("acquisition-") && n.ends_with(".js"))
                        .collect()
                })
                .unwrap_or_default();
            names.sort();
            names.reverse();
            for n in names {
                let f = self.backup_dir.join(&n);
                let m = f.with_extension("json");
                if !m.exists() {
                    continue;
                }
                let bm: Option<Value> = fs::read_to_string(&m)
                    .ok()
                    .and_then(|t| serde_json::from_str(&t).ok());
                let Some(bm) = bm else { continue };
                let Some(cand) = self.try_backup(&f, &m) else { continue };
                let bm_version = bm.get("version").and_then(|v| v.as_str()).unwrap_or("");
                let same_version = normalize_version(bm_version) == normalize_version(&version);
                let same_content = sha256_hex(cand.as_bytes()) == original_hash;
                if same_version || same_content {
                    pristine = Some(cand);
                    // 提升为当前版本的规范备份
                    if f != bak {
                        let content = pristine.clone().unwrap();
                        let meta = json!({
                            "version": version,
                            "sha256": sha256_hex(content.as_bytes()),
                            "size": content.len(),
                            "savedAt": now_iso(),
                            "source": acq_path.to_string_lossy(),
                            "migratedFrom": n,
                        });
                        let _ = fs::write(&bak, content.as_bytes());
                        let _ = write_json(&bak_meta, &meta);
                    }
                    break;
                }
            }
        }

        let original = if let Some(p) = pristine {
            emit(
                on_progress,
                Progress::new("backup", 18, format!("原版备份已存在（版本 {}）", version)),
            );
            p
        } else {
            // 首次：当前去注入内容作为新备份
            let meta = json!({
                "version": version,
                "sha256": original_hash,
                "size": stripped.len(),
                "savedAt": now_iso(),
                "source": acq_path.to_string_lossy(),
            });
            if let Err(e) = fs::write(&bak, stripped.as_bytes())
                .and_then(|_| write_json(&bak_meta, &meta))
            {
                return Err(format!("备份原版界面脚本失败：{}", e));
            }
            emit(
                on_progress,
                Progress::new("backup", 18, format!("已备份原版界面脚本（版本 {}）", version)),
            );
            stripped.clone()
        };

        Ok(Prep {
            dir,
            acq_path,
            version,
            was_patched,
            original,
            backup_path: bak,
        })
    }

    /// rename 交换式写入：tmp 已校验 → target 挪到 .bak → tmp 挪到 target。
    /// 目标文件在任何时刻要么是完整旧文件、要么不存在（.bak 可恢复），不会出现半截内容。
    fn write_atomic(&self, target: &Path, content: &str, action: &str) -> Result<Value, String> {
        let expected = content.as_bytes();
        let tmp_os = Self::suffixed(target, TMP_SUFFIX);
        let bak_os = Self::suffixed(target, BAK_SUFFIX);
        let drop_file = |p: &Path| {
            let _ = fs::remove_file(p);
        };
        let read_target = || fs::read(target).ok();
        let restored = |prev: &Option<Vec<u8>>| -> bool {
            match (prev, read_target()) {
                (None, None) => true,
                (Some(p), Some(now)) => now == *p,
                _ => false,
            }
        };
        // 把 .bak 挪回 target，成功返回是否恢复到 prev 状态
        let rollback_from_bak = |prev: &Option<Vec<u8>>| -> bool {
            if !bak_os.exists() {
                return restored(prev);
            }
            drop_file(target);
            if fs::rename(&bak_os, target).is_err() {
                return false;
            }
            restored(prev)
        };
        let prev = read_target();

        // 1. 临时文件写入并回读校验
        if let Err(e) = fs::write(&tmp_os, expected)
            .and_then(|_| fs::read(&tmp_os).map(|b| (b, ())))
            .map(|(b, _)| {
                if b != expected {
                    return Err(std::io::Error::new(std::io::ErrorKind::Other, "临时文件内容校验失败"));
                }
                Ok(())
            })
            .map_err(|e2| e2)
        {
            drop_file(&tmp_os);
            return Err(format!("{}失败：{}", action, e));
        }

        // 2. 原子交换：target -> .bak，tmp -> target（同目录 rename 是原子操作）
        let swap = (|| -> std::io::Result<()> {
            drop_file(&bak_os);
            if prev.is_some() {
                fs::rename(target, &bak_os)?;
            }
            fs::rename(&tmp_os, target)
        })();
        if let Err(e) = swap {
            drop_file(&tmp_os);
            // 交换中途失败：target 可能缺失，.bak 里是写入前内容，挪回去
            let rolled_back = rollback_from_bak(&prev);
            let mut msg = format!("{}失败：{}", action, e);
            if rolled_back {
                msg.push_str("（已自动回滚到写入前的原文件）");
            }
            return Err(msg);
        }

        // 3. 回读校验
        let written = read_target();
        if written.as_deref() == Some(expected) {
            drop_file(&bak_os);
            return Ok(json!({
                "ok": true,
                "sha256": sha256_hex(expected),
                "size": expected.len(),
            }));
        }
        let rolled_back = if bak_os.exists() {
            rollback_from_bak(&prev)
        } else {
            drop_file(target);
            restored(&prev)
        };
        let wh = written
            .as_ref()
            .map(|b| sha256_hex(b)[..12].to_string())
            .unwrap_or_else(|| "(缺失)".to_string());
        let eh = sha256_hex(expected)[..12].to_string();
        let ph = prev
            .as_ref()
            .map(|b| sha256_hex(b)[..12].to_string())
            .unwrap_or_else(|| "(缺失)".to_string());
        if rolled_back {
            Err(format!(
                "{}校验失败（回读内容与预期不一致，写入 {}，预期 {}），已自动回滚到写入前的原文件（{}）",
                action, wh, eh, ph
            ))
        } else {
            Err(format!(
                "{}校验失败（回读内容与预期不一致），且自动回滚未成功；写入前的原文件留在 {}，请手动恢复或重新安装 Capy",
                action,
                bak_os.display()
            ))
        }
    }

    fn ensure_closed(&self, emit_fn: Option<ProgressFn<'_>>, percent: u32) -> Result<(), String> {
        if list_capy_processes().is_empty() {
            return Ok(());
        }
        if !self.settings.auto_close_capy {
            return Err("Capy 正在运行，请先完全退出 Capy（包括系统托盘）后再试".to_string());
        }
        emit(emit_fn, Progress::new("close", percent, "正在关闭 Capy…"));
        if !kill_capy() {
            return Err("无法关闭 Capy，请手动退出 Capy（包括系统托盘）后重试".to_string());
        }
        Ok(())
    }

    fn launch_if_needed(
        &self,
        dir: &Path,
        setting: &str,
        emit_fn: Option<ProgressFn<'_>>,
        percent: u32,
        message: &str,
    ) -> bool {
        let enabled = match setting {
            "autoLaunchAfterApply" => self.settings.auto_launch_after_apply,
            "autoLaunchAfterRestore" => self.settings.auto_launch_after_restore,
            _ => false,
        };
        if !enabled {
            return false;
        }
        if !list_capy_processes().is_empty() {
            return false;
        }
        emit(emit_fn, Progress::new("launch", percent, message));
        launch_capy(dir)
    }

    pub fn apply(&self, on_progress: Option<ProgressFn<'_>>) -> Result<Value, String> {
        emit(on_progress, Progress::new("detect", 6, "正在检测 Capy 安装…"));
        let dir = self.find_capy_dir();
        let prep = self.prepare(dir, on_progress)?;
        self.ensure_closed(on_progress, 28)?;

        emit(on_progress, Progress::new("build", 48, "正在生成中文运行时与词典…"));
        let (dict_val, rules_val, explore_val, meta, entries, rules_len, dict_version, dict_hash) = {
            let dict = self.dict_lock();
            let eff = dict.effective_dictionary();
            let mut obj = Map::new();
            for (k, v) in &eff {
                obj.insert(k.clone(), Value::String(v.clone()));
            }
            let entries = eff.len();
            let rules = dict.base.rules.clone();
            let rules_len = rules.len();
            let mut explore_obj = Map::new();
            for (k, v) in &dict.base.explore {
                explore_obj.insert(k.clone(), Value::String(v.clone()));
            }
            let dict_version = dict
                .base
                .meta
                .version
                .clone()
                .unwrap_or_else(|| "1.0.0".to_string());
            let dict_hash = dict.hash();
            let meta = json!({
                "version": runtime::RUNTIME_VERSION,
                "entries": entries,
                "rules": rules_len,
                "exploreEntries": explore_obj.len(),
                "generatedAt": now_iso(),
            });
            (
                Value::Object(obj),
                Value::Array(rules),
                Value::Object(explore_obj),
                meta,
                entries,
                rules_len,
                dict_version,
                dict_hash,
            )
        };
        let runtime_source = runtime::build_runtime_source(&dict_val, &rules_val, &meta, &explore_val)?;
        let original_trimmed = prep.original.trim_end();
        let next = format!("{}\n\n{}\n", original_trimmed, runtime_source);
        let patched_hash = sha256_hex(next.as_bytes());

        emit(on_progress, Progress::new("write", 72, "正在写入汉化脚本…"));
        self.write_atomic(&prep.acq_path, &next, "写入汉化脚本")?;

        let prev = self.get_state();
        let state = json!({
            "appliedAt": now_iso(),
            "capyVersion": prep.version,
            "dictVersion": dict_version,
            "dictHash": dict_hash,
            "entries": entries,
            "rules": rules_len,
            "sha256Original": sha256_hex(prep.original.as_bytes()),
            "sha256Patched": patched_hash,
            "capyDir": prep.dir.to_string_lossy(),
            "backupPath": prep.backup_path.to_string_lossy(),
            "previousAppliedAt": prev.get("appliedAt").cloned().unwrap_or(Value::Null),
        });
        self.save_state(&state)?;

        emit(on_progress, Progress::new("verify", 88, "写入校验通过，汉化已生效"));
        let launched = self.launch_if_needed(
            &prep.dir,
            "autoLaunchAfterApply",
            on_progress,
            94,
            "正在启动 Capy…",
        );
        emit(
            on_progress,
            Progress::new(
                "done",
                100,
                if launched {
                    "汉化完成，Capy 已启动"
                } else {
                    "汉化完成，重新打开 Capy 即可看到中文界面"
                },
            ),
        );
        Ok(json!({
            "ok": true,
            "launched": launched,
            "version": prep.version,
            "entries": entries,
            "rules": rules_len,
        }))
    }

    pub fn restore(&self, on_progress: Option<ProgressFn<'_>>) -> Result<Value, String> {
        emit(on_progress, Progress::new("detect", 8, "正在检测 Capy 安装…"));
        let dir = self.find_capy_dir();
        let prep = self.prepare(dir, None)?;
        self.ensure_closed(on_progress, 30)?;

        emit(on_progress, Progress::new("write", 60, "正在还原原版界面脚本…"));
        self.write_atomic(&prep.acq_path, &prep.original, "还原原版")?;
        let check = fs::read_to_string(&prep.acq_path).unwrap_or_default();
        if runtime::has_injection(&check) {
            return Err("还原校验失败，文件仍包含汉化标记".to_string());
        }
        let mut state = self.get_state();
        if let Some(o) = state.as_object_mut() {
            o.insert("appliedAt".to_string(), Value::Null);
            o.insert("restoredAt".to_string(), json!(now_iso()));
            o.insert(
                "sha256Restored".to_string(),
                json!(sha256_hex(prep.original.as_bytes())),
            );
            // 清掉应用期字段，避免之后 Capy 更新时被误判为"汉化已失效"
            for k in [
                "capyVersion",
                "dictVersion",
                "dictHash",
                "entries",
                "rules",
                "sha256Patched",
            ] {
                o.insert(k.to_string(), Value::Null);
            }
        }
        self.save_state(&state)?;

        emit(on_progress, Progress::new("verify", 86, "校验通过，已恢复为英文原版"));
        let launched = self.launch_if_needed(
            &prep.dir,
            "autoLaunchAfterRestore",
            on_progress,
            96,
            "正在启动 Capy…",
        );
        emit(
            on_progress,
            Progress::new(
                "done",
                100,
                if prep.was_patched {
                    "已还原为英文原版"
                } else {
                    "当前已是英文原版，无需还原"
                },
            ),
        );
        Ok(json!({
            "ok": true,
            "launched": launched,
            "wasPatched": prep.was_patched,
        }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn version_normalization() {
        assert_eq!(normalize_version("0.13.2.0"), "0.13.2");
        assert_eq!(normalize_version("0.13.2"), "0.13.2");
        assert_eq!(normalize_version("0.13.2-beta.20261223"), "0.13.2-beta.20261223");
    }

    #[test]
    fn version_sanitizing() {
        assert_eq!(sanitize_version("0.13.2-beta.1"), "0.13.2-beta.1");
        assert_eq!(sanitize_version("1.0/2 3"), "1.0_2_3");
    }

    #[test]
    fn sha256_hex_matches_known_vector() {
        assert_eq!(
            sha256_hex(b"abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }

    #[test]
    fn write_atomic_roundtrip() {
        let n = SystemTime::now()
            .duration_since(SystemTime::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("capycn-atomic-{}-{}", std::process::id(), n));
        fs::create_dir_all(&dir).unwrap();
        let dict = Arc::new(Mutex::new(DictionaryStore::new(dir.join("overrides.json"))));
        let loc = CapyLocalizer::new(dir.clone(), dict);
        let target = dir.join("acquisition.v1.js");
        fs::write(&target, "old content").unwrap();
        let res = loc.write_atomic(&target, "new content", "写入测试").unwrap();
        assert_eq!(res["ok"], true);
        assert_eq!(fs::read_to_string(&target).unwrap(), "new content");
        assert!(!CapyLocalizer::suffixed(&target, TMP_SUFFIX).exists());
        assert!(!CapyLocalizer::suffixed(&target, BAK_SUFFIX).exists());
        let _ = fs::remove_dir_all(&dir);
    }
}
