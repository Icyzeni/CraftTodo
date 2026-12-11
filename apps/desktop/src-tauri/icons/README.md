# 应用图标（icons/）

`tauri build` / `tauri dev` / `cargo check` 要求本目录下存在图标文件
（tauri.conf.json 的 `bundle.icon` 引用 32x32.png、128x128.png、
128x128@2x.png、icon.icns、icon.ico）。

## 当前状态

仓库附带一个**最小有效 icon.ico**（16x16 纯色占位，仅为通过 tauri-build
的构建期校验，Windows 资源管理器里会显示为一个单色小方块）。

## 替换为正式图标

准备一张 **512x512 PNG**（建议设计稿，如 `#4F46E5` 底色 + 白色字母「NSH」），
在 apps/desktop/ 目录下执行：

```bash
npx tauri icon ./icon.png
```

该命令会自动产出本目录所需的全部尺寸与格式（png / ico / icns），
覆盖占位文件，无需手工逐个转换。
