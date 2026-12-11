"use client";

import { useState } from "react";
import Link from "next/link";
import { useApp } from "@/lib/store";
import { api } from "@/lib/api";
import { PROJECT_COLORS } from "@/lib/types";
import type { View } from "@/lib/types";

/* ---------- SVG icons (inline, 16px, stroke-based) ---------- */

const Icon = ({ d, size = 16 }: { d: string; size?: number }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    style={{ flexShrink: 0, opacity: 0.7 }}
    className="transition-colors"
  >
    <path d={d} />
  </svg>
);

const NAV_ITEMS: { view: View; label: string; icon: string }[] = [
  { view: { kind: "inbox" }, label: "收件箱", icon: "M22 12h-6l-2 3h-4l-2-3H2M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z" },
  { view: { kind: "today" }, label: "今天", icon: "M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z" },
  { view: { kind: "upcoming" }, label: "即将到来", icon: "M8 2v4M16 2v4M3 10h18M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z" },
  { view: { kind: "calendar" }, label: "日历", icon: "M8 2v4M16 2v4M3 10h18M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z" },
  { view: { kind: "all" }, label: "全部任务", icon: "M9 11l3 3L22 4M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" },
];

export default function Sidebar() {
  const { view, setView, projects, tasks, snapshot, dark, toggleDark, reload } =
    useApp();
  const [showProjectModal, setShowProjectModal] = useState(false);
  const [projectName, setProjectName] = useState("");
  const [projectTeamId, setProjectTeamId] = useState("");

  async function submitProject() {
    const name = projectName.trim();
    if (!name) return;
    try {
      await api.createProject(name, "grey", projectTeamId || null);
      setProjectName("");
      setProjectTeamId("");
      setShowProjectModal(false);
      await reload();
    } catch (err) {
      window.alert(err instanceof Error ? err.message : "创建项目失败");
    }
  }

  const projectCounts = new Map(
    projects
      .filter((p) => !p.is_inbox)
      .map((p) => [
        p.id,
        tasks.filter((t) => t.project_id === p.id && !t.completed).length,
      ]),
  );

  const personalProjects = projects.filter((p) => !p.is_inbox && !p.team_id);
  const teamProjects = projects.filter((p) => !p.is_inbox && !!p.team_id);
  const hasTeams = (snapshot?.teams ?? []).length > 0;

  return (
    <aside
      className="bg-sidebar border-r border-app flex flex-col"
      style={{ width: 266, flexShrink: 0, padding: "12px 8px" }}
    >
      {/* Main nav */}
      <nav style={{ display: "flex", flexDirection: "column", gap: 2 }}>
        {NAV_ITEMS.map((item) => (
          <div
            key={item.view.kind}
            className={`nav-item ${view.kind === item.view.kind ? "active" : ""}`}
            onClick={() => setView(item.view)}
            style={{ justifyContent: "flex-start" }}
          >
            <Icon d={item.icon} />
            <span>{item.label}</span>
          </div>
        ))}
        <div
          className={`nav-item ${view.kind === "stats" ? "active" : ""}`}
          onClick={() => setView({ kind: "stats" })}
          style={{ justifyContent: "flex-start" }}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0, opacity: 0.7 }}>
            <path d="M3 3v18h18M7 16l4-4 4 2 5-7" />
          </svg>
          <span>统计</span>
        </div>
        <Link
          href="/teams"
          className="nav-item"
          style={{ justifyContent: "flex-start", marginTop: 4 }}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0, opacity: 0.7 }}>
            <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2M9 7a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" />
          </svg>
          <span>团队</span>
        </Link>
      </nav>

      {/* Projects — split into personal and team projects */}
      <div style={{ display: "flex", flexDirection: "column", marginTop: 16 }}>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "0 10px",
          }}
        >
          <span className="section-label">项目</span>
          <button
            className="btn btn-ghost btn-icon"
            onClick={() => setShowProjectModal(true)}
            aria-label="新建项目"
            title="新建项目"
            style={{ padding: "2px 6px", fontSize: 18, lineHeight: 1, color: "var(--muted)" }}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 5v14M5 12h14" />
            </svg>
          </button>
        </div>

        {hasTeams && (
          <div style={{ marginTop: 6 }}>
            <div
              className="section-label"
              style={{ padding: "0 10px" }}
            >
              团队项目
            </div>
            {teamProjects.length === 0 ? (
              <div className="text-muted" style={{ fontSize: 12, padding: "0 10px" }}>
                暂无团队项目
              </div>
            ) : (
              teamProjects.map((p) => {
                const active = view.kind === "project" && view.id === p.id;
                return (
                  <div
                    key={p.id}
                    className={`nav-item ${active ? "active" : ""}`}
                    onClick={() => setView({ kind: "project", id: p.id })}
                    style={{ justifyContent: "flex-start" }}
                  >
                    <span
                      style={{
                        width: 10,
                        height: 10,
                        borderRadius: "50%",
                        flexShrink: 0,
                        background: PROJECT_COLORS[p.color] ?? p.color,
                      }}
                    />
                    <span style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {p.name}
                    </span>
                    {(projectCounts.get(p.id) ?? 0) > 0 && (
                      <span className="text-muted" style={{ fontSize: 11, fontWeight: 500 }}>
                        {projectCounts.get(p.id)}
                      </span>
                    )}
                  </div>
                );
              })
            )}
          </div>
        )}

        <div style={{ marginTop: 6 }}>
          <div
            className="section-label"
            style={{ padding: "0 10px" }}
          >
            个人项目
          </div>
          {personalProjects.length === 0 ? (
            <div className="text-muted" style={{ fontSize: 12, padding: "0 10px" }}>
              暂无个人项目
            </div>
          ) : (
            personalProjects.map((p) => {
              const active = view.kind === "project" && view.id === p.id;
              return (
                <div
                  key={p.id}
                  className={`nav-item ${active ? "active" : ""}`}
                  onClick={() => setView({ kind: "project", id: p.id })}
                  style={{ justifyContent: "flex-start" }}
                >
                  <span
                    style={{
                      width: 10,
                      height: 10,
                      borderRadius: "50%",
                      flexShrink: 0,
                      background: PROJECT_COLORS[p.color] ?? p.color,
                    }}
                  />
                  <span style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {p.name}
                  </span>
                  {(projectCounts.get(p.id) ?? 0) > 0 && (
                    <span className="text-muted" style={{ fontSize: 11, fontWeight: 500 }}>
                      {projectCounts.get(p.id)}
                    </span>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Create project modal (with optional team) */}
      {showProjectModal && (
        <div className="modal-backdrop" onClick={() => setShowProjectModal(false)}>
          <div
            className="modal-card"
            onClick={(e) => e.stopPropagation()}
            style={{ width: "min(400px, 92vw)" }}
          >
            <div className="flex items-center gap-2 px-4 py-3 border-b border-app">
              <h2 style={{ fontSize: 15, fontWeight: 600, margin: 0 }}>新建项目</h2>
              <button
                className="btn btn-ghost btn-icon"
                onClick={() => setShowProjectModal(false)}
                aria-label="关闭"
                style={{ marginLeft: "auto" }}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M18 6 6 18M6 6l12 12" />
                </svg>
              </button>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 12, padding: 16 }}>
              <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                <span style={{ fontSize: 13, color: "var(--label)" }}>项目名称</span>
                <input
                  className="input"
                  autoFocus
                  value={projectName}
                  onChange={(e) => setProjectName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void submitProject();
                  }}
                  placeholder="例如：Q1 路线图"
                />
              </label>
              <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                <span style={{ fontSize: 13, color: "var(--label)" }}>所属团队</span>
                <select
                  className="input"
                  value={projectTeamId}
                  onChange={(e) => setProjectTeamId(e.target.value)}
                >
                  <option value="">个人项目</option>
                  {(snapshot?.teams ?? []).map((team) => (
                    <option key={team.id} value={team.id}>
                      {team.name}
                    </option>
                  ))}
                </select>
              </label>
              <div className="flex justify-end gap-2">
                <button
                  className="btn btn-ghost"
                  onClick={() => setShowProjectModal(false)}
                >
                  取消
                </button>
                <button
                  className="btn btn-primary"
                  onClick={() => void submitProject()}
                  disabled={!projectName.trim()}
                  style={{ opacity: projectName.trim() ? 1 : 0.6 }}
                >
                  创建
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Footer */}
      <div
        style={{
          marginTop: "auto",
          padding: "8px 4px 0",
          display: "flex",
          flexDirection: "column",
          gap: 2,
        }}
      >
        <button
          className="btn btn-ghost"
          onClick={toggleDark}
          style={{ justifyContent: "flex-start" }}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0, opacity: 0.7 }}>
            {dark
              ? <path d="M12 3v1M12 20v1M4.22 4.22l.7.7M19.36 19.36l.7.7M2 12h1M21 12h1M4.22 19.78l.7-.7M19.36 4.64l.7-.7M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z" />
              : <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
            }
          </svg>
          <span>{dark ? "浅色模式" : "深色模式"}</span>
        </button>
        <Link
          href="/admin"
          className="btn btn-ghost"
          style={{ justifyContent: "flex-start" }}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0, opacity: 0.7 }}>
            <circle cx="12" cy="12" r="3" />
            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" />
          </svg>
          <span>管理后台</span>
        </Link>
      </div>
    </aside>
  );
}
