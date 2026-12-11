/**
 * 前端适配层（桌面模式）。
 *
 * 设计目标：
 * - web 业务代码零改动：本文件是「平台差异」的唯一收敛点。
 * - 浏览器环境（web dev）下所有函数可安全调用，返回 null / 抛普通 Error。
 * - 桌面环境（Tauri）下走 IPC，错误统一转换。
 *
 * 部署方式：把本文件复制（或软链）到 apps/web/src/lib/tauri-bridge.ts，
 * 业务代码按需 `import { isDesktop, getSettings, ... } from "@/lib/tauri-bridge"`。
 * 浏览器构建不会引入 @tauri-apps/api 的运行时依赖（invoke 通过全局对象获取）。
 */

/** 与 Rust 侧 models::Settings 对应的结构。 */
export interface Settings {
  theme: string;
  language: string;
  window_geometry: WindowGeometry | null;
}

/** 与 Rust 侧 models::WindowGeometry 对应的结构。 */
export interface WindowGeometry {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** 统一调用结果：ok 为 true 时 data 有效，否则 error 可读。 */
export type CallResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: Error };

/**
 * 是否运行在桌面（Tauri）环境。
 * Tauri 2.x 会注入 window.__TAURI_INTERNALS__；withGlobalTauri 时另有 __TAURI__。
 */
export function isDesktop(): boolean {
  return (
    typeof window !== "undefined" &&
    ("__TAURI_INTERNALS__" in window || "__TAURI__" in window)
  );
}

/** 惰性获取 invoke：优先用 Tauri 注入的全局对象，兜底动态 import。 */
async function getInvoke(): Promise<InvokeFn | null> {
  const w = window as unknown as {
    __TAURI__?: { core?: { invoke: InvokeFn } };
    __TAURI_INTERNALS__?: { invoke: InvokeFn };
  };
  if (w.__TAURI_INTERNALS__?.invoke) {
    return w.__TAURI_INTERNALS__.invoke;
  }
  if (w.__TAURI__?.core?.invoke) {
    return w.__TAURI__.core.invoke;
  }
  // 非 Tauri 环境：尝试动态 import（浏览器 web dev 下会失败，返回 null）
  try {
    const mod = await import("@tauri-apps/api/core");
    return mod.invoke;
  } catch {
    return null;
  }
}

type InvokeFn = <T>(
  command: string,
  args?: Record<string, unknown>,
) => Promise<T>;

/**
 * 统一调用入口：调用 <域>:<动作> 命令并做错误转换。
 * Rust 侧错误结构为 { code, message }，这里转成中文可读 Error。
 */
export async function call<T>(
  command: string,
  args?: Record<string, unknown>,
): Promise<CallResult<T>> {
  const invoke = await getInvoke();
  if (!invoke) {
    return {
      ok: false,
      error: new Error(`[桌面端] 当前不在 Tauri 环境，无法执行命令 ${command}`),
    };
  }
  try {
    const data = await invoke<T>(command, args);
    return { ok: true, data };
  } catch (raw) {
    return { ok: false, error: toReadableError(raw, command) };
  }
}

/** 把任意 IPC 错误（Rust {code,message} 或字符串）转成可读 Error。 */
function toReadableError(raw: unknown, command: string): Error {
  if (
    raw &&
    typeof raw === "object" &&
    "code" in raw &&
    "message" in raw
  ) {
    const r = raw as { code: string; message: string };
    return new Error(`[桌面端][${r.code}] ${r.message}（命令 ${command}）`);
  }
  return new Error(`[桌面端] ${command} 执行失败: ${String(raw)}`);
}

// ---------------------------------------------------------------- 对外 API

/** app:get-settings —— 读取本地设置。 */
export async function getSettings(): Promise<Settings | null> {
  const r = await call<Settings>("app:get-settings");
  return r.ok ? r.data : null;
}

/** app:save-settings —— 保存本地设置。 */
export async function saveSettings(settings: Settings): Promise<boolean> {
  const r = await call<Settings>("app:save-settings", { settings });
  return r.ok;
}

/** system:notify —— 弹出系统通知。 */
export async function notify(title: string, body: string): Promise<boolean> {
  const r = await call<void>("system:notify", { title, body });
  return r.ok;
}

/** dialog:open-file —— 打开文件选择框，返回所选路径（取消为 null）。 */
export async function openFile(): Promise<string | null> {
  const r = await call<string | null>("dialog:open-file");
  return r.ok ? r.data : null;
}

/** dialog:save-file —— 打开保存对话框，返回目标路径（取消为 null）。 */
export async function saveFile(): Promise<string | null> {
  const r = await call<string | null>("dialog:save-file");
  return r.ok ? r.data : null;
}

/** file:read-text —— 读取文本文件。 */
export async function readTextFile(path: string): Promise<string | null> {
  const r = await call<string>("file:read-text", { path });
  return r.ok ? r.data : null;
}

/** file:write-text —— 写入文本文件。 */
export async function writeTextFile(
  path: string,
  content: string,
): Promise<boolean> {
  const r = await call<void>("file:write-text", { path, content });
  return r.ok;
}

/** app:quit —— 保存窗口几何后退出。 */
export async function quitApp(): Promise<boolean> {
  const r = await call<void>("app:quit");
  return r.ok;
}

/**
 * 业务代码的条件分支标志：
 * - isDesktop() === true  → 桌面模式（关闭按钮已由 Rust 侧拦截为最小化到托盘）
 * - isDesktop() === false → 浏览器模式（web dev / Web 部署）
 */
export const desktopMode = { current: isDesktop() };
