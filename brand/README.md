# CraftTodo 品牌资源

本目录包含 CraftTodo 项目的完整品牌标识。

## 文件说明

### 源文件

- `crafttodo-mark.svg` — 主图标（圆角矩形 + 渐变背景 + C / ✓ 组合）
- `crafttodo-mark-small.svg` — 极小尺寸优化版（16×16 / 32×32 / 48×48）
- `crafttodo-logo.svg` — 横向组合 Logo（图标 + CraftTodo 文字）
- `render.mjs` — 渲染脚本，基于 Playwright 将 SVG 导出为 PNG/ICO/ICNS

### 输出文件 (`output/`)

| 文件 | 用途 |
|---|---|
| `crafttodo-mark-512.png` | 主图标高清版 |
| `crafttodo-mark-{16,32,48,64,128,256}.png` | 各尺寸图标 |
| `crafttodo-logo.png` | 横向 Logo PNG |
| `apple-touch-icon.png` | iOS / Safari 书签图标（180×180） |
| `web-app-manifest-192x192.png` | PWA manifest 图标 |
| `web-app-manifest-512x512.png` | PWA manifest 大图标 |
| `icon.ico` | Windows / 浏览器 favicon（16/32/48/256） |
| `icon.icns` | macOS 应用图标 |
| `tauri-icon-{32,128,256,512}.png` | Tauri 桌面端图标 |

## 设计要点

- 主色：渐变 `#F2634F` → `#C93B2D`，与现有 web 客户端的 `--accent` 一致。
- 图标：负空间勾勒字母 **C**，开口处嵌入一个完成标记 **✓**，传达 "Craft" + "Todo" 的双重含义。
- 圆角：与 web 客户端设计令牌 `--radius-lg` / `--radius-xl` 风格统一。

## 重新生成

```bash
node brand/render.mjs
```

需要 Node.js + Playwright + Python Pillow。
