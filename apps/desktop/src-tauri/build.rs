// Tauri 2.x 标准构建脚本：
// 在 cargo build 时读取 tauri.conf.json，校验配置并生成所需代码。
// 无需自定义逻辑，保持官方默认即可。

fn main() {
    tauri_build::build()
}
