/** App state: snapshot, view, selection, mutations. One context, no prop drilling. */

"use client";

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { api } from "./api";
import { bucketOf, todayYmd } from "./dates";
import type { Project, Snapshot, Task, TaskInput, View } from "./types";

/** Max nesting depth: 4 = 5 levels incl. top-level tasks. Single source of truth. */
export const MAX_DEPTH = 4;

interface AppState {
  snapshot: Snapshot | null;
  loading: boolean;
  error: string | null;
  view: View;
  setView: (v: View) => void;
  search: string;
  setSearch: (s: string) => void;
  selectedTaskId: string | null;
  selectTask: (id: string | null) => void;
  dark: boolean;
  toggleDark: () => void;
  currentUserId: string | null;
  setCurrentUserId: (id: string | null) => void;
  // Computed lists
  projects: Project[];
  inboxId: string | null;
  tasks: Task[];
  visibleTasks: Task[];
  childMap: Map<string, Task[]>;
  // Mutations
  createTask: (input: TaskInput) => Promise<Task | null>;
  updateTask: (id: string, input: Partial<TaskInput>) => Promise<void>;
  toggleComplete: (id: string, completed: boolean) => Promise<void>;
  moveTask: (id: string, beforeId: string | null) => Promise<void>;
  reparentTask: (id: string, newParentId: string | null, beforeId?: string | null) => Promise<void>;
  createSubtask: (parentId: string, content: string) => Promise<Task | null>;
  reload: () => Promise<void>;
}

const Ctx = createContext<AppState | null>(null);

export function useApp(): AppState {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useApp must be used inside <AppProvider>");
  return ctx;
}

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<View>({ kind: "today" });
  const [search, setSearch] = useState("");
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [dark, setDark] = useState(false);
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);

  // Request sequence: the 30s poll and post-mutation reloads interleave, so
  // only the newest response may paint the snapshot (older ones are stale).
  const reloadSeq = useRef(0);
  const reload = useCallback(async () => {
    const seq = ++reloadSeq.current;
    try {
      const s = await api.snapshot();
      if (seq !== reloadSeq.current) return; // superseded by a newer reload
      setSnapshot(s);
      setError(null);
    } catch (e) {
      if (seq !== reloadSeq.current) return;
      setError(e instanceof Error ? e.message : "加载失败");
    } finally {
      if (seq === reloadSeq.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
    const timer = setInterval(() => void reload(), 30_000);
    return () => clearInterval(timer);
  }, [reload]);

  // Dark mode: persisted, applied on <html class="dark">.
  useEffect(() => {
    const saved = localStorage.getItem("focus.dark");
    if (saved === "1") setDark(true);
  }, []);
  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    localStorage.setItem("focus.dark", dark ? "1" : "0");
  }, [dark]);

  const projects = snapshot?.projects ?? [];
  const inboxId = useMemo(
    () => projects.find((p) => p.is_inbox)?.id ?? null,
    [projects],
  );
  const tasks = snapshot?.tasks ?? [];

  const childMap = useMemo(() => {
    const map = new Map<string, Task[]>();
    for (const t of tasks) {
      if (t.parent_id) {
        const list = map.get(t.parent_id) ?? [];
        list.push(t);
        map.set(t.parent_id, list);
      }
    }
    return map;
  }, [tasks]);

  const visibleTasks = useMemo(() => {
    const inbox = inboxId;
    const today = todayYmd();
    const q = search.trim().toLowerCase();
    return tasks.filter((t) => {
      if (t.completed) return false;
      if (t.parent_id) return false; // subtasks render under their parent
      if (q && !t.content.toLowerCase().includes(q) && !(t.description ?? "").toLowerCase().includes(q)) return false;
      switch (view.kind) {
        case "inbox":
          return inbox ? t.project_id === inbox : false;
        case "today":
          return t.due_date !== null && t.due_date <= today;
        case "project":
          return t.project_id === view.id;
        case "label":
          return t.labels.includes(view.name);
        case "all":
        default:
          return true;
      }
    });
  }, [tasks, view, inboxId, search]);

  const replaceTask = useCallback(
    (updated: Task) => {
      setSnapshot((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          tasks: prev.tasks.map((t) => (t.id === updated.id ? updated : t)),
        };
      });
    },
    [],
  );

  const createTask: AppState["createTask"] = useCallback(
    async (input) => {
      const created = await api.createTask(input);
      setSnapshot((prev) =>
        prev ? { ...prev, tasks: [...prev.tasks, created] } : prev,
      );
      return created;
    },
    [],
  );

  // Per-task request sequence: rapid edits (e.g. the detail modal's staged
  // text fields) can resolve out of order — only the newest response paints.
  const updateSeqs = useRef(new Map<string, number>());
  const updateTask: AppState["updateTask"] = useCallback(
    async (id, input) => {
      const seq = (updateSeqs.current.get(id) ?? 0) + 1;
      updateSeqs.current.set(id, seq);
      const updated = await api.updateTask(id, input);
      if (updateSeqs.current.get(id) !== seq) return; // stale response
      replaceTask(updated);
    },
    [replaceTask],
  );

  const toggleComplete = useCallback(
    async (id: string, completed: boolean) => {
      const fn = completed ? api.completeTask : api.uncompleteTask;
      const updated = await fn(id);
      replaceTask(updated);
    },
    [replaceTask],
  );

  const moveTask: AppState["moveTask"] = useCallback(
    async (id, beforeId) => {
      const t = snapshot?.tasks.find((x) => x.id === id);
      if (!t) return;
      await api.moveTask(id, t.project_id, beforeId);
      await reload();
    },
    [reload, snapshot],
  );

  /** Depth guard + sibling re-number, then persist. */
  const reparentTask: AppState["reparentTask"] = useCallback(
    async (id, newParentId, beforeId) => {
      const task = snapshot?.tasks.find((t) => t.id === id);
      if (!task) return;
      if (newParentId === id) return;
      // Cycle guard: walking up from the new parent must not reach id.
      let cur = snapshot?.tasks.find((t) => t.id === newParentId);
      while (cur) {
        if (cur.id === id) return; // cycle
        if (!cur.parent_id) break;
        cur = snapshot?.tasks.find((t) => t.id === (cur?.parent_id ?? ""));
      }
      // Depth guard: walking up from the new parent must stay under MAX_DEPTH.
      let depth = 0;
      cur = snapshot?.tasks.find((t) => t.id === newParentId);
      while (cur?.parent_id) {
        depth++;
        cur = snapshot?.tasks.find((t) => t.id === (cur?.parent_id ?? ""));
      }
      if (depth + 1 > MAX_DEPTH) return;

      const cleanParent = newParentId === task.parent_id ? undefined : newParentId ?? null;
      setSnapshot((prev) => {
        if (!prev) return prev;
        const next = prev.tasks.map((t) =>
          t.id === id ? { ...t, parent_id: cleanParent ?? t.parent_id } : t,
        );
        // Re-number siblings within the target parent.
        const siblings = next
          .filter((t) => t.parent_id === cleanParent && t.id !== id)
          .sort((a, b) => a.position - b.position);
        const insertAt = beforeId
          ? Math.max(siblings.findIndex((s) => s.id === beforeId), 0)
          : siblings.length;
        const movedTask = next.find((t) => t.id === id)!;
        const withInserted = [
          ...siblings.slice(0, insertAt),
          movedTask,
          ...siblings.slice(insertAt),
        ];
        let pos = 0;
        const renumbered = withInserted.map((t) => ({ ...t, position: pos++ * 65536 }));
        const others = next.filter((t) => !renumbered.some((r) => r.id === t.id));
        return { ...prev, tasks: [...others, ...renumbered] };
      });
      const patch: Partial<TaskInput> = { parent_id: cleanParent ?? null };
      if (newParentId && newParentId !== task.parent_id) {
        const newProject = snapshot?.tasks.find((t) => t.id === newParentId)?.project_id;
        if (newProject) patch.project_id = newProject;
      }
      try {
        const updated = await api.updateTask(id, patch);
        replaceTask(updated);
      } catch {
        await reload(); // rollback on failure
      }
    },
    [reload, replaceTask, snapshot],
  );

  const createSubtask: AppState["createSubtask"] = useCallback(
    async (parentId, content) => {
      const parent = snapshot?.tasks.find((t) => t.id === parentId);
      if (!parent) return null;
      let depth = 0;
      let cur: Task | undefined = parent;
      while (cur?.parent_id) {
        depth++;
        cur = snapshot?.tasks.find((t) => t.id === (cur?.parent_id ?? ""));
      }
      if (depth + 1 > MAX_DEPTH) return null;
      const kids = snapshot?.tasks.filter((t) => t.parent_id === parentId) ?? [];
      const created = await api.createTask({
        content,
        project_id: parent.project_id,
        parent_id: parentId,
        position: kids.length * 65536,
      });
      setSnapshot((prev) =>
        prev ? { ...prev, tasks: [...prev.tasks, created] } : prev,
      );
      return created;
    },
    [snapshot],
  );

  const value: AppState = {
    snapshot,
    loading,
    error,
    view,
    setView,
    search,
    setSearch,
    selectedTaskId,
    selectTask: setSelectedTaskId,
    dark,
    toggleDark: () => setDark((d) => !d),
    currentUserId,
    setCurrentUserId,
    projects,
    inboxId,
    tasks,
    visibleTasks,
    childMap,
    createTask,
    updateTask,
    toggleComplete,
    moveTask,
    reparentTask,
    createSubtask,
    reload,
  };

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** Tasks visible in the current view, including nested children (board use). */
export function tasksWithSubtasks(taskList: Task[], childMap: Map<string, Task[]>): Task[] {
  const out: Task[] = [];
  for (const t of taskList) {
    out.push(t);
    const kids = (childMap.get(t.id) ?? []).filter((k) => !k.completed);
    out.push(...tasksWithSubtasks(kids, childMap));
  }
  return out;
}

export { bucketOf };
