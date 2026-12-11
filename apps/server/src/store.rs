//! SQLite persistence. One blocking `Connection` behind a mutex is plenty for a
//! single-user task app and keeps the schema in one readable place.

use std::sync::{Arc, Mutex};

use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension, Row};
use uuid::Uuid;

use crate::error::AppError;
use crate::model::*;

pub type Db = Arc<DbInner>;

pub struct DbInner {
    conn: Mutex<Connection>,
}

const SCHEMA: &str = r#"
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS teams (
    id         TEXT PRIMARY KEY,
    name       TEXT NOT NULL,
    owner_id   TEXT NOT NULL REFERENCES users(id),
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS team_members (
    team_id   TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    user_id   TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role      TEXT NOT NULL DEFAULT 'member',  -- owner / admin / member
    joined_at TEXT NOT NULL,
    PRIMARY KEY (team_id, user_id)
);

CREATE TABLE IF NOT EXISTS team_invitations (
    id            TEXT PRIMARY KEY,
    team_id       TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    inviter_id    TEXT NOT NULL REFERENCES users(id),
    invitee_email TEXT NOT NULL,
    status        TEXT NOT NULL DEFAULT 'pending',  -- pending/accepted/declined/cancelled
    created_at    TEXT NOT NULL,
    responded_at  TEXT
);

CREATE TABLE IF NOT EXISTS projects (
    id          TEXT PRIMARY KEY,
    name        TEXT NOT NULL,
    color       TEXT NOT NULL DEFAULT 'charcoal',
    position    REAL NOT NULL DEFAULT 0,
    is_inbox    INTEGER NOT NULL DEFAULT 0,
    team_id     TEXT REFERENCES teams(id) ON DELETE SET NULL,
    created_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sections (
    id          TEXT PRIMARY KEY,
    project_id  TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    name        TEXT NOT NULL,
    position    REAL NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS tasks (
    id           TEXT PRIMARY KEY,
    project_id   TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    section_id   TEXT REFERENCES sections(id) ON DELETE SET NULL,
    parent_id    TEXT REFERENCES tasks(id) ON DELETE CASCADE,
    content      TEXT NOT NULL,
    description  TEXT NOT NULL DEFAULT '',
    priority     INTEGER NOT NULL DEFAULT 4,
    due_date     TEXT,
    due_time     TEXT,
    recurrence   TEXT,
    completed    INTEGER NOT NULL DEFAULT 0,
    completed_at TEXT,
    position     REAL NOT NULL DEFAULT 0,
    created_at   TEXT NOT NULL,
    updated_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tasks_project ON tasks(project_id);
CREATE INDEX IF NOT EXISTS idx_tasks_parent  ON tasks(parent_id);
CREATE INDEX IF NOT EXISTS idx_tasks_due     ON tasks(due_date);

CREATE TABLE IF NOT EXISTS labels (
    id    TEXT PRIMARY KEY,
    name  TEXT NOT NULL UNIQUE,
    color TEXT NOT NULL DEFAULT 'grey'
);

CREATE TABLE IF NOT EXISTS task_labels (
    task_id  TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    label_id TEXT NOT NULL REFERENCES labels(id) ON DELETE CASCADE,
    PRIMARY KEY (task_id, label_id)
);

CREATE TABLE IF NOT EXISTS users (
    id            TEXT PRIMARY KEY,
    email         TEXT UNIQUE,
    password_hash TEXT NOT NULL DEFAULT '',
    name          TEXT NOT NULL,
    created_at    TEXT NOT NULL DEFAULT '',
    is_admin      INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS comments (
    id         TEXT PRIMARY KEY,
    task_id    TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    content    TEXT NOT NULL,
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_comments_task ON comments(task_id);

CREATE TABLE IF NOT EXISTS activity_log (
    id           TEXT PRIMARY KEY,
    project_id   TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    user_name    TEXT NOT NULL,
    action       TEXT NOT NULL,  -- task_created / task_completed / task_updated / task_deleted / comment_added / ...
    task_id      TEXT,          -- nullable
    task_content TEXT,          -- snapshot of the task content for display
    detail       TEXT,          -- JSON string with extra info
    created_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_activity_project ON activity_log(project_id, created_at);

CREATE TABLE IF NOT EXISTS project_members (
    project_id  TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role        TEXT NOT NULL DEFAULT 'member',
    joined_at   TEXT NOT NULL,
    PRIMARY KEY (project_id, user_id)
);

CREATE TABLE IF NOT EXISTS task_assignees (
    task_id     TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    assigned_at TEXT NOT NULL,
    PRIMARY KEY (task_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_task_assignees_task ON task_assignees(task_id);

CREATE TABLE IF NOT EXISTS attachments (
    id          TEXT PRIMARY KEY,
    task_id     TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    filename    TEXT NOT NULL,
    content_type TEXT NOT NULL,
    size        INTEGER NOT NULL,
    data        BLOB NOT NULL,
    uploaded_by TEXT NOT NULL REFERENCES users(id),
    created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_attachments_task ON attachments(task_id);

CREATE TABLE IF NOT EXISTS notifications (
    id         TEXT PRIMARY KEY,
    user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    type       TEXT NOT NULL,  -- invitation / assignment / mention
    title      TEXT NOT NULL,
    body       TEXT NOT NULL DEFAULT '',
    read       INTEGER NOT NULL DEFAULT 0,
    data       TEXT,           -- JSON: { team_id, task_id, inviter_id, ... }
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, read, created_at);
"#;

fn now() -> String {
    Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true)
}

fn new_id() -> String {
    Uuid::new_v4().simple().to_string()[..12].to_string()
}

/// Upload cap for task attachments (10 MB); larger uploads get a 413.
pub const MAX_ATTACHMENT_BYTES: i64 = 10 * 1024 * 1024;

/// Validate a `YYYY-MM-DD` due date before it is stored (400 when malformed).
fn check_due_date(value: &str) -> Result<(), AppError> {
    if crate::dates::parse(value).is_none() {
        return Err(AppError::BadRequest("到期日期格式必须为 YYYY-MM-DD".into()));
    }
    Ok(())
}

/// Validate an `HH:MM` due time before it is stored (400 when malformed).
fn check_due_time(value: &str) -> Result<(), AppError> {
    if chrono::NaiveTime::parse_from_str(value, "%H:%M").is_err() {
        return Err(AppError::BadRequest("到期时间格式必须为 HH:MM".into()));
    }
    Ok(())
}

/// The user new comments are attributed to (no login yet).
pub const CURRENT_USER_ID: &str = "me";

/// Add columns introduced after the first release to already-created tables.
/// Tables introduced whole (e.g. `activity_log`) need no migration: the
/// idempotent `CREATE TABLE IF NOT EXISTS` in SCHEMA runs on every open.
fn migrate(conn: &Connection) -> Result<(), AppError> {
    let has_recurrence: i64 = conn.query_row(
        "SELECT COUNT(*) FROM pragma_table_info('tasks') WHERE name = 'recurrence'",
        [],
        |r| r.get(0),
    )?;
    if has_recurrence == 0 {
        conn.execute("ALTER TABLE tasks ADD COLUMN recurrence TEXT", [])?;
    }

    // The users table grew from team members (id, name) to full accounts
    // (email + password hash). Rebuild it in place, keeping seeded members.
    let has_email: i64 = conn.query_row(
        "SELECT COUNT(*) FROM pragma_table_info('users') WHERE name = 'email'",
        [],
        |r| r.get(0),
    )?;
    if has_email == 0 {
        conn.execute_batch(
            "PRAGMA foreign_keys = OFF;
             CREATE TABLE users_new (
                 id            TEXT PRIMARY KEY,
                 email         TEXT UNIQUE,
                 password_hash TEXT NOT NULL DEFAULT '',
                 name          TEXT NOT NULL,
                 created_at    TEXT NOT NULL DEFAULT '',
                 is_admin      INTEGER NOT NULL DEFAULT 0
             );
             INSERT INTO users_new (id, name) SELECT id, name FROM users;
             DROP TABLE users;
             ALTER TABLE users_new RENAME TO users;
             PRAGMA foreign_keys = ON;",
        )?;
    }

    // Projects can now belong to a team (nullable; NULL = personal project).
    let has_team_id: i64 = conn.query_row(
        "SELECT COUNT(*) FROM pragma_table_info('projects') WHERE name = 'team_id'",
        [],
        |r| r.get(0),
    )?;
    if has_team_id == 0 {
        conn.execute(
            "ALTER TABLE projects ADD COLUMN team_id TEXT REFERENCES teams(id) ON DELETE SET NULL",
            [],
        )?;
    }

    // Admin role for the admin panel: added after the first release.
    let has_is_admin: i64 = conn.query_row(
        "SELECT COUNT(*) FROM pragma_table_info('users') WHERE name = 'is_admin'",
        [],
        |r| r.get(0),
    )?;
    if has_is_admin == 0 {
        conn.execute(
            "ALTER TABLE users ADD COLUMN is_admin INTEGER NOT NULL DEFAULT 0",
            [],
        )?;
    }
    // 管理员只由 TODOIST_ADMIN_EMAIL 指定（部署时种子）；不再自动把
    // 首个注册账号提权，Seeded demo members（email NULL）永远不是 admin。
    if let Ok(admin_email) = std::env::var("TODOIST_ADMIN_EMAIL") {
        let email = admin_email.trim().to_lowercase();
        conn.execute(
            "UPDATE users SET is_admin = 1 WHERE lower(email) = ?1 AND email IS NOT NULL",
            params![email],
        )?;
    }
    Ok(())
}

impl DbInner {
    pub fn open(path: &str) -> Result<Db, AppError> {
        let conn = Connection::open(path)?;
        conn.execute_batch(SCHEMA)?;
        migrate(&conn)?;
        let db = DbInner {
            conn: Mutex::new(conn),
        };
        db.seed_if_empty()?;
        Ok(Arc::new(db))
    }

    pub fn in_memory() -> Result<Db, AppError> {
        let conn = Connection::open_in_memory()?;
        conn.execute_batch(SCHEMA)?;
        migrate(&conn)?;
        let db = DbInner {
            conn: Mutex::new(conn),
        };
        db.seed_if_empty()?;
        Ok(Arc::new(db))
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Connection> {
        self.conn.lock().expect("db mutex poisoned")
    }

    /// First run: the Inbox, a sample project and a couple of labels so the
    /// client has something to show. Demo accounts are seeded only when the
    /// users table is still empty — an empty database is a fresh install, and
    /// a later start must not resurrect demo members a user removed.
    fn seed_if_empty(&self) -> Result<(), AppError> {
        let conn = self.lock();
        // Seed demo users first: project_members references users(id) and
        // foreign keys are ON, so the users must exist before memberships.
        let user_count: i64 = conn.query_row("SELECT COUNT(*) FROM users", [], |r| r.get(0))?;
        if user_count == 0 {
            for (id, name) in [
                ("me", "我"),
                ("xiaoming", "小明"),
                ("xiaohong", "小红"),
            ] {
                conn.execute(
                    "INSERT OR IGNORE INTO users (id, name) VALUES (?1, ?2)",
                    params![id, name],
                )?;
            }
        }
        let count: i64 = conn.query_row("SELECT COUNT(*) FROM projects", [], |r| r.get(0))?;
        if count == 0 {
            let now = now();
            conn.execute(
                "INSERT INTO projects (id, name, color, position, is_inbox, created_at) VALUES (?1, '收件箱', 'grey', 0, 1, ?2)",
                params![new_id(), now],
            )?;
            for (id, name, color, pos) in [
                ("work", "工作", "blue", 1.0),
                ("life", "生活", "green", 2.0),
            ] {
                conn.execute(
                    "INSERT INTO projects (id, name, color, position, is_inbox, created_at) VALUES (?1, ?2, ?3, ?4, 0, ?5)",
                    params![id, name, color, pos, now],
                )?;
            }
            for (id, name, color) in [
                ("lbl-deep", "深度工作", "red"),
                ("lbl-next", "下一步", "yellow"),
            ] {
                conn.execute(
                    "INSERT INTO labels (id, name, color) VALUES (?1, ?2, ?3)",
                    params![id, name, color],
                )?;
            }
            // The demo account owns the seeded projects so the single-user
            // demo keeps working with member-scoped authorization.
            let inbox: String = conn
                .query_row(
                    "SELECT id FROM projects WHERE is_inbox = 1 ORDER BY position LIMIT 1",
                    [],
                    |r| r.get(0),
                )
                .optional()?
                .unwrap_or_default();
            for project_id in [inbox.as_str(), "work", "life"] {
                conn.execute(
                    "INSERT OR IGNORE INTO project_members (project_id, user_id, role, joined_at) \
                     VALUES (?1, 'me', 'owner', ?2)",
                    params![project_id, now],
                )?;
            }
        }
        Ok(())
    }

    // ------------------------------------------------------------ users

    /// Register a new account. The email must be unique; the password is
    /// stored as a bcrypt hash, never as plaintext. The bcrypt hash is
    /// computed before the lock is taken — hashing under the global lock
    /// would block every other request for the whole hash duration.
    pub fn create_user(&self, email: &str, password: &str, name: &str) -> Result<User, AppError> {
        let hash = crate::auth::hash_password(password)?;
        let conn = self.lock();
        let id = new_id();
        conn.execute(
            "INSERT INTO users (id, email, password_hash, name, created_at) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![id, email, hash, name, now()],
        )
        .map_err(|e| match e {
            rusqlite::Error::SqliteFailure(err, _) if err.code == rusqlite::ErrorCode::ConstraintViolation => {
                AppError::BadRequest("邮箱已被注册".into())
            }
            other => other.into(),
        })?;
        // 管理员仅由 TODOIST_ADMIN_EMAIL 指定；不再自动提权首个账号。
        let is_admin = match std::env::var("TODOIST_ADMIN_EMAIL") {
            Ok(admin_email) => admin_email.trim().to_lowercase() == email.trim().to_lowercase(),
            Err(_) => false,
        };
        if is_admin {
            conn.execute("UPDATE users SET is_admin = 1 WHERE id = ?1", params![id])?;
        }
        Ok(User {
            id,
            email: email.to_string(),
            name: name.to_string(),
            created_at: now(),
        })
    }

    /// Look up an account by email (includes the password hash).
    pub fn get_user_by_email(&self, email: &str) -> Result<Option<UserRecord>, AppError> {
        let conn = self.lock();
        read_user(&conn, "WHERE email = ?1", email)
    }

    /// Look up an account by id (includes the password hash).
    pub fn get_user_by_id(&self, id: &str) -> Result<Option<UserRecord>, AppError> {
        let conn = self.lock();
        read_user(&conn, "WHERE id = ?1", id)
    }

    // ------------------------------------------------------------ admin

    /// Whether the caller holds the admin role. A token for a user that no
    /// longer exists is reported as unauthorized (401) instead of failing
    /// the query with a 500.
    pub fn is_admin(&self, user_id: &str) -> Result<bool, AppError> {
        let conn = self.lock();
        let is_admin: Option<i64> = conn
            .query_row("SELECT is_admin FROM users WHERE id = ?1", [user_id], |r| r.get(0))
            .optional()?;
        match is_admin {
            Some(v) => Ok(v != 0),
            None => Err(AppError::Unauthorized("用户不存在".into())),
        }
    }

    /// Every account with its activity counts (the admin user table).
    pub fn admin_users(&self) -> Result<Vec<AdminUser>, AppError> {
        let conn = self.lock();
        let mut stmt = conn.prepare(
            "SELECT u.id, COALESCE(u.email, ''), u.name, COALESCE(u.created_at, ''),
                    (SELECT COUNT(*) FROM project_members pm WHERE pm.user_id = u.id),
                    (SELECT COUNT(*) FROM task_assignees ta WHERE ta.user_id = u.id),
                    (SELECT COUNT(*) FROM task_assignees ta
                      JOIN tasks t ON t.id = ta.task_id
                      WHERE ta.user_id = u.id AND t.completed = 1),
                    (SELECT COUNT(*) FROM comments c WHERE c.user_id = u.id)
             FROM users u ORDER BY u.created_at, u.name",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok(AdminUser {
                id: r.get(0)?,
                email: r.get(1)?,
                name: r.get(2)?,
                created_at: r.get(3)?,
                project_count: r.get(4)?,
                assigned_count: r.get(5)?,
                assigned_completed: r.get(6)?,
                comment_count: r.get(7)?,
            })
        })?;
        Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
    }

    /// Dashboard counts for the admin panel.
    pub fn admin_overview(&self) -> Result<AdminOverview, AppError> {
        let conn = self.lock();
        let one = |sql: &str| -> Result<i64, AppError> {
            Ok(conn.query_row(sql, [], |r| r.get(0))?)
        };
        Ok(AdminOverview {
            users: one("SELECT COUNT(*) FROM users WHERE email IS NOT NULL")?,
            projects: one("SELECT COUNT(*) FROM projects")?,
            tasks: one("SELECT COUNT(*) FROM tasks")?,
            completed_tasks: one("SELECT COUNT(*) FROM tasks WHERE completed = 1")?,
            labels: one("SELECT COUNT(*) FROM labels")?,
            comments: one("SELECT COUNT(*) FROM comments")?,
            memberships: one("SELECT COUNT(*) FROM project_members")?,
        })
    }

    // ------------------------------------------------------------ snapshot

    /// Everything the client needs in one response, scoped to the caller:
    /// only the projects (and their tasks) the user is a member of are
    /// returned — an anonymous or foreign caller must not read the whole
    /// database.
    pub fn snapshot(&self, user_id: &str) -> Result<Snapshot, AppError> {
        let conn = self.lock();
        let memberships = read_project_memberships(&conn)?;
        let visible: std::collections::HashSet<String> = memberships
            .iter()
            .filter(|m| m.user_id == user_id)
            .map(|m| m.project_id.clone())
            .collect();
        // 仅返回调用者可见项目相关的用户与成员关系（避免泄露全量目录）。
        let visible_users: std::collections::HashSet<String> = memberships
            .iter()
            .filter(|m| visible.contains(&m.project_id))
            .map(|m| m.user_id.clone())
            .collect();
        let visible_members: Vec<ProjectMember> = memberships
            .into_iter()
            .filter(|m| visible.contains(&m.project_id))
            .collect();
        let all_users = read_users(&conn)?;
        let users: Vec<Member> = all_users
            .into_iter()
            .filter(|u| visible_users.contains(&u.id))
            .collect();
        Ok(Snapshot {
            projects: read_projects(&conn)?
                .into_iter()
                .filter(|p| visible.contains(&p.id))
                .collect(),
            sections: read_sections(&conn)?
                .into_iter()
                .filter(|s| visible.contains(&s.project_id))
                .collect(),
            tasks: read_tasks(&conn, "WHERE 1=1")?
                .into_iter()
                .filter(|t| visible.contains(&t.project_id))
                .collect(),
            labels: read_labels(&conn)?,
            users,
            project_members: visible_members,
            teams: Vec::new(),
            invitations: Vec::new(),
        })
    }

    // ------------------------------------------------------------ projects

    pub fn create_project(&self, input: ProjectInput) -> Result<Project, AppError> {
        let conn = self.lock();
        let id = new_id();
        let pos: f64 = input.position.unwrap_or_else(|| {
            conn.query_row(
                "SELECT COALESCE(MAX(position), 0) + 1 FROM projects",
                [],
                |r| r.get(0),
            )
            .unwrap_or(1.0)
        });
        let name = input.name.unwrap_or_else(|| "新项目".into());
        conn.execute(
            "INSERT INTO projects (id, name, color, position, is_inbox, created_at) VALUES (?1, ?2, ?3, ?4, 0, ?5)",
            params![id, name, input.color.unwrap_or_else(|| "charcoal".into()), pos, now()],
        )?;
        read_project(&conn, &id)
    }

    pub fn update_project(&self, id: &str, input: ProjectInput) -> Result<Project, AppError> {
        let conn = self.lock();
        if let Some(name) = input.name {
            conn.execute("UPDATE projects SET name = ?1 WHERE id = ?2", params![name, id])?;
        }
        if let Some(color) = input.color {
            conn.execute(
                "UPDATE projects SET color = ?1 WHERE id = ?2",
                params![color, id],
            )?;
        }
        if let Some(pos) = input.position {
            conn.execute(
                "UPDATE projects SET position = ?1 WHERE id = ?2",
                params![pos, id],
            )?;
        }
        read_project(&conn, id)
    }

    pub fn delete_project(&self, id: &str) -> Result<(), AppError> {
        let conn = self.lock();
        let is_inbox: Option<i64> = conn
            .query_row("SELECT is_inbox FROM projects WHERE id = ?1", [id], |r| r.get(0))
            .optional()?;
        match is_inbox {
            None => Err(AppError::NotFound("project")),
            Some(1) => Err(AppError::BadRequest("收件箱不能删除".into())),
            Some(_) => {
                conn.execute("DELETE FROM projects WHERE id = ?1", [id])?;
                Ok(())
            }
        }
    }

    /// One project by id (NotFound when absent).
    pub fn get_project(&self, id: &str) -> Result<Project, AppError> {
        let conn = self.lock();
        read_project(&conn, id)
    }

    /// Move a project into a team (or out of one with NULL).
    pub fn set_project_team(
        &self,
        project_id: &str,
        team_id: Option<&str>,
    ) -> Result<(), AppError> {
        let conn = self.lock();
        conn.execute(
            "UPDATE projects SET team_id = ?1 WHERE id = ?2",
            params![team_id, project_id],
        )?;
        Ok(())
    }

    // ------------------------------------------------------------ sections

    /// The Inbox project id (tasks without an explicit project land here).
    pub fn first_inbox_id(&self) -> Result<String, AppError> {
        let conn = self.lock();
        inbox_id(&conn)
    }

    /// The project a section belongs to (NotFound when absent).
    pub fn section_project(&self, section_id: &str) -> Result<String, AppError> {
        let conn = self.lock();
        let project_id: Option<String> = conn
            .query_row(
                "SELECT project_id FROM sections WHERE id = ?1",
                [section_id],
                |r| r.get(0),
            )
            .optional()?;
        project_id.ok_or(AppError::NotFound("section"))
    }

    pub fn create_section(&self, project_id: &str, input: SectionInput) -> Result<Section, AppError> {
        let conn = self.lock();
        let id = new_id();
        let name = input.name.unwrap_or_else(|| "新分区".into());
        let pos: f64 = input.position.unwrap_or_else(|| {
            conn.query_row(
                "SELECT COALESCE(MAX(position), 0) + 1 FROM sections WHERE project_id = ?1",
                [project_id],
                |r| r.get(0),
            )
            .unwrap_or(1.0)
        });
        conn.execute(
            "INSERT INTO sections (id, project_id, name, position) VALUES (?1, ?2, ?3, ?4)",
            params![id, project_id, name, pos],
        )?;
        Ok(Section {
            id,
            project_id: project_id.to_string(),
            name,
            position: pos,
        })
    }

    pub fn delete_section(&self, id: &str) -> Result<(), AppError> {
        let conn = self.lock();
        let n = conn.execute("DELETE FROM sections WHERE id = ?1", [id])?;
        if n == 0 {
            return Err(AppError::NotFound("section"));
        }
        Ok(())
    }

    // ------------------------------------------------------------ labels

    pub fn create_label(&self, input: LabelInput) -> Result<Label, AppError> {
        let conn = self.lock();
        let id = new_id();
        let name = input
            .name
            .filter(|n| !n.trim().is_empty())
            .ok_or_else(|| AppError::BadRequest("标签名不能为空".into()))?;
        let color = input.color.unwrap_or_else(|| "grey".into());
        conn.execute(
            "INSERT INTO labels (id, name, color) VALUES (?1, ?2, ?3)",
            params![id, name, color],
        )
        .map_err(|e| match e {
            rusqlite::Error::SqliteFailure(err, _) if err.code == rusqlite::ErrorCode::ConstraintViolation => {
                AppError::BadRequest("标签已存在".into())
            }
            other => other.into(),
        })?;
        Ok(Label { id, name, color })
    }

    pub fn delete_label(&self, id: &str) -> Result<(), AppError> {
        let conn = self.lock();
        let n = conn.execute("DELETE FROM labels WHERE id = ?1", [id])?;
        if n == 0 {
            return Err(AppError::NotFound("label"));
        }
        Ok(())
    }

    /// `POST /api/tasks/:id/labels/:label` — attach by label id or name.
    pub fn attach_label(&self, task_id: &str, label: &str) -> Result<(), AppError> {
        let conn = self.lock();
        let label_id: Option<String> = conn
            .query_row(
                "SELECT id FROM labels WHERE id = ?1 OR name = ?1",
                [label],
                |r| r.get(0),
            )
            .optional()?;
        let label_id = match label_id {
            Some(id) => id,
            None => {
                let id = new_id();
                conn.execute(
                    "INSERT INTO labels (id, name, color) VALUES (?1, ?2, 'grey')",
                    params![id, label],
                )?;
                id
            }
        };
        conn.execute(
            "INSERT OR IGNORE INTO task_labels (task_id, label_id) VALUES (?1, ?2)",
            params![task_id, label_id],
        )?;
        self.touch(&conn, task_id)?;
        Ok(())
    }

    pub fn detach_label(&self, task_id: &str, label: &str) -> Result<(), AppError> {
        let conn = self.lock();
        conn.execute(
            "DELETE FROM task_labels WHERE task_id = ?1 AND label_id IN (SELECT id FROM labels WHERE id = ?2 OR name = ?2)",
            params![task_id, label],
        )?;
        self.touch(&conn, task_id)?;
        Ok(())
    }

    // ------------------------------------------------------------ comments

    pub fn create_comment(
        &self,
        task_id: &str,
        user_id: &str,
        content: &str,
    ) -> Result<Comment, AppError> {
        let conn = self.lock();
        // The task's project and content feed the activity log entry.
        let task: Option<(String, String)> = conn
            .query_row(
                "SELECT project_id, content FROM tasks WHERE id = ?1",
                [task_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?;
        let Some((project_id, task_content)) = task else {
            return Err(AppError::NotFound("task"));
        };
        let content = content.trim();
        if content.is_empty() {
            return Err(AppError::BadRequest("评论内容不能为空".into()));
        }
        let id = new_id();
        conn.execute(
            "INSERT INTO comments (id, task_id, user_id, content, created_at) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![id, task_id, user_id, content, now()],
        )?;
        let detail = serde_json::json!({ "content": content }).to_string();
        log_activity_conn(
            &conn,
            &project_id,
            user_id,
            &user_name_of_conn(&conn, user_id),
            "comment_added",
            Some(task_id),
            Some(&task_content),
            Some(&detail),
        );
        read_comment(&conn, &id)
    }

    /// The task a comment belongs to (NotFound when the comment is absent).
    pub fn comment_task(&self, comment_id: &str) -> Result<Task, AppError> {
        let conn = self.lock();
        let task_id: Option<String> = conn
            .query_row(
                "SELECT task_id FROM comments WHERE id = ?1",
                [comment_id],
                |r| r.get(0),
            )
            .optional()?;
        let task_id = task_id.ok_or(AppError::NotFound("comment"))?;
        conn.query_row(
            &format!("SELECT {} FROM tasks t WHERE t.id = ?1", TASK_COLUMNS),
            [task_id],
            |row| row_to_task(&conn, row),
        )
        .optional()?
        .ok_or(AppError::NotFound("task"))
    }

    pub fn list_comments(&self, task_id: &str) -> Result<Vec<Comment>, AppError> {
        let conn = self.lock();
        let mut stmt = conn.prepare(
            "SELECT c.id, c.task_id, c.user_id, u.name, c.content, c.created_at \
             FROM comments c JOIN users u ON u.id = c.user_id \
             WHERE c.task_id = ?1 ORDER BY c.created_at",
        )?;
        let rows = stmt.query_map([task_id], |row| {
            Ok(Comment {
                id: row.get(0)?,
                task_id: row.get(1)?,
                user_id: row.get(2)?,
                user_name: row.get(3)?,
                content: row.get(4)?,
                created_at: row.get(5)?,
            })
        })?;
        let mut out = Vec::new();
        for r in rows {
            out.push(r?);
        }
        Ok(out)
    }

    pub fn delete_comment(&self, comment_id: &str) -> Result<(), AppError> {
        let conn = self.lock();
        let n = conn.execute("DELETE FROM comments WHERE id = ?1", [comment_id])?;
        if n == 0 {
            return Err(AppError::NotFound("comment"));
        }
        Ok(())
    }

    // ------------------------------------------------------------ tasks

    /// List tasks, scoped to the projects the caller is a member of (an
    /// empty membership set yields an empty list — never the whole DB).
    pub fn query_tasks(&self, q: &TaskQuery, user_id: &str) -> Result<Vec<Task>, AppError> {
        let conn = self.lock();
        let today = crate::dates::today_string();

        let member_projects: Vec<String> = {
            let mut stmt = conn.prepare(
                "SELECT project_id FROM project_members WHERE user_id = ?1",
                )?;
            let rows = stmt.query_map([user_id], |r| r.get::<_, String>(0))?;
            let mut out = Vec::new();
            for r in rows {
                out.push(r?);
            }
            out
        };
        if member_projects.is_empty() {
            return Ok(Vec::new());
        }
        let placeholders: Vec<String> =
            member_projects.iter().map(|_| "?".to_string()).collect();
        let member_filter = format!(
            " AND t.project_id IN ({})",
            placeholders.join(",")
        );

        let mut where_sql = String::from("WHERE 1=1");
        where_sql.push_str(&member_filter);
        let mut args: Vec<String> = member_projects;

        if !q.completed.unwrap_or(false) {
            where_sql.push_str(" AND t.completed = 0");
        }
        match q.view.as_deref().unwrap_or("all") {
            "today" => {
                where_sql.push_str(" AND t.due_date IS NOT NULL AND t.due_date <= ?");
                args.push(today.clone());
            }
            "upcoming" => {
                where_sql.push_str(" AND t.due_date IS NOT NULL AND t.due_date > ?");
                args.push(today.clone());
            }
            "no_date" => where_sql.push_str(" AND t.due_date IS NULL"),
            _ => {}
        }
        if let Some(pid) = &q.project_id {
            where_sql.push_str(" AND t.project_id = ?");
            args.push(pid.clone());
        }
        if let Some(label) = &q.label {
            where_sql.push_str(
                " AND EXISTS (SELECT 1 FROM task_labels tl JOIN labels l ON l.id = tl.label_id \
                 WHERE tl.task_id = t.id AND (l.id = ? OR l.name = ?))",
            );
            args.push(label.clone());
            args.push(label.clone());
        }
        if let Some(text) = &q.q {
            if !text.trim().is_empty() {
                where_sql.push_str(" AND (t.content LIKE ? OR t.description LIKE ?)");
                let pat = format!("%{}%", text.trim());
                args.push(pat.clone());
                args.push(pat);
            }
        }

        let sql = format!(
            "SELECT {} FROM tasks t {} ORDER BY t.completed, t.position, t.created_at",
            TASK_COLUMNS, where_sql
        );
        let mut stmt = conn.prepare(&sql)?;
        let arg_refs: Vec<&dyn rusqlite::ToSql> =
            args.iter().map(|s| s as &dyn rusqlite::ToSql).collect();
        let rows = stmt.query_map(arg_refs.as_slice(), |row| row_to_task(&conn, row))?;
        let mut out = Vec::new();
        for r in rows {
            out.push(r?);
        }
        Ok(out)
    }

    pub fn get_task(&self, id: &str) -> Result<Task, AppError> {
        let conn = self.lock();
        conn.query_row(
            &format!("SELECT {} FROM tasks t WHERE t.id = ?1", TASK_COLUMNS),
            [id],
            |row| row_to_task(&conn, row),
        )
        .optional()?
        .ok_or(AppError::NotFound("task"))
    }

    pub fn create_task(&self, input: TaskInput, actor_id: &str) -> Result<Task, AppError> {
        let conn = self.lock();
        let id = new_id();
        let content = input
            .content
            .as_deref()
            .map(str::trim)
            .filter(|c| !c.is_empty())
            .ok_or_else(|| AppError::BadRequest("任务内容不能为空".into()))?
            .to_string();

        let project_id = match input.project_id {
            Some(p) => p,
            None => inbox_id(&conn)?,
        };
        let pos = input.position.unwrap_or_else(|| max_position(&conn, &project_id));
        let priority = input.priority.unwrap_or(4).clamp(1, 4);
        // 入库前校验日期/时间格式，坏数据返回 400 而不是写进库。
        if let Some(Some(due)) = input.due_date.as_ref() {
            check_due_date(due)?;
        }
        if let Some(Some(t)) = input.due_time.as_ref() {
            check_due_time(t)?;
        }
        let due_date = input.due_date.flatten();
        let due_time = input.due_time.flatten();
        let desc = input.description.clone().unwrap_or_default();
        let now_ts = now();

        conn.execute(
            "INSERT INTO tasks (id, project_id, section_id, parent_id, content, description, priority, \
             due_date, due_time, recurrence, completed, completed_at, position, created_at, updated_at) \
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?14)",
            params![
                id,
                project_id,
                input.section_id.flatten(),
                input.parent_id.flatten(),
                content,
                desc,
                priority,
                due_date,
                due_time,
                input.recurrence.flatten(),
                input.completed.unwrap_or(false) as i64,
                if input.completed.unwrap_or(false) { Some(now_ts.clone()) } else { None },
                pos,
                now_ts,
            ],
        )?;

        if let Some(labels) = input.labels {
            for label in labels {
                let label_id: Option<String> = conn
                    .query_row(
                        "SELECT id FROM labels WHERE id = ?1 OR name = ?1",
                        [&label],
                        |r| r.get(0),
                    )
                    .optional()?;
                let label_id = match label_id {
                    Some(l) => l,
                    None => {
                        let l = new_id();
                        conn.execute(
                            "INSERT INTO labels (id, name, color) VALUES (?1, ?2, 'grey')",
                            params![l, label],
                        )?;
                        l
                    }
                };
                conn.execute(
                    "INSERT OR IGNORE INTO task_labels (task_id, label_id) VALUES (?1, ?2)",
                    params![id, label_id],
                )?;
            }
        }

        log_activity_conn(
            &conn,
            &project_id,
            actor_id,
            &user_name_of_conn(&conn, actor_id),
            "task_created",
            Some(&id),
            Some(&content),
            None,
        );

        if let Some(assignee_ids) = input.assignee_ids {
            set_task_assignees_on(&conn, &id, &assignee_ids, actor_id)?;
        }

        // Parse @mentions in content + description and notify mentioned users.
        parse_mentions_and_notify(&conn, &id, &content, &desc, actor_id);

        drop(conn);
        self.get_task(&id)
    }

    pub fn update_task(&self, id: &str, input: TaskInput, actor_id: &str) -> Result<Task, AppError> {
        {
            let conn = self.lock();
            // Snapshot the tracked fields before the patch so the activity
            // log can diff what actually changed.
            let old: Option<(String, i64, Option<String>, bool)> = conn
                .query_row(
                    "SELECT content, priority, due_date, completed FROM tasks WHERE id = ?1",
                    [id],
                    |r| {
                        Ok((
                            r.get(0)?,
                            r.get(1)?,
                            r.get(2)?,
                            r.get::<_, i64>(3)? != 0,
                        ))
                    },
                )
                .optional()?;
            let Some((old_content, old_priority, old_due, old_completed)) = old else {
                return Err(AppError::NotFound("task"));
            };

            if let Some(content) = input.content {
                let content = content.trim().to_string();
                if content.is_empty() {
                    return Err(AppError::BadRequest("任务内容不能为空".into()));
                }
                conn.execute("UPDATE tasks SET content = ?1 WHERE id = ?2", params![content, id])?;
            }
            if let Some(desc) = input.description {
                conn.execute(
                    "UPDATE tasks SET description = ?1 WHERE id = ?2",
                    params![desc, id],
                )?;
            }
            if let Some(priority) = input.priority {
                conn.execute(
                    "UPDATE tasks SET priority = ?1 WHERE id = ?2",
                    params![priority.clamp(1, 4), id],
                )?;
            }
            if let Some(Some(due)) = input.due_date {
                check_due_date(&due)?;
                conn.execute("UPDATE tasks SET due_date = ?1 WHERE id = ?2", params![due, id])?;
            } else if input.due_date == Some(None) {
                conn.execute("UPDATE tasks SET due_date = NULL WHERE id = ?1", [id])?;
            }
            if let Some(Some(t)) = input.due_time {
                check_due_time(&t)?;
                conn.execute("UPDATE tasks SET due_time = ?1 WHERE id = ?2", params![t, id])?;
            } else if input.due_time == Some(None) {
                conn.execute("UPDATE tasks SET due_time = NULL WHERE id = ?1", [id])?;
            }
            if let Some(recurrence) = input.recurrence {
                conn.execute("UPDATE tasks SET recurrence = ?1 WHERE id = ?2", params![recurrence, id])?;
            }
            if let Some(pid) = input.project_id {
                let pos = max_position(&conn, &pid);
                conn.execute(
                    "UPDATE tasks SET project_id = ?1, position = ?2 WHERE id = ?3",
                    params![pid, pos, id],
                )?;
            }
            if let Some(section) = input.section_id {
                conn.execute(
                    "UPDATE tasks SET section_id = ?1 WHERE id = ?2",
                    params![section, id],
                )?;
            }
            if let Some(parent) = input.parent_id {
                if parent.as_deref() == Some(id) {
                    return Err(AppError::BadRequest("任务不能成为自己的子任务".into()));
                }
                conn.execute(
                    "UPDATE tasks SET parent_id = ?1 WHERE id = ?2",
                    params![parent, id],
                )?;
            }
            if let Some(position) = input.position {
                conn.execute(
                    "UPDATE tasks SET position = ?1 WHERE id = ?2",
                    params![position, id],
                )?;
            }
            if let Some(done) = input.completed {
                let stamp = if done { Some(now()) } else { None };
                conn.execute(
                    "UPDATE tasks SET completed = ?1, completed_at = ?2 WHERE id = ?3",
                    params![done as i64, stamp, id],
                )?;
                // 级联只在状态真正翻转时触发：重复 PATCH completed=true
                // 不再繁殖子任务/下一次循环（old 快照在函数开头已取）。
                if done && !old_completed {
                    // Completing a parent finishes its subtasks too, as Todoist does.
                    conn.execute(
                        "UPDATE tasks SET completed = 1, completed_at = ?1 WHERE parent_id = ?2",
                        params![now(), id],
                    )?;
                    conn.execute(
                        "UPDATE tasks SET completed = 1, completed_at = ?1 WHERE id IN \
                         (SELECT parent_id FROM tasks WHERE id = ?2 AND parent_id IS NOT NULL)",
                        params![now(), id],
                    )?;
                } else if !done && old_completed {
                    // 取消完成父任务时级联子任务（与完成方向对称）。
                    conn.execute(
                        "UPDATE tasks SET completed = 0, completed_at = NULL WHERE parent_id = ?1",
                        params![id],
                    )?;
                }
            }

            // Completing a recurring task spawns the next occurrence — but
            // only on the transition, never on repeated completions.
            if input.completed == Some(true) && !old_completed {
                spawn_next_occurrence(&conn, id)?;
            }

            if let Some(labels) = input.labels {
                conn.execute("DELETE FROM task_labels WHERE task_id = ?1", [id])?;
                for label in labels {
                    let label_id: Option<String> = conn
                        .query_row(
                            "SELECT id FROM labels WHERE id = ?1 OR name = ?1",
                            [&label],
                            |r| r.get(0),
                        )
                        .optional()?;
                    let label_id = match label_id {
                        Some(l) => l,
                        None => {
                            let l = new_id();
                            conn.execute(
                                "INSERT INTO labels (id, name, color) VALUES (?1, ?2, 'grey')",
                                params![l, label],
                            )?;
                            l
                        }
                    };
                    conn.execute(
                        "INSERT OR IGNORE INTO task_labels (task_id, label_id) VALUES (?1, ?2)",
                        params![id, label_id],
                    )?;
                }
            }

            if let Some(assignee_ids) = input.assignee_ids {
                set_task_assignees_on(&conn, id, &assignee_ids, actor_id)?;
            }

            self.touch(&conn, id)?;

            // Activity log: diff the row before and after the patch.
            let new_row: (String, i64, Option<String>, bool) = conn
                .query_row(
                    "SELECT content, priority, due_date, completed FROM tasks WHERE id = ?1",
                    [id],
                    |r| {
                        Ok((
                            r.get(0)?,
                            r.get(1)?,
                            r.get(2)?,
                            r.get::<_, i64>(3)? != 0,
                        ))
                    },
                )?;
            let project_id: String = conn
                .query_row("SELECT project_id FROM tasks WHERE id = ?1", [id], |r| r.get(0))
                .map_err(|e| match e {
                    rusqlite::Error::QueryReturnedNoRows => AppError::NotFound("task"),
                    other => other.into(),
                })?;

            if input.completed == Some(true) && !old_completed {
                log_activity_conn(
                    &conn,
                    &project_id,
                    actor_id,
                    &user_name_of_conn(&conn, actor_id),
                    "task_completed",
                    Some(id),
                    Some(&new_row.0),
                    None,
                );
            } else {
                let mut changes = serde_json::Map::new();
                if old_content != new_row.0 {
                    changes.insert(
                        "content".into(),
                        serde_json::json!({ "old": old_content, "new": new_row.0 }),
                    );
                }
                if old_priority != new_row.1 {
                    changes.insert(
                        "priority".into(),
                        serde_json::json!({ "old": old_priority, "new": new_row.1 }),
                    );
                }
                if old_due != new_row.2 {
                    changes.insert(
                        "due_date".into(),
                        serde_json::json!({ "old": old_due, "new": new_row.2 }),
                    );
                }
                if old_completed != new_row.3 {
                    changes.insert(
                        "completed".into(),
                        serde_json::json!({ "old": old_completed, "new": new_row.3 }),
                    );
                }
                if !changes.is_empty() {
                    let detail = serde_json::Value::Object(changes).to_string();
                    log_activity_conn(
                        &conn,
                        &project_id,
                        actor_id,
                        &user_name_of_conn(&conn, actor_id),
                        "task_updated",
                        Some(id),
                        Some(&new_row.0),
                        Some(&detail),
                    );
                }
            }

            // Parse @mentions in the updated content + description.
            let new_content: String = conn
                .query_row("SELECT content FROM tasks WHERE id = ?1", [id], |r| r.get(0))
                .unwrap_or_default();
            let new_desc: String = conn
                .query_row("SELECT description FROM tasks WHERE id = ?1", [id], |r| r.get(0))
                .unwrap_or_default();
            parse_mentions_and_notify(&conn, id, &new_content, &new_desc, actor_id);
        }
        self.get_task(id)
    }

    pub fn delete_task(&self, id: &str, actor_id: &str) -> Result<(), AppError> {
        let conn = self.lock();
        // Snapshot what is being deleted so the activity log can name it.
        let doomed: Option<(String, String)> = conn
            .query_row(
                "SELECT project_id, content FROM tasks WHERE id = ?1",
                [id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?;
        let n = conn.execute("DELETE FROM tasks WHERE id = ?1", [id])?;
        if n == 0 {
            return Err(AppError::NotFound("task"));
        }
        if let Some((project_id, content)) = doomed {
            log_activity_conn(
                &conn,
                &project_id,
                actor_id,
                &user_name_of_conn(&conn, actor_id),
                "task_deleted",
                Some(id),
                Some(&content),
                None,
            );
        }
        Ok(())
    }

    /// Reorder or move a task: `before_id` puts it in front of that task.
    /// Returns the moved task (the client only needs that one row, not the
    /// whole task list).
    pub fn move_task(&self, id: &str, project_id: Option<&str>, before_id: Option<&str>) -> Result<Task, AppError> {
        {
            let conn = self.lock();
            let current: Option<String> = conn
                .query_row("SELECT project_id FROM tasks WHERE id = ?1", [id], |r| r.get(0))
                .optional()?;
            let project = project_id
                .map(str::to_string)
                .or(current)
                .ok_or(AppError::NotFound("task"))?;

            let pos = match before_id {
                Some(b) => {
                    // A neighbour in another project is not an anchor: place the
                    // task last there instead of borrowing an unrelated position.
                    let before: Option<(f64, String)> = conn
                        .query_row(
                            "SELECT position, project_id FROM tasks WHERE id = ?1",
                            [b],
                            |r| Ok((r.get(0)?, r.get(1)?)),
                        )
                        .optional()?;
                    match before {
                        Some((p, pid)) if pid == project => p - 0.5,
                        _ => max_position(&conn, &project),
                    }
                }
                None => max_position(&conn, &project),
            };
            conn.execute(
                "UPDATE tasks SET project_id = ?1, position = ?2 WHERE id = ?3",
                params![project, pos, id],
            )?;
            self.touch(&conn, id)?;
        }
        self.get_task(id)
    }

    fn touch(&self, conn: &Connection, id: &str) -> rusqlite::Result<()> {
        conn.execute("UPDATE tasks SET updated_at = ?1 WHERE id = ?2", params![now(), id])?;
        Ok(())
    }

    // ------------------------------------------------------------ activity log

    /// Append one entry to a project's activity log. Fire-and-forget: a
    /// logging failure must never fail the operation it describes.
    pub fn log_activity(
        &self,
        project_id: &str,
        user_id: &str,
        user_name: &str,
        action: &str,
        task_id: Option<&str>,
        task_content: Option<&str>,
        detail: Option<&str>,
    ) {
        if let Ok(conn) = self.conn.lock() {
            log_activity_conn(
                &conn,
                project_id,
                user_id,
                user_name,
                action,
                task_id,
                task_content,
                detail,
            );
        }
    }

    /// `GET /api/projects/:id/activity` — most recent first.
    pub fn list_activity(&self, project_id: &str, limit: i64) -> Result<Vec<ActivityEntry>, AppError> {
        let conn = self.lock();
        let mut stmt = conn.prepare(
            "SELECT id, project_id, user_id, user_name, action, task_id, task_content, detail, created_at \
             FROM activity_log WHERE project_id = ?1 ORDER BY created_at DESC, id DESC LIMIT ?2",
        )?;
        let rows = stmt.query_map(params![project_id, limit], |row| {
            Ok(ActivityEntry {
                id: row.get(0)?,
                project_id: row.get(1)?,
                user_id: row.get(2)?,
                user_name: row.get(3)?,
                action: row.get(4)?,
                task_id: row.get(5)?,
                task_content: row.get(6)?,
                detail: row.get(7)?,
                created_at: row.get(8)?,
            })
        })?;
        let mut out = Vec::new();
        for r in rows {
            out.push(r?);
        }
        Ok(out)
    }

    // ------------------------------------------------------------ project members

    /// Invite a user to a project (owner/admin/member). Existing membership
    /// has its role updated.
    pub fn add_project_member(
        &self,
        project_id: &str,
        user_id: &str,
        role: &str,
    ) -> Result<(), AppError> {
        let role = match role {
            "owner" | "admin" | "member" => role,
            _ => return Err(AppError::BadRequest("角色必须是 owner / admin / member".into())),
        };
        let conn = self.lock();
        let project: Option<i64> = conn
            .query_row("SELECT 1 FROM projects WHERE id = ?1", [project_id], |r| r.get(0))
            .optional()?;
        if project.is_none() {
            return Err(AppError::NotFound("project"));
        }
        let user: Option<i64> = conn
            .query_row("SELECT 1 FROM users WHERE id = ?1", [user_id], |r| r.get(0))
            .optional()?;
        if user.is_none() {
            return Err(AppError::NotFound("user"));
        }
        conn.execute(
            "INSERT INTO project_members (project_id, user_id, role, joined_at) \
             VALUES (?1, ?2, ?3, ?4) \
             ON CONFLICT(project_id, user_id) DO UPDATE SET role = excluded.role",
            params![project_id, user_id, role, now()],
        )?;
        log_activity_conn(
            &conn,
            project_id,
            user_id,
            &user_name_of_conn(&conn, user_id),
            "member_joined",
            None,
            None,
            None,
        );
        Ok(())
    }

    /// Remove a user from a project (leave/kick). Returns NotFound if absent.
    pub fn remove_project_member(&self, project_id: &str, user_id: &str) -> Result<(), AppError> {
        let conn = self.lock();
        let n = conn.execute(
            "DELETE FROM project_members WHERE project_id = ?1 AND user_id = ?2",
            params![project_id, user_id],
        )?;
        if n == 0 {
            return Err(AppError::NotFound("member"));
        }
        log_activity_conn(
            &conn,
            project_id,
            user_id,
            &user_name_of_conn(&conn, user_id),
            "member_left",
            None,
            None,
            None,
        );
        Ok(())
    }

    /// Everyone with access to a project, ordered by name.
    pub fn list_project_members(&self, project_id: &str) -> Result<Vec<User>, AppError> {
        let conn = self.lock();
        let mut stmt = conn.prepare(
            "SELECT u.id, COALESCE(u.email, ''), u.name, u.created_at \
             FROM project_members pm JOIN users u ON u.id = pm.user_id \
             WHERE pm.project_id = ?1 ORDER BY u.name",
        )?;
        let rows = stmt.query_map([project_id], |row| {
            Ok(User {
                id: row.get(0)?,
                email: row.get(1)?,
                name: row.get(2)?,
                created_at: row.get(3)?,
            })
        })?;
        let mut out = Vec::new();
        for r in rows {
            out.push(r?);
        }
        Ok(out)
    }

    /// Whether a user belongs to a project.
    pub fn is_project_member(&self, project_id: &str, user_id: &str) -> Result<bool, AppError> {
        let conn = self.lock();
        let n: i64 = conn.query_row(
            "SELECT COUNT(*) FROM project_members WHERE project_id = ?1 AND user_id = ?2",
            params![project_id, user_id],
            |r| r.get(0),
        )?;
        Ok(n > 0)
    }

    /// The caller's role in a project ("owner" / "admin" / "member"), or
    /// None when the caller is not a member (or the project is absent).
    pub fn project_role(&self, project_id: &str, user_id: &str) -> Result<Option<String>, AppError> {
        let conn = self.lock();
        let role: Option<String> = conn
            .query_row(
                "SELECT role FROM project_members WHERE project_id = ?1 AND user_id = ?2",
                params![project_id, user_id],
                |r| r.get(0),
            )
            .optional()?;
        Ok(role)
    }

    /// The task's project id when the caller is a project member
    /// (Forbidden otherwise; NotFound when the task is absent). One lock
    /// round-trip so the route layer can authorize with a single call.
    pub fn task_project_for(&self, task_id: &str, user_id: &str) -> Result<String, AppError> {
        let conn = self.lock();
        let project_id: Option<String> = conn
            .query_row(
                "SELECT project_id FROM tasks WHERE id = ?1",
                [task_id],
                |r| r.get(0),
            )
            .optional()?;
        let project_id = project_id.ok_or(AppError::NotFound("task"))?;
        let n: i64 = conn.query_row(
            "SELECT COUNT(*) FROM project_members WHERE project_id = ?1 AND user_id = ?2",
            params![project_id, user_id],
            |r| r.get(0),
        )?;
        if n == 0 {
            return Err(AppError::Forbidden("你不是该任务的所属项目成员".into()));
        }
        Ok(project_id)
    }

    /// All project memberships, for the snapshot.
    pub fn list_project_memberships(&self) -> Result<Vec<ProjectMember>, AppError> {
        let conn = self.lock();
        let mut stmt = conn.prepare(
            "SELECT pm.project_id, pm.user_id, u.name, pm.role \
             FROM project_members pm JOIN users u ON u.id = pm.user_id \
             ORDER BY pm.project_id, u.name",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok(ProjectMember {
                project_id: row.get(0)?,
                user_id: row.get(1)?,
                name: row.get(2)?,
                role: row.get(3)?,
            })
        })?;
        let mut out = Vec::new();
        for r in rows {
            out.push(r?);
        }
        Ok(out)
    }

    // ------------------------------------------------------------ teams

    /// Create a team; the creator becomes its owner.
    pub fn create_team(&self, name: &str, owner_id: &str) -> Result<Team, AppError> {
        let conn = self.lock();
        let id = new_id();
        conn.execute(
            "INSERT INTO teams (id, name, owner_id, created_at) VALUES (?1, ?2, ?3, ?4)",
            params![id, name, owner_id, now()],
        )?;
        conn.execute(
            "INSERT INTO team_members (team_id, user_id, role, joined_at) VALUES (?1, ?2, 'owner', ?3)",
            params![id, owner_id, now()],
        )?;
        read_team(&conn, &id)
    }

    /// Every team the user belongs to, with the user's role in each.
    pub fn list_my_teams(&self, user_id: &str) -> Result<Vec<Team>, AppError> {
        let conn = self.lock();
        let mut stmt = conn.prepare(
            "SELECT t.id, t.name, t.owner_id, t.created_at, tm.role \
             FROM teams t JOIN team_members tm ON tm.team_id = t.id \
             WHERE tm.user_id = ?1 ORDER BY t.created_at, t.name",
        )?;
        let rows = stmt.query_map([user_id], |r| {
            Ok(Team {
                id: r.get(0)?,
                name: r.get(1)?,
                owner_id: r.get(2)?,
                created_at: r.get(3)?,
                role: r.get(4)?,
            })
        })?;
        let mut out = Vec::new();
        for r in rows {
            out.push(r?);
        }
        Ok(out)
    }

    /// Search registered users by email/name for in-app inviting. The
    /// result is scoped to people the caller actually knows: members of
    /// the caller's teams or projects (never the whole user base).
    pub fn search_users(&self, user_id: &str, query: &str) -> Result<Vec<User>, AppError> {
        let conn = self.lock();
        let q = query.trim();
        if q.is_empty() {
            return Ok(Vec::new());
        }
        let like = format!("%{}%", q);
        let mut stmt = conn.prepare(
            "SELECT u.id, u.email, u.name FROM users u \
             WHERE u.id != ?1 \
             AND ( u.id IN ( \
                        SELECT tm2.user_id FROM team_members tm \
                        JOIN team_members tm2 ON tm.team_id = tm2.team_id \
                        WHERE tm.user_id = ?1 ) \
                   OR u.id IN ( \
                        SELECT pm2.user_id FROM project_members pm \
                        JOIN project_members pm2 ON pm.project_id = pm2.project_id \
                        WHERE pm.user_id = ?1 ) ) \
             AND (u.email IS NOT NULL AND u.email LIKE ?2 OR u.name LIKE ?2) \
             ORDER BY CASE WHEN u.name LIKE ?2 THEN 0 ELSE 1 END, u.name \
             LIMIT 20",
        )?;
        let rows = stmt.query_map(
            params![user_id, user_id, user_id, like, like, like, like],
            |r| {
                Ok(User {
                    id: r.get(0)?,
                    email: r.get(1)?,
                    name: r.get(2)?,
                    created_at: String::new(),
                })
            },
        )?;
        let mut out = Vec::new();
        for r in rows {
            out.push(r?);
        }
        Ok(out)
    }

    /// A team with its members and pending invitations. Requires membership.
    pub fn get_team_detail(&self, team_id: &str, user_id: &str) -> Result<TeamDetail, AppError> {
        let conn = self.lock();
        require_team_role(&conn, team_id, user_id, &["owner", "admin", "member"])?;
        let team = read_team(&conn, team_id)?;
        let members = read_team_members(&conn, team_id)?;
        let invitations = read_pending_invitations(&conn, team_id)?;
        Ok(TeamDetail { team, members, invitations })
    }

    /// Rename a team (owner/admin).
    pub fn update_team(&self, team_id: &str, user_id: &str, name: &str) -> Result<Team, AppError> {
        let conn = self.lock();
        require_team_role(&conn, team_id, user_id, &["owner", "admin"])?;
        conn.execute(
            "UPDATE teams SET name = ?1 WHERE id = ?2",
            params![name, team_id],
        )?;
        read_team(&conn, team_id)
    }

    /// Delete a team and everything hanging off it (owner only).
    pub fn delete_team(&self, team_id: &str, user_id: &str) -> Result<(), AppError> {
        let conn = self.lock();
        require_team_role(&conn, team_id, user_id, &["owner"])?;
        conn.execute("DELETE FROM teams WHERE id = ?1", [team_id])?;
        Ok(())
    }

    /// Create a pending invitation to a team (owner/admin). The email is
    /// normalized; a pending invitation for the same address is rejected.
    pub fn create_invitation(
        &self,
        team_id: &str,
        inviter_id: &str,
        email: &str,
    ) -> Result<TeamInvitation, AppError> {
        let email = normalize_email(email);
        if !is_valid_email(&email) {
            return Err(AppError::BadRequest("邮箱格式不正确".into()));
        }
        let conn = self.lock();
        require_team_role(&conn, team_id, inviter_id, &["owner", "admin"])?;
        let pending: i64 = conn.query_row(
            "SELECT COUNT(*) FROM team_invitations \
             WHERE team_id = ?1 AND invitee_email = ?2 AND status = 'pending'",
            params![team_id, email],
            |r| r.get(0),
        )?;
        if pending > 0 {
            return Err(AppError::BadRequest("该邮箱已有待处理的邀请".into()));
        }
        let id = new_id();
        conn.execute(
            "INSERT INTO team_invitations (id, team_id, inviter_id, invitee_email, status, created_at) \
             VALUES (?1, ?2, ?3, ?4, 'pending', ?5)",
            params![id, team_id, inviter_id, email, now()],
        )?;

        // Create an in-app notification if the invitee is a registered user.
        let invitee_user_id: Option<String> = conn
            .query_row(
                "SELECT id FROM users WHERE lower(email) = ?1",
                [&email.to_lowercase()],
                |r| r.get(0),
            )
            .optional()?;
        if let Some(uid) = &invitee_user_id {
            let team_name: String = conn
                .query_row("SELECT name FROM teams WHERE id = ?1", [team_id], |r| r.get(0))
                .unwrap_or_default();
            let inviter_name: String = user_name_of_conn(&conn, inviter_id);
            let data = serde_json::json!({
                "team_id": team_id,
                "invitation_id": id,
            })
            .to_string();
            let _ = conn.execute(
                "INSERT INTO notifications (id, user_id, type, title, body, read, data, created_at) \
                 VALUES (?1, ?2, 'invitation', ?3, ?4, 0, ?5, ?6)",
                params![
                    new_id(),
                    uid,
                    format!("加入团队「{}」", team_name),
                    format!("{} 邀请你加入", inviter_name),
                    data,
                    now(),
                ],
            );
        }

        read_invitation(&conn, &id)
    }

    /// Cancel a pending invitation the team's owner/admin issued.
    pub fn cancel_invitation(
        &self,
        team_id: &str,
        user_id: &str,
        invitation_id: &str,
    ) -> Result<(), AppError> {
        let conn = self.lock();
        require_team_role(&conn, team_id, user_id, &["owner", "admin"])?;
        let status: Option<String> = conn
            .query_row(
                "SELECT status FROM team_invitations \
                 WHERE id = ?1 AND team_id = ?2",
                params![invitation_id, team_id],
                |r| r.get(0),
            )
            .optional()?;
        let Some(status) = status else {
            return Err(AppError::NotFound("invitation"));
        };
        if status != "pending" {
            return Err(AppError::BadRequest("邀请已处理".into()));
        }
        conn.execute(
            "UPDATE team_invitations SET status = 'cancelled', responded_at = ?1 \
             WHERE id = ?2 AND team_id = ?3",
            params![now(), invitation_id, team_id],
        )?;
        Ok(())
    }

    /// The team's pending invitations (owner/admin).
    pub fn list_team_invitations(
        &self,
        team_id: &str,
        user_id: &str,
    ) -> Result<Vec<TeamInvitation>, AppError> {
        let conn = self.lock();
        require_team_role(&conn, team_id, user_id, &["owner", "admin"])?;
        read_pending_invitations(&conn, team_id)
    }

    /// Accept an invitation: only the invited address may accept it. The
    /// caller joins the team as a plain member.
    pub fn accept_invitation(&self, invitation_id: &str, user_id: &str) -> Result<Team, AppError> {
        let conn = self.lock();
        let invitation: Option<(String, String, String)> = conn
            .query_row(
                "SELECT team_id, invitee_email, status FROM team_invitations WHERE id = ?1",
                [invitation_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()?;
        let Some((team_id, invitee_email, status)) = invitation else {
            return Err(AppError::NotFound("invitation"));
        };
        if !invitation_is_for(&conn, user_id, &invitee_email) {
            return Err(AppError::Forbidden("邀请不是发给当前账号的".into()));
        }
        if status != "pending" {
            return Err(AppError::BadRequest("邀请已处理".into()));
        }
        conn.execute(
            "UPDATE team_invitations SET status = 'accepted', responded_at = ?1 WHERE id = ?2",
            params![now(), invitation_id],
        )?;
        conn.execute(
            "INSERT INTO team_members (team_id, user_id, role, joined_at) VALUES (?1, ?2, 'member', ?3)",
            params![team_id, user_id, now()],
        )?;
        // Mark the invitation notification as read.
        let _ = conn.execute(
            "UPDATE notifications SET read = 1 \
             WHERE user_id = ?1 AND type = 'invitation' AND data LIKE ?2",
            params![user_id, format!("%{}%", invitation_id)],
        );
        read_team(&conn, &team_id)
    }

    /// Decline an invitation (same address check as accept).
    pub fn decline_invitation(&self, invitation_id: &str, user_id: &str) -> Result<(), AppError> {
        let conn = self.lock();
        let invitation: Option<(String, String, String)> = conn
            .query_row(
                "SELECT team_id, invitee_email, status FROM team_invitations WHERE id = ?1",
                [invitation_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()?;
        let Some((_, invitee_email, status)) = invitation else {
            return Err(AppError::NotFound("invitation"));
        };
        if !invitation_is_for(&conn, user_id, &invitee_email) {
            return Err(AppError::Forbidden("邀请不是发给当前账号的".into()));
        }
        if status != "pending" {
            return Err(AppError::BadRequest("邀请已处理".into()));
        }
        conn.execute(
            "UPDATE team_invitations SET status = 'declined', responded_at = ?1 WHERE id = ?2",
            params![now(), invitation_id],
        )?;
        let _ = conn.execute(
            "UPDATE notifications SET read = 1 \
             WHERE user_id = ?1 AND type = 'invitation' AND data LIKE ?2",
            params![user_id, format!("%{}%", invitation_id)],
        );
        Ok(())
    }

    /// Pending invitations addressed to the caller, with team and inviter.
    pub fn list_my_invitations(&self, user_id: &str) -> Result<Vec<TeamInvitation>, AppError> {
        let conn = self.lock();
        let email = user_email_of_conn(&conn, user_id);
        let mut stmt = conn.prepare(
            "SELECT i.id, i.team_id, t.name, u.name, i.invitee_email, i.status, i.created_at \
             FROM team_invitations i \
             JOIN teams t ON t.id = i.team_id \
             JOIN users u ON u.id = i.inviter_id \
             WHERE i.invitee_email = ?1 AND i.status = 'pending' \
             ORDER BY i.created_at",
        )?;
        let rows = stmt.query_map([email], |r| {
            Ok(TeamInvitation {
                id: r.get(0)?,
                team_id: r.get(1)?,
                team_name: r.get(2)?,
                inviter_name: r.get(3)?,
                invitee_email: r.get(4)?,
                status: r.get(5)?,
                created_at: r.get(6)?,
            })
        })?;
        let mut out = Vec::new();
        for r in rows {
            out.push(r?);
        }
        Ok(out)
    }

    /// Kick a member (owner/admin). The team owner can never be removed.
    pub fn remove_team_member(
        &self,
        team_id: &str,
        actor_id: &str,
        user_id: &str,
    ) -> Result<(), AppError> {
        let conn = self.lock();
        require_team_role(&conn, team_id, actor_id, &["owner", "admin"])?;
        let target_role: Option<String> = conn
            .query_row(
                "SELECT role FROM team_members WHERE team_id = ?1 AND user_id = ?2",
                params![team_id, user_id],
                |r| r.get(0),
            )
            .optional()?;
        let Some(target_role) = target_role else {
            return Err(AppError::NotFound("member"));
        };
        if target_role == "owner" {
            return Err(AppError::BadRequest("不能移除团队所有者".into()));
        }
        conn.execute(
            "DELETE FROM team_members WHERE team_id = ?1 AND user_id = ?2",
            params![team_id, user_id],
        )?;
        Ok(())
    }

    /// Change a member's role (owner only; the owner's own role is fixed).
    pub fn update_team_member_role(
        &self,
        team_id: &str,
        actor_id: &str,
        user_id: &str,
        role: &str,
    ) -> Result<(), AppError> {
        let role = match role {
            "admin" | "member" => role,
            _ => return Err(AppError::BadRequest("角色必须是 admin / member".into())),
        };
        let conn = self.lock();
        require_team_role(&conn, team_id, actor_id, &["owner"])?;
        let target_role: Option<String> = conn
            .query_row(
                "SELECT role FROM team_members WHERE team_id = ?1 AND user_id = ?2",
                params![team_id, user_id],
                |r| r.get(0),
            )
            .optional()?;
        let Some(target_role) = target_role else {
            return Err(AppError::NotFound("member"));
        };
        if target_role == "owner" {
            return Err(AppError::BadRequest("不能修改团队所有者的角色".into()));
        }
        conn.execute(
            "UPDATE team_members SET role = ?1 WHERE team_id = ?2 AND user_id = ?3",
            params![role, team_id, user_id],
        )?;
        Ok(())
    }

    /// Whether the user belongs to the team (used when creating projects).
    pub fn is_team_member(&self, team_id: &str, user_id: &str) -> Result<bool, AppError> {
        let conn = self.lock();
        let n: i64 = conn.query_row(
            "SELECT COUNT(*) FROM team_members WHERE team_id = ?1 AND user_id = ?2",
            params![team_id, user_id],
            |r| r.get(0),
        )?;
        Ok(n > 0)
    }

    // ------------------------------------------------------------ notifications

    /// Create a notification for a user. Fire-and-forget: callers use this
    /// inside other operations; a failure here must not break the main flow.
    pub fn create_notification(
        &self,
        user_id: &str,
        ntype: &str,
        title: &str,
        body: &str,
        data: Option<&str>,
    ) {
        if let Ok(conn) = self.conn.lock() {
            let id = new_id();
            let ts = now();
            let _ = conn.execute(
                "INSERT INTO notifications (id, user_id, type, title, body, read, data, created_at) \
                 VALUES (?1, ?2, ?3, ?4, ?5, 0, ?6, ?7)",
                params![id, user_id, ntype, title, body, data, ts],
            );
        }
    }

    /// List a user's notifications, unread first then newest.
    pub fn list_notifications(&self, user_id: &str, limit: i64) -> Result<Vec<Notification>, AppError> {
        let conn = self.lock();
        let mut stmt = conn.prepare(
            "SELECT id, user_id, type, title, body, read, data, created_at \
             FROM notifications WHERE user_id = ?1 \
             ORDER BY read ASC, created_at DESC LIMIT ?2",
        )?;
        let rows = stmt.query_map(params![user_id, limit], |r| {
            Ok(Notification {
                id: r.get(0)?,
                user_id: r.get(1)?,
                ntype: r.get(2)?,
                title: r.get(3)?,
                body: r.get(4)?,
                read: r.get::<_, i64>(5)? != 0,
                data: r.get(6)?,
                created_at: r.get(7)?,
            })
        })?;
        let mut out = Vec::new();
        for r in rows {
            out.push(r?);
        }
        Ok(out)
    }

    /// Unread count for the badge.
    pub fn unread_count(&self, user_id: &str) -> Result<i64, AppError> {
        let conn = self.lock();
        Ok(conn.query_row(
            "SELECT COUNT(*) FROM notifications WHERE user_id = ?1 AND read = 0",
            [user_id],
            |r| r.get(0),
        )?)
    }

    /// Mark one notification as read (ownership-checked).
    pub fn mark_notification_read(&self, id: &str, user_id: &str) -> Result<(), AppError> {
        let conn = self.lock();
        let n = conn.execute(
            "UPDATE notifications SET read = 1 WHERE id = ?1 AND user_id = ?2",
            params![id, user_id],
        )?;
        if n == 0 {
            return Err(AppError::NotFound("notification"));
        }
        Ok(())
    }

    /// Mark all of a user's notifications as read.
    pub fn mark_all_read(&self, user_id: &str) -> Result<(), AppError> {
        let conn = self.lock();
        conn.execute(
            "UPDATE notifications SET read = 1 WHERE user_id = ?1 AND read = 0",
            [user_id],
        )?;
        Ok(())
    }

    // ------------------------------------------------------------ task assignees

    /// Replace a task's assignees with the given user ids (empty clears them).
    pub fn set_task_assignees(
        &self,
        task_id: &str,
        user_ids: Vec<String>,
        actor_id: &str,
    ) -> Result<(), AppError> {
        let conn = self.lock();
        set_task_assignees_on(&conn, task_id, &user_ids, actor_id)?;
        self.touch(&conn, task_id)?;
        Ok(())
    }

    /// A task's assignees, joined from users, ordered by name.
    pub fn get_task_assignees(&self, task_id: &str) -> Result<Vec<User>, AppError> {
        let conn = self.lock();
        Ok(task_assignees(&conn, task_id)?)
    }

    // ------------------------------------------------------------ attachments

    /// Upload a file to a task. Returns the stored metadata. `uploaded_by`
    /// is the real caller id (from AuthUser), never a hardcoded placeholder.
    pub fn create_attachment(
        &self,
        task_id: &str,
        filename: &str,
        content_type: &str,
        size: i64,
        data: Vec<u8>,
        uploaded_by: &str,
    ) -> Result<Attachment, AppError> {
        let conn = self.lock();
        let exists: Option<i64> = conn
            .query_row("SELECT 1 FROM tasks WHERE id = ?1", [task_id], |r| r.get(0))
            .optional()?;
        if exists.is_none() {
            return Err(AppError::NotFound("task"));
        }
        let id = new_id();
        let ts = now();
        conn.execute(
            "INSERT INTO attachments (id, task_id, filename, content_type, size, data, uploaded_by, created_at) \
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            params![id, task_id, filename, content_type, size, data, uploaded_by, ts],
        )?;
        Ok(Attachment {
            id,
            task_id: task_id.to_string(),
            filename: filename.to_string(),
            content_type: content_type.to_string(),
            size,
            uploaded_by: uploaded_by.to_string(),
            created_at: ts,
        })
    }

    /// Metadata for every attachment on a task, oldest first.
    pub fn list_attachments(&self, task_id: &str) -> Result<Vec<Attachment>, AppError> {
        let conn = self.lock();
        let mut stmt = conn.prepare(
            "SELECT id, task_id, filename, content_type, size, uploaded_by, created_at \
             FROM attachments WHERE task_id = ?1 ORDER BY created_at",
        )?;
        let rows = stmt.query_map([task_id], |row| {
            Ok(Attachment {
                id: row.get(0)?,
                task_id: row.get(1)?,
                filename: row.get(2)?,
                content_type: row.get(3)?,
                size: row.get(4)?,
                uploaded_by: row.get(5)?,
                created_at: row.get(6)?,
            })
        })?;
        let mut out = Vec::new();
        for r in rows {
            out.push(r?);
        }
        Ok(out)
    }

    /// Metadata + bytes for one attachment (download).
    pub fn get_attachment(&self, id: &str) -> Result<(Attachment, Vec<u8>), AppError> {
        let conn = self.lock();
        let att: Attachment = conn
            .query_row(
                "SELECT id, task_id, filename, content_type, size, uploaded_by, created_at \
                 FROM attachments WHERE id = ?1",
                [id],
                |row| {
                    Ok(Attachment {
                        id: row.get(0)?,
                        task_id: row.get(1)?,
                        filename: row.get(2)?,
                        content_type: row.get(3)?,
                        size: row.get(4)?,
                        uploaded_by: row.get(5)?,
                        created_at: row.get(6)?,
                    })
                },
            )
            .optional()?
            .ok_or(AppError::NotFound("attachment"))?;
        let data: Vec<u8> = conn.query_row(
            "SELECT data FROM attachments WHERE id = ?1",
            [id],
            |r| r.get(0),
        )?;
        Ok((att, data))
    }

    /// The task an attachment belongs to (NotFound when absent).
    pub fn attachment_task(&self, id: &str) -> Result<String, AppError> {
        let conn = self.lock();
        let task_id: Option<String> = conn
            .query_row(
                "SELECT task_id FROM attachments WHERE id = ?1",
                [id],
                |r| r.get(0),
            )
            .optional()?;
        task_id.ok_or(AppError::NotFound("attachment"))
    }

    /// Remove an attachment. Returns NotFound if absent.
    pub fn delete_attachment(&self, id: &str) -> Result<(), AppError> {
        let conn = self.lock();
        let n = conn.execute("DELETE FROM attachments WHERE id = ?1", [id])?;
        if n == 0 {
            return Err(AppError::NotFound("attachment"));
        }
        Ok(())
    }

    // ------------------------------------------------------------ statistics

    /// Productivity numbers for a date range (`YYYY-MM-DD` inclusive),
    /// scoped to the projects the caller is a member of.
    pub fn productivity_stats(
        &self,
        user_id: &str,
        from_date: &str,
        to_date: &str,
    ) -> Result<ProductivityStats, AppError> {
        let conn = self.lock();

        let total_completed: i64 = conn.query_row(
            "SELECT COUNT(*) FROM tasks WHERE completed = 1 \
             AND substr(completed_at, 1, 10) BETWEEN ?1 AND ?2 \
             AND project_id IN (SELECT project_id FROM project_members WHERE user_id = ?3)",
            params![from_date, to_date, user_id],
            |r| r.get(0),
        )?;

        let total_created: i64 = conn.query_row(
            "SELECT COUNT(*) FROM tasks WHERE substr(created_at, 1, 10) BETWEEN ?1 AND ?2 \
             AND project_id IN (SELECT project_id FROM project_members WHERE user_id = ?3)",
            params![from_date, to_date, user_id],
            |r| r.get(0),
        )?;

        // Completions and creations per day.
        let mut stmt = conn.prepare(
            "SELECT substr(completed_at, 1, 10) AS d, COUNT(*) \
             FROM tasks WHERE completed = 1 \
             AND substr(completed_at, 1, 10) BETWEEN ?1 AND ?2 \
             AND project_id IN (SELECT project_id FROM project_members WHERE user_id = ?3) \
             GROUP BY d ORDER BY d",
        )?;
        let completed_by_day: Vec<(String, i64)> = stmt
            .query_map(params![from_date, to_date, user_id], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?))
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        drop(stmt);

        // Build a full day-by-day list so the chart has no gaps.
        let mut by_day: Vec<DayStat> = Vec::new();
        {
            use chrono::{NaiveDate, TimeDelta};
            let Ok(from) = NaiveDate::parse_from_str(from_date, "%Y-%m-%d") else {
                return Err(AppError::BadRequest("无效的起始日期".into()));
            };
            let Ok(to) = NaiveDate::parse_from_str(to_date, "%Y-%m-%d") else {
                return Err(AppError::BadRequest("无效的结束日期".into()));
            };
            if to < from {
                return Err(AppError::BadRequest("结束日期不能早于起始日期".into()));
            }
            let mut cur = from;
            let comp_map: std::collections::HashMap<String, i64> =
                completed_by_day.iter().cloned().collect();
            while cur <= to {
                let ds = cur.format("%Y-%m-%d").to_string();
                let completed = *comp_map.get(&ds).unwrap_or(&0);
                by_day.push(DayStat {
                    date: ds,
                    completed,
                    created: 0, // filled below
                });
                cur += TimeDelta::days(1);
            }
        }

        // Creations per day, merged into by_day.
        let mut stmt = conn.prepare(
            "SELECT substr(created_at, 1, 10) AS d, COUNT(*) \
             FROM tasks WHERE substr(created_at, 1, 10) BETWEEN ?1 AND ?2 \
             AND project_id IN (SELECT project_id FROM project_members WHERE user_id = ?3) \
             GROUP BY d ORDER BY d",
        )?;
        let created_by_day: Vec<(String, i64)> = stmt
            .query_map(params![from_date, to_date, user_id], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?))
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        drop(stmt);
        let created_map: std::collections::HashMap<String, i64> =
            created_by_day.iter().cloned().collect();
        for day in &mut by_day {
            day.created = *created_map.get(&day.date).unwrap_or(&0);
        }

        // Completed count per project.
        let mut stmt = conn.prepare(
            "SELECT t.project_id, p.name, COUNT(*) \
             FROM tasks t JOIN projects p ON p.id = t.project_id \
             WHERE t.completed = 1 \
             AND substr(t.completed_at, 1, 10) BETWEEN ?1 AND ?2 \
             AND t.project_id IN (SELECT project_id FROM project_members WHERE user_id = ?3) \
             GROUP BY t.project_id ORDER BY COUNT(*) DESC",
        )?;
        let by_project: Vec<ProjectStat> = stmt
            .query_map(params![from_date, to_date, user_id], |r| {
                Ok(ProjectStat {
                    project_id: r.get(0)?,
                    project_name: r.get(1)?,
                    completed: r.get(2)?,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        drop(stmt);

        // Streak: consecutive days with ≥1 completion, ending on the most
        // recent completion date (or today if there are none).
        let streak = {
            let mut stmt = conn.prepare(
                "SELECT DISTINCT substr(completed_at, 1, 10) AS d \
                 FROM tasks WHERE completed = 1 \
                 AND project_id IN (SELECT project_id FROM project_members WHERE user_id = ?1) \
                 ORDER BY d DESC",
            )?;
            let dates: Vec<String> = stmt
                .query_map(params![user_id], |r| r.get::<_, String>(0))?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            drop(stmt);
            if dates.is_empty() {
                0
            } else {
                use chrono::NaiveDate;
                let mut streak: i64 = 0;
                let mut prev = NaiveDate::parse_from_str(&dates[0], "%Y-%m-%d").unwrap_or_else(|_| {
                    // Shouldn't happen, but guard against bad data.
                    NaiveDate::from_ymd_opt(1970, 1, 1).unwrap()
                });
                for d in &dates {
                    let cur = NaiveDate::parse_from_str(d, "%Y-%m-%d").unwrap_or(prev);
                    if streak == 0 {
                        streak = 1;
                    } else if (prev - cur).num_days() == 1 {
                        streak += 1;
                    } else {
                        break;
                    }
                    prev = cur;
                }
                streak
            }
        };

        Ok(ProductivityStats {
            total_completed,
            total_created,
            by_day,
            by_project,
            streak,
        })
    }
}

// ---------------------------------------------------------------- helpers

/// Parse `@username` mentions in task content + description and create
/// mention notifications for the referenced users (excluding the actor).
fn parse_mentions_and_notify(
    conn: &Connection,
    task_id: &str,
    content: &str,
    description: &str,
    actor_id: &str,
) {
    let combined = format!("{}\n{}", content, description);
    // Extract @mentions: @ followed by word characters (Chinese or ASCII).
    let mut mentioned_names: Vec<String> = Vec::new();
    let mut rest = combined.as_str();
    while let Some(pos) = rest.find('@') {
        let after = &rest[pos + 1..];
        // Take word characters after @ (Unicode-aware).
        let end = after
            .find(|c: char| !c.is_alphanumeric() && c != '_' && c != '-')
            .unwrap_or(after.len());
        let name = &after[..end];
        if !name.is_empty() {
            mentioned_names.push(name.to_string());
        }
        rest = &rest[pos + 1 + end..];
    }
    if mentioned_names.is_empty() {
        return;
    }

    // Resolve names to user IDs (case-insensitive, deduplicated).
    let mut seen = std::collections::HashSet::new();
    let mut unique_names: Vec<String> = Vec::new();
    for n in &mentioned_names {
        let lower = n.to_lowercase();
        if seen.insert(lower.clone()) {
            unique_names.push(lower);
        }
    }
    if unique_names.is_empty() {
        return;
    }

    let placeholders: Vec<String> = unique_names.iter().map(|_| "?".to_string()).collect();
    let sql = format!(
        "SELECT id, name FROM users \
         WHERE lower(name) IN ({})",
        placeholders.join(",")
    );
    let params: Vec<&dyn rusqlite::ToSql> =
        unique_names.iter().map(|n| n as &dyn rusqlite::ToSql).collect();

    let mut stmt = match conn.prepare(&sql) {
        Ok(s) => s,
        Err(_) => return,
    };
    let mentioned_users: Vec<(String, String)> = stmt
        .query_map(params.as_slice(), |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
        .ok()
        .map(|rows| rows.filter_map(|r| r.ok()).collect())
        .unwrap_or_default();
    drop(stmt);

    if mentioned_users.is_empty() {
        return;
    }

    let task_content: String = conn
        .query_row("SELECT content FROM tasks WHERE id = ?1", [task_id], |r| r.get(0))
        .unwrap_or_default();

    for (uid, _uname) in &mentioned_users {
        if uid == actor_id {
            continue; // don't notify yourself
        }
        let data = serde_json::json!({ "task_id": task_id }).to_string();
        let _ = conn.execute(
            "INSERT INTO notifications (id, user_id, type, title, body, read, data, created_at) \
             VALUES (?1, ?2, 'mention', ?3, ?4, 0, ?5, ?6)",
            params![
                new_id(),
                uid,
                format!("你被提到了"),
                format!("在「{}」中", task_content),
                data,
                now(),
            ],
        );
    }
}

const TASK_COLUMNS: &str = "t.id, t.project_id, t.section_id, t.parent_id, t.content, t.description, \
     t.priority, t.due_date, t.due_time, t.recurrence, t.completed, t.completed_at, t.position, t.created_at, t.updated_at";

/// The next due date for a recurrence rule: `daily`, `weekly`, `monthly`,
/// `every_N_days`, `every_N_weeks`, `every_N_months`.
fn next_due_date(rule: &str, due: &str) -> Option<String> {
    use chrono::{Months, NaiveDate};
    let date = NaiveDate::parse_from_str(due, "%Y-%m-%d").ok()?;
    let next = match rule {
        "daily" => date + chrono::Duration::days(1),
        "weekly" => date + chrono::Duration::days(7),
        "monthly" => date + Months::new(1),
        r if r.starts_with("every_") && r.ends_with("_days") => {
            let n = r[6..r.len() - 5].parse::<i64>().ok()?;
            date + chrono::Duration::days(n)
        }
        r if r.starts_with("every_") && r.ends_with("_weeks") => {
            let n = r[6..r.len() - 6].parse::<i64>().ok()?;
            date + chrono::Duration::days(n * 7)
        }
        r if r.starts_with("every_") && r.ends_with("_months") => {
            let n = r[6..r.len() - 7].parse::<i64>().ok()?;
            date + Months::new(n.max(0) as u32)
        }
        _ => return None,
    };
    Some(next.format("%Y-%m-%d").to_string())
}

/// Completing a recurring task leaves the completed row as-is and inserts the
/// next occurrence: same content, project, section, labels and priority, with
/// a fresh due date and position.
fn spawn_next_occurrence(conn: &Connection, id: &str) -> Result<(), AppError> {
    let source: Option<(String, Option<String>, String, String, i64, Option<String>, Option<String>, Option<String>)> = conn
        .query_row(
            "SELECT project_id, section_id, content, description, priority, due_date, due_time, recurrence \
             FROM tasks WHERE id = ?1",
            [id],
            |r| {
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get(3)?,
                    r.get(4)?,
                    r.get(5)?,
                    r.get(6)?,
                    r.get(7)?,
                ))
            },
        )
        .optional()?;
    let Some((project_id, section_id, content, description, priority, due_date, due_time, recurrence)) = source
    else {
        return Ok(());
    };
    let Some(rule) = recurrence else { return Ok(()) };
    if rule.trim().is_empty() {
        return Ok(());
    }
    let Some(due) = due_date else { return Ok(()) };
    let Some(next_due) = next_due_date(&rule, &due) else { return Ok(()) };

    let new_id = new_id();
    let pos = max_position(conn, &project_id);
    let now_ts = now();
    conn.execute(
        "INSERT INTO tasks (id, project_id, section_id, parent_id, content, description, priority, \
         due_date, due_time, recurrence, completed, completed_at, position, created_at, updated_at) \
         VALUES (?1, ?2, ?3, NULL, ?4, ?5, ?6, ?7, ?8, ?9, 0, NULL, ?10, ?11, ?11)",
        params![
            new_id,
            project_id,
            section_id,
            content,
            description,
            priority,
            next_due,
            due_time,
            rule,
            pos,
            now_ts,
        ],
    )?;

    // Carry the labels over to the next occurrence.
    let mut stmt = conn.prepare("SELECT label_id FROM task_labels WHERE task_id = ?1")?;
    let label_ids: Vec<String> = stmt
        .query_map([id], |r| r.get::<_, String>(0))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    drop(stmt);
    for label_id in &label_ids {
        conn.execute(
            "INSERT OR IGNORE INTO task_labels (task_id, label_id) VALUES (?1, ?2)",
            params![new_id, label_id],
        )?;
    }
    Ok(())
}

fn row_to_task(conn: &Connection, row: &Row<'_>) -> rusqlite::Result<Task> {
    let id: String = row.get(0)?;
    let mut stmt = conn.prepare(
        "SELECT l.id FROM task_labels tl JOIN labels l ON l.id = tl.label_id WHERE tl.task_id = ?1 ORDER BY l.name",
    )?;
    let labels = stmt
        .query_map([&id], |r| r.get::<_, String>(0))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let child_count: i64 = conn.query_row(
        "SELECT COUNT(*) FROM tasks WHERE parent_id = ?1",
        [&id],
        |r| r.get(0),
    )?;
    let assignees = task_assignees(conn, &id)?;
    Ok(Task {
        id,
        project_id: row.get(1)?,
        section_id: row.get(2)?,
        parent_id: row.get(3)?,
        content: row.get(4)?,
        description: row.get(5)?,
        priority: row.get(6)?,
        due_date: row.get(7)?,
        due_time: row.get(8)?,
        recurrence: row.get(9)?,
        completed: row.get::<_, i64>(10)? != 0,
        completed_at: row.get(11)?,
        position: row.get(12)?,
        created_at: row.get(13)?,
        updated_at: row.get(14)?,
        labels,
        child_count,
        assignees,
    })
}

/// A task's assignees, joined from users, ordered by name.
fn task_assignees(conn: &Connection, task_id: &str) -> rusqlite::Result<Vec<User>> {
    let mut stmt = conn.prepare(
        "SELECT u.id, COALESCE(u.email, ''), u.name, u.created_at \
         FROM task_assignees ta JOIN users u ON u.id = ta.user_id \
         WHERE ta.task_id = ?1 ORDER BY u.name",
    )?;
    let rows = stmt.query_map([task_id], |row| {
        Ok(User {
            id: row.get(0)?,
            email: row.get(1)?,
            name: row.get(2)?,
            created_at: row.get(3)?,
        })
    })?;
    Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
}

/// Replace a task's assignees with the given user ids, logging the change.
/// Callers already hold the db lock.
fn set_task_assignees_on(
    conn: &Connection,
    task_id: &str,
    assignee_ids: &[String],
    actor_id: &str,
) -> Result<(), AppError> {
    let project_id: String = conn
        .query_row("SELECT project_id FROM tasks WHERE id = ?1", [task_id], |r| r.get(0))
        .optional()?
        .ok_or(AppError::NotFound("task"))?;
    let task_content: String = conn
        .query_row("SELECT content FROM tasks WHERE id = ?1", [task_id], |r| r.get(0))
        .unwrap_or_default();

    // Old assignees, to detect who is newly assigned.
    let mut stmt = conn.prepare("SELECT user_id FROM task_assignees WHERE task_id = ?1")?;
    let old_ids: Vec<String> = stmt
        .query_map([task_id], |r| r.get::<_, String>(0))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    drop(stmt);
    let old_set: std::collections::HashSet<&str> =
        old_ids.iter().map(|s| s.as_str()).collect();

    conn.execute("DELETE FROM task_assignees WHERE task_id = ?1", [task_id])?;
    for user_id in assignee_ids {
        conn.execute(
            "INSERT OR IGNORE INTO task_assignees (task_id, user_id, assigned_at) VALUES (?1, ?2, ?3)",
            params![task_id, user_id, now()],
        )?;
        // Notify newly assigned users.
        if !old_set.contains(user_id.as_str()) {
            let data = serde_json::json!({ "task_id": task_id, "project_id": project_id }).to_string();
            let _ = conn.execute(
                "INSERT INTO notifications (id, user_id, type, title, body, read, data, created_at) \
                 VALUES (?1, ?2, 'assignment', ?3, ?4, 0, ?5, ?6)",
                params![
                    new_id(),
                    user_id,
                    format!("你被指派了一个任务"),
                    format!("「{}」", task_content),
                    data,
                    now(),
                ],
            );
        }
    }

    let detail = serde_json::json!({ "assignees": assignee_ids }).to_string();
    log_activity_conn(
        conn,
        &project_id,
        actor_id,
        &user_name_of_conn(conn, actor_id),
        "task_assigned",
        Some(task_id),
        None,
        Some(&detail),
    );
    Ok(())
}

fn read_tasks(conn: &Connection, filter: &str) -> Result<Vec<Task>, AppError> {
    let sql = format!(
        "SELECT {} FROM tasks t {} ORDER BY t.completed, t.position, t.created_at",
        TASK_COLUMNS, filter
    );
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map([], |row| row_to_task(conn, row))?;
    let mut out = Vec::new();
    for r in rows {
        out.push(r?);
    }
    Ok(out)
}

fn read_projects(conn: &Connection) -> Result<Vec<Project>, AppError> {
    let mut stmt = conn.prepare(
        "SELECT p.id, p.name, p.color, p.position, p.is_inbox, p.team_id, p.created_at, \
         (SELECT COUNT(*) FROM project_members WHERE project_id = p.id) \
         FROM projects p ORDER BY p.position, p.created_at",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok(Project {
            id: r.get(0)?,
            name: r.get(1)?,
            color: r.get(2)?,
            position: r.get(3)?,
            is_inbox: r.get::<_, i64>(4)? != 0,
            team_id: r.get(5)?,
            member_count: r.get(7)?,
            created_at: r.get(6)?,
        })
    })?;
    Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
}

fn read_project(conn: &Connection, id: &str) -> Result<Project, AppError> {
    conn.query_row(
        "SELECT id, name, color, position, is_inbox, team_id, created_at, \
         (SELECT COUNT(*) FROM project_members WHERE project_id = id) \
         FROM projects WHERE id = ?1",
        [id],
        |r| {
            Ok(Project {
                id: r.get(0)?,
                name: r.get(1)?,
                color: r.get(2)?,
                position: r.get(3)?,
                is_inbox: r.get::<_, i64>(4)? != 0,
                team_id: r.get(5)?,
                member_count: r.get(7)?,
                created_at: r.get(6)?,
            })
        },
    )
    .optional()?
    .ok_or(AppError::NotFound("project"))
}

fn read_sections(conn: &Connection) -> Result<Vec<Section>, AppError> {
    let mut stmt = conn.prepare(
        "SELECT id, project_id, name, position FROM sections ORDER BY position, name",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok(Section {
            id: r.get(0)?,
            project_id: r.get(1)?,
            name: r.get(2)?,
            position: r.get(3)?,
        })
    })?;
    Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
}

fn read_labels(conn: &Connection) -> Result<Vec<Label>, AppError> {
    let mut stmt = conn.prepare("SELECT id, name, color FROM labels ORDER BY name")?;
    let rows = stmt.query_map([], |r| {
        Ok(Label {
            id: r.get(0)?,
            name: r.get(1)?,
            color: r.get(2)?,
        })
    })?;
    Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
}

fn read_users(conn: &Connection) -> Result<Vec<Member>, AppError> {
    let mut stmt = conn.prepare("SELECT id, name FROM users ORDER BY name")?;
    let rows = stmt.query_map([], |r| {
        Ok(Member {
            id: r.get(0)?,
            name: r.get(1)?,
        })
    })?;
    Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
}

fn read_project_memberships(conn: &Connection) -> Result<Vec<ProjectMember>, AppError> {
    let mut stmt = conn.prepare(
        "SELECT pm.project_id, pm.user_id, u.name, pm.role \
         FROM project_members pm JOIN users u ON u.id = pm.user_id \
         ORDER BY pm.project_id, u.name",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok(ProjectMember {
            project_id: r.get(0)?,
            user_id: r.get(1)?,
            name: r.get(2)?,
            role: r.get(3)?,
        })
    })?;
    Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
}

fn read_user(conn: &Connection, filter: &str, arg: &str) -> Result<Option<UserRecord>, AppError> {
    let sql = format!(
        "SELECT id, email, password_hash, name, created_at FROM users {filter}"
    );
    conn.query_row(&sql, [arg], |r| {
        Ok(UserRecord {
            id: r.get(0)?,
            email: r.get(1)?,
            password_hash: r.get(2)?,
            name: r.get(3)?,
            created_at: r.get(4)?,
        })
    })
    .optional()
    .map_err(Into::into)
}

fn read_comment(conn: &Connection, id: &str) -> Result<Comment, AppError> {
    conn.query_row(
        "SELECT c.id, c.task_id, c.user_id, u.name, c.content, c.created_at \
         FROM comments c JOIN users u ON u.id = c.user_id WHERE c.id = ?1",
        [id],
        |row| {
            Ok(Comment {
                id: row.get(0)?,
                task_id: row.get(1)?,
                user_id: row.get(2)?,
                user_name: row.get(3)?,
                content: row.get(4)?,
                created_at: row.get(5)?,
            })
        },
    )
    .optional()?
    .ok_or(AppError::NotFound("comment"))
}

fn inbox_id(conn: &Connection) -> Result<String, AppError> {
    conn.query_row(
        "SELECT id FROM projects WHERE is_inbox = 1 ORDER BY position LIMIT 1",
        [],
        |r| r.get(0),
    )
    .optional()?
    .ok_or_else(|| AppError::BadRequest("没有收件箱项目".into()))
}

/// The display name for a user id, falling back to the id itself.
fn user_name_of_conn(conn: &Connection, user_id: &str) -> String {
    conn.query_row("SELECT name FROM users WHERE id = ?1", [user_id], |r| r.get(0))
        .unwrap_or_else(|_| user_id.to_string())
}

/// The user's email, lowercased and trimmed; empty when unknown (seeded
/// members have no email). Matches how registration normalizes addresses.
fn user_email_of_conn(conn: &Connection, user_id: &str) -> String {
    conn.query_row("SELECT email FROM users WHERE id = ?1", [user_id], |r| r.get::<_, String>(0))
        .optional()
        .ok()
        .flatten()
        .unwrap_or_default()
        .to_lowercase()
}

fn normalize_email(email: &str) -> String {
    email.trim().to_lowercase()
}

/// A minimal email sanity check: local@domain with a non-empty domain.
fn is_valid_email(email: &str) -> bool {
    let Some((local, domain)) = email.split_once('@') else {
        return false;
    };
    !local.is_empty() && !domain.is_empty() && domain.contains('.')
}

/// Whether the invitation was addressed to this user's email.
fn invitation_is_for(conn: &Connection, user_id: &str, invitee_email: &str) -> bool {
    user_email_of_conn(conn, user_id) == invitee_email
}

/// Check that the user is a team member with one of the allowed roles.
/// NotFound when the team itself is absent, Forbidden otherwise.
fn require_team_role(
    conn: &Connection,
    team_id: &str,
    user_id: &str,
    roles: &[&str],
) -> Result<String, AppError> {
    let team: Option<i64> = conn
        .query_row("SELECT 1 FROM teams WHERE id = ?1", [team_id], |r| r.get(0))
        .optional()?;
    if team.is_none() {
        return Err(AppError::NotFound("team"));
    }
    let role: Option<String> = conn
        .query_row(
            "SELECT role FROM team_members WHERE team_id = ?1 AND user_id = ?2",
            params![team_id, user_id],
            |r| r.get(0),
        )
        .optional()?;
    let Some(role) = role else {
        return Err(AppError::Forbidden("你不是该团队的成员".into()));
    };
    if !roles.contains(&role.as_str()) {
        return Err(AppError::Forbidden("团队权限不足".into()));
    }
    Ok(role)
}

fn read_team(conn: &Connection, id: &str) -> Result<Team, AppError> {
    conn.query_row(
        "SELECT id, name, owner_id, created_at FROM teams WHERE id = ?1",
        [id],
        |r| {
            Ok(Team {
                id: r.get(0)?,
                name: r.get(1)?,
                owner_id: r.get(2)?,
                created_at: r.get(3)?,
                role: None,
            })
        },
    )
    .optional()?
    .ok_or(AppError::NotFound("team"))
}

fn read_team_members(conn: &Connection, team_id: &str) -> Result<Vec<TeamMember>, AppError> {
    let mut stmt = conn.prepare(
        "SELECT tm.user_id, u.name, COALESCE(u.email, ''), tm.role, tm.joined_at \
         FROM team_members tm JOIN users u ON u.id = tm.user_id \
         WHERE tm.team_id = ?1 ORDER BY u.name",
    )?;
    let rows = stmt.query_map([team_id], |r| {
        Ok(TeamMember {
            user_id: r.get(0)?,
            name: r.get(1)?,
            email: r.get(2)?,
            role: r.get(3)?,
            joined_at: r.get(4)?,
        })
    })?;
    let mut out = Vec::new();
    for r in rows {
        out.push(r?);
    }
    Ok(out)
}

/// The team's pending invitations, with team and inviter names joined.
fn read_pending_invitations(conn: &Connection, team_id: &str) -> Result<Vec<TeamInvitation>, AppError> {
    let mut stmt = conn.prepare(
        "SELECT i.id, i.team_id, t.name, u.name, i.invitee_email, i.status, i.created_at \
         FROM team_invitations i \
         JOIN teams t ON t.id = i.team_id \
         JOIN users u ON u.id = i.inviter_id \
         WHERE i.team_id = ?1 AND i.status = 'pending' \
         ORDER BY i.created_at",
    )?;
    let rows = stmt.query_map([team_id], |r| {
        Ok(TeamInvitation {
            id: r.get(0)?,
            team_id: r.get(1)?,
            team_name: r.get(2)?,
            inviter_name: r.get(3)?,
            invitee_email: r.get(4)?,
            status: r.get(5)?,
            created_at: r.get(6)?,
        })
    })?;
    let mut out = Vec::new();
    for r in rows {
        out.push(r?);
    }
    Ok(out)
}

fn read_invitation(conn: &Connection, id: &str) -> Result<TeamInvitation, AppError> {
    conn.query_row(
        "SELECT i.id, i.team_id, t.name, u.name, i.invitee_email, i.status, i.created_at \
         FROM team_invitations i \
         JOIN teams t ON t.id = i.team_id \
         JOIN users u ON u.id = i.inviter_id \
         WHERE i.id = ?1",
        [id],
        |r| {
            Ok(TeamInvitation {
                id: r.get(0)?,
                team_id: r.get(1)?,
                team_name: r.get(2)?,
                inviter_name: r.get(3)?,
                invitee_email: r.get(4)?,
                status: r.get(5)?,
                created_at: r.get(6)?,
            })
        },
    )
    .optional()?
    .ok_or(AppError::NotFound("invitation"))
}

/// Same as `DbInner::log_activity`, for callers that already hold the lock.
fn log_activity_conn(
    conn: &Connection,
    project_id: &str,
    user_id: &str,
    user_name: &str,
    action: &str,
    task_id: Option<&str>,
    task_content: Option<&str>,
    detail: Option<&str>,
) {
    let _ = conn.execute(
        "INSERT INTO activity_log (id, project_id, user_id, user_name, action, task_id, task_content, detail, created_at) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        params![
            new_id(),
            project_id,
            user_id,
            user_name,
            action,
            task_id,
            task_content,
            detail,
            now(),
        ],
    );
}

fn max_position(conn: &Connection, project_id: &str) -> f64 {
    conn.query_row(
        "SELECT COALESCE(MAX(position), 0) + 1 FROM tasks WHERE project_id = ?1",
        [project_id],
        |r| r.get(0),
    )
    .unwrap_or(1.0)
}
