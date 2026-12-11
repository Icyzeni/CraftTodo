"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import type { ActivityEntry } from "@/lib/types";

const ACTION_LABELS: Record<string, string> = {
  task_created: "创建了任务",
  task_completed: "完成了任务",
  task_updated: "更新了任务",
  task_deleted: "删除了任务",
  comment_added: "发表了评论",
  member_joined: "加入了项目",
  member_left: "离开了项目",
  task_assigned: "指派了任务",
};

function actionLabel(action: string): string {
  return ACTION_LABELS[action] ?? action;
}

export default function ActivityPanel({ projectId }: { projectId: string }) {
  const [entries, setEntries] = useState<ActivityEntry[]>([]);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    let active = true;
    api
      .activity(projectId)
      .then((list) => {
        if (active) setEntries(list);
      })
      .catch(() => {
        if (active) setEntries([]);
      });
    return () => {
      active = false;
    };
  }, [projectId, open]);

  return (
    <div
      style={{
        borderTop: "1px solid var(--border)",
        background: "var(--surface)",
      }}
    >
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        style={{
          width: "100%",
          display: "flex",
          alignItems: "center",
          gap: 6,
          padding: "8px 16px",
          fontSize: 13,
          fontWeight: 600,
          background: "transparent",
          border: "none",
          cursor: "pointer",
          color: "var(--text)",
        }}
      >
        <span style={{ transition: "transform 0.15s", display: "inline-block", transform: open ? "rotate(90deg)" : "none", color: "var(--muted)" }}>
          ▸
        </span>
        动态
        <span style={{ marginLeft: "auto", fontSize: 11, color: "var(--muted)", fontWeight: 400 }}>
          {entries.length > 0 && !open ? `${entries.length} 条` : ""}
        </span>
      </button>
      {open && (
        <div style={{ padding: "0 16px 12px", display: "flex", flexDirection: "column", gap: 6 }}>
          {entries.length === 0 ? (
            <div style={{ fontSize: 13, color: "var(--muted)" }}>暂无动态</div>
          ) : (
            entries.map((e) => (
              <div
                key={e.id}
                style={{
                  display: "flex",
                  gap: 8,
                  fontSize: 13,
                  padding: "4px 0",
                  borderTop: "1px solid var(--border)",
                }}
              >
                <span style={{ color: "var(--accent)", flexShrink: 0 }}>●</span>
                <span>
                  <b>{e.user_name}</b> {actionLabel(e.action)}
                  {e.task_content ? `「${e.task_content}」` : ""}
                </span>
                <span style={{ marginLeft: "auto", color: "var(--muted)", fontSize: 11, flexShrink: 0 }}>
                  {new Date(e.created_at).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })}
                </span>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
