"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useApp } from "@/lib/store";
import type { Label, Project, View } from "@/lib/types";
import Sidebar from "@/components/sidebar";
import Board from "@/components/board";
import DetailModal from "@/components/detail-modal";
import ActivityPanel from "@/components/activity-panel";
import NotificationBell from "@/components/notification-bell";

function viewTitle(view: View, projects: Project[], labels: Label[]): string {
  switch (view.kind) {
    case "inbox":
      return "收件箱";
    case "today":
      return "今天";
    case "upcoming":
      return "即将到来";
    case "calendar":
      return "日历";
    case "stats":
      return "统计";
    case "all":
      return "全部任务";
    case "label":
      return labels.find((l) => l.id === view.name)?.name ?? "标签";
    case "project":
      return projects.find((p) => p.id === view.id)?.name ?? "项目";
  }
}

export default function Home() {
  const router = useRouter();
  const { view, projects, snapshot, search, setSearch, reload } = useApp();

  useEffect(() => {
    if (!localStorage.getItem("todoist_token")) {
      router.replace("/login");
      return;
    }
    // AppProvider is mounted in the root layout and doesn't remount on
    // navigation — after login → home, the snapshot is stale (no token
    // when it was first fetched). Reload here to pick up teams data.
    reload();
  }, [router, reload]);

  return (
    <div style={{ display: "flex", height: "100vh", overflow: "hidden" }}>
      <Sidebar />
      <div
        style={{
          flex: 1,
          minWidth: 0,
          display: "flex",
          flexDirection: "column",
        }}
      >
        <header
          style={{
            padding: "14px 24px",
            borderBottom: "1px solid var(--border)",
            flexShrink: 0,
            display: "flex",
            alignItems: "center",
            gap: 12,
            background: "var(--bg)",
          }}
        >
          <h1 style={{ fontSize: 18, fontWeight: 700, margin: 0, flexShrink: 0, letterSpacing: "-0.01em" }}>
            {viewTitle(view, projects, snapshot?.labels ?? [])}
          </h1>
          <input
            className="input"
            placeholder="搜索任务…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{ maxWidth: 280, marginLeft: "auto", fontSize: 13 }}
          />
          <NotificationBell />
        </header>
        <Board />
        {view.kind === "project" && (
          <ActivityPanel projectId={view.id} />
        )}
        <DetailModal />
      </div>
    </div>
  );
}
