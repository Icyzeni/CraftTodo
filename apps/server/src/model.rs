//! Data model shared by the API and the store.

use serde::{Deserialize, Deserializer, Serialize};

/// A Todoist project (a list of tasks).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Project {
    pub id: String,
    pub name: String,
    pub color: String,
    pub position: f64,
    pub is_inbox: bool,
    #[serde(default)]
    pub member_count: i64,
    /// The team this project belongs to, if any.
    #[serde(default)]
    pub team_id: Option<String>,
    pub created_at: String,
}

/// A project section (a heading that groups tasks inside a project).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Section {
    pub id: String,
    pub project_id: String,
    pub name: String,
    pub position: f64,
}

/// A task, including subtasks (tasks with a `parent_id`).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Task {
    pub id: String,
    pub project_id: String,
    pub section_id: Option<String>,
    pub parent_id: Option<String>,
    pub content: String,
    pub description: String,
    /// 1 (urgent / p1, red) .. 4 (none / p4, default) — Todoist's own scale.
    pub priority: i64,
    /// `YYYY-MM-DD`
    pub due_date: Option<String>,
    /// `HH:MM`
    pub due_time: Option<String>,
    /// Recurrence rule: `daily` / `weekly` / `monthly` / `every_N_days` /
    /// `every_N_weeks` / `every_N_months`. `NULL` = one-off task.
    pub recurrence: Option<String>,
    pub completed: bool,
    pub completed_at: Option<String>,
    pub position: f64,
    pub labels: Vec<String>,
    pub child_count: i64,
    #[serde(default)]
    pub assignees: Vec<User>,
    pub created_at: String,
    pub updated_at: String,
}

/// A label.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Label {
    pub id: String,
    pub name: String,
    pub color: String,
}

/// A registered user as stored (includes the password hash).
#[derive(Debug, Clone)]
pub struct UserRecord {
    pub id: String,
    pub email: String,
    pub password_hash: String,
    pub name: String,
    pub created_at: String,
}

impl UserRecord {
    /// The public view of a user — never leaks the password hash.
    pub fn to_public(&self) -> User {
        User {
            id: self.id.clone(),
            email: self.email.clone(),
            name: self.name.clone(),
            created_at: self.created_at.clone(),
        }
    }
}

/// A registered user as exposed by the API.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct User {
    pub id: String,
    pub email: String,
    pub name: String,
    pub created_at: String,
}

/// `POST /api/auth/register`
#[derive(Debug, Clone, Deserialize)]
pub struct RegisterInput {
    pub email: String,
    pub password: String,
    pub name: Option<String>,
}

/// `POST /api/auth/login`
#[derive(Debug, Clone, Deserialize)]
pub struct LoginInput {
    pub email: String,
    pub password: String,
}

/// Registration and login answer with the user and a fresh token.
#[derive(Debug, Clone, Serialize)]
pub struct AuthResponse {
    pub user: User,
    pub token: String,
}

/// A team of users who can share projects.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Team {
    pub id: String,
    pub name: String,
    pub owner_id: String,
    pub created_at: String,
    /// The caller's role in the team; present in `GET /api/teams`, absent
    /// elsewhere (serde default keeps old responses compatible).
    #[serde(default)]
    pub role: Option<String>,
}

/// One member of a team, with their role in it.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TeamMember {
    pub user_id: String,
    pub name: String,
    pub email: String,
    pub role: String,
    pub joined_at: String,
}

/// An invitation to join a team, addressed to an email.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TeamInvitation {
    pub id: String,
    pub team_id: String,
    #[serde(default)]
    pub team_name: String,
    #[serde(default)]
    pub inviter_name: String,
    pub invitee_email: String,
    pub status: String,
    pub created_at: String,
}

/// A unified in-app notification (invitation / assignment / mention).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Notification {
    pub id: String,
    pub user_id: String,
    pub ntype: String,
    pub title: String,
    #[serde(default)]
    pub body: String,
    pub read: bool,
    /// JSON string with extra context (team_id, task_id, inviter_id, …).
    #[serde(default)]
    pub data: Option<String>,
    pub created_at: String,
}

/// A team with its members and pending invitations (`GET /api/teams/:id`).
#[derive(Debug, Clone, Serialize)]
pub struct TeamDetail {
    pub team: Team,
    pub members: Vec<TeamMember>,
    pub invitations: Vec<TeamInvitation>,
}

/// A team member who can comment (and be @mentioned).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Member {
    pub id: String,
    pub name: String,
}

/// Someone who belongs to a project, with their role in it.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProjectMember {
    pub project_id: String,
    pub user_id: String,
    pub name: String,
    pub role: String,
}

/// One row of the admin panel's user table: account + activity counts.
#[derive(Debug, Clone, Serialize)]
pub struct AdminUser {
    pub id: String,
    pub email: String,
    pub name: String,
    pub created_at: String,
    /// How many projects the user belongs to.
    pub project_count: i64,
    /// How many tasks are assigned to the user.
    pub assigned_count: i64,
    /// Of the assigned tasks, how many are done.
    pub assigned_completed: i64,
    /// How many comments the user has written.
    pub comment_count: i64,
}

/// Dashboard counts for the admin panel.
#[derive(Debug, Clone, Serialize)]
pub struct AdminOverview {
    pub users: i64,
    pub projects: i64,
    pub tasks: i64,
    pub completed_tasks: i64,
    pub labels: i64,
    pub comments: i64,
    pub memberships: i64,
}

/// One entry in a project's activity log (who did what, when).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ActivityEntry {
    pub id: String,
    pub project_id: String,
    pub user_id: String,
    pub user_name: String,
    /// task_created / task_completed / task_updated / task_deleted /
    /// comment_added / member_joined / member_left / task_assigned
    pub action: String,
    pub task_id: Option<String>,
    /// Snapshot of the task content for display.
    pub task_content: Option<String>,
    /// JSON string with extra info, e.g. {"field": "priority", "old": 2, "new": 1}
    pub detail: Option<String>,
    pub created_at: String,
}

/// A comment on a task, with its author joined from the users table.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Comment {
    pub id: String,
    pub task_id: String,
    pub user_id: String,
    pub user_name: String,
    pub content: String,
    pub created_at: String,
}

/// A file attached to a task (metadata only; the bytes are served separately).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Attachment {
    pub id: String,
    pub task_id: String,
    pub filename: String,
    pub content_type: String,
    pub size: i64,
    pub uploaded_by: String,
    pub created_at: String,
}

/// Aggregated productivity numbers for a date range.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ProductivityStats {
    pub total_completed: i64,
    pub total_created: i64,
    pub by_day: Vec<DayStat>,
    pub by_project: Vec<ProjectStat>,
    pub streak: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DayStat {
    pub date: String,
    pub completed: i64,
    pub created: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProjectStat {
    pub project_id: String,
    pub project_name: String,
    pub completed: i64,
}

/// Everything the client needs in one response.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct Snapshot {
    pub projects: Vec<Project>,
    pub sections: Vec<Section>,
    pub tasks: Vec<Task>,
    pub labels: Vec<Label>,
    pub users: Vec<Member>,
    #[serde(default)]
    pub project_members: Vec<ProjectMember>,
    /// The teams the caller belongs to.
    #[serde(default)]
    pub teams: Vec<Team>,
    /// Pending invitations addressed to the caller.
    #[serde(default)]
    pub invitations: Vec<TeamInvitation>,
}

// ---------------------------------------------------------------- inputs

/// A nullable string that can be cleared: JSON `null` clears the field,
/// while an absent key leaves it untouched (plain `Option<Option<T>>` cannot
/// tell the two apart, because serde maps `null` to the outer `None`).
fn clearable_string<'de, D>(deserializer: D) -> Result<Option<Option<String>>, D::Error>
where
    D: Deserializer<'de>,
{
    struct Visitor;
    impl<'de> serde::de::Visitor<'de> for Visitor {
        type Value = Option<Option<String>>;

        fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
            f.write_str("a string or null")
        }

        fn visit_none<E>(self) -> Result<Self::Value, E> {
            Ok(Some(None))
        }

        fn visit_some<D>(self, d: D) -> Result<Self::Value, D::Error>
        where
            D: Deserializer<'de>,
        {
            Ok(Some(Option::deserialize(d)?))
        }
    }
    deserializer.deserialize_option(Visitor)
}

#[derive(Debug, Clone, Deserialize, Default)]
pub struct TaskInput {
    pub content: Option<String>,
    pub description: Option<String>,
    pub priority: Option<i64>,
    /// Double Option: `Some(None)` clears the due date (kanban 待办 drop).
    #[serde(default, deserialize_with = "clearable_string")]
    pub due_date: Option<Option<String>>,
    /// Double Option: `Some(None)` clears the due time.
    #[serde(default, deserialize_with = "clearable_string")]
    pub due_time: Option<Option<String>>,
    pub project_id: Option<String>,
    /// Double Option: `Some(None)` clears the section.
    #[serde(default, deserialize_with = "clearable_string")]
    pub section_id: Option<Option<String>>,
    /// Double Option: `Some(None)` detaches the subtask.
    #[serde(default, deserialize_with = "clearable_string")]
    pub parent_id: Option<Option<String>>,
    pub labels: Option<Vec<String>>,
    pub position: Option<f64>,
    pub completed: Option<bool>,
    /// Replace the task's assignees (user ids).
    pub assignee_ids: Option<Vec<String>>,
    /// Double Option: `Some(None)` clears the recurrence.
    #[serde(default, deserialize_with = "clearable_string")]
    pub recurrence: Option<Option<String>>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct ProjectInput {
    pub name: Option<String>,
    pub color: Option<String>,
    pub position: Option<f64>,
}

/// `POST /api/projects` — a project may be created inside a team.
#[derive(Debug, Clone, Deserialize)]
pub struct CreateProjectInput {
    pub name: Option<String>,
    pub color: Option<String>,
    pub position: Option<f64>,
    pub team_id: Option<String>,
}

/// `POST /api/teams` { name }.
#[derive(Debug, Clone, Deserialize)]
pub struct TeamInput {
    pub name: String,
}

/// `PATCH /api/teams/:id` { name }.
#[derive(Debug, Clone, Deserialize)]
pub struct TeamRenameInput {
    pub name: String,
}

/// `POST /api/teams/:id/invitations` { email }.
#[derive(Debug, Clone, Deserialize)]
pub struct InvitationInput {
    pub email: String,
}

/// `PATCH /api/teams/:id/members/:user_id` { role }.
#[derive(Debug, Clone, Deserialize)]
pub struct MemberRoleInput {
    pub role: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct SectionInput {
    pub name: Option<String>,
    pub position: Option<f64>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct LabelInput {
    pub name: Option<String>,
    pub color: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct CommentInput {
    pub content: String,
}

/// Query for `GET /api/tasks`.
#[derive(Debug, Clone, Deserialize, Default)]
pub struct TaskQuery {
    /// `inbox` | `today` | `upcoming` | `all` — a smart view.
    pub view: Option<String>,
    pub project_id: Option<String>,
    pub label: Option<String>,
    /// Include completed tasks (default false).
    pub completed: Option<bool>,
    /// Free text search over content and description.
    pub q: Option<String>,
}
