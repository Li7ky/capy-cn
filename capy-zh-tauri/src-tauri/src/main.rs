#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod capy;
mod dictionary;
mod runtime;

use capy::{CapyLocalizer, Progress};
use dictionary::DictionaryStore;
use serde_json::{json, Map, Value};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, State};

const LOG_MAX_BYTES: u64 = 2 * 1024 * 1024;
const IMPORT_MAX_BYTES: u64 = 32 * 1024 * 1024;

struct AppState {
    localizer: Arc<Mutex<CapyLocalizer>>,
    dict: Arc<Mutex<DictionaryStore>>,
    logs: Arc<Mutex<Vec<Value>>>,
    data_dir: PathBuf,
    busy: Arc<AtomicBool>,
}

fn default_data_dir() -> PathBuf {
    let dir = if let Ok(appdata) = std::env::var("APPDATA") {
        if !appdata.is_empty() {
            PathBuf::from(appdata).join("Capy CN")
        } else {
            PathBuf::new()
        }
    } else {
        PathBuf::new()
    };
    let dir = if dir.as_os_str().is_empty() {
        if let Ok(profile) = std::env::var("USERPROFILE") {
            if !profile.is_empty() {
                PathBuf::from(profile)
                    .join("AppData")
                    .join("Roaming")
                    .join("Capy CN")
            } else {
                std::env::temp_dir().join("Capy CN")
            }
        } else {
            std::env::temp_dir().join("Capy CN")
        }
    } else {
        dir
    };
    migrate_legacy_data_dir(&dir);
    dir
}

/// 历史品牌的数据目录迁移到「Capy CN」：首次启动时把设置、状态、
/// 词条覆盖、备份与日志整体搬过去，用户无感升级。
/// 「译屿」v2.x 的数据更新，优先迁它；没有再退回 v1.x「Capy汉化工具」。
fn migrate_legacy_data_dir(new_dir: &Path) {
    if new_dir.exists() {
        return;
    }
    let Some(parent) = new_dir.parent() else { return };
    for legacy_name in ["译屿", "Capy汉化工具"] {
        let legacy = parent.join(legacy_name);
        if !legacy.is_dir() {
            continue;
        }
        fn copy_tree(src: &Path, dst: &Path) {
            let _ = fs::create_dir_all(dst);
            let Ok(rd) = fs::read_dir(src) else { return };
            for e in rd.flatten() {
                let s = e.path();
                let d = dst.join(e.file_name());
                if s.is_dir() {
                    copy_tree(&s, &d);
                } else if !d.exists() {
                    let _ = fs::copy(&s, &d);
                }
            }
        }
        copy_tree(&legacy, new_dir);
        if new_dir.exists() {
            break;
        }
    }
}

fn downloads_dir(data_dir: &Path) -> PathBuf {
    if let Ok(profile) = std::env::var("USERPROFILE") {
        if !profile.is_empty() {
            let p = PathBuf::from(profile).join("Downloads");
            if p.exists() {
                return p;
            }
        }
    }
    data_dir.to_path_buf()
}

fn log_line(
    app: &AppHandle,
    logs: &Arc<Mutex<Vec<Value>>>,
    data_dir: &Path,
    level: &str,
    message: &str,
) -> Value {
    let entry = json!({
        "time": capy::now_iso(),
        "level": level,
        "message": message,
    });
    if let Ok(mut list) = logs.lock() {
        list.push(entry.clone());
        if list.len() > 200 {
            let drop_n = list.len() - 200;
            list.drain(0..drop_n);
        }
    }
    let log_dir = data_dir.join("logs");
    let _ = fs::create_dir_all(&log_dir);
    let log_file = log_dir.join("app.log");
    if let Ok(meta) = fs::metadata(&log_file) {
        if meta.len() > LOG_MAX_BYTES {
            let backup = log_dir.join("app.log.1");
            let _ = fs::remove_file(&backup);
            let _ = fs::rename(&log_file, &backup);
        }
    }
    if let Ok(mut f) = fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(&log_file)
    {
        let _ = writeln!(
            f,
            "{}\t{}\t{}",
            entry["time"].as_str().unwrap_or(""),
            level,
            message
        );
    }
    let _ = app.emit("log:push", &entry);
    entry
}

fn read_log_entries(data_dir: &Path, limit: usize) -> Vec<Value> {
    let log_dir = data_dir.join("logs");
    let mut out: Vec<Value> = Vec::new();
    for name in ["app.log.1", "app.log"] {
        if let Ok(text) = fs::read_to_string(log_dir.join(name)) {
            for line in text.lines() {
                if line.is_empty() {
                    continue;
                }
                let mut parts = line.splitn(3, '\t');
                let time = parts.next().unwrap_or("");
                let level = parts.next().unwrap_or("");
                let message = parts.next().unwrap_or("");
                if time.is_empty() || level.is_empty() {
                    continue;
                }
                out.push(json!({"time": time, "level": level, "message": message}));
            }
        }
    }
    if out.len() > limit {
        out.split_off(out.len() - limit)
    } else {
        out
    }
}

fn read_log_text(data_dir: &Path, logs: &Arc<Mutex<Vec<Value>>>) -> String {
    let mut parts: Vec<String> = Vec::new();
    let log_dir = data_dir.join("logs");
    for name in ["app.log.1", "app.log"] {
        if let Ok(text) = fs::read_to_string(log_dir.join(name)) {
            let trimmed = text.trim_end().to_string();
            if !trimmed.is_empty() {
                parts.push(trimmed);
            }
        }
    }
    if !parts.is_empty() {
        return format!("{}\n", parts.join("\n"));
    }
    let list = logs.lock().map(|v| v.clone()).unwrap_or_default();
    let mut out = String::new();
    for e in list {
        out.push_str(&format!(
            "{}\t{}\t{}\n",
            e["time"].as_str().unwrap_or(""),
            e["level"].as_str().unwrap_or(""),
            e["message"].as_str().unwrap_or("")
        ));
    }
    out
}

fn lock_localizer<'a>(state: &'a State<'_, AppState>) -> std::sync::MutexGuard<'a, CapyLocalizer> {
    state
        .localizer
        .lock()
        .unwrap_or_else(|e| e.into_inner())
}

fn lock_dict<'a>(state: &'a State<'_, AppState>) -> std::sync::MutexGuard<'a, DictionaryStore> {
    state.dict.lock().unwrap_or_else(|e| e.into_inner())
}

#[tauri::command]
async fn status(state: State<'_, AppState>) -> Result<Value, String> {
    lock_localizer(&state).status()
}

#[tauri::command]
async fn logs(state: State<'_, AppState>) -> Result<Vec<Value>, String> {
    let entries = read_log_entries(&state.data_dir, 200);
    if !entries.is_empty() {
        return Ok(entries);
    }
    Ok(state
        .logs
        .lock()
        .map(|v| v.clone())
        .unwrap_or_default())
}

#[tauri::command]
async fn open_folder(state: State<'_, AppState>, which: Option<String>) -> Result<String, String> {
    let target = match which.as_deref().unwrap_or("") {
        "backup" => lock_localizer(&state).backup_dir.clone(),
        "capy" => lock_localizer(&state)
            .find_capy_dir()
            .unwrap_or_else(|| state.data_dir.clone()),
        "logs" => state.data_dir.join("logs"),
        _ => state.data_dir.clone(),
    };
    let _ = fs::create_dir_all(&target);
    let spawned = if cfg!(target_os = "windows") {
        Command::new("explorer").arg(&target).spawn()
    } else if cfg!(target_os = "macos") {
        Command::new("open").arg(&target).spawn()
    } else {
        Command::new("xdg-open").arg(&target).spawn()
    };
    spawned.map_err(|e| format!("打开目录失败：{}", e))?;
    Ok(target.to_string_lossy().to_string())
}

/// 在系统默认浏览器中打开项目 GitHub 仓库（仅放行本项目地址）。
#[tauri::command]
async fn open_url(url: String) -> Result<(), String> {
    let trimmed = url.trim();
    if !(trimmed == "https://github.com/Li7ky/capy-cn"
        || trimmed.starts_with("https://github.com/Li7ky/capy-cn/")
        || trimmed.starts_with("https://github.com/Li7ky/capy-cn#")
        || trimmed.starts_with("https://github.com/Li7ky/capy-cn?"))
    {
        return Err("不支持的链接".to_string());
    }
    // Windows 下用 CREATE_NO_WINDOW 启动 cmd，避免弹出黑色控制台窗口
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        Command::new("cmd")
            .args(["/C", "start", "", trimmed])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| format!("打开链接失败：{}", e))?;
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg(trimmed)
            .spawn()
            .map_err(|e| format!("打开链接失败：{}", e))?;
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        Command::new("xdg-open")
            .arg(trimmed)
            .spawn()
            .map_err(|e| format!("打开链接失败：{}", e))?;
    }
    Ok(())
}

#[tauri::command]
async fn launch_capy(app: AppHandle, state: State<'_, AppState>) -> Result<Value, String> {
    let dir = lock_localizer(&state)
        .find_capy_dir()
        .ok_or_else(|| "未找到 Capy 安装目录".to_string())?;
    if !capy::list_capy_processes().is_empty() {
        return Ok(json!({"alreadyRunning": true}));
    }
    if !capy::launch_capy(&dir) {
        return Err("启动 Capy 失败".to_string());
    }
    log_line(
        &app,
        &state.logs,
        &state.data_dir,
        "info",
        "已启动 Capy",
    );
    Ok(json!({"alreadyRunning": false}))
}

#[tauri::command]
async fn quit_capy(app: AppHandle, state: State<'_, AppState>) -> Result<Value, String> {
    let n = capy::list_capy_processes().len();
    if n > 0 {
        capy::kill_capy();
    }
    log_line(
        &app,
        &state.logs,
        &state.data_dir,
        "info",
        &format!("已关闭 Capy（{} 个进程）", n),
    );
    Ok(json!({"killed": n}))
}

#[tauri::command]
async fn get_settings(state: State<'_, AppState>) -> Result<Value, String> {
    Ok(lock_localizer(&state).get_settings())
}

#[tauri::command]
async fn save_settings(state: State<'_, AppState>, patch: Value) -> Result<Value, String> {
    let mut loc = lock_localizer(&state);
    loc.save_settings(&patch)?;
    loc.status()
}

#[tauri::command]
async fn auto_detect(app: AppHandle, state: State<'_, AppState>) -> Result<Value, String> {
    // 先记下用户原有目录：检测失败要回滚，不能把手动配置清掉
    let prev_dir = lock_localizer(&state).settings.capy_dir.clone();
    let result = {
        let mut loc = lock_localizer(&state);
        loc.save_settings(&json!({"capyDir": ""}))?;
        loc.status()?
    };
    if !result["capy"]["installed"].as_bool().unwrap_or(false) {
        let _ = {
            let mut loc = lock_localizer(&state);
            loc.save_settings(&json!({"capyDir": prev_dir}))
        };
        return Err("未能自动找到 Capy，请手动选择安装目录（通常为 %LOCALAPPDATA%\\Programs\\Capy）".to_string());
    }
    log_line(
        &app,
        &state.logs,
        &state.data_dir,
        "info",
        &format!(
            "已自动检测到 Capy {}：{}",
            result["capy"]["version"].as_str().unwrap_or("未知"),
            result["capy"]["dir"].as_str().unwrap_or("")
        ),
    );
    Ok(result)
}

#[tauri::command]
async fn apply(app: AppHandle, state: State<'_, AppState>) -> Result<Value, String> {
    if state.busy.swap(true, Ordering::SeqCst) {
        return Err("当前有操作正在进行，请稍候".to_string());
    }
    let localizer = state.localizer.clone();
    let logs = state.logs.clone();
    let data_dir = state.data_dir.clone();
    let busy = state.busy.clone();
    let app2 = app.clone();
    let joined = tauri::async_runtime::spawn_blocking(move || {
        log_line(&app2, &logs, &data_dir, "info", "开始一键汉化…");
        let loc = localizer.lock().unwrap_or_else(|e| e.into_inner());
        let on_progress = |p: Progress| {
            log_line(&app2, &logs, &data_dir, "info", &p.message);
            let _ = app2.emit("localize:progress", &p);
        };
        loc.apply(Some(&on_progress))
    })
    .await;
    busy.store(false, Ordering::SeqCst);
    let res = joined
        .map_err(|e| format!("任务执行失败：{}", e))?
        .map_err(|e| e)?;
    log_line(
        &app,
        &state.logs,
        &state.data_dir,
        "success",
        &format!(
            "汉化完成：{} 条词条、{} 条规则，Capy {}",
            res["entries"].as_u64().unwrap_or(0),
            res["rules"].as_u64().unwrap_or(0),
            res["version"].as_str().unwrap_or("")
        ),
    );
    Ok(res)
}

#[tauri::command]
async fn restore(app: AppHandle, state: State<'_, AppState>) -> Result<Value, String> {
    if state.busy.swap(true, Ordering::SeqCst) {
        return Err("当前有操作正在进行，请稍候".to_string());
    }
    let localizer = state.localizer.clone();
    let logs = state.logs.clone();
    let data_dir = state.data_dir.clone();
    let busy = state.busy.clone();
    let app2 = app.clone();
    let joined = tauri::async_runtime::spawn_blocking(move || {
        log_line(&app2, &logs, &data_dir, "info", "开始还原原版…");
        let loc = localizer.lock().unwrap_or_else(|e| e.into_inner());
        let on_progress = |p: Progress| {
            log_line(&app2, &logs, &data_dir, "info", &p.message);
            let _ = app2.emit("localize:progress", &p);
        };
        loc.restore(Some(&on_progress))
    })
    .await;
    busy.store(false, Ordering::SeqCst);
    let res = joined
        .map_err(|e| format!("任务执行失败：{}", e))?
        .map_err(|e| e)?;
    let was_patched = res["wasPatched"].as_bool().unwrap_or(false);
    log_line(
        &app,
        &state.logs,
        &state.data_dir,
        "success",
        if was_patched {
            "已还原为英文原版"
        } else {
            "当前已是英文原版"
        },
    );
    Ok(res)
}

#[tauri::command]
async fn dict_stats(state: State<'_, AppState>) -> Result<Value, String> {
    Ok(lock_dict(&state).meta())
}

#[tauri::command]
async fn dict_search(state: State<'_, AppState>, query: Value) -> Result<Value, String> {
    let q = query.get("query").and_then(|v| v.as_str()).unwrap_or("");
    let filter = query.get("filter").and_then(|v| v.as_str()).unwrap_or("all");
    let page = query.get("page").and_then(|v| v.as_i64()).unwrap_or(1);
    let page_size = query
        .get("pageSize")
        .and_then(|v| v.as_i64())
        .unwrap_or(50);
    Ok(lock_dict(&state).search(q, filter, page, page_size))
}

#[tauri::command]
async fn dict_overrides(state: State<'_, AppState>) -> Result<Value, String> {
    let dict = lock_dict(&state);
    let mut keys: Vec<String> = dict.overrides.keys().cloned().collect();
    keys.sort();
    let mut map = Map::new();
    for k in keys {
        if let Some(v) = dict.overrides.get(&k) {
            map.insert(k, Value::String(v.clone()));
        }
    }
    Ok(Value::Object(map))
}

#[tauri::command]
async fn dict_all(state: State<'_, AppState>) -> Result<Value, String> {
    Ok(lock_dict(&state).search("", "all", 1, 1_000_000))
}

#[tauri::command]
async fn dict_set(
    app: AppHandle,
    state: State<'_, AppState>,
    en: String,
    zh: String,
) -> Result<Value, String> {
    let (entry, stats) = {
        let mut dict = lock_dict(&state);
        let entry = dict.set_override(&en, &zh)?;
        let stats = dict.meta();
        (entry, stats)
    };
    let st = lock_localizer(&state).status()?;
    log_line(
        &app,
        &state.logs,
        &state.data_dir,
        "info",
        &format!(
            "已保存自定义词条：{} → {}",
            entry["en"].as_str().unwrap_or(&en),
            entry["zh"].as_str().unwrap_or(&zh)
        ),
    );
    Ok(json!({"entry": entry, "stats": stats, "status": st}))
}

#[tauri::command]
async fn dict_remove(app: AppHandle, state: State<'_, AppState>, en: String) -> Result<Value, String> {
    let stats = {
        let mut dict = lock_dict(&state);
        dict.remove_override(&en);
        dict.meta()
    };
    let st = lock_localizer(&state).status()?;
    log_line(
        &app,
        &state.logs,
        &state.data_dir,
        "info",
        &format!("已删除自定义词条：{}", en),
    );
    Ok(json!({"stats": stats, "status": st}))
}

#[tauri::command]
async fn dict_set_batch(
    app: AppHandle,
    state: State<'_, AppState>,
    entries: Value,
) -> Result<Value, String> {
    let list = entries
        .as_array()
        .ok_or_else(|| "缺少要导入的词条数据".to_string())?
        .clone();
    let (summary, stats) = {
        let mut dict = lock_dict(&state);
        let summary = dict.set_overrides_batch(&list);
        let stats = dict.meta();
        (summary, stats)
    };
    let st = lock_localizer(&state).status()?;
    let tail = if summary["failed"].as_i64().unwrap_or(0) > 0 {
        format!(" / 失败 {} 条", summary["failed"])
    } else {
        String::new()
    };
    log_line(
        &app,
        &state.logs,
        &state.data_dir,
        "info",
        &format!(
            "批量导入：新增 {} 条 / 覆盖 {} 条 / 跳过 {} 条{}",
            summary["added"], summary["updated"], summary["skipped"], tail
        ),
    );
    Ok(json!({"summary": summary, "stats": stats, "status": st}))
}

#[tauri::command]
async fn dict_remove_batch(
    app: AppHandle,
    state: State<'_, AppState>,
    ens: Value,
) -> Result<Value, String> {
    let keys: Vec<String> = ens
        .as_array()
        .map(|arr| {
            arr.iter()
                .map(|v| v.as_str().unwrap_or("").to_string())
                .collect()
        })
        .unwrap_or_default();
    let (removed, stats) = {
        let mut dict = lock_dict(&state);
        let removed = dict.remove_overrides(&keys);
        let stats = dict.meta();
        (removed, stats)
    };
    let st = lock_localizer(&state).status()?;
    log_line(
        &app,
        &state.logs,
        &state.data_dir,
        "info",
        &format!("批量删除自定义词条：{} 条", removed),
    );
    Ok(json!({"removed": removed, "stats": stats, "status": st}))
}

#[tauri::command]
async fn import_file(app: AppHandle, state: State<'_, AppState>) -> Result<Value, String> {
    let picked = rfd::FileDialog::new()
        .set_title("选择要导入的词典文件")
        .add_filter("词典文件", &["json", "csv", "txt"])
        .pick_file();
    let Some(file) = picked else {
        return Ok(json!({"canceled": true}));
    };
    let fsize = fs::metadata(&file).map(|m| m.len()).unwrap_or(0);
    if fsize > IMPORT_MAX_BYTES {
        return Err(format!(
            "文件过大（{} MB），请拆分成小于 32 MB 的文件后再导入",
            fsize / 1024 / 1024
        ));
    }
    let bytes = fs::read(&file).map_err(|e| format!("读取文件失败：{}", e))?;
    let text = String::from_utf8_lossy(&bytes).to_string();
    let name = file
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_default();
    log_line(
        &app,
        &state.logs,
        &state.data_dir,
        "info",
        &format!("已读取导入文件：{}", file.display()),
    );
    Ok(json!({
        "canceled": false,
        "path": file.to_string_lossy(),
        "name": name,
        "text": text,
    }))
}

#[tauri::command]
async fn save_file(
    app: AppHandle,
    state: State<'_, AppState>,
    default_name: Option<String>,
    format: Option<String>,
    text: Option<String>,
) -> Result<Value, String> {
    let text = text.unwrap_or_default();
    if text.is_empty() {
        return Err("没有可导出的内容".to_string());
    }
    let fmt = format.unwrap_or_else(|| "json".to_string()).to_lowercase();
    let is_csv = fmt == "csv";
    let title = if is_csv {
        "导出词典（CSV）"
    } else {
        "导出词典（JSON）"
    };
    let ext = if is_csv { "csv" } else { "json" };
    let filter_name = if is_csv { "CSV 文件" } else { "JSON 文件" };
    let default_name = default_name.unwrap_or_else(|| {
        if is_csv {
            "capy-cn-dict.csv".to_string()
        } else {
            "capy-cn-dict.json".to_string()
        }
    });
    let mut dialog = rfd::FileDialog::new()
        .set_title(title)
        .set_file_name(&default_name)
        .add_filter(filter_name, &[ext]);
    let dl = downloads_dir(&state.data_dir);
    if dl.exists() {
        dialog = dialog.set_directory(&dl);
    }
    let Some(mut target) = dialog.save_file() else {
        return Ok(json!({"canceled": true}));
    };
    if target.extension().is_none() {
        target.set_extension(ext);
    }
    let body = if is_csv && !text.starts_with('\u{feff}') {
        format!("\u{feff}{}", text)
    } else {
        text
    };
    fs::write(&target, body.as_bytes()).map_err(|e| format!("保存文件失败：{}", e))?;
    log_line(
        &app,
        &state.logs,
        &state.data_dir,
        "success",
        &format!(
            "已导出词典（{}）：{}",
            if is_csv { "CSV" } else { "JSON" },
            target.display()
        ),
    );
    Ok(json!({"canceled": false, "path": target.to_string_lossy()}))
}

#[tauri::command]
async fn export_logs(app: AppHandle, state: State<'_, AppState>) -> Result<Value, String> {
    let date = chrono::Local::now().format("%Y-%m-%d").to_string();
    let default_name = format!("capy-cn-logs-{}.txt", date);
    let mut dialog = rfd::FileDialog::new()
        .set_title("导出运行日志")
        .set_file_name(&default_name)
        .add_filter("文本文件", &["txt"]);
    let dl = downloads_dir(&state.data_dir);
    if dl.exists() {
        dialog = dialog.set_directory(&dl);
    }
    let Some(mut target) = dialog.save_file() else {
        return Ok(json!({"canceled": true}));
    };
    if target.extension().is_none() {
        target.set_extension("txt");
    }
    let body = read_log_text(&state.data_dir, &state.logs);
    fs::write(&target, body.as_bytes()).map_err(|e| format!("保存文件失败：{}", e))?;
    log_line(
        &app,
        &state.logs,
        &state.data_dir,
        "info",
        &format!("已导出日志：{}", target.display()),
    );
    Ok(json!({"canceled": false, "path": target.to_string_lossy()}))
}

fn main() {
    let data_dir = default_data_dir();
    let _ = fs::create_dir_all(&data_dir);
    let dict = Arc::new(Mutex::new(DictionaryStore::new(
        data_dir.join("overrides.json"),
    )));
    let localizer = Arc::new(Mutex::new(CapyLocalizer::new(
        data_dir.clone(),
        dict.clone(),
    )));
    let state = AppState {
        localizer,
        dict,
        logs: Arc::new(Mutex::new(Vec::new())),
        data_dir,
        busy: Arc::new(AtomicBool::new(false)),
    };
    tauri::Builder::default()
        .manage(state)
        .invoke_handler(tauri::generate_handler![
            status,
            logs,
            open_folder,
            open_url,
            launch_capy,
            quit_capy,
            get_settings,
            save_settings,
            auto_detect,
            apply,
            restore,
            dict_stats,
            dict_search,
            dict_overrides,
            dict_all,
            dict_set,
            dict_remove,
            dict_set_batch,
            dict_remove_batch,
            import_file,
            save_file,
            export_logs
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
