//! 与前端（apps/desktop/src/tauri-bridge.ts）交换的数据结构。
//!
//! 约定：
//! - Rust 字段名 = JSON key = 前端 TS interface 字段名（serde 默认行为）。
//! - 所有字段都提供默认值，保证旧配置文件缺字段时也能正常解析。

use crate::error::AppError;
use serde::{Deserialize, Serialize};

/// 本地设置（持久化在 app_cache_dir/settings.json）。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Settings {
    /// 主题：dark / light
    #[serde(default = "default_theme")]
    pub theme: String,
    /// 界面语言：zh-CN / en-US
    #[serde(default = "default_language")]
    pub language: String,
    /// 上次窗口几何（位置 + 尺寸），下次启动时恢复
    #[serde(default)]
    pub window_geometry: Option<WindowGeometry>,
}

fn default_theme() -> String {
    "dark".to_string()
}
fn default_language() -> String {
    "zh-CN".to_string()
}

/// 窗口几何：屏幕坐标（物理像素）+ 尺寸。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WindowGeometry {
    pub x: i64,
    pub y: i64,
    pub width: i64,
    pub height: i64,
}

/// 命令统一返回类型：成功返回数据，失败返回 AppError
/// （自动序列化为 {code, message} 传给前端）。
pub type CommandResult<T> = Result<T, AppError>;
