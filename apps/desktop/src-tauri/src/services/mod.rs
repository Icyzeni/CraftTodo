//! 纯逻辑服务层。
//!
//! 本模块不依赖 tauri（只依赖 std + serde），可独立单元测试。
//! 职责：本地设置 JSON 文件的读写、默认值合并、几何校验。

use crate::error::AppError;
use crate::models::{Settings, WindowGeometry};
use std::fs;
use std::path::Path;

/// 窗口尺寸的最小允许值（低于此值视为非法配置）
const MIN_WINDOW_SIZE: i64 = 200;

/// 设置文件名（相对配置目录）
const SETTINGS_FILE: &str = "settings.json";

/// 设置服务：无状态，全部为静态方法。
pub struct SettingsService;

impl SettingsService {
    /// 默认设置（新装用户 / 配置文件缺失时使用）。
    pub fn defaults() -> Settings {
        Settings {
            theme: "dark".to_string(),
            language: "zh-CN".to_string(),
            window_geometry: None,
        }
    }

    /// 读取设置：文件不存在时返回默认值；存在则解析并合并默认值。
    pub fn load(dir: &Path) -> Result<Settings, AppError> {
        let file = dir.join(SETTINGS_FILE);
        if !file.exists() {
            // 首次运行：还没有配置文件，直接给默认值
            return Ok(Self::defaults());
        }
        let raw = fs::read_to_string(&file).map_err(|e| AppError::io(e.to_string()))?;
        let parsed: Settings =
            serde_json::from_str(&raw).map_err(|e| AppError::json(e.to_string()))?;
        Ok(Self::merge_defaults(parsed))
    }

    /// 保存设置：先校验再落盘，成功后返回规范化后的设置。
    pub fn save(dir: &Path, settings: &Settings) -> Result<Settings, AppError> {
        let validated = Self::validate(settings)?;
        fs::create_dir_all(dir).map_err(|e| AppError::io(e.to_string()))?;
        let file = dir.join(SETTINGS_FILE);
        let pretty =
            serde_json::to_string_pretty(&validated).map_err(|e| AppError::json(e.to_string()))?;
        fs::write(&file, pretty).map_err(|e| AppError::io(e.to_string()))?;
        Ok(validated)
    }

    /// 局部更新：只覆盖窗口几何，其余设置保持不变。
    /// 用于退出前 / 关闭到托盘时保存窗口位置与尺寸。
    pub fn update_geometry(dir: &Path, geometry: &WindowGeometry) -> Result<Settings, AppError> {
        let mut settings = Self::load(dir)?;
        settings.window_geometry = Some(geometry.clone());
        Self::save(dir, &settings)
    }

    /// 合并默认值：字段为空字符串时回退到默认（兼容手动编辑过的旧配置）。
    fn merge_defaults(mut settings: Settings) -> Settings {
        if settings.theme.is_empty() {
            settings.theme = Self::defaults().theme;
        }
        if settings.language.is_empty() {
            settings.language = Self::defaults().language;
        }
        settings
    }

    /// 校验设置：窗口几何必须为正数且不小于最小尺寸。
    fn validate(settings: &Settings) -> Result<Settings, AppError> {
        if let Some(g) = &settings.window_geometry {
            if g.width < MIN_WINDOW_SIZE || g.height < MIN_WINDOW_SIZE {
                return Err(AppError::validation(format!(
                    "窗口尺寸过小（{}x{}），最小 {}x{}",
                    g.width, g.height, MIN_WINDOW_SIZE, MIN_WINDOW_SIZE
                )));
            }
            if g.width <= 0 || g.height <= 0 || g.x < -8192 || g.y < -8192 {
                return Err(AppError::validation(
                    "窗口几何参数非法（尺寸必须为正，位置不能过偏）".to_string(),
                ));
            }
        }
        Ok(settings.clone())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn load_missing_file_returns_defaults() {
        let dir = std::env::temp_dir().join("desktop-test-missing");
        let _ = fs::remove_dir_all(&dir);
        let settings = SettingsService::load(&dir).unwrap();
        assert_eq!(settings.theme, "dark");
        assert_eq!(settings.language, "zh-CN");
        assert!(settings.window_geometry.is_none());
    }

    #[test]
    fn save_then_load_roundtrip() {
        let dir = std::env::temp_dir().join("desktop-test-roundtrip");
        let _ = fs::remove_dir_all(&dir);
        let settings = Settings {
            theme: "light".to_string(),
            language: "en-US".to_string(),
            window_geometry: Some(WindowGeometry {
                x: 100,
                y: 50,
                width: 1024,
                height: 768,
            }),
        };
        let saved = SettingsService::save(&dir, &settings).unwrap();
        assert_eq!(saved.theme, "light");
        let loaded = SettingsService::load(&dir).unwrap();
        assert_eq!(loaded.window_geometry.unwrap().width, 1024);
    }

    #[test]
    fn validate_rejects_tiny_window() {
        let dir = std::env::temp_dir().join("desktop-test-tiny");
        let _ = fs::remove_dir_all(&dir);
        let settings = Settings {
            theme: "dark".to_string(),
            language: "zh-CN".to_string(),
            window_geometry: Some(WindowGeometry {
                x: 0,
                y: 0,
                width: 100,
                height: 100,
            }),
        };
        assert!(matches!(
            SettingsService::save(&dir, &settings),
            Err(AppError::Validation(_))
        ));
    }
}
