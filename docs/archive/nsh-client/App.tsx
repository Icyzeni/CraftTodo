/**
 * Focus — a Todoist-shaped task manager.
 *
 * NSH (TSX on a Rust engine) for the client, a Rust/Axum service for the
 * data. `src/store.ts` owns the state; every screen here reads it.
 *
 * Until a token is stored the app shows the sign-in screen; after that the
 * shell (sidebar + board + detail panel) mounts, the WebSocket opens, and
 * logout returns to the sign-in screen.
 */

import { effect, mount, View } from "nsh";
import { getToken } from "./src/api";
import { connect, disconnect } from "./src/ws";
import { initTheme, loadFilters, reload, authed, selectTask, toggleTask, visibleTasks } from "./src/store";
import { AuthScreen } from "./src/ui/auth";
import { Board } from "./src/ui/board";
import { DetailPanel } from "./src/ui/detail";
import { C } from "./src/ui/palette";
import { Sidebar } from "./src/ui/sidebar";

function App() {
  return (
    <View
      style={{
        flex: 1,
        flexDirection: "row",
        height: "100%",
        backgroundColor: C.bg,
        paddingTop: "env(safe-area-inset-top)",
        paddingBottom: "env(safe-area-inset-bottom)",
      }}
      // Todoist 网页版快捷键（desktop/Web 上键盘事件冒泡到根 View）：
      // - C：完成/取消完成当前视图第一个任务（无任务时忽略），兼容 c/C
      // - Escape：关闭任务详情面板（selectTask(null)）
      // 登录前不响应；忽略按住不放的自动重复，避免连按连切。
      onKeyDown={(e) => {
        if (!authed()) return;
        if (e.repeat) return;
        if (e.key === "c" || e.key === "C") {
          const first = visibleTasks()[0];
          if (first) void toggleTask(first.id);
        } else if (e.key === "Escape") {
          selectTask(null);
        }
      }}
    >
      <If when={authed()} else={<AuthScreen />}>
        <Sidebar />
        <Board />
        <DetailPanel />
      </If>
    </View>
  );
}

// Load once, then refresh every minute so changes made elsewhere show up.
effect(() => {
  initTheme();
  loadFilters();
});

// Data loads only while signed in; the gate re-runs this effect on sign-in.
effect(() => {
  if (!authed()) return;
  reload();
  const timer = setInterval(() => {
    reload();
  }, 60_000);
  return () => clearInterval(timer as unknown as number);
});

// The real-time socket follows the same gate: open after sign-in, close on logout.
effect(() => {
  if (!authed()) return;
  void connect();
  return () => disconnect();
});

// Restores a stored token, then flips the gate.
effect(() => {
  void getToken().then((saved) => {
    if (saved !== null) authed.set(true);
  });
});

mount(App);
