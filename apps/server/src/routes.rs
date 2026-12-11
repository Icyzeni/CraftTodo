//! HTTP API.
//!
//! Every route is thin: it parses, delegates to the store and answers JSON.
//! The client talks to `/api/...` and reads a whole `Snapshot` on start, then
//! keeps its local signals in sync from each mutation's response (and from
//! the WebSocket broadcast of that same mutation).

use std::sync::Arc;

use axum::extract::{Multipart, Path, Query, State};
use axum::http::header::{AUTHORIZATION, CONTENT_TYPE};
use axum::http::{HeaderValue, Method};
use axum::response::Response;
use axum::routing::{delete, get, patch, post};
use axum::{body::Body, Json, Router};
use serde::Deserialize;
use serde_json::json;
use tower_http::cors::CorsLayer;

use crate::auth;
use crate::error::AppError;
use crate::model::*;
use crate::store::Db;
use crate::ws::{self, WsHub};

/// In-memory rate limiter for the auth endpoints (see `auth::login` /
/// `auth::register`). std-only, no extra crates.
#[derive(Default, Clone)]
pub struct RateLimiter {
    inner: Arc<std::sync::Mutex<std::collections::HashMap<String, Vec<std::time::Instant>>>>,
}

impl RateLimiter {
    /// Record an attempt under `key`; false when the sliding window is full.
    pub fn touch(&self, key: &str, window_secs: u64, max: usize) -> bool {
        let now = std::time::Instant::now();
        let mut map = self.inner.lock().expect("rate limiter mutex poisoned");
        let entry = map.entry(key.to_string()).or_default();
        entry.retain(|t| now.duration_since(*t).as_secs() < window_secs);
        if entry.len() >= max {
            return false;
        }
        entry.push(now);
        true
    }

    /// How many attempts were recorded under `key` in the window (no push).
    pub fn count(&self, key: &str, window_secs: u64) -> usize {
        let now = std::time::Instant::now();
        let map = self.inner.lock().expect("rate limiter mutex poisoned");
        match map.get(key) {
            Some(v) => v.iter().filter(|t| now.duration_since(**t).as_secs() < window_secs).count(),
            None => 0,
        }
    }

    /// Record a failed login attempt (drives lockout + escalating delay).
    pub fn record_failure(&self, key: &str) -> usize {
        let now = std::time::Instant::now();
        let mut map = self.inner.lock().expect("rate limiter mutex poisoned");
        let entry = map.entry(key.to_string()).or_default();
        entry.retain(|t| now.duration_since(*t).as_secs() < 300);
        entry.push(now);
        entry.len()
    }
}

#[derive(Clone)]
pub struct AppState {
    pub db: Db,
    pub hub: WsHub,
    pub limiter: RateLimiter,
}

impl AppState {
    /// Run a blocking store call on the blocking pool so the async runtime
    /// (and every other request) is never held up by SQLite or bcrypt.
    pub async fn call<T, F>(&self, f: F) -> Result<T, AppError>
    where
        F: FnOnce(&Db) -> Result<T, AppError> + Send + 'static,
        T: Send + 'static,
    {
        let db = self.db.clone();
        tokio::task::spawn_blocking(move || f(&db))
            .await
            .map_err(|e| AppError::Internal(format!("后台任务失败: {e}")))?
    }
}

/// 校验调用者是项目成员（读操作）。项目不存在 → 404，非成员 → 403。
async fn require_member(
    s: &AppState,
    user_id: &str,
    project_id: &str,
) -> Result<(), AppError> {
    if project_id.is_empty() {
        return Err(AppError::NotFound("project"));
    }
    let user_id = user_id.to_string();
    let project_id = project_id.to_string();
    let is_member = s
        .call(move |db| db.is_project_member(&project_id, &user_id))
        .await?;
    if !is_member {
        return Err(AppError::Forbidden("你不是该项目的成员".into()));
    }
    Ok(())
}

/// 校验调用者在项目中的角色（写操作：删除/更新需 owner/admin 等）。
/// 项目不存在 → 404，非成员 → 403，角色不足 → 403。
async fn require_project_role(
    s: &AppState,
    user_id: &str,
    project_id: &str,
    roles: &[&str],
) -> Result<(), AppError> {
    if project_id.is_empty() {
        return Err(AppError::NotFound("project"));
    }
    let user_id = user_id.to_string();
    let project_id = project_id.to_string();
    let role = s
        .call(move |db| db.project_role(&project_id, &user_id))
        .await?;
    match role {
        Some(role) if roles.contains(&role.as_str()) => Ok(()),
        Some(_) => Err(AppError::Forbidden("项目权限不足".into())),
        None => Err(AppError::Forbidden("你不是该项目的成员".into())),
    }
}

/// 任务所属项目（调用者必须是成员）。NotFound/Forbidden 语义同上。
async fn task_project(
    s: &AppState,
    user_id: &str,
    task_id: &str,
) -> Result<String, AppError> {
    let user_id = user_id.to_string();
    let task_id = task_id.to_string();
    s.call(move |db| db.task_project_for(&task_id, &user_id))
        .await
}

pub fn router(db: Db, hub: WsHub) -> Router {
    let state = AppState {
        db,
        hub,
        limiter: RateLimiter::default(),
    };
    Router::new()
        .route("/api/health", get(health))
        .route("/api/snapshot", get(snapshot))
        .route("/api/tasks", get(list_tasks).post(create_task))
        .route("/api/tasks/:id", get(get_task).patch(update_task).delete(delete_task))
        .route("/api/tasks/:id/complete", post(complete_task))
        .route("/api/tasks/:id/uncomplete", post(uncomplete_task))
        .route("/api/tasks/:id/move", post(move_task))
        .route("/api/tasks/:id/labels/:label", post(attach_label).delete(detach_label))
        .route("/api/tasks/:id/comments", get(list_comments).post(create_comment))
        .route("/api/comments/:id", delete(delete_comment))
        .route("/api/projects", post(create_project))
        .route("/api/projects/:id", patch(update_project).delete(delete_project))
        .route("/api/projects/:id/activity", get(list_activity))
        .route("/api/projects/:id/members", get(list_project_members).post(add_project_member))
        .route("/api/projects/:id/members/:user_id", delete(remove_project_member))
        .route("/api/tasks/:id/assignees", patch(update_task_assignees))
        .route("/api/tasks/:id/attachments", get(list_attachments).post(upload_attachment))
        .route("/api/attachments/:id", get(download_attachment).delete(delete_attachment))
        .route("/api/stats/productivity", get(productivity_stats))
        .route("/api/projects/:id/sections", post(create_section))
        .route("/api/sections/:id", delete(delete_section))
        .route("/api/labels", post(create_label))
        .route("/api/labels/:id", delete(delete_label))
        .route("/api/teams", get(list_teams).post(create_team))
        .route("/api/teams/:id", get(get_team).patch(rename_team).delete(delete_team))
        .route("/api/teams/:id/invitations", get(list_team_invitations).post(create_invitation))
        .route(
            "/api/teams/:id/invitations/:invitation_id",
            delete(cancel_invitation),
        )
        .route(
            "/api/teams/:id/members/:user_id",
            delete(remove_team_member).patch(update_team_member_role),
        )
        .route("/api/invitations", get(list_my_invitations))
        .route("/api/users/search", get(search_users))
        .route("/api/invitations/:id/accept", post(accept_invitation))
        .route("/api/invitations/:id/decline", post(decline_invitation))
        .route("/api/notifications", get(list_notifications))
        .route("/api/notifications/:id/read", patch(mark_notification_read))
        .route("/api/notifications/read-all", post(mark_all_notifications_read))
        .route("/api/auth/register", post(auth::register))
        .route("/api/auth/login", post(auth::login))
        .route("/api/auth/me", get(auth::me))
        .route("/api/admin/users", get(admin_users))
        .route("/api/admin/overview", get(admin_overview))
        .route("/api/ws", get(ws::ws_socket))
        .layer(cors_layer())
        .with_state(state)
}

/// CORS policy: only the dev frontend origin (overridable via
/// `TODOIST_ALLOWED_ORIGIN`), the methods the API actually uses and the two
/// headers the client sends. Credentials are allowed now that the origin
/// list is no longer open to everyone.
fn cors_layer() -> CorsLayer {
    let origin = std::env::var("TODOIST_ALLOWED_ORIGIN")
        .unwrap_or_else(|_| "http://localhost:3000".to_string());
    CorsLayer::new()
        .allow_origin(vec![
            HeaderValue::try_from(origin).expect("TODOIST_ALLOWED_ORIGIN 不是合法的 origin"),
        ])
        .allow_methods([
            Method::GET,
            Method::POST,
            Method::PATCH,
            Method::DELETE,
            Method::OPTIONS,
        ])
        .allow_headers(vec![AUTHORIZATION, CONTENT_TYPE])
        .allow_credentials(true)
}

/// Tell WebSocket subscribers that a task changed. Fire-and-forget: the hub
/// never blocks the handler that published.
fn publish_task_update(state: &AppState, task: &Task, event: &str) {
    if let Ok(data) = serde_json::to_value(task) {
        state.hub.broadcast(&task.project_id, event, data);
    }
}

async fn health() -> Json<serde_json::Value> {
    Json(json!({ "ok": true, "version": env!("CARGO_PKG_VERSION") }))
}

/// `GET /api/snapshot` — the caller's whole world: only projects (and
/// their tasks) the user is a member of. Requires a login.
async fn snapshot(
    State(s): State<AppState>,
    auth::AuthUser(user_id): auth::AuthUser,
) -> Result<Json<Snapshot>, AppError> {
    let uid = user_id.clone();
    let mut snap = s.call(move |db| db.snapshot(&uid)).await?;
    let uid = user_id.clone();
    snap.teams = s.call(move |db| db.list_my_teams(&uid)).await?;
    let uid = user_id.clone();
    snap.invitations = s
        .call(move |db| db.list_my_invitations(&uid))
        .await?;
    Ok(Json(snap))
}

/// `GET /api/tasks` — tasks in the projects the caller can see.
async fn list_tasks(
    State(s): State<AppState>,
    auth::AuthUser(user_id): auth::AuthUser,
    Query(q): Query<TaskQuery>,
) -> Result<Json<Vec<Task>>, AppError> {
    let user_id = user_id.clone();
    let tasks = s.call(move |db| db.query_tasks(&q, &user_id)).await?;
    Ok(Json(tasks))
}

/// `GET /api/tasks/:id` — one task, readable only by project members.
async fn get_task(
    State(s): State<AppState>,
    auth::AuthUser(user_id): auth::AuthUser,
    Path(id): Path<String>,
) -> Result<Json<Task>, AppError> {
    let user_id = user_id.clone();
    task_project(&s, &user_id, &id).await?;
    let task = s.call(move |db| db.get_task(&id)).await?;
    Ok(Json(task))
}

async fn create_task(
    State(s): State<AppState>,
    auth::AuthUser(user_id): auth::AuthUser,
    Json(input): Json<TaskInput>,
) -> Result<Json<Task>, AppError> {
    let user_id = user_id.clone();
    // 目标项目必须存在且调用者是成员（未指定则进收件箱）。
    let project_id = match input.project_id.clone() {
        Some(pid) => pid,
        None => s.call(|db| db.first_inbox_id()).await.unwrap_or_default(),
    };
    require_member(&s, &user_id, &project_id).await?;
    let task = s
        .call(move |db| db.create_task(input, &user_id))
        .await?;
    publish_task_update(&s, &task, "task_created");
    Ok(Json(task))
}

async fn update_task(
    State(s): State<AppState>,
    auth::AuthUser(user_id): auth::AuthUser,
    Path(id): Path<String>,
    Json(input): Json<TaskInput>,
) -> Result<Json<Task>, AppError> {
    let user_id = user_id.clone();
    task_project(&s, &user_id, &id).await?;
    // 若请求体指定跨项目移动，校验目标项目成员资格。
    if let Some(ref target_pid) = input.project_id {
        let id1 = id.clone();
        let current = s.call(move |db| db.get_task(&id1)).await?;
        if Some(target_pid.as_str()) != Some(current.project_id.as_str()) {
            require_member(&s, &user_id, target_pid).await?;
        }
    }
    let id2 = id.clone();
    let uid2 = user_id.clone();
    let task = s
        .call(move |db| db.update_task(&id2, input, &uid2))
        .await?;
    publish_task_update(&s, &task, "task_updated");
    Ok(Json(task))
}

async fn delete_task(
    State(s): State<AppState>,
    auth::AuthUser(user_id): auth::AuthUser,
    Path(id): Path<String>,
) -> Result<Json<serde_json::Value>, AppError> {
    let uid = user_id.clone();
    let id1 = id.clone();
    let task = s.call(move |db| db.get_task(&id1)).await?;
    require_member(&s, &uid, &task.project_id).await?;
    let id2 = id.clone();
    let uid2 = uid.clone();
    s.call(move |db| db.delete_task(&id2, &uid2)).await?;
    publish_task_update(&s, &task, "task_deleted");
    Ok(Json(json!({ "ok": true })))
}

async fn complete_task(
    State(s): State<AppState>,
    auth::AuthUser(user_id): auth::AuthUser,
    Path(id): Path<String>,
) -> Result<Json<Task>, AppError> {
    let user_id = user_id.clone();
    task_project(&s, &user_id, &id).await?;
    let task = s
        .call(move |db| {
            db.update_task(
                &id,
                TaskInput {
                    completed: Some(true),
                    ..Default::default()
                },
                &user_id,
            )
        })
        .await?;
    publish_task_update(&s, &task, "task_completed");
    Ok(Json(task))
}

async fn uncomplete_task(
    State(s): State<AppState>,
    auth::AuthUser(user_id): auth::AuthUser,
    Path(id): Path<String>,
) -> Result<Json<Task>, AppError> {
    let user_id = user_id.clone();
    task_project(&s, &user_id, &id).await?;
    let task = s
        .call(move |db| {
            db.update_task(
                &id,
                TaskInput {
                    completed: Some(false),
                    ..Default::default()
                },
                &user_id,
            )
        })
        .await?;
    publish_task_update(&s, &task, "task_updated");
    Ok(Json(task))
}

#[derive(Debug, Deserialize)]
struct MoveInput {
    project_id: Option<String>,
    before_id: Option<String>,
}

/// `POST /api/tasks/:id/move` — reorder/move; returns the moved task.
async fn move_task(
    State(s): State<AppState>,
    auth::AuthUser(user_id): auth::AuthUser,
    Path(id): Path<String>,
    body: Option<Json<MoveInput>>,
) -> Result<Json<Task>, AppError> {
    let user_id = user_id.clone();
    let body = body.map(|Json(b)| b).unwrap_or(MoveInput {
        project_id: None,
        before_id: None,
    });
    // 目标项目（无则当前所在项目）必须是调用者可访问的项目。
    let id1 = id.clone();
    let current = s.call(move |db| db.get_task(&id1)).await?;
    let target = body
        .project_id
        .clone()
        .unwrap_or_else(|| current.project_id.clone());
    require_member(&s, &user_id, &target).await?;
    let id2 = id.clone();
    let task = s
        .call(move |db| {
            db.move_task(
                &id2,
                body.project_id.as_deref(),
                body.before_id.as_deref(),
            )
        })
        .await?;
    publish_task_update(&s, &task, "task_updated");
    Ok(Json(task))
}

/// `POST /api/tasks/:id/labels/:label` — attach a label (members only).
async fn attach_label(
    State(s): State<AppState>,
    auth::AuthUser(user_id): auth::AuthUser,
    Path((id, label)): Path<(String, String)>,
) -> Result<Json<Task>, AppError> {
    let user_id = user_id.clone();
    task_project(&s, &user_id, &id).await?;
    let id1 = id.clone();
    s.call(move |db| db.attach_label(&id1, &label)).await?;
    let id2 = id.clone();
    let task = s.call(move |db| db.get_task(&id2)).await?;
    publish_task_update(&s, &task, "task_updated");
    Ok(Json(task))
}

/// `DELETE /api/tasks/:id/labels/:label` — detach a label (members only).
async fn detach_label(
    State(s): State<AppState>,
    auth::AuthUser(user_id): auth::AuthUser,
    Path((id, label)): Path<(String, String)>,
) -> Result<Json<Task>, AppError> {
    let user_id = user_id.clone();
    task_project(&s, &user_id, &id).await?;
    let id1 = id.clone();
    s.call(move |db| db.detach_label(&id1, &label)).await?;
    let id2 = id.clone();
    let task = s.call(move |db| db.get_task(&id2)).await?;
    publish_task_update(&s, &task, "task_updated");
    Ok(Json(task))
}

/// `POST /api/projects` — create; the creator becomes the project owner.
async fn create_project(
    State(s): State<AppState>,
    auth::AuthUser(user_id): auth::AuthUser,
    Json(input): Json<CreateProjectInput>,
) -> Result<Json<Project>, AppError> {
    let uid = user_id.clone();
    // A team project requires a logged-in team member.
    let team_id = input.team_id.clone();
    if let Some(ref tid) = team_id {
        let tid_str = tid.clone();
        let uid2 = uid.clone();
        if !s.call(move |db| db.is_team_member(&tid_str, &uid2)).await? {
            return Err(AppError::Forbidden("你不是该团队的成员".into()));
        }
    }
    let project = s
        .call(move |db| db.create_project(ProjectInput {
            name: input.name,
            color: input.color,
            position: input.position,
        }))
        .await?;
    // 创建者自动成为项目 owner（单用户场景下自己自然是成员）。
    if let Some(ref tid) = team_id {
        let pid = project.id.clone();
        let tid_str = tid.clone();
        s.call(move |db| db.set_project_team(&pid, Some(tid_str.as_str()))).await?;
    }
    let pid = project.id.clone();
    let uid3 = uid.clone();
    s.call(move |db| db.add_project_member(&pid, &uid3, "owner"))
        .await?;
    let pid2 = project.id.clone();
    let project = s.call(move |db| db.get_project(&pid2)).await?;
    Ok(Json(project))
}

/// `PATCH /api/projects/:id` — update (owner/admin).
async fn update_project(
    State(s): State<AppState>,
    auth::AuthUser(user_id): auth::AuthUser,
    Path(id): Path<String>,
    Json(input): Json<ProjectInput>,
) -> Result<Json<Project>, AppError> {
    require_project_role(&s, &user_id, &id, &["owner", "admin"]).await?;
    let project = s.call(move |db| db.update_project(&id, input)).await?;
    Ok(Json(project))
}

/// `DELETE /api/projects/:id` — delete (owner only).
async fn delete_project(
    State(s): State<AppState>,
    auth::AuthUser(user_id): auth::AuthUser,
    Path(id): Path<String>,
) -> Result<Json<serde_json::Value>, AppError> {
    require_project_role(&s, &user_id, &id, &["owner"]).await?;
    s.call(move |db| db.delete_project(&id)).await?;
    Ok(Json(json!({ "ok": true })))
}

#[derive(Debug, Deserialize)]
struct ActivityQuery {
    /// How many entries to return, most recent first.
    limit: Option<i64>,
}

/// `GET /api/projects/:id/activity` — the project's activity log (members).
async fn list_activity(
    State(s): State<AppState>,
    auth::AuthUser(user_id): auth::AuthUser,
    Path(id): Path<String>,
    Query(q): Query<ActivityQuery>,
) -> Result<Json<Vec<ActivityEntry>>, AppError> {
    require_member(&s, &user_id, &id).await?;
    let limit = q.limit.unwrap_or(50).clamp(1, 200);
    let entries = s.call(move |db| db.list_activity(&id, limit)).await?;
    Ok(Json(entries))
}

/// `POST /api/projects/:id/sections` — add a section (members).
async fn create_section(
    State(s): State<AppState>,
    auth::AuthUser(user_id): auth::AuthUser,
    Path(project_id): Path<String>,
    Json(input): Json<SectionInput>,
) -> Result<Json<Section>, AppError> {
    require_member(&s, &user_id, &project_id).await?;
    let section = s
        .call(move |db| db.create_section(&project_id, input))
        .await?;
    Ok(Json(section))
}

/// `DELETE /api/sections/:id` — remove a section (members).
async fn delete_section(
    State(s): State<AppState>,
    auth::AuthUser(user_id): auth::AuthUser,
    Path(id): Path<String>,
) -> Result<Json<serde_json::Value>, AppError> {
    // 分区挂在项目上：先定位分区所属项目再校验成员。
    let id1 = id.clone();
    let project_id = s.call(move |db| db.section_project(&id1)).await?;
    require_member(&s, &user_id, &project_id).await?;
    let id2 = id.clone();
    s.call(move |db| db.delete_section(&id2)).await?;
    Ok(Json(json!({ "ok": true })))
}

/// `POST /api/labels` — create a label (any logged-in user).
async fn create_label(
    State(s): State<AppState>,
    auth::AuthUser(_user_id): auth::AuthUser,
    Json(input): Json<LabelInput>,
) -> Result<Json<Label>, AppError> {
    let label = s.call(move |db| db.create_label(input)).await?;
    Ok(Json(label))
}

/// `DELETE /api/labels/:id` — remove a label (any logged-in user).
async fn delete_label(
    State(s): State<AppState>,
    auth::AuthUser(_user_id): auth::AuthUser,
    Path(id): Path<String>,
) -> Result<Json<serde_json::Value>, AppError> {
    s.call(move |db| db.delete_label(&id)).await?;
    Ok(Json(json!({ "ok": true })))
}

// ------------------------------------------------------------ comments

/// `GET /api/tasks/:id/comments` — comments on a task (project members).
async fn list_comments(
    State(s): State<AppState>,
    auth::AuthUser(user_id): auth::AuthUser,
    Path(id): Path<String>,
) -> Result<Json<Vec<Comment>>, AppError> {
    let user_id = user_id.clone();
    task_project(&s, &user_id, &id).await?;
    let comments = s.call(move |db| db.list_comments(&id)).await?;
    Ok(Json(comments))
}

/// `POST /api/tasks/:id/comments` — add a comment (project members).
async fn create_comment(
    State(s): State<AppState>,
    auth::AuthUser(user_id): auth::AuthUser,
    Path(id): Path<String>,
    Json(input): Json<CommentInput>,
) -> Result<Json<Comment>, AppError> {
    let user_id = user_id.clone();
    task_project(&s, &user_id, &id).await?;
    let id1 = id.clone();
    let uid1 = user_id.clone();
    let comment = s
        .call(move |db| db.create_comment(&id1, &uid1, &input.content))
        .await?;
    let id2 = id.clone();
    let task = s.call(move |db| db.get_task(&id2)).await?;
    publish_task_update(&s, &task, "comment_added");
    Ok(Json(comment))
}

/// `DELETE /api/comments/:id` — remove a comment (project members).
async fn delete_comment(
    State(s): State<AppState>,
    auth::AuthUser(user_id): auth::AuthUser,
    Path(id): Path<String>,
) -> Result<Json<serde_json::Value>, AppError> {
    // 评论挂在任务上：先定位任务及其项目再校验成员。
    let id1 = id.clone();
    let task = s.call(move |db| db.comment_task(&id1)).await?;
    require_member(&s, &user_id, &task.project_id).await?;
    let id2 = id.clone();
    s.call(move |db| db.delete_comment(&id2)).await?;
    Ok(Json(json!({ "ok": true })))
}

// ------------------------------------------------------------ project members

#[derive(Debug, Deserialize)]
struct MemberInput {
    user_id: String,
    role: Option<String>,
}

/// `POST /api/projects/:id/members` — invite a user (owner/admin).
async fn add_project_member(
    State(s): State<AppState>,
    auth::AuthUser(user_id): auth::AuthUser,
    Path(id): Path<String>,
    Json(input): Json<MemberInput>,
) -> Result<Json<serde_json::Value>, AppError> {
    require_project_role(&s, &user_id, &id, &["owner", "admin"]).await?;
    s.call(move |db| db.add_project_member(&id, &input.user_id, input.role.as_deref().unwrap_or("member")))
        .await?;
    Ok(Json(json!({ "ok": true })))
}

/// `DELETE /api/projects/:id/members/:user_id` — remove a user (owner/admin).
async fn remove_project_member(
    State(s): State<AppState>,
    auth::AuthUser(user_id): auth::AuthUser,
    Path((id, _user_id)): Path<(String, String)>,
) -> Result<Json<serde_json::Value>, AppError> {
    require_project_role(&s, &user_id, &id, &["owner", "admin"]).await?;
    s.call(move |db| db.remove_project_member(&id, &_user_id)).await?;
    Ok(Json(json!({ "ok": true })))
}

/// `GET /api/projects/:id/members` — everyone with access (members).
async fn list_project_members(
    State(s): State<AppState>,
    auth::AuthUser(user_id): auth::AuthUser,
    Path(id): Path<String>,
) -> Result<Json<Vec<User>>, AppError> {
    require_member(&s, &user_id, &id).await?;
    let members = s.call(move |db| db.list_project_members(&id)).await?;
    Ok(Json(members))
}

// ------------------------------------------------------------ teams

/// `POST /api/teams` { name } — create a team; the creator is its owner.
async fn create_team(
    State(s): State<AppState>,
    auth::AuthUser(user_id): auth::AuthUser,
    Json(input): Json<TeamInput>,
) -> Result<Json<Team>, AppError> {
    let name = input.name.trim().to_string();
    if name.is_empty() {
        return Err(AppError::BadRequest("团队名不能为空".into()));
    }
    let user_id = user_id.clone();
    let team = s.call(move |db| db.create_team(&name, &user_id)).await?;
    Ok(Json(team))
}

/// `GET /api/teams` — the teams I belong to.
async fn list_teams(
    State(s): State<AppState>,
    auth::AuthUser(user_id): auth::AuthUser,
) -> Result<Json<Vec<Team>>, AppError> {
    let user_id = user_id.clone();
    let teams = s.call(move |db| db.list_my_teams(&user_id)).await?;
    Ok(Json(teams))
}

/// `GET /api/teams/:id` — team, members and pending invitations.
async fn get_team(
    State(s): State<AppState>,
    Path(id): Path<String>,
    auth::AuthUser(user_id): auth::AuthUser,
) -> Result<Json<TeamDetail>, AppError> {
    let user_id = user_id.clone();
    let detail = s.call(move |db| db.get_team_detail(&id, &user_id)).await?;
    Ok(Json(detail))
}

/// `PATCH /api/teams/:id` { name } — rename (owner/admin).
async fn rename_team(
    State(s): State<AppState>,
    Path(id): Path<String>,
    auth::AuthUser(user_id): auth::AuthUser,
    Json(input): Json<TeamRenameInput>,
) -> Result<Json<Team>, AppError> {
    let name = input.name.trim().to_string();
    if name.is_empty() {
        return Err(AppError::BadRequest("团队名不能为空".into()));
    }
    let user_id = user_id.clone();
    let team = s.call(move |db| db.update_team(&id, &user_id, &name)).await?;
    Ok(Json(team))
}

/// `DELETE /api/teams/:id` — delete a team (owner only).
async fn delete_team(
    State(s): State<AppState>,
    Path(id): Path<String>,
    auth::AuthUser(user_id): auth::AuthUser,
) -> Result<Json<serde_json::Value>, AppError> {
    let user_id = user_id.clone();
    s.call(move |db| db.delete_team(&id, &user_id)).await?;
    Ok(Json(json!({ "ok": true })))
}

/// `POST /api/teams/:id/invitations` { email } — invite by email.
async fn create_invitation(
    State(s): State<AppState>,
    Path(id): Path<String>,
    auth::AuthUser(user_id): auth::AuthUser,
    Json(input): Json<InvitationInput>,
) -> Result<Json<TeamInvitation>, AppError> {
    let user_id = user_id.clone();
    let email = input.email.clone();
    let invitation = s
        .call(move |db| db.create_invitation(&id, &user_id, &email))
        .await?;
    Ok(Json(invitation))
}

/// `GET /api/teams/:id/invitations` — the team's pending invitations.
async fn list_team_invitations(
    State(s): State<AppState>,
    Path(id): Path<String>,
    auth::AuthUser(user_id): auth::AuthUser,
) -> Result<Json<Vec<TeamInvitation>>, AppError> {
    let user_id = user_id.clone();
    let invitations = s
        .call(move |db| db.list_team_invitations(&id, &user_id))
        .await?;
    Ok(Json(invitations))
}

/// `DELETE /api/teams/:id/invitations/:invitation_id` — cancel a pending
/// invitation (owner/admin).
async fn cancel_invitation(
    State(s): State<AppState>,
    Path((id, invitation_id)): Path<(String, String)>,
    auth::AuthUser(user_id): auth::AuthUser,
) -> Result<Json<serde_json::Value>, AppError> {
    let user_id = user_id.clone();
    s.call(move |db| db.cancel_invitation(&id, &user_id, &invitation_id))
        .await?;
    Ok(Json(json!({ "ok": true })))
}

/// `POST /api/invitations/:id/accept` — join the team.
async fn accept_invitation(
    State(s): State<AppState>,
    Path(id): Path<String>,
    auth::AuthUser(user_id): auth::AuthUser,
) -> Result<Json<serde_json::Value>, AppError> {
    let user_id = user_id.clone();
    let team = s.call(move |db| db.accept_invitation(&id, &user_id)).await?;
    Ok(Json(json!({ "ok": true, "team": team })))
}

/// `POST /api/invitations/:id/decline` — decline the invitation.
async fn decline_invitation(
    State(s): State<AppState>,
    Path(id): Path<String>,
    auth::AuthUser(user_id): auth::AuthUser,
) -> Result<Json<serde_json::Value>, AppError> {
    let user_id = user_id.clone();
    s.call(move |db| db.decline_invitation(&id, &user_id)).await?;
    Ok(Json(json!({ "ok": true })))
}

/// `GET /api/invitations` — pending invitations addressed to me.
async fn list_my_invitations(
    State(s): State<AppState>,
    auth::AuthUser(user_id): auth::AuthUser,
) -> Result<Json<Vec<TeamInvitation>>, AppError> {
    let user_id = user_id.clone();
    let invitations = s.call(move |db| db.list_my_invitations(&user_id)).await?;
    Ok(Json(invitations))
}

#[derive(Debug, Deserialize)]
struct SearchQuery {
    q: String,
}

/// `GET /api/users/search?q=` — find registered users to invite in-app
/// (scoped to the caller's teams/projects, never the whole user base).
async fn search_users(
    State(s): State<AppState>,
    Query(q): Query<SearchQuery>,
    auth::AuthUser(user_id): auth::AuthUser,
) -> Result<Json<Vec<User>>, AppError> {
    let user_id = user_id.clone();
    let users = s.call(move |db| db.search_users(&user_id, &q.q)).await?;
    Ok(Json(users))
}

// ------------------------------------------------------------ notifications

/// `GET /api/notifications` — my notifications, unread first.
async fn list_notifications(
    State(s): State<AppState>,
    auth::AuthUser(user_id): auth::AuthUser,
) -> Result<Json<Vec<Notification>>, AppError> {
    let user_id = user_id.clone();
    let notes = s.call(move |db| db.list_notifications(&user_id, 50)).await?;
    Ok(Json(notes))
}

/// `PATCH /api/notifications/:id/read` — mark one as read.
async fn mark_notification_read(
    State(s): State<AppState>,
    Path(id): Path<String>,
    auth::AuthUser(user_id): auth::AuthUser,
) -> Result<Json<serde_json::Value>, AppError> {
    let user_id = user_id.clone();
    s.call(move |db| db.mark_notification_read(&id, &user_id)).await?;
    Ok(Json(json!({ "ok": true })))
}

/// `POST /api/notifications/read-all` — mark all as read.
async fn mark_all_notifications_read(
    State(s): State<AppState>,
    auth::AuthUser(user_id): auth::AuthUser,
) -> Result<Json<serde_json::Value>, AppError> {
    let user_id = user_id.clone();
    s.call(move |db| db.mark_all_read(&user_id)).await?;
    Ok(Json(json!({ "ok": true })))
}

/// `DELETE /api/teams/:id/members/:user_id` — kick a member.
async fn remove_team_member(
    State(s): State<AppState>,
    Path((id, user_id)): Path<(String, String)>,
    auth::AuthUser(actor_id): auth::AuthUser,
) -> Result<Json<serde_json::Value>, AppError> {
    let actor_id = actor_id.clone();
    s.call(move |db| db.remove_team_member(&id, &actor_id, &user_id)).await?;
    Ok(Json(json!({ "ok": true })))
}

/// `PATCH /api/teams/:id/members/:user_id` { role } — change a role.
async fn update_team_member_role(
    State(s): State<AppState>,
    Path((id, user_id)): Path<(String, String)>,
    auth::AuthUser(actor_id): auth::AuthUser,
    Json(input): Json<MemberRoleInput>,
) -> Result<Json<serde_json::Value>, AppError> {
    let actor_id = actor_id.clone();
    s.call(move |db| db.update_team_member_role(&id, &actor_id, &user_id, &input.role)).await?;
    Ok(Json(json!({ "ok": true })))
}

// ------------------------------------------------------------ task assignees

#[derive(Debug, Deserialize)]
struct AssigneesInput {
    user_ids: Vec<String>,
}

/// `PATCH /api/tasks/:id/assignees` — replace the task's assignees.
async fn update_task_assignees(
    State(s): State<AppState>,
    auth::AuthUser(user_id): auth::AuthUser,
    Path(id): Path<String>,
    Json(input): Json<AssigneesInput>,
) -> Result<Json<Task>, AppError> {
    let user_id = user_id.clone();
    task_project(&s, &user_id, &id).await?;
    let id1 = id.clone();
    let uid1 = user_id.clone();
    s.call(move |db| db.set_task_assignees(&id1, input.user_ids, &uid1)).await?;
    let id2 = id.clone();
    let task = s.call(move |db| db.get_task(&id2)).await?;
    publish_task_update(&s, &task, "task_updated");
    Ok(Json(task))
}

// ------------------------------------------------------------ attachments

/// `GET /api/tasks/:id/attachments` — metadata for every attachment on a
/// task (project members).
async fn list_attachments(
    State(s): State<AppState>,
    auth::AuthUser(user_id): auth::AuthUser,
    Path(id): Path<String>,
) -> Result<Json<Vec<Attachment>>, AppError> {
    let user_id = user_id.clone();
    task_project(&s, &user_id, &id).await?;
    let attachments = s.call(move |db| db.list_attachments(&id)).await?;
    Ok(Json(attachments))
}

/// A conservative content-type whitelist for downloads: the stored value
/// is never echoed back verbatim, so a crafted upload cannot drive
/// content sniffing (the browser must honour `nosniff` + attachment).
fn safe_content_type(stored: &str) -> &'static str {
    let stored = stored.to_ascii_lowercase();
    let base = stored.split(';').next().unwrap_or("").trim();
    match base {
        "image/png" => "image/png",
        "image/jpeg" => "image/jpeg",
        "image/gif" => "image/gif",
        "image/webp" => "image/webp",
        // image/svg+xml 故意排除：SVG 可内嵌脚本，是存储型 XSS 向量。
        "application/pdf" => "application/pdf",
        "text/plain" => "text/plain",
        "text/csv" => "text/csv",
        "application/json" => "application/json",
        "application/zip" => "application/zip",
        "application/octet-stream" => "application/octet-stream",
        _ => "application/octet-stream",
    }
}

/// `POST /api/tasks/:id/attachments` — multipart upload of a single file
/// (project members; 10 MB cap).
async fn upload_attachment(
    State(s): State<AppState>,
    auth::AuthUser(user_id): auth::AuthUser,
    Path(id): Path<String>,
    mut multipart: Multipart,
) -> Result<Json<Attachment>, AppError> {
    // 校验调用者是该任务所属项目的成员（与其它 task handler 一致）。
    task_project(&s, &user_id, &id).await?;
    let mut filename = String::from("file");
    let mut content_type = String::from("application/octet-stream");
    let mut data: Vec<u8> = Vec::new();

    while let Some(field) = multipart
        .next_field()
        .await
        .map_err(|e| AppError::BadRequest(format!("解析上传失败: {e}")))?
    {
        if field.name().unwrap_or("file") == "file" {
            filename = field.file_name().unwrap_or("file").to_string();
            content_type = field
                .content_type()
                .unwrap_or("application/octet-stream")
                .to_string();
            data = field
                .bytes()
                .await
                .map_err(|e| AppError::BadRequest(format!("读取上传失败: {e}")))?
                .to_vec();
        }
    }

    if data.is_empty() {
        return Err(AppError::BadRequest("文件为空".into()));
    }
    // 大小上限：超限直接 413，不落库。
    if data.len() as i64 > crate::store::MAX_ATTACHMENT_BYTES {
        return Err(AppError::TooLarge(format!(
            "文件大小超过 {} MB 上限",
            crate::store::MAX_ATTACHMENT_BYTES / (1024 * 1024)
        )));
    }

    let user_id = user_id.clone();
    let att = s
        .call(move |db| {
            db.create_attachment(
                &id,
                &filename,
                &content_type,
                data.len() as i64,
                data,
                &user_id,
            )
        })
        .await?;
    Ok(Json(att))
}

/// `GET /api/attachments/:id` — download the file bytes (project members).
/// The response forces `Content-Disposition: attachment` +
/// `X-Content-Type-Options: nosniff`, and the served content-type comes
/// from a whitelist — never the value the uploader supplied.
async fn download_attachment(
    State(s): State<AppState>,
    auth::AuthUser(user_id): auth::AuthUser,
    Path(id): Path<String>,
) -> Result<Response, AppError> {
    let user_id = user_id.clone();
    let (att, data) = s.call(move |db| db.get_attachment(&id)).await?;
    // 校验调用者可读该附件所属任务的项目。
    let att_task = att.task_id.clone();
    let _ = s
        .call(move |db| db.task_project_for(&att_task, &user_id))
        .await?;
    let disposition = format!("attachment; filename=\"{}\"", att.filename);
    let response = Response::builder()
        .header(
            "content-type",
            safe_content_type(&att.content_type),
        )
        .header("content-disposition", disposition)
        .header("x-content-type-options", "nosniff")
        .header("content-length", data.len())
        .body(Body::from(data))
        .map_err(|e| AppError::BadRequest(format!("构建下载响应失败: {e}")))?;
    Ok(response)
}

/// `DELETE /api/attachments/:id` — remove an attachment (project members).
async fn delete_attachment(
    State(s): State<AppState>,
    auth::AuthUser(user_id): auth::AuthUser,
    Path(id): Path<String>,
) -> Result<Json<serde_json::Value>, AppError> {
    let user_id = user_id.clone();
    let id1 = id.clone();
    let task_id = s.call(move |db| db.attachment_task(&id1)).await?;
    require_member(&s, &user_id, &task_id).await?;
    let id2 = id.clone();
    s.call(move |db| db.delete_attachment(&id2)).await?;
    Ok(Json(json!({ "ok": true })))
}

// ------------------------------------------------------------ admin

/// `GET /api/admin/users` — every account with its activity counts.
async fn admin_users(
    State(s): State<AppState>,
    auth::AuthUser(user_id): auth::AuthUser,
) -> Result<Json<Vec<AdminUser>>, AppError> {
    require_admin(&s, &user_id).await?;
    let users = s.call(|db| db.admin_users()).await?;
    Ok(Json(users))
}

/// `GET /api/admin/overview` — dashboard counts.
async fn admin_overview(
    State(s): State<AppState>,
    auth::AuthUser(user_id): auth::AuthUser,
) -> Result<Json<AdminOverview>, AppError> {
    require_admin(&s, &user_id).await?;
    let overview = s.call(|db| db.admin_overview()).await?;
    Ok(Json(overview))
}

/// Admin routes require a logged-in admin account.
async fn require_admin(s: &AppState, user_id: &str) -> Result<(), AppError> {
    let user_id = user_id.to_string();
    if s.call(move |db| db.is_admin(&user_id)).await? {
        Ok(())
    } else {
        Err(AppError::Forbidden("需要管理员权限".into()))
    }
}

// ------------------------------------------------------------ statistics

#[derive(Debug, Deserialize)]
struct StatsQuery {
    from: String,
    to: String,
}

/// `GET /api/stats/productivity?from=YYYY-MM-DD&to=YYYY-MM-DD`
async fn productivity_stats(
    State(s): State<AppState>,
    auth::AuthUser(user_id): auth::AuthUser,
    Query(q): Query<StatsQuery>,
) -> Result<Json<ProductivityStats>, AppError> {
    let uid = user_id.clone();
    let from = q.from.clone();
    let to = q.to.clone();
    let stats = s
        .call(move |db| db.productivity_stats(&uid, &from, &to))
        .await?;
    Ok(Json(stats))
}
