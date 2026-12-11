// CraftTodo 桌面客户端入口（Tauri 2.x）。
//
// 职责划分（个人维护友好）：
//   - main.rs      ：插件注册、系统托盘、窗口关闭拦截（平台差异全部收敛在这里）
//   - error.rs     ：统一错误类型（{code, message}）
//   - models/      ：与前端交换的数据结构
//   - commands/    ：IPC 命令（命名规范：<域>:<动作>）
//   - services/    ：纯逻辑服务层（不依赖 tauri，可独立单测）
//
// 前端业务代码（apps/web/）零改动：静态导出产物直接作为 frontendDist 打包进来。

mod commands;
mod error;
mod models;
mod services;

use tauri::{Manager, WindowEvent};

fn main() {
    // 1. 单实例插件必须最先注册：
    //    检测到已有实例运行时，新进程把参数转交给旧实例并退出，
    //    由旧实例负责唤起主窗口（而不是再开一个窗口）。
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(
            |app: &tauri::AppHandle, _args: Vec<String>, _cwd: String| {
                // 第二个实例启动时：显示 + 取消最小化 + 置前
                if let Some(window) = app.get_webview_window(commands::MAIN_WINDOW_LABEL) {
                    let _ = window.show();
                    let _ = window.unminimize();
                    let _ = window.set_focus();
                }
            },
        ))
        // 2. 系统通知插件（system:notify 命令的底层）
        .plugin(tauri_plugin_notification::init())
        // 3. 文件对话框插件（dialog:open-file / dialog:save-file 的底层）
        .plugin(tauri_plugin_dialog::init())
        // 4. 文件系统插件（前端 JS API 使用；Rust 侧命令自行做 IO 与校验）
        .plugin(tauri_plugin_fs::init())
        // 5. 外壳插件（shell:allow-open：允许前端打开外部链接）
        .plugin(tauri_plugin_shell::init())
        // 6. 注册 IPC 命令：命令名一律 <域>:<动作>
        .invoke_handler(tauri::generate_handler![
            commands::app_get_settings,
            commands::app_save_settings,
            commands::app_quit,
            commands::file_read_text,
            commands::file_write_text,
            commands::system_notify,
            commands::dialog_open_file,
            commands::dialog_save_file,
        ])
        // 7. 启动前初始化：托盘 + 窗口关闭拦截
        .setup(|app| {
            setup_tray(app)?;
            setup_window_close_intercept(app)?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("CraftTodo 启动失败");
}

/// 创建系统托盘图标与右键菜单（显示主窗口 / 退出）。
/// 托盘图标复用窗口默认图标，避免额外资源文件。
fn setup_tray(app: &tauri::App) -> error::Result<()> {
    // 菜单项：id 用于事件路由，label 为显示文本
    let show = tauri::menu::MenuItem::with_id(
        app,
        "show",
        "显示主窗口",
        true,
        None::<&str>,
    )?;
    let quit = tauri::menu::MenuItem::with_id(
        app,
        "quit",
        "退出",
        true,
        None::<&str>,
    )?;
    let menu = tauri::menu::Menu::with_items(app, &[&show, &quit])?;

    // 托盘图标：优先用窗口默认图标（tauri.conf.json 中配置）
    let icon = app
        .default_window_icon()
        .ok_or_else(|| error::AppError::other("应用缺少默认窗口图标".to_string()))?
        .clone();

    tauri::tray::TrayIconBuilder::with_id("main-tray")
        .icon(icon)
        .tooltip("CraftTodo")
        .menu(&menu)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show" => {
                // 唤起主窗口并置前
                if let Some(window) = app.get_webview_window(commands::MAIN_WINDOW_LABEL) {
                    let _ = window.show();
                    let _ = window.unminimize();
                    let _ = window.set_focus();
                }
            }
            "quit" => {
                // 退出前保存窗口几何（与 app:quit 行为一致）
                let _ = commands::persist_window_geometry(app);
                app.exit(0);
            }
            _ => {}
        })
        .build(app)?;
    Ok(())
}

/// 拦截主窗口「关闭」事件：最小化到托盘而不是退出。
/// 用户仍可通过托盘菜单「显示主窗口 / 退出」控制程序。
fn setup_window_close_intercept(app: &tauri::App) -> error::Result<()> {
    let window = app
        .get_webview_window(commands::MAIN_WINDOW_LABEL)
        .ok_or_else(|| error::AppError::not_found("主窗口不存在".to_string()))?;

    // clone：on_window_event 要求 'static 闭包，window 需移入闭包；
    // WebviewWindow 是句柄包装，克隆成本极低。
    // move：闭包要求 'static，必须取得 window 的所有权（否则编译器报
    // E0373：closure may outlive the current function）
    window
        .clone()
        .on_window_event(move |event| {
        if let WindowEvent::CloseRequested { api, .. } = event {
            // 阻止默认关闭（否则进程直接退出）
            api.prevent_close();
            // 隐藏窗口 = 最小化到托盘（托盘菜单仍可唤起）
            let _ = window.hide();
        }
    });
    Ok(())
}
