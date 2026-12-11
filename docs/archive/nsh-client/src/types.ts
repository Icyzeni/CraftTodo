/** Domain types, mirroring the Rust backend's `model.rs`. */

export interface Project {
  id: string;
  name: string;
  color: string;
  position: number;
  is_inbox: boolean;
  created_at: string;
}

export interface Section {
  id: string;
  project_id: string;
  name: string;
  position: number;
}

export interface Label {
  id: string;
  name: string;
  color: string;
}

export interface User {
  id: string;
  name: string;
  email?: string;
}

/** Someone who belongs to a project, with their role in it. */
export interface ProjectMember {
  project_id: string;
  user_id: string;
  name: string;
  role: string;
}

export interface Comment {
  id: string;
  task_id: string;
  user_id: string;
  user_name: string;
  content: string;
  created_at: string;
}

export interface Attachment {
  id: string;
  task_id: string;
  filename: string;
  content_type: string;
  size: number;
  uploaded_by: string;
  created_at: string;
}

export interface DayStat {
  date: string;
  completed: number;
  created: number;
}

export interface ProjectStat {
  project_id: string;
  project_name: string;
  completed: number;
}

export interface ProductivityStats {
  total_completed: number;
  total_created: number;
  by_day: DayStat[];
  by_project: ProjectStat[];
  streak: number;
}

/** One entry in a project's activity log (who did what, when). */
export interface ActivityEntry {
  id: string;
  project_id: string;
  user_id: string;
  user_name: string;
  /** task_created / task_completed / task_updated / task_deleted / comment_added / member_joined / member_left / task_assigned */
  action: string;
  task_id: string | null;
  /** Snapshot of the task content for display. */
  task_content: string | null;
  /** JSON string with extra info. */
  detail: string | null;
  created_at: string;
}

export interface Task {
  id: string;
  project_id: string;
  section_id: string | null;
  parent_id: string | null;
  content: string;
  description: string;
  /** 1 (P1, red) .. 4 (P4, no priority). */
  priority: number;
  due_date: string | null;
  due_time: string | null;
  /** Recurrence rule: daily / weekly / monthly / every_N_days / …; null = one-off. */
  recurrence: string | null;
  completed: boolean;
  completed_at: string | null;
  position: number;
  labels: string[];
  child_count: number;
  assignees: User[];
  created_at: string;
  updated_at: string;
}

export interface Snapshot {
  projects: Project[];
  sections: Section[];
  tasks: Task[];
  labels: Label[];
  users: User[];
  project_members: ProjectMember[];
}

export interface TaskInput {
  content?: string;
  description?: string;
  priority?: number;
  due_date?: string | null;
  due_time?: string | null;
  project_id?: string;
  section_id?: string | null;
  parent_id?: string | null;
  labels?: string[];
  position?: number;
  completed?: boolean;
  recurrence?: string | null;
  assignee_ids?: string[];
}

export interface CommentInput {
  content: string;
}

/** Which list the main pane shows. */
export type View =
  | { kind: "inbox" }
  | { kind: "today" }
  | { kind: "upcoming" }
  | { kind: "all" }
  | { kind: "calendar" }
  | { kind: "kanban" }
  | { kind: "project"; id: string }
  | { kind: "label"; name: string }
  | { kind: "filter"; id: string }
  | { kind: "stats" };

/** A saved filter: a name plus a query like "p1 & due:tomorrow @工作". */
export interface Filter {
  id: string;
  name: string;
  query: string;
}

/** Todoist's four priorities. Colors follow the app's palette, not the backend. */
export const PRIORITY_COLORS: Record<number, string> = {
  1: "#db4035",
  2: "#ff9a14",
  3: "#4073ff",
  4: "#9aa0a6",
};

export const PRIORITY_NAMES: Record<number, string> = {
  1: "P1 紧急",
  2: "P2 高",
  3: "P3 中",
  4: "P4 无",
};

/** Project dot colors, keyed by the backend's color name. */
export const PROJECT_COLORS: Record<string, string> = {
  grey: "#b8b8b8",
  charcoal: "#808080",
  red: "#db4035",
  orange: "#ff9933",
  yellow: "#fad000",
  green: "#299438",
  teal: "#14aaf5",
  blue: "#4073ff",
  purple: "#884dff",
  pink: "#e05194",
};

export const PROJECT_COLOR_NAMES = Object.keys(PROJECT_COLORS);
