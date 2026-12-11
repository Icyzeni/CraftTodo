/** Thin fetch wrappers around the Rust backend's REST API.
 * Next.js rewrites /api/* to 127.0.0.1:8787, so calls are same-origin. */

import type {
  ActivityEntry,
  AdminOverview,
  AdminUser,
  Attachment,
  Comment,
  Notification,
  Project,
  Snapshot,
  Team,
  TeamInvitation,
  TeamMember,
  TeamRole,
  Task,
  TaskInput,
  User,
} from "./types";

/** 桌面端（Tauri）静态导出产物由 tauri:// 协议提供，无服务端处理 /api/*
 * （Next rewrites 仅 dev 生效）。检测到 Tauri 运行时则直连本地 axum 后端；
 * 浏览器/web 构建保持相对路径（走 Next rewrites，same-origin）。
 * 方案 B（Tauri 协议代理 + server sidecar）为下一迭代。 */
const API_BASE: string =
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window
    ? "http://127.0.0.1:8787"
    : "";

function apiUrl(path: string): string {
  return API_BASE ? `${API_BASE}${path}` : path;
}

/** 401: drop the stored token and redirect to /login so the app never
 * sits in a broken state. Skipped on /login itself to avoid loops. */
function handleUnauthorized(): void {
  localStorage.removeItem("todoist_token");
  if (typeof window !== "undefined" && window.location.pathname !== "/login") {
    window.location.replace("/login");
  }
}

async function json<T>(url: string, init?: RequestInit): Promise<T> {
  const token = localStorage.getItem("todoist_token") ?? "";
  const res = await fetch(apiUrl(url), {
    ...init,
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(init?.headers as Record<string, string> | undefined),
    },
  });
  if (res.status === 401) {
    handleUnauthorized();
    throw new Error("登录已过期，请重新登录");
  }
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`${res.status} ${body}`);
  }
  return res.json() as Promise<T>;
}

export const api = {
  snapshot: () => json<Snapshot>("/api/snapshot"),

  createTask: (input: TaskInput) =>
    json<Task>("/api/tasks", { method: "POST", body: JSON.stringify(input) }),
  updateTask: (id: string, input: Partial<TaskInput>) =>
    json<Task>(`/api/tasks/${id}`, { method: "PATCH", body: JSON.stringify(input) }),
  deleteTask: (id: string) =>
    json<{ ok: boolean }>(`/api/tasks/${id}`, { method: "DELETE" }),
  completeTask: (id: string) =>
    json<Task>(`/api/tasks/${id}/complete`, { method: "POST" }),
  uncompleteTask: (id: string) =>
    json<Task>(`/api/tasks/${id}/uncomplete`, { method: "POST" }),
  /** Reorder: beforeId = null appends at the end. Backend returns Vec<Task>. */
  moveTask: (id: string, projectId: string, beforeId: string | null) =>
    json<Task[]>(`/api/tasks/${id}/move`, {
      method: "POST",
      body: JSON.stringify({ project_id: projectId, before_id: beforeId }),
    }),

  createProject: (
    name: string,
    color = "grey",
    teamId: string | null = null,
  ) =>
    json<Project>("/api/projects", {
      method: "POST",
      body: JSON.stringify({ name, color, team_id: teamId }),
    }),
  updateProject: (id: string, input: { name?: string; color?: string }) =>
    json(`/api/projects/${id}`, { method: "PATCH", body: JSON.stringify(input) }),
  deleteProject: (id: string) =>
    json(`/api/projects/${id}`, { method: "DELETE" }),

  createLabel: (name: string, color = "grey") =>
    json("/api/labels", { method: "POST", body: JSON.stringify({ name, color }) }),
  deleteLabel: (id: string) =>
    json(`/api/labels/${id}`, { method: "DELETE" }),
  /** Attach/detach a label by id or name. */
  attachLabel: (taskId: string, label: string) =>
    json(`/api/tasks/${taskId}/labels/${encodeURIComponent(label)}`, { method: "POST" }),
  detachLabel: (taskId: string, label: string) =>
    json(`/api/tasks/${taskId}/labels/${encodeURIComponent(label)}`, { method: "DELETE" }),

  comments: (taskId: string) => json<Comment[]>(`/api/tasks/${taskId}/comments`),
  createComment: (taskId: string, content: string) =>
    json<Comment>(`/api/tasks/${taskId}/comments`, {
      method: "POST",
      body: JSON.stringify({ content }),
    }),
  deleteComment: (taskId: string, commentId: string) =>
    json(`/api/comments/${commentId}`, { method: "DELETE" }),

  members: (projectId: string) =>
    json(`/api/projects/${projectId}/members`),

  activity: (projectId: string) =>
    json<ActivityEntry[]>(`/api/projects/${projectId}/activity`),

  attachments: (taskId: string) =>
    json<Attachment[]>(`/api/tasks/${taskId}/attachments`),
  uploadAttachment: async (taskId: string, file: File): Promise<Attachment> => {
    const form = new FormData();
    form.append("file", file);
    const res = await fetch(apiUrl(`/api/tasks/${taskId}/attachments`), { method: "POST", body: form });
    if (res.status === 401) {
      handleUnauthorized();
      throw new Error("登录已过期，请重新登录");
    }
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`${res.status} ${body}`);
    }
    return (await res.json()) as Attachment;
  },
  deleteAttachment: (id: string) =>
    json(`/api/attachments/${id}`, { method: "DELETE" }),
  /** Fetch bytes client-side (auth header) → blob URL for downloads. */
  downloadAttachmentUrl: async (id: string): Promise<string> => {
    const token = localStorage.getItem("todoist_token") ?? "";
    const res = await fetch(apiUrl(`/api/attachments/${id}`), {
      headers: token ? { authorization: `Bearer ${token}` } : undefined,
    });
    if (res.status === 401) {
      handleUnauthorized();
      throw new Error("登录已过期，请重新登录");
    }
    if (!res.ok) throw new Error(`下载失败 (${res.status})`);
    const blob = await res.blob();
    return URL.createObjectURL(blob);
  },

  adminUsers: () => json<AdminUser[]>("/api/admin/users"),
  adminOverview: () => json<AdminOverview>("/api/admin/overview"),

  me: () => json<User>("/api/auth/me"),

  // ---- Teams ----
  teams: () => json<Team[]>("/api/teams"),
  createTeam: (name: string) =>
    json<Team>("/api/teams", { method: "POST", body: JSON.stringify({ name }) }),
  team: (id: string) =>
    json<{ team: Team; members: TeamMember[]; invitations: TeamInvitation[] }>(
      `/api/teams/${id}`,
    ),
  updateTeam: (id: string, name: string) =>
    json<Team>(`/api/teams/${id}`, { method: "PATCH", body: JSON.stringify({ name }) }),
  deleteTeam: (id: string) =>
    json<{ ok: boolean }>(`/api/teams/${id}`, { method: "DELETE" }),

  // ---- Team invitations ----
  invitations: (teamId: string) =>
    json<TeamInvitation[]>(`/api/teams/${teamId}/invitations`),
  createInvitation: (teamId: string, email: string) =>
    json<TeamInvitation>(`/api/teams/${teamId}/invitations`, {
      method: "POST",
      body: JSON.stringify({ email }),
    }),
  /** Invitations addressed to me (pending). */
  myInvitations: () => json<TeamInvitation[]>("/api/invitations"),
  /** Search registered users for in-app inviting. */
  searchUsers: (q: string) =>
    json<User[]>(`/api/users/search?q=${encodeURIComponent(q)}`),
  acceptInvitation: (id: string) =>
    json<{ ok: boolean; team: Team }>(`/api/invitations/${id}/accept`, {
      method: "POST",
    }),
  declineInvitation: (id: string) =>
    json<{ ok: boolean }>(`/api/invitations/${id}/decline`, { method: "POST" }),

  // ---- Notifications ----
  notifications: () => json<Notification[]>("/api/notifications"),
  markNotificationRead: (id: string) =>
    json<{ ok: boolean }>(`/api/notifications/${id}/read`, { method: "PATCH" }),
  markAllNotificationsRead: () =>
    json<{ ok: boolean }>("/api/notifications/read-all", { method: "POST" }),
  /** Cancel an invitation I sent (pending, not yet accepted). */
  cancelInvitation: (teamId: string, invitationId: string) =>
    json<{ ok: boolean }>(`/api/teams/${teamId}/invitations/${invitationId}`, {
      method: "DELETE",
    }),

  // ---- Team members ----
  removeTeamMember: (teamId: string, userId: string) =>
    json<{ ok: boolean }>(`/api/teams/${teamId}/members/${userId}`, {
      method: "DELETE",
    }),
  updateTeamMemberRole: (teamId: string, userId: string, role: TeamRole) =>
    json<{ ok: boolean }>(`/api/teams/${teamId}/members/${userId}`, {
      method: "PATCH",
      body: JSON.stringify({ role }),
    }),
};
