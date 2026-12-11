"use client";

import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { useApp } from "../lib/store";
import type { Attachment, Comment, Label, TaskInput, TeamMember, User } from "../lib/types";
import { PROJECT_COLORS } from "../lib/types";

const PRIORITY_OPTIONS = [
  { value: "1", label: "P1", color: "#dc4c3e" },
  { value: "2", label: "P2", color: "#e8912d" },
  { value: "3", label: "P3", color: "#d6b04a" },
  { value: "4", label: "P4", color: "#9aa0a6" },
];

const RECURRENCE_OPTIONS = [
  { value: "", label: "无" },
  { value: "daily", label: "每天" },
  { value: "weekly", label: "每周" },
  { value: "monthly", label: "每月" },
];

export default function DetailModal() {
  const {
    selectedTaskId,
    selectTask,
    tasks,
    updateTask,
    createSubtask,
    toggleComplete,
    childMap,
    reload,
    snapshot,
  } = useApp();

  const task = tasks.find((t) => t.id === selectedTaskId) ?? null;
  const project = task
    ? snapshot?.projects.find((p) => p.id === task.project_id) ?? null
    : null;

  const [comments, setComments] = useState<Comment[]>([]);
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [teamMembers, setTeamMembers] = useState<TeamMember[]>([]);
  const [newComment, setNewComment] = useState("");
  const [newSubtask, setNewSubtask] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);

  // content/description are staged locally: onChange only updates the draft,
  // a single PATCH is committed on blur (or 500ms after typing stops) instead
  // of one request per keystroke. Drafts reset whenever the task changes.
  const [contentDraft, setContentDraft] = useState(task?.content ?? "");
  const [descriptionDraft, setDescriptionDraft] = useState(
    task?.description ?? "",
  );
  const contentTimer = useRef<number | null>(null);
  const descriptionTimer = useRef<number | null>(null);

  // Fetch comments + attachments whenever the selected task changes.
  useEffect(() => {
    if (!task) {
      setComments([]);
      setAttachments([]);
      setTeamMembers([]);
      return;
    }
    setContentDraft(task.content);
    setDescriptionDraft(task.description ?? "");
    if (contentTimer.current !== null) {
      window.clearTimeout(contentTimer.current);
      contentTimer.current = null;
    }
    if (descriptionTimer.current !== null) {
      window.clearTimeout(descriptionTimer.current);
      descriptionTimer.current = null;
    }
    let active = true;
    api
      .comments(task.id)
      .then((list) => {
        if (active) setComments(list);
      })
      .catch(() => {
        if (active) setComments([]);
      });
    api
      .attachments(task.id)
      .then((list) => {
        if (active) setAttachments(list);
      })
      .catch(() => {
        if (active) setAttachments([]);
      });
    // Team members of the task's project team are assignable too.
    const teamId = project?.team_id;
    if (teamId) {
      api
        .team(teamId)
        .then((d) => {
          if (active) setTeamMembers(d.members);
        })
        .catch(() => {
          if (active) setTeamMembers([]);
        });
    } else {
      setTeamMembers([]);
    }
    return () => {
      active = false;
    };
  }, [task?.id, project?.team_id]);

  if (!task) return null;

  const children = childMap.get(task.id) ?? [];

  /** Single-commit for a staged text field: flush any pending debounce,
   * skip no-op edits, and surface failures instead of silent rejections. */
  const commitStaged = (
    draft: string,
    current: string,
    setter: (v: string) => void,
    timer: React.MutableRefObject<number | null>,
    patch: (v: string) => Partial<TaskInput>,
  ) => {
    if (timer.current !== null) {
      window.clearTimeout(timer.current);
      timer.current = null;
    }
    if (draft === current) return;
    updateTask(task.id, patch(draft)).catch((err) => {
      window.alert(err instanceof Error ? err.message : "保存失败");
      setter(current); // revert to the persisted value
    });
  };
  const commitContent = () =>
    commitStaged(
      contentDraft,
      task.content,
      setContentDraft,
      contentTimer,
      (v) => ({ content: v }),
    );
  const commitDescription = () =>
    commitStaged(
      descriptionDraft,
      task.description ?? "",
      setDescriptionDraft,
      descriptionTimer,
      (v) => ({ description: v }),
    );

  /** Field patch with error handling (selects/date pickers fire once per change). */
  const patchTask = (id: string, input: Partial<TaskInput>) => {
    updateTask(id, input).catch((err) => {
      window.alert(err instanceof Error ? err.message : "保存失败");
    });
  };

  // Assignable people: all users plus the task's project team members.
  const assignableUsers = (() => {
    const seen = new Set<string>();
    const out: User[] = [];
    for (const u of [...(snapshot?.users ?? []), ...teamMembers.map((m) => ({ id: m.user_id, name: m.name }))]) {
      if (seen.has(u.id)) continue;
      seen.add(u.id);
      out.push(u);
    }
    return out;
  })();

  const handleDelete = async () => {
    try {
      await api.deleteTask(task.id);
      selectTask(null);
      await reload();
    } catch (err) {
      window.alert(err instanceof Error ? err.message : "删除失败");
    }
  };

  const handleAddComment = async () => {
    const text = newComment.trim();
    if (!text) return;
    try {
      await api.createComment(task.id, text);
      setNewComment("");
      const list = await api.comments(task.id);
      setComments(list);
    } catch (err) {
      window.alert(err instanceof Error ? err.message : "评论失败");
    }
  };

  const handleDeleteComment = async (commentId: string) => {
    try {
      await api.deleteComment(task.id, commentId);
      setComments((prev) => prev.filter((c) => c.id !== commentId));
    } catch (err) {
      window.alert(err instanceof Error ? err.message : "删除评论失败");
    }
  };

  const handleAddSubtask = async () => {
    const text = newSubtask.trim();
    if (!text) return;
    try {
      await createSubtask(task.id, text);
      setNewSubtask("");
    } catch (err) {
      window.alert(err instanceof Error ? err.message : "添加子任务失败");
    }
  };

  const handleToggleLabel = async (label: Label) => {
    const attached = task.labels.includes(label.id);
    try {
      if (attached) {
        await api.detachLabel(task.id, label.id);
      } else {
        await api.attachLabel(task.id, label.id);
      }
      await reload();
    } catch (err) {
      window.alert(err instanceof Error ? err.message : "标签操作失败");
    }
  };

  const handleUpload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    for (const file of Array.from(files)) {
      try {
        await api.uploadAttachment(task.id, file);
      } catch (err) {
        window.alert(err instanceof Error ? err.message : "上传失败");
      }
    }
    const list = await api.attachments(task.id);
    setAttachments(list);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const handleDownload = async (att: Attachment) => {
    try {
      const url = await api.downloadAttachmentUrl(att.id);
      const a = document.createElement("a");
      a.href = url;
      a.download = att.filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (err) {
      window.alert(err instanceof Error ? err.message : "下载失败");
    }
  };

  const handleDeleteAttachment = async (attId: string) => {
    try {
      await api.deleteAttachment(attId);
      setAttachments((prev) => prev.filter((a) => a.id !== attId));
    } catch (err) {
      window.alert(err instanceof Error ? err.message : "删除附件失败");
    }
  };

  const toggleAssignee = (user: User) => {
    const current = new Set(task.assignees.map((a) => a.id));
    const next = new Set(current);
    if (next.has(user.id)) next.delete(user.id);
    else next.add(user.id);
    patchTask(task.id, { assignee_ids: Array.from(next) });
  };

  return (
    <div
      className="modal-backdrop"
      onClick={() => selectTask(null)}
    >
      <div
        className="modal-card"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center gap-2 px-4 py-3 border-b border-app">
          <input
            className="input"
            style={{ fontSize: 15, fontWeight: 600, padding: "6px 10px" }}
            value={contentDraft}
            onChange={(e) => {
              setContentDraft(e.target.value);
              if (contentTimer.current !== null) window.clearTimeout(contentTimer.current);
              contentTimer.current = window.setTimeout(commitContent, 500);
            }}
            onBlur={commitContent}
          />
          <button
            className="btn btn-ghost btn-icon"
            onClick={() => selectTask(null)}
            aria-label="关闭"
            style={{ marginLeft: "auto" }}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>
        </div>

        {/* Scrollable body */}
        <div className="scroll-thin flex-1 px-4 py-4 flex flex-col gap-5">

          {/* Description */}
          <div>
            <div className="section-label" style={{ marginBottom: 6 }}>描述</div>
            <textarea
              className="input"
              placeholder="添加描述…"
              style={{ fontSize: 13, minHeight: 60, resize: "vertical", lineHeight: 1.5 }}
              value={descriptionDraft}
              onChange={(e) => {
                setDescriptionDraft(e.target.value);
                if (descriptionTimer.current !== null) window.clearTimeout(descriptionTimer.current);
                descriptionTimer.current = window.setTimeout(commitDescription, 500);
              }}
              onBlur={commitDescription}
            />
          </div>

          {/* Properties grid */}
          <div className="flex flex-col gap-2.5">
            {/* Priority */}
            <div className="flex items-center gap-3">
              <span className="text-label w-[64px] shrink-0" style={{ fontSize: 12, fontWeight: 500 }}>优先级</span>
              <select
                className="input"
                style={{ width: 120 }}
                value={String(task.priority)}
                onChange={(e) =>
                  patchTask(task.id, {
                    priority: Number(e.target.value),
                  })
                }
              >
                {PRIORITY_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                      <span style={{ width: 8, height: 8, borderRadius: "50%", background: o.color, display: "inline-block" }} />
                      {o.label}
                    </span>
                  </option>
                ))}
              </select>
            </div>

            {/* Due date */}
            <div className="flex items-center gap-3">
              <span className="text-label w-[64px] shrink-0" style={{ fontSize: 12, fontWeight: 500 }}>日期</span>
              <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                <input
                  type="date"
                  className="input"
                  style={{ width: 150 }}
                  value={task.due_date ?? ""}
                  onChange={(e) =>
                    patchTask(task.id, {
                      due_date: e.target.value || null,
                    })
                  }
                />
                {task.due_date && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    style={{ color: "var(--muted)" }}
                    onClick={() => patchTask(task.id, { due_date: null })}
                    title="清除日期"
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M18 6 6 18M6 6l12 12" />
                    </svg>
                  </button>
                )}
              </div>
            </div>

            {/* Recurrence */}
            <div className="flex items-center gap-3">
              <span className="text-label w-[64px] shrink-0" style={{ fontSize: 12, fontWeight: 500 }}>重复</span>
              <select
                className="input"
                style={{ width: 120 }}
                value={task.recurrence ?? ""}
                onChange={(e) =>
                  patchTask(task.id, {
                    recurrence: e.target.value || null,
                  })
                }
              >
                {RECURRENCE_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </div>

            {/* Project */}
            <div className="flex items-center gap-3">
              <span className="text-label w-[64px] shrink-0" style={{ fontSize: 12, fontWeight: 500 }}>项目</span>
              <span className="text-[13px] flex items-center gap-1.5">
                {project && (
                  <span
                    style={{
                      width: 10,
                      height: 10,
                      borderRadius: "50%",
                      background: PROJECT_COLORS[project.color] ?? project.color,
                      flexShrink: 0,
                    }}
                  />
                )}
                {project?.name ?? "—"}
                {project?.team_id &&
                  (() => {
                    const team = snapshot?.teams.find(
                      (t) => t.id === project!.team_id,
                    );
                    return team ? (
                      <span className="text-muted">
                        {" "}
                        · {team.name}
                      </span>
                    ) : null;
                  })()}
              </span>
            </div>

            {/* Labels */}
            <div className="flex items-start gap-3">
              <span className="text-label w-[64px] shrink-0 mt-1" style={{ fontSize: 12, fontWeight: 500 }}>标签</span>
              <div className="flex flex-wrap items-center gap-1.5">
                {snapshot?.labels.length === 0 && (
                  <span className="text-muted" style={{ fontSize: 12 }}>暂无标签</span>
                )}
                {snapshot?.labels.map((label) => {
                  const selected = task.labels.includes(label.id);
                  return (
                    <button
                      key={label.id}
                      type="button"
                      className={`badge ${selected ? "badge-accent" : ""}`}
                      style={{ cursor: "pointer", fontSize: 12, padding: "3px 10px" }}
                      onClick={() => void handleToggleLabel(label)}
                      aria-pressed={selected}
                    >
                      {label.name}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Assignees */}
            <div className="flex items-start gap-3">
              <span className="text-label w-[64px] shrink-0 mt-1" style={{ fontSize: 12, fontWeight: 500 }}>指派</span>
              <div className="flex flex-wrap items-center gap-1.5">
                {assignableUsers.length === 0 ? (
                  <span className="text-muted" style={{ fontSize: 12 }}>暂无用户</span>
                ) : (
                  assignableUsers.map((user) => {
                    const assigned = task.assignees.some((a) => a.id === user.id);
                    return (
                      <button
                        key={user.id}
                        type="button"
                        className={`badge ${assigned ? "badge-accent" : ""}`}
                        style={{ cursor: "pointer", fontSize: 12, padding: "3px 10px" }}
                        onClick={() => void toggleAssignee(user)}
                        aria-pressed={assigned}
                      >
                        {user.name}
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          </div>

          {/* Divider */}
          <div className="divider" />

          {/* Subtasks */}
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <span style={{ fontSize: 13, fontWeight: 600 }}>
                子任务 {children.length > 0 && <span className="text-muted" style={{ fontWeight: 400 }}> · {children.length}</span>}
              </span>
            </div>
            {children.length === 0 ? (
              <div className="text-muted" style={{ fontSize: 12, padding: "4px 0" }}>暂无子任务</div>
            ) : (
              <div className="flex flex-col gap-0.5">
                {children.map((child) => (
                  <div
                    key={child.id}
                    className="flex items-center gap-2 py-1.5 px-2 rounded-sm hover:bg-hover transition-colors"
                  >
                    <button
                      className={`todo-check ${child.completed ? "done" : ""}`}
                      onClick={() =>
                        toggleComplete(child.id, !child.completed)
                      }
                      aria-label={child.completed ? "标记未完成" : "标记完成"}
                    />
                    <span
                      className={`text-[13px] flex-1 ${
                        child.completed ? "text-done line-through" : ""
                      }`}
                    >
                      {child.content}
                    </span>
                    <button
                      className="btn btn-ghost btn-icon text-muted"
                      onClick={() =>
                        patchTask(child.id, { parent_id: null })
                      }
                      aria-label="移除子任务"
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M18 6 6 18M6 6l12 12" />
                      </svg>
                    </button>
                  </div>
                ))}
              </div>
            )}
            <div className="flex gap-2">
              <input
                className="input"
                placeholder="添加子任务…"
                value={newSubtask}
                onChange={(e) => setNewSubtask(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void handleAddSubtask();
                }}
              />
              <button
                className="btn"
                onClick={() => void handleAddSubtask()}
              >
                添加
              </button>
            </div>
          </div>

          {/* Divider */}
          <div className="divider" />

          {/* Attachments */}
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <span style={{ fontSize: 13, fontWeight: 600 }}>
                附件 {attachments.length > 0 && <span className="text-muted" style={{ fontWeight: 400 }}> · {attachments.length}</span>}
              </span>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => fileInputRef.current?.click()}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ marginRight: 4 }}>
                  <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12" />
                </svg>
                上传文件
              </button>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                style={{ display: "none" }}
                onChange={(e) => void handleUpload(e.target.files)}
              />
            </div>
            {attachments.length === 0 ? (
              <div className="text-muted" style={{ fontSize: 12, padding: "4px 0" }}>暂无附件</div>
            ) : (
              <div className="flex flex-col gap-1">
                {attachments.map((att) => (
                  <div
                    key={att.id}
                    className="flex items-center gap-2 text-[12px] px-2 py-1.5 rounded-sm hover:bg-hover transition-colors"
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ color: "var(--muted)", flexShrink: 0 }}>
                      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                      <path d="M14 2v6h6" />
                    </svg>
                    <span className="flex-1 truncate">
                      {att.filename}
                      <span className="text-muted" style={{ fontSize: 11 }}>
                        {" "}
                        {(att.size / 1024).toFixed(1)} KB
                      </span>
                    </span>
                    <button
                      type="button"
                      className="btn btn-ghost btn-icon text-muted"
                      onClick={() => void handleDownload(att)}
                      aria-label="下载"
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3" />
                      </svg>
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-icon text-muted"
                      onClick={() => void handleDeleteAttachment(att.id)}
                      aria-label="删除附件"
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                      </svg>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Divider */}
          <div className="divider" />

          {/* Comments */}
          <div className="flex flex-col gap-2">
            <span style={{ fontSize: 13, fontWeight: 600 }}>评论</span>
            {comments.length === 0 ? (
              <div className="text-muted" style={{ fontSize: 12, padding: "4px 0" }}>暂无评论</div>
            ) : (
              <div className="flex flex-col gap-2">
                {comments.map((c) => (
                  <div
                    key={c.id}
                    className="flex gap-2.5 py-1"
                  >
                    <span
                      style={{
                        width: 28,
                        height: 28,
                        borderRadius: "50%",
                        background: "var(--accent)",
                        color: "#fff",
                        fontSize: 12,
                        fontWeight: 600,
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        flexShrink: 0,
                      }}
                    >
                      {c.user_name.slice(0, 1).toUpperCase()}
                    </span>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div className="flex items-center justify-between">
                        <span style={{ fontSize: 13, fontWeight: 600 }}>
                          {c.user_name}
                        </span>
                        <button
                          className="btn btn-ghost btn-icon text-muted"
                          onClick={() => void handleDeleteComment(c.id)}
                          aria-label="删除评论"
                        >
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M18 6 6 18M6 6l12 12" />
                          </svg>
                        </button>
                      </div>
                      <span style={{ fontSize: 13, display: "block", marginTop: 2 }}>{c.content}</span>
                      <span className="text-muted" style={{ fontSize: 11, display: "block", marginTop: 2 }}>
                        {new Date(c.created_at).toLocaleString("zh-CN")}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
            <div className="flex gap-2">
              <input
                className="input"
                placeholder="写评论…"
                value={newComment}
                onChange={(e) => setNewComment(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void handleAddComment();
                }}
              />
              <button
                className="btn btn-primary"
                onClick={() => void handleAddComment()}
              >
                发送
              </button>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex justify-end px-4 py-3 border-t border-app">
          <button
            className="btn btn-danger btn-sm"
            onClick={() => void handleDelete()}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ marginRight: 4 }}>
              <path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
            </svg>
            删除任务
          </button>
        </div>
      </div>
    </div>
  );
}
