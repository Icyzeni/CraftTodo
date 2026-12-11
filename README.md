# CraftTodo

> 本项目由 WorkBuddy 开发。

Todoist 风格的任务管理工具 —— 一个产品，三端实现：

- **apps/web** — Next.js 16（React 19 + TypeScript + Tailwind CSS）前端主体，静态导出
- **apps/desktop** — Tauri 2.x 桌面壳，直接复用 web 的静态导出产物，前端业务代码零改动
- **apps/server** — Rust (axum) 后端：REST API + WebSocket + SQLite

## 架构

```
浏览器/桌面 ──HTTP/WS──▶ apps/server (axum, :8787)
                          ▲
        ┌─────────────────┴──────────────┐
   apps/web (Next.js)              apps/desktop (Tauri 壳)
   浏览器模式                        桌面模式：Tauri IPC + 本地配置
                                     打包输入 = apps/web/out（next build 产物）
```

桌面端当前为过渡方案：数据请求走 `http://127.0.0.1:8787`，需本地运行 server；
后续规划 server 作为 Tauri sidecar 随客户端分发（详见 docs/tauri-tech-review.md）。

## 快速开始

```bash
# 1) 后端（首次先编辑 apps/server/.env，设置 TODOIST_JWT_SECRET）
cd apps/server
cp .env.example .env        # 或直接编辑已有 .env
cargo run                   # http://127.0.0.1:8787

# 2) 前端（浏览器模式）
cd apps/web
npm install
npm run dev                 # http://localhost:3000

# 3) 桌面端
cd apps/desktop
npm install
npm run web:build           # 产出 apps/web/out（tauri.conf.json 的 frontendDist 指向它）
npm run dev                 # tauri dev：自动起 web dev server（端口 3000）+ 桌面窗口
npm run build               # 全平台打包，产物在 src-tauri/target/release/bundle/
```

## 截图

| 登录 | 主界面 | 详情 | 深色模式 |
|---|---|---|---|
| ![login](docs/screenshots/login.png) | ![main](docs/screenshots/main.png) | ![detail](docs/screenshots/detail.png) | ![dark](docs/screenshots/dark-mode.png) |

更多：[docs/tauri-tech-review.md](docs/tauri-tech-review.md)（桌面端技术评审）

## 目录结构

```
apps/web/       Next.js 前端（主体）
apps/desktop/  Tauri 桌面端
apps/server/   Rust 后端
brand/         品牌资产（SVG + 图标构建脚本）
docs/          文档（截图 / 技术评审 / archive 归档）
```

## License

MIT — see [LICENSE](LICENSE)
