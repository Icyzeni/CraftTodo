//! 统一错误类型。
//!
//! 所有 IPC 命令失败时，前端收到的都是同一个结构：
//! ```json
//! { "code": "io", "message": "IO 错误: ...", "data": null }
//! ```
//!
//! 前端适配层（apps/desktop/src/tauri-bridge.ts）负责把该结构转换成
//! apps/web 业务代码可读的中文错误信息。

use serde::ser::{SerializeStruct, Serializer};

/// 应用统一错误枚举。
/// 变体即错误码（code），message 为人类可读描述。
#[derive(Debug)]
pub enum AppError {
    /// 文件 / 系统 IO 错误（读写文件、目录创建失败等）
    Io(String),
    /// JSON 解析或序列化错误
    Json(String),
    /// 参数校验失败（路径非法、窗口几何越界等）
    Validation(String),
    /// 资源不存在（文件缺失、窗口缺失等）
    NotFound(String),
    /// 兜底错误（插件返回的未知错误等）
    Other(String),
}

/// 命令统一返回类型别名：`Result<T, AppError>` 的简写。
/// main.rs 的 setup 函数用这个别名声明返回类型。
pub type Result<T> = std::result::Result<T, AppError>;

impl AppError {
    /// 错误码（前端按 code 分支处理）
    pub fn code(&self) -> &str {
        match self {
            AppError::Io(_) => "io",
            AppError::Json(_) => "json",
            AppError::Validation(_) => "validation",
            AppError::NotFound(_) => "not_found",
            AppError::Other(_) => "other",
        }
    }

    /// 便捷构造器
    pub fn io(msg: impl Into<String>) -> Self {
        AppError::Io(msg.into())
    }
    pub fn json(msg: impl Into<String>) -> Self {
        AppError::Json(msg.into())
    }
    pub fn validation(msg: impl Into<String>) -> Self {
        AppError::Validation(msg.into())
    }
    pub fn not_found(msg: impl Into<String>) -> Self {
        AppError::NotFound(msg.into())
    }
    pub fn other(msg: impl Into<String>) -> Self {
        AppError::Other(msg.into())
    }
}

impl std::fmt::Display for AppError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            AppError::Io(m) => write!(f, "IO 错误: {m}"),
            AppError::Json(m) => write!(f, "数据解析错误: {m}"),
            AppError::Validation(m) => write!(f, "参数校验失败: {m}"),
            AppError::NotFound(m) => write!(f, "未找到: {m}"),
            AppError::Other(m) => write!(f, "未知错误: {m}"),
        }
    }
}

/// 序列化为前端约定的 {code, message} 结构。
/// 不用 derive 是为了精确控制输出字段，避免泄露内部细节。
/// 注意：返回类型必须写全 `std::result::Result`——本文件定义的
/// `Result<T>` 别名（单参数）会遮蔽 std 的双参数 Result。
impl serde::Serialize for AppError {
    fn serialize<S: Serializer>(&self, serializer: S) -> std::result::Result<S::Ok, S::Error> {
        let mut state = serializer.serialize_struct("AppError", 2)?;
        state.serialize_field("code", self.code())?;
        state.serialize_field("message", &self.to_string())?;
        state.end()
    }
}

/// 实现 std::error::Error：使 AppError 能进入任何返回
/// Box<dyn std::error::Error> 的场景（如 Tauri setup 闭包）。
impl std::error::Error for AppError {}

/// From<tauri::Error>：main.rs 的 setup 函数里大量使用 `?` 传播
/// tauri::Error（菜单构建、托盘构建等），统一转成 AppError。
impl From<tauri::Error> for AppError {
    fn from(e: tauri::Error) -> Self {
        AppError::other(e.to_string())
    }
}
