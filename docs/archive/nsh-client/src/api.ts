/** Thin REST client for the Rust backend. */

import { signal, Storage } from "nsh";
import type {
  ActivityEntry,
  Attachment,
  Comment,
  Label,
  ProductivityStats,
  Project,
  Section,
  Snapshot,
  Task,
  TaskInput,
  User,
  View,
} from "./types";

const BASE = "http://127.0.0.1:8787";

// ------------------------------------------------------------ auth token

const TOKEN_KEY = "todoist_token";

/** The signed-in user's token; `null` while signed out. */
export const token = signal<string | null>(null);

/** Stores `value` (or clears it when null) in the signal and localStorage. */
export async function setToken(value: string | null): Promise<void> {
  token.set(value);
  if (value === null) {
    await Storage.removeItem(TOKEN_KEY);
  } else {
    await Storage.setItem(TOKEN_KEY, value);
  }
}

/** Reads the stored token into the signal; resolves to it (null when none). */
export async function getToken(): Promise<string | null> {
  const saved = await Storage.getItem(TOKEN_KEY);
  token.set(saved);
  return saved;
}

/** Signs out: forgets the token everywhere. */
export function clearToken(): void {
  token.set(null);
  void Storage.removeItem(TOKEN_KEY);
}

interface Query {
  view?: string;
  project_id?: string;
  label?: string;
  completed?: boolean;
  q?: string;
  limit?: number;
}

async function request<T>(
  method: string,
  path: string,
  body?: unknown,
): Promise<T> {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers["content-type"] = "application/json";
  const bearer = token();
  if (bearer !== null) headers["authorization"] = `Bearer ${bearer}`;
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) {
    let detail = `${res.status}`;
    try {
      const data = (await res.json()) as { error?: string };
      if (data?.error) detail = data.error;
    } catch {
      // Body was not JSON; keep the status.
    }
    throw new Error(`${method} ${path} 失败：${detail}`);
  }
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

function qs(query: Query): string {
  const parts: string[] = [];
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === "") continue;
    parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`);
  }
  return parts.length ? `?${parts.join("&")}` : "";
}

/** The query string a sidebar view maps to. */
export function viewQuery(view: View): Query {
  switch (view.kind) {
    case "inbox":
      return { view: "inbox" };
    case "today":
      return { view: "today" };
    case "upcoming":
      return { view: "upcoming" };
    case "all":
      return { view: "all" };
    case "calendar":
    case "kanban":
      return { view: "all" };
    case "project":
      return { project_id: view.id };
    case "label":
      return { label: view.name };
    case "filter":
      // Filters are client-side only; the board narrows the list locally.
      return {};
    case "stats":
      return {};
  }
}

export const api = {
  // ------------------------------------------------------------ auth

  login: (email: string, password: string) =>
    request<{ token: string; user: User }>("POST", "/api/auth/login", {
      email,
      password,
    }),
  register: (email: string, password: string) =>
    request<{ token: string; user: User }>("POST", "/api/auth/register", {
      email,
      password,
    }),
  me: () => request<User>("GET", "/api/auth/me"),

  snapshot: () => request<Snapshot>("GET", "/api/snapshot"),
  tasks: (query: Query = {}) => request<Task[]>("GET", `/api/tasks${qs(query)}`),
  createTask: (input: TaskInput) => request<Task>("POST", "/api/tasks", input),
  updateTask: (id: string, input: TaskInput) =>
    request<Task>("PATCH", `/api/tasks/${id}`, input),
  deleteTask: (id: string) => request<unknown>("DELETE", `/api/tasks/${id}`),
  completeTask: (id: string, done: boolean) =>
    request<Task>("POST", `/api/tasks/${id}/${done ? "complete" : "uncomplete"}`),
  moveTask: (id: string, projectId?: string, beforeId?: string) =>
    request<Task[]>("POST", `/api/tasks/${id}/move`, {
      project_id: projectId,
      before_id: beforeId,
    }),

  createProject: (name: string, color: string) =>
    request<Project>("POST", "/api/projects", { name, color }),
  updateProject: (id: string, patch: { name?: string; color?: string }) =>
    request<Project>("PATCH", `/api/projects/${id}`, patch),
  deleteProject: (id: string) => request<unknown>("DELETE", `/api/projects/${id}`),
  listActivity: (projectId: string, limit = 50) =>
    request<ActivityEntry[]>("GET", `/api/projects/${projectId}/activity?limit=${limit}`),
  createSection: (projectId: string, name: string) =>
    request<Section>("POST", `/api/projects/${projectId}/sections`, { name }),
  deleteSection: (id: string) => request<unknown>("DELETE", `/api/sections/${id}`),

  createLabel: (name: string, color: string) =>
    request<Label>("POST", "/api/labels", { name, color }),
  deleteLabel: (id: string) => request<unknown>("DELETE", `/api/labels/${id}`),

  listComments: (taskId: string) =>
    request<Comment[]>("GET", `/api/tasks/${taskId}/comments`),
  createComment: (taskId: string, content: string) =>
    request<Comment>("POST", `/api/tasks/${taskId}/comments`, { content }),
  deleteComment: (id: string) =>
    request<unknown>("DELETE", `/api/comments/${id}`),

  // ------------------------------------------------------------ sharing

  inviteMember: (projectId: string, userId: string, role?: string) =>
    request<unknown>("POST", `/api/projects/${projectId}/members`, {
      user_id: userId,
      role,
    }),
  removeMember: (projectId: string, userId: string) =>
    request<unknown>("DELETE", `/api/projects/${projectId}/members/${userId}`),
  listMembers: (projectId: string) =>
    request<User[]>("GET", `/api/projects/${projectId}/members`),
  setAssignees: (taskId: string, userIds: string[]) =>
    request<Task>("PATCH", `/api/tasks/${taskId}/assignees`, { user_ids: userIds }),

  // ------------------------------------------------------------ attachments

  listAttachments: (taskId: string) =>
    request<Attachment[]>("GET", `/api/tasks/${taskId}/attachments`),
  uploadAttachment: (taskId: string, file: File) => {
    const form = new FormData();
    form.append("file", file);
    return fetch(`${BASE}/api/tasks/${taskId}/attachments`, {
      method: "POST",
      body: form,
    }).then(async (res) => {
      if (!res.ok) {
        let detail = `${res.status}`;
        try {
          const data = (await res.json()) as { error?: string };
          if (data?.error) detail = data.error;
        } catch {
          // Body was not JSON; keep the status.
        }
        throw new Error(`上传失败：${detail}`);
      }
      return (await res.json()) as Attachment;
    });
  },
  attachmentUrl: (id: string) => `${BASE}/api/attachments/${id}`,
  deleteAttachment: (id: string) =>
    request<unknown>("DELETE", `/api/attachments/${id}`),

  // ------------------------------------------------------------ statistics

  productivityStats: (from: string, to: string) =>
    request<ProductivityStats>(
      "GET",
      `/api/stats/productivity?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
    ),
};
