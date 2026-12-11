/** Domain types, mirroring the Rust backend's `model.rs`. */

export interface Project {
  id: string;
  name: string;
  color: string;
  position: number;
  is_inbox: boolean;
  /** Set when the project belongs to a team; null/absent for personal projects. */
  team_id?: string | null;
  created_at: string;
}

/** A team the current user belongs to. `role` is present in GET /api/teams. */
export interface Team {
  id: string;
  name: string;
  owner_id: string;
  created_at: string;
  role?: TeamRole;
}

export type TeamRole = "owner" | "admin" | "member";

export interface TeamMember {
  user_id: string;
  name: string;
  email: string;
  role: TeamRole;
  joined_at: string;
}

/** A pending (or resolved) invitation to join a team. */
export interface TeamInvitation {
  id: string;
  team_id: string;
  team_name: string;
  inviter_name: string;
  invitee_email: string;
  status: string;
  created_at: string;
}

/** A unified in-app notification. */
export interface Notification {
  id: string;
  user_id: string;
  ntype: "invitation" | "assignment" | "mention";
  title: string;
  body: string;
  read: boolean;
  /** JSON string with extra context (team_id, task_id, inviter_id, …). */
  data?: string | null;
  created_at: string;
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

/** One row of the project activity log. */
export interface ActivityEntry {
  id: string;
  project_id: string;
  user_id: string;
  user_name: string;
  action: string;
  task_id: string | null;
  task_content: string | null;
  created_at: string;
}

/** Metadata of a file attached to a task. */
export interface Attachment {
  id: string;
  task_id: string;
  filename: string;
  content_type: string;
  size: number;
  uploaded_by: string;
  created_at: string;
}

export interface Task {
  id: string;
  project_id: string;
  parent_id: string | null;
  content: string;
  description: string;
  /** 1 (P1, red) .. 4 (P4, no priority). */
  priority: number;
  due_date: string | null;
  due_time: string | null;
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
  tasks: Task[];
  labels: Label[];
  users: User[];
  project_members: ProjectMember[];
  teams: Team[];
  invitations: TeamInvitation[];
}

export interface TaskInput {
  content?: string;
  description?: string;
  priority?: number;
  due_date?: string | null;
  due_time?: string | null;
  project_id?: string;
  parent_id?: string | null;
  labels?: string[];
  position?: number;
  completed?: boolean;
  recurrence?: string | null;
  assignee_ids?: string[];
}

/** One row of the admin panel's user table. */
export interface AdminUser {
  id: string;
  email: string;
  name: string;
  created_at: string;
  project_count: number;
  assigned_count: number;
  assigned_completed: number;
  comment_count: number;
}

export interface AdminOverview {
  users: number;
  projects: number;
  tasks: number;
  completed_tasks: number;
  labels: number;
  comments: number;
  memberships: number;
}

/** Which list the main pane shows. */
export type View =
  | { kind: "inbox" }
  | { kind: "today" }
  | { kind: "upcoming" }
  | { kind: "all" }
  | { kind: "calendar" }
  | { kind: "stats" }
  | { kind: "project"; id: string }
  | { kind: "label"; name: string };

/** Todoist's four priorities. */
export const PRIORITY_COLORS: Record<number, string> = {
  1: "#db4035",
  2: "#ff9a14",
  3: "#4073ff",
  4: "#9aa0a6",
};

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
