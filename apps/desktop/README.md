# 桌面客户端（apps/desktop/）

用 [Tauri 2.x](https://tauri.app/) 把 `apps/web/`（Next.js 16 静态导出产物）打包成
Windows / macOS / Linux 桌面客户端。前端业务代码零改动，所有平台差异收敛在
`src/tauri-bridge.ts` 单一适配层。

## 目录结构

```
apps/desktop/
├── package.json            # npm scripts（dev / build / web:build / typecheck）
├── src/
│   └── tauri-bridge.ts     # 前端适配层：isDesktop()、call()、getSettings/saveSettings/notify/openFile/saveFile/readTextFile/writeTextFile/quitApp
└── src-tauri/              # Rust 侧（Tauri 壳）
    ├── Cargo.toml          # 依赖声明（tauri + 4 个插件 + serde）
    ├── build.rs            # 标准 Tauri 构建脚本
    ├── tauri.conf.json     # 窗口 / 打包 / 托盘 / updater 占位配置
    ├── capabilities/
    │   └── default.json    # 最小权限白名单（fs 仅限配置目录与文档目录）
    ├── icons/              # 应用图标（首次打包前需生成，见 icons/README.md）
    └── src/
        ├── main.rs         # 入口：插件注册、单实例、托盘、关闭拦截
        ├── error.rs        # 统一 AppError（序列化为 {code, message}）
        ├── models/         # Settings / WindowGeometry / CommandResult
        ├── commands/       # IPC 命令（<域>:<动作> 命名）
        └── services/       # SettingsService（纯逻辑，可单测）
```

## 环境要求

- **Rust**（stable，1.77+）：https://rustup.rs 安装，含 cargo
- **Node.js 18+** 与 npm
- **Windows**：WebView2（Win11 自带）+ NSIS/WiX（tauri build 自动处理）
- **macOS**：Xcode Command Line Tools（`xcode-select --install`）
- **Linux**（deb/appimage）：`libwebkit2gtk-4.1-dev`、`libssl-dev` 等系统依赖，
  见 https://tauri.app/start/prerequisites/

## 首次运行

```bash
# 1. 前端依赖 + 静态导出（产物在 apps/web/out，tauri.conf.json 的 frontendDist 指向它）
cd apps/web && npm install && npm run build

# 2. 桌面壳依赖 + 开发模式（tauri dev 会自动跑 web dev server，端口 3000）
cd apps/desktop && npm install

# 首次打包前生成应用图标（icons/README.md 有说明，需一张 512x512 PNG）
npx tauri icon ./icon.png

npm run dev
```

> `npm run dev`（tauri dev）时前端走 devUrl（localhost:3000，热更新）；
> `npm run build`（tauri build）时先执行 `web:build` 静态导出再打包。

## 三平台打包

```bash
cd apps/desktop

# 全平台（当前机器可打包的平台）
npm run build

# 指定平台：Windows（msi + nsis）
npx tauri build --target x86_64-pc-windows-msvc
# macOS（dmg）
npx tauri build --target universal-apple-darwin
# Linux（deb + appimage）
npx tauri build --target x86_64-unknown-linux-gnu
```

产物在 `src-tauri/target/release/bundle/`：
- Windows：`msi/`、`nsis/`（安装器）
- macOS：`dmg/`
- Linux：`deb/`、`appimage/`

## 前端如何使用适配层

```ts
import { isDesktop, getSettings, notify } from "@/lib/tauri-bridge";

if (isDesktop()) {
  const settings = await getSettings();       // 桌面模式：读本地 JSON 配置
  await notify("提醒", "任务已更新");          // 系统通知
} else {
  // 浏览器模式：走原有 web 逻辑（axum 后端等），行为不变
}
```

浏览器环境下所有适配函数安全降级（返回 null / false），不会抛错。

## 后续规划

**方案 B（下一迭代）：Tauri 自定义协议代理 + server sidecar，实现桌面端真正独立。**

当前方案 A：桌面模式下前端 api 调用走绝对基址 `http://127.0.0.1:8787`，
依赖用户机器上运行着 `apps/server/`（axum 后端）。这是过渡方案——用户没跑 server
时桌面端所有数据功能不可用。

方案 B 长期解法：
1. Tauri 侧注册自定义协议 handler，把前端 `/api/*` 请求代理转发到本地 axum
   （或直接在 Rust 侧实现等价端点）；
2. 把 `apps/server/` 打包为 Tauri sidecar 随客户端分发（`bundle.externalBin`），
   桌面端启动时自动拉起，退出时回收；
3. 前端 api 基址在桌面模式统一走协议相对路径，浏览器模式不变。

届时桌面端不再依赖用户手动运行 server，与浏览器端行为完全对等。

## 自动更新（后续）

`tauri.conf.json` 已预留 `plugins.updater` 占位（当前 `active: false`）。
启用步骤：

1. 生成密钥对：`npx tauri signer generate -w ~/.tauri/desktop.key`
2. 把公钥填入 `plugins.updater.pubkey`
3. `active` 改 `true`，`endpoints` 换成你的静态 JSON 端点
4. 发布签名后的安装包 + `latest.json`（`npx tauri build --upload` 配合 providers）

## 代码签名（后续）

- **Windows**：`bundle.windows.certificateThumbprint` + 环境变量
  `TAURI_SIGNING_PRIVATE_KEY`（EV 证书走硬件令牌）
- **macOS**：`bundle.macOS.signingIdentity` + `APPLE_CERTIFICATE` /
  `APPLE_SIGNING_PASSWORD` 环境变量，并做公证（notarytool）
- **Linux**：deb 走 GPG 签名（`bundle.linux.deb.signature`）

## IPC 命令一览（<域>:<动作>）

| 命令 | 前端函数 | 说明 |
| --- | --- | --- |
| `app:get-settings` | `getSettings()` | 读取本地设置 |
| `app:save-settings` | `saveSettings(s)` | 保存本地设置 |
| `app:quit` | `quitApp()` | 保存窗口几何后退出 |
| `file:read-text` | `readTextFile(path)` | 读文本文件 |
| `file:write-text` | `writeTextFile(path, c)` | 写文本文件 |
| `system:notify` | `notify(title, body)` | 系统通知 |
| `dialog:open-file` | `openFile()` | 打开文件选择框 |
| `dialog:save-file` | `saveFile()` | 打开保存对话框 |

Rust 侧每个命令的失败统一序列化为 `{code, message}`，前端 `call()` 转成
`[桌面端][code] message（命令名）` 可读错误。
