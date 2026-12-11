//! IPC 命令实现层。
//!
//! 命名规范：`<域>:<动作>`（如 app:get-settings、file:read-text）。
//! Tauri v2 默认用 Rust 函数名作命令名，这里通过 rename 属性
//! 显式注册为带域前缀的 kebab-case 名字，与前端 tauri-bridge.ts 一一对应。
//!
//! 所有命令返回 Result<T, AppError>，AppError 序列化为 {code, message}。
//!
//! 域划分：
//! - app:     应用级（设置读写、退出）
//! - file:    文件读写（路径由用户通过对话框选择）
//! - system:  系统集成（通知）
//! - dialog:  对话框封装

use crate::error::AppError;
use crate::models::{CommandResult, Settings, WindowGeometry};
use crate::services::SettingsService;
use std::path::Path;
use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_notification::NotificationExt;

/// 配置目录（app_cache_dir）解析的辅助函数。
/// 多个命令都要用，抽出来避免重复。
fn config_dir(app: &AppHandle) -> Result<std::path::PathBuf, AppError> {
    app.path()
        .app_cache_dir()
        .map_err(|e| AppError::other(format!("无法获取配置目录: {e}")))
}

// ---------------------------------------------------------------- app 域

/// app:get-settings —— 读取本地设置。
/// 前端：await getSettings()
#[tauri::command(rename = "app:get-settings")]
pub fn app_get_settings(app: AppHandle) -> CommandResult<Settings> {
    let dir = config_dir(&app)?;
    SettingsService::load(&dir)
}

/// app:save-settings —— 保存本地设置（先校验再落盘）。
/// 前端：await saveSettings(settings)
#[tauri::command(rename = "app:save-settings")]
pub fn app_save_settings(app: AppHandle, settings: Settings) -> CommandResult<Settings> {
    let dir = config_dir(&app)?;
    SettingsService::save(&dir, &settings)
}

/// app:quit —— 退出前保存窗口几何（下次启动恢复位置与尺寸），然后退出进程。
/// 前端：await quitApp()
#[tauri::command(rename = "app:quit")]
pub fn app_quit(app: AppHandle) -> CommandResult<()> {
    persist_window_geometry(&app)?;
    app.exit(0);
    Ok(())
}

// ---------------------------------------------------------------- file 域

/// file:read-text —— 读取文本文件。
/// path 由前端传入（通常来自 dialog:open-file 的用户选择）。
/// 前端：await readTextFile(path)
#[tauri::command(rename = "file:read-text")]
pub fn file_read_text(path: String) -> CommandResult<String> {
    let p = Path::new(&path);
    if !p.exists() {
        return Err(AppError::not_found(format!("文件不存在: {path}")));
    }
    let content = std::fs::read_to_string(p).map_err(|e| AppError::io(e.to_string()))?;
    Ok(content)
}

/// file:write-text —— 写入文本文件（自动创建父目录）。
/// 前端：await writeTextFile(path, content)
#[tauri::command(rename = "file:write-text")]
pub fn file_write_text(path: String, content: String) -> CommandResult<()> {
    let p = Path::new(&path);
    if let Some(parent) = p.parent() {
        std::fs::create_dir_all(parent).map_err(|e| AppError::io(e.to_string()))?;
    }
    std::fs::write(p, content).map_err(|e| AppError::io(e.to_string()))?;
    Ok(())
}

// -------------------------------------------------------------- system 域

/// system:notify —— 弹出系统通知（封装 notification 插件）。
/// 前端：await notify(title, body)
#[tauri::command(rename = "system:notify")]
pub fn system_notify(app: AppHandle, title: String, body: String) -> CommandResult<()> {
    app.notification()
        .builder()
        .title(&title)
        .body(&body)
        .show()
        .map_err(|e| AppError::other(e.to_string()))?;
    Ok(())
}

// -------------------------------------------------------------- dialog 域

/// dialog:open-file —— 打开文件选择框，返回所选路径；用户取消时返回 null。
/// 前端：await openFile()
/// 注意：dialog 插件 v2 的同步方法名是 blocking_pick_file（非阻塞
/// 版本 pick_file 接收回调，不适合命令式返回）。
#[tauri::command(rename = "dialog:open-file")]
pub fn dialog_open_file(app: AppHandle) -> CommandResult<Option<String>> {
    let path = app
        .dialog()
        .file()
        .add_filter("所有文件", &["*"])
        .blocking_pick_file();
    // FilePath 是枚举（Path / Url 两种来源），as_path() 归一为 &Path
    // （URL 来源时返回 None，按取消处理）。
    Ok(path.and_then(|p| {
        p.as_path().map(|q| q.to_string_lossy().into_owned())
    }))
}

/// dialog:save-file —— 打开保存对话框，返回目标路径；用户取消时返回 null。
/// 前端：await saveFile()
#[tauri::command(rename = "dialog:save-file")]
pub fn dialog_save_file(app: AppHandle) -> CommandResult<Option<String>> {
    let path = app
        .dialog()
        .file()
        .add_filter("文本文件", &["txt", "md", "json"])
        .blocking_save_file();
    // 同 open-file：FilePath 枚举归一为路径字符串（闭包内转 owned String）
    Ok(path.and_then(|p| {
        p.as_path().map(|q| q.to_string_lossy().into_owned())
    }))
}

// ------------------------------------------------------------ 内部工具函数

/// 读取主窗口当前的位置与尺寸，写入设置文件的 window_geometry。
/// 供 app:quit 与托盘「退出」菜单项复用。
pub fn persist_window_geometry(app: &AppHandle) -> CommandResult<()> {
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| AppError::not_found("主窗口不存在".to_string()))?;
    // outer_position / outer_size 是物理像素，与保存的几何单位一致
    let (pos, size) = (
        window.outer_position().map_err(|e| AppError::other(e.to_string()))?,
        window
            .outer_size()
            .map_err(|e| AppError::other(e.to_string()))?,
    );
    let geometry = WindowGeometry {
        x: pos.x as i64,
        y: pos.y as i64,
        width: size.width as i64,
        height: size.height as i64,
    };
    let dir = config_dir(app)?;
    SettingsService::update_geometry(&dir, &geometry)?;
    Ok(())
}

/// 主窗口标签（供 main.rs 引用，避免魔法字符串散落）。
pub const MAIN_WINDOW_LABEL: &str = "main";
