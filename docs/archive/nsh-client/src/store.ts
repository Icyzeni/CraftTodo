/**
 * The whole app state in signals.
 *
 * The backend is the source of truth, but every mutation lands locally first
 * (optimistic) and is rolled back if the request fails, so tapping a checkbox
 * feels instant. `reload()` pulls the full snapshot when the app starts.
 */

import { batch, computed, signal, Storage } from "nsh";
import { api } from "./api";
import { shiftDays, todayString } from "./dates";
import { dark, loadTheme, toggleDarkMode } from "./ui/palette";
import type {
  ActivityEntry,
  Attachment,
  Comment,
  Filter,
  Label,
  ProductivityStats,
  Project,
  ProjectMember,
  Section,
  Snapshot,
  Task,
  TaskInput,
  User,
  View,
} from "./types";

export const projects = signal<Project[]>([]);
export const sections = signal<Section[]>([]);
export const tasks = signal<Task[]>([]);
export const labels = signal<Label[]>([]);
export const users = signal<User[]>([]);
export const comments = signal<Comment[]>([]);
export const activity = signal<ActivityEntry[]>([]);
/** Attachments of the currently selected task. */
export const attachments = signal<Attachment[]>([]);
/** Productivity stats for the stats view. */
export const stats = signal<ProductivityStats | null>(null);
export const statsRange = signal<"7" | "30" | "month">("7");
/** All project memberships (project_id, user, role), from the snapshot. */
export const projectMembers = signal<ProjectMember[]>([]);
/** The project whose share panel is open in the sidebar (null = closed). */
export const sharedProjectId = signal<string | null>(null);
export const view = signal<View>({ kind: "today" });
export const selectedTaskId = signal<string | null>(null);
export const loading = signal(true);
export const error = signal<string | null>(null);
export const search = signal("");

/** Whether the user is signed in; drives the auth gate in App.tsx. */
export const authed = signal(false);

/** Saved filters, kept in localStorage (client-side only, like Todoist's free filters). */
export const filters = signal<Filter[]>([]);
/** Bulk-edit mode: rows show checkboxes and a bottom action bar appears. */
export const selectMode = signal(false);
export const selectedIds = signal<Set<string>>(new Set());

// ------------------------------------------------------------ transitions

export const transition = signal(0);
let transitionTimer: number | undefined;

/** A short progress bar under the header, the way Todoist acknowledges a sync. */
function pulse() {
  transition.set(1);
  if (transitionTimer !== undefined) clearTimeout(transitionTimer);
  transitionTimer = setTimeout(() => transition.set(0), 260) as unknown as number;
}

function fail(message: string) {
  error.set(message);
  setTimeout(() => error.set(null), 4000);
}

// ------------------------------------------------------------ derived

export const inbox = computed<Project | undefined>((prev) =>
  prev && projects().some((p) => p.id === prev.id)
    ? prev
    : projects().find((p) => p.is_inbox),
);

export const activeViewQuery = computed(() => {
  const current = view();
  switch (current.kind) {
    case "inbox":
      return { view: "inbox" as const };
    case "today":
      return { view: "today" as const };
    case "upcoming":
      return { view: "upcoming" as const };
    case "all":
      return { view: "all" as const };
    case "calendar":
    case "kanban":
      // Both list every task; the board groups them by date or by state.
      return { view: "all" as const };
    case "project":
      return { project_id: current.id };
    case "label":
      return { label: current.name };
    case "filter":
      return { filter_id: current.id };
    case "stats":
      // The stats view lists every task, like "all".
      return { view: "all" as const };
  }
});

/** Tasks the main pane shows: the current view, filtered by the search box. */
export const visibleTasks = computed<Task[]>((prev) => {
  const query = activeViewQuery();
  const term = search().trim().toLowerCase();
  const today = todayString();
  const inboxId = projects().find((p) => p.is_inbox)?.id;

  const list = tasks().filter((task) => {
    if ("view" in query) {
      if (query.view === "today" && !(task.due_date !== null && task.due_date <= today)) return false;
      if (query.view === "upcoming" && !(task.due_date !== null && task.due_date > today)) return false;
      if (query.view === "inbox" && inboxId !== undefined && task.project_id !== inboxId) return false;
      if (query.view === "inbox" && task.parent_id !== null) return false;
    }
    if ("project_id" in query) {
      if (task.project_id !== query.project_id) return false;
      // Projects already carry their subtasks nested under their parents;
      // the inbox lists top-level tasks only, like Todoist's default view.
      if (query.project_id === inboxId && task.parent_id !== null) return false;
    }
    if ("label" in query) {
      const byId = labels().find((l) => l.id === query.label);
      const name = byId ? byId.name : query.label;
      const ids = labels()
        .filter((l) => l.name === name)
        .map((l) => l.id);
      if (!task.labels.some((l) => ids.includes(l) || l === name)) return false;
      if (task.parent_id !== null) return false;
    }
    if ("filter_id" in query) {
      const filter = filters().find((f) => f.id === query.filter_id);
      if (!filter) return false;
      if (!filterMatches(filter.query, task)) return false;
    }
    if (term) {
      const hay = `${task.content} ${task.description}`.toLowerCase();
      if (!hay.includes(term)) return false;
    }
    return true;
  });

  // Keep `prev` when nothing changed so rows don't rebuild on every tick.
  if (prev && prev.length === list.length && prev.every((t, i) => t === list[i])) {
    return prev;
  }
  return list;
});

export function tasksOfProject(projectId: string): number {
  return tasks().filter((t) => !t.completed && t.project_id === projectId).length;
}

export function tasksOfLabel(labelId: string): number {
  return tasks().filter((t) => !t.completed && t.labels.includes(labelId)).length;
}

/** Subtasks of a task, in order. */
export function childrenOf(taskId: string): Task[] {
  return tasks()
    .filter((t) => t.parent_id === taskId)
    .sort((a, b) => a.position - b.position);
}

export function projectName(id: string): string {
  return projects().find((p) => p.id === id)?.name ?? "";
}

export function selectedTask(): Task | undefined {
  const id = selectedTaskId();
  return id ? tasks().find((t) => t.id === id) : undefined;
}

/**
 * The selected task as a one-row list (empty while none is selected).
 * A computed so `DetailPanel`'s `<Each of={…}>` re-evaluates it when the
 * selection changes.
 */
export const selectedTaskList = computed<Task[]>(() => {
  const task = selectedTask();
  return task === undefined ? [] : [task];
});

/**
 * The label ids the backend attaches are opaque; the client shows names.
 * `labelName` resolves an id to its name, falling back to the id itself.
 */
export function labelName(idOrName: string): string {
  const hit = labels().find((l) => l.id === idOrName);
  return hit ? hit.name : idOrName;
}

/** The label id for a name, creating nothing: the row uses names for display. */
export function labelIdOf(name: string): string | undefined {
  return labels().find((l) => l.name === name)?.id;
}

export function selectTask(id: string | null) {
  selectedTaskId.set(id);
}

// ------------------------------------------------------------ loading

export async function reload() {
  try {
    loading.set(true);
    const snap = await api.snapshot();
    batch(() => {
      projects.set(snap.projects);
      sections.set(snap.sections);
      tasks.set(snap.tasks);
      labels.set(snap.labels);
      users.set(snap.users);
      projectMembers.set(snap.project_members);
      const current = view();
      if (current.kind === "project" && !snap.projects.some((p) => p.id === current.id)) {
        view.set({ kind: "today" });
      }
    });
    error.set(null);
  } catch (e) {
    error.set(`无法连接后端：${(e as Error).message}`);
  } finally {
    loading.set(false);
  }
}

// ------------------------------------------------------------ mutations

function replaceTask(task: Task) {
  tasks.update((list) => {
    const index = list.findIndex((t) => t.id === task.id);
    if (index === -1) return [...list, task];
    const next = list.slice();
    next[index] = task;
    return next;
  });
}

function patchLocal(id: string, patch: Partial<Task>) {
  tasks.update((list) => list.map((t) => (t.id === id ? { ...t, ...patch } : t)));
}

export async function createTask(input: TaskInput): Promise<Task | null> {
  pulse();
  try {
    const created = await api.createTask(input);
    tasks.update((list) => [...list, created]);
    // A new label may have been created on the fly.
    if (created.labels.some((l) => !labels().some((x) => x.id === l))) {
      const snap = await api.snapshot();
      labels.set(snap.labels);
    }
    refreshActivity();
    return created;
  } catch (e) {
    fail((e as Error).message);
    return null;
  }
}

export async function updateTask(id: string, input: TaskInput) {
  const before = tasks().find((t) => t.id === id);
  if (!before) return;
  pulse();
  patchLocal(id, input as Partial<Task>);
  try {
    const updated = await api.updateTask(id, input);
    // Completing a parent completes its children server-side.
    if (input.completed === true) {
      tasks.update((list) =>
        list.map((t) => (t.parent_id === id ? { ...t, completed: true } : t)),
      );
      // A recurring completion spawns the next occurrence server-side.
      if (updated.recurrence) {
        replaceTask(updated);
        await reload();
        refreshActivity();
        return;
      }
    }
    replaceTask(updated);
    refreshActivity();
  } catch (e) {
    replaceTask(before);
    fail((e as Error).message);
  }
}

export async function toggleTask(id: string) {
  const task = tasks().find((t) => t.id === id);
  if (!task) return;
  const next = !task.completed;
  pulse();
  patchLocal(id, { completed: next });
  if (next) {
    tasks.update((list) =>
      list.map((t) => (t.parent_id === id ? { ...t, completed: true } : t)),
    );
  }
  try {
    const updated = await api.completeTask(id, next);
    replaceTask(updated);
    // Completing a recurring task spawns the next occurrence server-side;
    // pull it in so the new row shows up without a manual refresh.
    if (updated.recurrence) await reload();
    refreshActivity();
  } catch (e) {
    patchLocal(id, { completed: !next });
    fail((e as Error).message);
  }
}

export async function deleteTask(id: string) {
  const snapshot = tasks();
  pulse();
  tasks.update((list) => list.filter((t) => t.id !== id && t.parent_id !== id));
  if (selectedTaskId() === id) selectedTaskId.set(null);
  try {
    await api.deleteTask(id);
    refreshActivity();
  } catch (e) {
    tasks.set(snapshot);
    fail((e as Error).message);
  }
}

export async function moveTaskToProject(id: string, projectId: string) {
  const before = tasks().find((t) => t.id === id);
  pulse();
  patchLocal(id, { project_id: projectId, section_id: null });
  try {
    const list = await api.moveTask(id, projectId);
    // Positions were renumbered server-side; take its order.
    mergeOrder(list);
  } catch (e) {
    if (before) replaceTask(before);
    fail((e as Error).message);
  }
}

function mergeOrder(list: Task[]) {
  const byId = new Map(list.map((t) => [t.id, t]));
  tasks.update((current) =>
    current
      .map((t) => byId.get(t.id) ?? t)
      .sort((a, b) => {
        const pa = byId.get(a.id)?.position ?? a.position;
        const pb = byId.get(b.id)?.position ?? b.position;
        return pa - pb;
      }),
  );
}

// ------------------------------------------------------------ drag reorder

/**
 * Drop `taskId` in `projectId` just before `beforeId` (null = append at the
 * end). The optimistic move reorders locally first, then the backend's
 * renumbered list wins.
 */
export async function moveTask(taskId: string, projectId: string, beforeId: string | null) {
  const list = tasks();
  const moving = list.find((t) => t.id === taskId);
  if (!moving) return;
  const others = list.filter(
    (t) => t.id !== taskId && t.project_id === projectId && t.parent_id === null,
  );
  const index = beforeId ? others.findIndex((t) => t.id === beforeId) : others.length;
  if (index < 0) return;
  const moved: Task = { ...moving, project_id: projectId, section_id: null };
  const order = others.slice();
  order.splice(index, 0, moved);
  // Renumber the affected project's top-level tasks; everyone else keeps theirs.
  const positions = new Map<string, number>();
  order.forEach((t, i) => positions.set(t.id, 65536 * (i + 1)));
  const reordered = list.map((t) =>
    positions.has(t.id) ? { ...t, position: positions.get(t.id)! } : t.id === taskId ? moved : t,
  );
  pulse();
  tasks.set(reordered);
  try {
    const serverList = await api.moveTask(taskId, projectId, beforeId ?? undefined);
    mergeOrder(serverList);
  } catch (e) {
    tasks.set(list);
    fail((e as Error).message);
  }
}

/**
 * A kanban column move: reorders the task inside its project AND moves it
 * between the 待办/进行中 columns by setting (doing) or clearing (todo) its
 * due date. Without the date change the task would snap back to its old
 * column after the next snapshot — the bug where a column would only
 * "accept" tasks that already belonged to it.
 */
export async function moveTaskToColumn(
  taskId: string,
  target: "todo" | "doing",
  beforeId: string | null,
) {
  const task = tasks().find((t) => t.id === taskId);
  if (!task) return;
  const snapshot = tasks();
  const needsDate = target === "doing" && task.due_date === null;
  const clearsDate = target === "todo" && task.due_date !== null;
  pulse();
  // Optimistic: the column switch is the visible part of the move.
  tasks.update((list) =>
    list.map((t) =>
      t.id === taskId
        ? { ...t, due_date: target === "doing" ? t.due_date ?? todayString() : null }
        : t,
    ),
  );
  try {
    if (needsDate || clearsDate) {
      await api.updateTask(taskId, { due_date: target === "doing" ? todayString() : null });
    }
    const serverList = await api.moveTask(taskId, task.project_id, beforeId ?? undefined);
    mergeOrder(serverList);
  } catch (e) {
    // Roll the optimistic patch back; the server's snapshot wins on reload.
    tasks.set(snapshot);
    fail((e as Error).message);
  }
}

// ------------------------------------------------------------ subtasks

/** Root tasks are depth 0; a subtask is parent depth + 1. */
export function depthOf(taskId: string): number {
  const guard = tasks().length + 1;
  let depth = 0;
  let current: string | null = taskId;
  for (let step = 0; step < guard; step++) {
    const task: Task | undefined = current === null ? undefined : tasks().find((t) => t.id === current);
    if (task === undefined) return 0;
    if (task.parent_id === null) return depth;
    depth += 1;
    current = task.parent_id;
  }
  // Dirty data (a parent loop): bail out instead of spinning forever.
  return 0;
}

export function hasChildren(taskId: string): boolean {
  return tasks().some((t) => t.parent_id === taskId);
}

/** Whether maybeChildId sits somewhere below ancestorId in the tree. */
export function isDescendantOf(maybeChildId: string, ancestorId: string): boolean {
  const guard = tasks().length + 1;
  let current: string | null = maybeChildId;
  for (let step = 0; step < guard; step++) {
    if (current === ancestorId) return true;
    const task: Task | undefined = current === null ? undefined : tasks().find((t) => t.id === current);
    if (task === undefined || task.parent_id === null) return false;
    current = task.parent_id;
  }
  return false;
}

/** 5 levels total: root = 0 … deepest subtask = 4. */
export const MAX_DEPTH = 4;

/** Creates a subtask under parentId (same project), honouring the depth cap. */
export async function createSubtask(parentId: string, content: string): Promise<Task | null> {
  if (depthOf(parentId) >= MAX_DEPTH) {
    fail("子任务最多 5 层");
    return null;
  }
  const parent = tasks().find((t) => t.id === parentId);
  if (!parent) {
    fail("父任务不存在");
    return null;
  }
  return createTask({ content, project_id: parent.project_id, parent_id: parentId });
}

/**
 * Moves taskId under newParentId (null = back to top level of its project),
 * optionally just before beforeId among the new siblings. Guards cycles and
 * the depth cap; optimistic update with rollback like moveTask.
 */
export async function reparentTask(
  taskId: string,
  newParentId: string | null,
  beforeId?: string | null,
) {
  const task = tasks().find((t) => t.id === taskId);
  if (!task) return;
  const newParent =
    newParentId === null ? undefined : tasks().find((t) => t.id === newParentId);
  if (newParentId !== null && newParent === undefined) return;
  if (newParentId !== null) {
    if (isDescendantOf(newParentId, taskId)) {
      fail("不能移动到自己的子任务下");
      return;
    }
    if (depthOf(newParentId) + 1 > MAX_DEPTH) {
      fail("子任务最多 5 层");
      return;
    }
  }
  const projectId = newParentId !== null ? newParent!.project_id : task.project_id;
  const nextProject = projectId !== task.project_id;

  // The sibling group the task joins: same parent (top level when null).
  const siblings = tasks().filter(
    (t) =>
      t.id !== taskId &&
      t.parent_id === newParentId &&
      t.project_id === projectId,
  );
  const before = beforeId !== null && beforeId !== undefined ? siblings.find((t) => t.id === beforeId) : undefined;
  const position = before
    ? before.position - 0.5
    : siblings.reduce((max, t) => Math.max(max, t.position), 0) + 65536;

  const snapshot = tasks();
  pulse();
  tasks.update((list) =>
    list.map((t) =>
      t.id === taskId
        ? {
            ...t,
            parent_id: newParentId,
            project_id: nextProject ? projectId : t.project_id,
            position,
          }
        : t,
    ),
  );
  try {
    const updated = await api.updateTask(taskId, {
      parent_id: newParentId,
      ...(nextProject ? { project_id: projectId } : {}),
      position,
    });
    // Only trust a full task back; a partial/empty response keeps the
    // optimistic value (some stubs and proxies answer with {} ).
    if (updated && (updated as Task).id) replaceTask(updated as Task);
    refreshActivity();
  } catch (e) {
    tasks.set(snapshot);
    fail((e as Error).message);
  }
}

// ------------------------------------------------------------ filters

const FILTERS_KEY = "focus.filters";

/** Loads saved filters from storage (client-side only). */
export function loadFilters(): void {
  void Storage.getItem(FILTERS_KEY).then((raw) => {
    if (!raw) return;
    try {
      filters.set(JSON.parse(raw) as Filter[]);
    } catch {
      // Corrupt storage: start empty rather than crashing.
    }
  });
}

function saveFilters(): void {
  void Storage.setItem(FILTERS_KEY, JSON.stringify(filters())).catch(() => {
    // Quota or blocked storage: filters stay in memory for this session.
  });
}

export function createFilter(name: string, query: string): Filter | null {
  const filter: Filter = {
    id: `f_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    name: name.trim(),
    query: query.trim(),
  };
  filters.update((list) => [...list, filter]);
  saveFilters();
  return filter;
}

export function deleteFilter(id: string) {
  filters.update((list) => list.filter((f) => f.id !== id));
  saveFilters();
  if (view().kind === "filter" && (view() as { id: string }).id === id) {
    view.set({ kind: "all" });
  }
}

/** Whether a task satisfies a filter's query string. */
export function filterMatches(query: string, task: Task): boolean {
  const tokens = query
    .split(/[\s&]+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 0);
  for (const token of tokens) {
    if (!filterTokenMatches(token, task)) return false;
  }
  return true;
}

function filterTokenMatches(token: string, task: Task): boolean {
  // p1..p4
  const priority = /^p([1-4])$/i.exec(token);
  if (priority) return task.priority === Number(priority[1]);
  // due:today / due:tomorrow / due:week / due:overdue
  const due = /^due:(\w+)$/i.exec(token);
  if (due) {
    const kind = due[1].toLowerCase();
    const today = todayString();
    if (kind === "today") return task.due_date === today;
    if (kind === "tomorrow") {
      if (!task.due_date) return false;
      const d = new Date(task.due_date + "T00:00:00");
      const t = new Date(today + "T00:00:00");
      return Math.round((d.getTime() - t.getTime()) / 86_400_000) === 1;
    }
    if (kind === "week") {
      if (!task.due_date) return false;
      return task.due_date >= today && task.due_date <= shiftDate(today, 7);
    }
    if (kind === "overdue") return task.due_date !== null && task.due_date < today;
    if (kind === "nodate" || kind === "none") return task.due_date === null;
    return false;
  }
  // @label
  const label = /^@(.+)$/.exec(token);
  if (label) {
    const name = label[1];
    const ids = labels()
      .filter((l) => l.name === name)
      .map((l) => l.id);
    return task.labels.some((l) => ids.includes(l) || l === name);
  }
  // #project (name or id)
  const project = /^#(.+)$/.exec(token);
  if (project) {
    const name = project[1];
    const hit = projects().find((p) => p.name === name || p.id === name);
    return hit !== undefined && task.project_id === hit.id;
  }
  // Plain text: matches content.
  return task.content.toLowerCase().includes(token.toLowerCase());
}

function shiftDate(value: string, days: number): string {
  const d = new Date(value + "T00:00:00");
  d.setDate(d.getDate() + days);
  const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// ------------------------------------------------------------ bulk ops

/** Exits select mode and clears the selection. */
export function clearSelection() {
  selectMode.set(false);
  selectedIds.set(new Set());
}

export function toggleSelected(id: string) {
  selectedIds.update((set) => {
    const next = new Set(set);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  });
}

export function selectAllVisible() {
  selectedIds.set(new Set(visibleTasks().filter((t) => !t.completed).map((t) => t.id)));
}

export async function bulkComplete(ids: string[], done: boolean) {
  pulse();
  try {
    await Promise.all(
      ids.map(async (id) => {
        const updated = await api.completeTask(id, done);
        replaceTask(updated);
      }),
    );
    if (done) {
      tasks.update((list) =>
        list.map((t) => (ids.includes(t.id) ? { ...t, completed: true } : t)),
      );
    }
  } catch (e) {
    fail((e as Error).message);
  }
  clearSelection();
}

export async function bulkMove(ids: string[], projectId: string) {
  pulse();
  try {
    await Promise.all(
      ids.map(async (id) => {
        const list = await api.moveTask(id, projectId);
        mergeOrder(list);
      }),
    );
    tasks.update((list) =>
      list.map((t) =>
        ids.includes(t.id) ? { ...t, project_id: projectId, section_id: null } : t,
      ),
    );
  } catch (e) {
    fail((e as Error).message);
  }
  clearSelection();
}

export async function bulkDelete(ids: string[]) {
  const snapshot = tasks();
  pulse();
  tasks.update((list) =>
    list.filter((t) => {
      if (ids.includes(t.id)) return false;
      // Children of a deleted parent go with it.
      if (t.parent_id !== null && ids.includes(t.parent_id)) return false;
      return true;
    }),
  );
  if (selectedTaskId() && ids.includes(selectedTaskId()!)) selectedTaskId.set(null);
  try {
    await Promise.all(ids.map((id) => api.deleteTask(id)));
  } catch (e) {
    tasks.set(snapshot);
    fail((e as Error).message);
  }
  clearSelection();
}

// ------------------------------------------------------------ theme

export function toggleDark() {
  toggleDarkMode();
}

/** Restores the saved theme once the app starts. */
export function initTheme() {
  loadTheme();
}

export async function createProject(name: string, color: string) {
  try {
    const project = await api.createProject(name, color);
    projects.update((list) => [...list, project]);
    view.set({ kind: "project", id: project.id });
    return project;
  } catch (e) {
    fail((e as Error).message);
    return null;
  }
}

export async function renameProject(id: string, name: string) {
  try {
    const project = await api.updateProject(id, { name });
    projects.update((list) => list.map((p) => (p.id === id ? project : p)));
    pulse();
  } catch (e) {
    fail((e as Error).message);
  }
}

export async function recolorProject(id: string, color: string) {
  try {
    const project = await api.updateProject(id, { color });
    projects.update((list) => list.map((p) => (p.id === id ? project : p)));
    pulse();
  } catch (e) {
    fail((e as Error).message);
  }
}

export async function deleteProject(id: string) {
  try {
    await api.deleteProject(id);
    projects.update((list) => list.filter((p) => p.id !== id));
    tasks.update((list) => list.filter((t) => t.project_id !== id));
    if (view().kind === "project" && (view() as { id: string }).id === id) {
      view.set({ kind: "today" });
    }
  } catch (e) {
    fail((e as Error).message);
  }
}

export async function createLabel(name: string, color: string) {
  try {
    const label = await api.createLabel(name, color);
    labels.update((list) => [...list, label]);
    pulse();
    return label;
  } catch (e) {
    fail((e as Error).message);
    return null;
  }
}

export async function deleteLabel(id: string) {
  try {
    await api.deleteLabel(id);
    labels.update((list) => list.filter((l) => l.id !== id));
    tasks.update((list) =>
      list.map((t) => ({ ...t, labels: t.labels.filter((l) => l !== id) })),
    );
  } catch (e) {
    fail((e as Error).message);
  }
}

// ------------------------------------------------------------ comments

/** Comments of one task, oldest first. */
export function commentsOf(taskId: string): Comment[] {
  return comments()
    .filter((c) => c.task_id === taskId)
    .sort((a, b) => (a.created_at < b.created_at ? -1 : 1));
}

/** Load a task's comments into the local signal. */
export async function loadComments(taskId: string) {
  try {
    const list = await api.listComments(taskId);
    comments.set(list);
  } catch (e) {
    fail((e as Error).message);
  }
}

export async function createComment(taskId: string, content: string) {
  pulse();
  try {
    const created = await api.createComment(taskId, content);
    comments.update((list) => [...list, created]);
    refreshActivity();
  } catch (e) {
    fail((e as Error).message);
  }
}

export async function deleteComment(id: string) {
  const snapshot = comments();
  pulse();
  comments.update((list) => list.filter((c) => c.id !== id));
  try {
    await api.deleteComment(id);
  } catch (e) {
    comments.set(snapshot);
    fail((e as Error).message);
  }
}

// ------------------------------------------------------------ activity log

/** Load a project's activity feed into the local signal (most recent first). */
export async function loadActivity(projectId: string | null) {
  if (!projectId) {
    activity.set([]);
    return;
  }
  try {
    activity.set(await api.listActivity(projectId));
  } catch {
    // The feed is auxiliary; stay quiet when it fails.
  }
}

/** The project the board currently shows, if any. */
function currentProjectId(): string | null {
  const v = view();
  return v.kind === "project" ? v.id : null;
}

/** Refresh the activity feed after a mutation, when a project is on screen. */
export function refreshActivity() {
  const projectId = currentProjectId();
  if (projectId) loadActivity(projectId);
}

// ------------------------------------------------------------ sharing & assignment

/** Members of a project (from the snapshot's memberships), ordered by name. */
export function membersOfProject(projectId: string): ProjectMember[] {
  return projectMembers()
    .filter((m) => m.project_id === projectId)
    .sort((a, b) => (a.name < b.name ? -1 : 1));
}

/** The user ids already assigned to a task. */
export function assigneeIdsOf(taskId: string): string[] {
  return tasks().find((t) => t.id === taskId)?.assignees.map((a) => a.id) ?? [];
}

/** Invite a user to a project. The snapshot refresh picks the membership up. */
export async function inviteMember(
  projectId: string,
  userId: string,
  role: string,
) {
  pulse();
  try {
    await api.inviteMember(projectId, userId, role);
    const members = await api.listMembers(projectId);
    projectMembers.update((list) => {
      const without = list.filter(
        (m) => !(m.project_id === projectId && m.user_id === userId),
      );
      const user = users().find((u) => u.id === userId);
      if (!user) return without;
      return [
        ...without,
        { project_id: projectId, user_id: userId, name: user.name, role },
      ];
    });
    void members;
  } catch (e) {
    fail((e as Error).message);
  }
}

/** Remove a user from a project (leave/kick). */
export async function removeMember(projectId: string, userId: string) {
  const snapshot = projectMembers();
  pulse();
  projectMembers.update((list) =>
    list.filter((m) => !(m.project_id === projectId && m.user_id === userId)),
  );
  try {
    await api.removeMember(projectId, userId);
  } catch (e) {
    projectMembers.set(snapshot);
    fail((e as Error).message);
  }
}

/** Replace a task's assignees. Optimistic, rolled back on failure. */
export async function setAssignees(taskId: string, userIds: string[]) {
  const before = tasks().find((t) => t.id === taskId);
  if (!before) return;
  const beforeIds = before.assignees.map((a) => a.id);
  pulse();
  patchLocal(taskId, { assignees: users().filter((u) => userIds.includes(u.id)) });
  try {
    const updated = await api.setAssignees(taskId, userIds);
    replaceTask(updated);
  } catch (e) {
    patchLocal(taskId, {
      assignees: users().filter((u) => beforeIds.includes(u.id)),
    });
    fail((e as Error).message);
  }
}

// ------------------------------------------------------------ attachments

/** Load a task's attachments into the local signal. */
export async function loadAttachments(taskId: string) {
  try {
    attachments.set(await api.listAttachments(taskId));
  } catch (e) {
    fail((e as Error).message);
  }
}

/** Upload a file to a task. */
export async function uploadAttachment(taskId: string, file: File) {
  pulse();
  try {
    const att = await api.uploadAttachment(taskId, file);
    attachments.update((list) => [...list, att]);
  } catch (e) {
    fail((e as Error).message);
  }
}

/** Delete an attachment. Optimistic, rolled back on failure. */
export async function deleteAttachment(id: string) {
  const snapshot = attachments();
  pulse();
  attachments.update((list) => list.filter((a) => a.id !== id));
  try {
    await api.deleteAttachment(id);
  } catch (e) {
    attachments.set(snapshot);
    fail((e as Error).message);
  }
}

// ------------------------------------------------------------ statistics

/** Compute the `from` date for the selected stats range. */
function statsFromDate(): string {
  const range = statsRange();
  if (range === "7") return shiftDays(-6);
  if (range === "30") return shiftDays(-29);
  // "month": first day of the current month.
  const now = new Date();
  const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-01`;
}

/** Fetch productivity stats for the currently selected range. */
export async function loadStats() {
  const to = todayString();
  const from = statsFromDate();
  try {
    stats.set(await api.productivityStats(from, to));
  } catch (e) {
    fail((e as Error).message);
  }
}
