//! Routes-level integration tests: the authorization regression net.
//!
//! These tests exercise the HTTP layer end-to-end via `Router::oneshot`,
//! verifying that member-scoped authorization is enforced (B1) and that
//! anonymous access to protected routes is rejected (401).

use axum::body::Body;
use axum::http::{Request, StatusCode};
use axum::Router;
use http::Method;
use serde_json::json;
use todoist_server::routes::router;
use todoist_server::store::DbInner;
use todoist_server::ws::WsHub;
use tower::ServiceExt;

fn app() -> Router {
    std::env::set_var("TODOIST_JWT_SECRET", "test-secret-routes");
    let db = DbInner::in_memory().unwrap();
    router(db, WsHub::new())
}

async fn call(
    router: &Router,
    method: Method,
    path: &str,
    token: Option<&str>,
    body: Option<serde_json::Value>,
) -> (StatusCode, serde_json::Value) {
    let mut builder = Request::builder().method(method).uri(path);
    if let Some(token) = token {
        builder = builder.header("Authorization", format!("Bearer {token}"));
    }
    let request = if let Some(body) = body {
        builder
            .header("Content-Type", "application/json")
            .body(Body::from(serde_json::to_vec(&body).unwrap()))
            .unwrap()
    } else {
        builder.body(Body::empty()).unwrap()
    };
    let response = router.clone().oneshot(request).await.unwrap();
    let status = response.status();
    let bytes = axum::body::to_bytes(response.into_body(), usize::MAX).await.unwrap();
    let json: serde_json::Value = if bytes.is_empty() {
        serde_json::Value::Null
    } else {
        serde_json::from_slice(&bytes).unwrap_or(serde_json::Value::Null)
    };
    (status, json)
}

/// Send a multipart/form-data request (for attachment upload tests).
async fn call_multipart(
    router: &Router,
    method: Method,
    path: &str,
    token: Option<&str>,
) -> StatusCode {
    let mut builder = Request::builder().method(method).uri(path);
    if let Some(token) = token {
        builder = builder.header("Authorization", format!("Bearer {token}"));
    }
    // Minimal multipart body with one file field.
    let boundary = "----testboundary123";
    let body_str = format!(
        "--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"test.txt\"\r\nContent-Type: text/plain\r\n\r\nhello\r\n--{boundary}--\r\n"
    );
    let body = Body::from(body_str);
    let request = builder
        .header("Content-Type", format!("multipart/form-data; boundary={boundary}"))
        .body(body)
        .unwrap();
    let response = router.clone().oneshot(request).await.unwrap();
    response.status()
}

async fn register(
    router: &Router,
    email: &str,
) -> (String, String) {
    let (status, body) = call(
        router,
        Method::POST,
        "/api/auth/register",
        None,
        Some(json!({ "email": email, "password": "password123", "name": email })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "register failed: {body}");
    let token = body["token"].as_str().unwrap().to_string();
    let user_id = body["user"]["id"].as_str().unwrap().to_string();
    (user_id, token)
}

async fn create_project(
    router: &Router,
    token: &str,
    name: &str,
) -> String {
    let (status, body) = call(
        router,
        Method::POST,
        "/api/projects",
        Some(token),
        Some(json!({ "name": name })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "create_project failed: {body}");
    body["id"].as_str().unwrap().to_string()
}

async fn create_task(
    router: &Router,
    token: &str,
    project_id: &str,
    content: &str,
) -> String {
    let (status, body) = call(
        router,
        Method::POST,
        "/api/tasks",
        Some(token),
        Some(json!({ "content": content, "project_id": project_id })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "create_task failed: {body}");
    body["id"].as_str().unwrap().to_string()
}

// ---------------------------------------------------------------- tests

#[tokio::test]
async fn anonymous_cannot_read_snapshot() {
    let app = app();
    let (status, _) = call(&app, Method::GET, "/api/snapshot", None, None).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn anonymous_cannot_list_tasks() {
    let app = app();
    let (status, _) = call(&app, Method::GET, "/api/tasks", None, None).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn anonymous_cannot_read_project_activity() {
    let app = app();
    let (status, _) = call(
        &app,
        Method::GET,
        "/api/projects/work/activity",
        None,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn anonymous_cannot_create_tasks() {
    let app = app();
    let (status, _) = call(
        &app,
        Method::POST,
        "/api/tasks",
        None,
        Some(json!({ "content": "test" })),
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn user_b_cannot_access_user_a_tasks() {
    let app = app();
    let (_a, token_a) = register(&app, "alice@test.com").await;
    let project = create_project(&app, &token_a, "Alice's Project").await;
    let task = create_task(&app, &token_a, &project, "Alice's task").await;

    let (_b, token_b) = register(&app, "bob@test.com").await;

    // B cannot read A's task.
    let (status, _) = call(
        &app,
        Method::GET,
        &format!("/api/tasks/{task}"),
        Some(&token_b),
        None,
    )
    .await;
    assert!(
        status == StatusCode::FORBIDDEN || status == StatusCode::NOT_FOUND,
        "B should not read A's task, got {status}"
    );

    // B cannot patch A's task.
    let (status, _) = call(
        &app,
        Method::PATCH,
        &format!("/api/tasks/{task}"),
        Some(&token_b),
        Some(json!({ "content": "hijacked" })),
    )
    .await;
    assert!(
        status == StatusCode::FORBIDDEN || status == StatusCode::NOT_FOUND,
        "B should not patch A's task, got {status}"
    );

    // B cannot delete A's task.
    let (status, _) = call(
        &app,
        Method::DELETE,
        &format!("/api/tasks/{task}"),
        Some(&token_b),
        None,
    )
    .await;
    assert!(
        status == StatusCode::FORBIDDEN || status == StatusCode::NOT_FOUND,
        "B should not delete A's task, got {status}"
    );
}

#[tokio::test]
async fn user_b_cannot_access_user_a_project() {
    let app = app();
    let (_a, token_a) = register(&app, "alice@test.com").await;
    let project = create_project(&app, &token_a, "Alice's Project").await;

    let (_b, token_b) = register(&app, "bob@test.com").await;

    // B cannot patch A's project.
    let (status, _) = call(
        &app,
        Method::PATCH,
        &format!("/api/projects/{project}"),
        Some(&token_b),
        Some(json!({ "name": "hijacked" })),
    )
    .await;
    assert!(status == StatusCode::FORBIDDEN || status == StatusCode::NOT_FOUND);

    // B cannot delete A's project.
    let (status, _) = call(
        &app,
        Method::DELETE,
        &format!("/api/projects/{project}"),
        Some(&token_b),
        None,
    )
    .await;
    assert!(status == StatusCode::FORBIDDEN || status == StatusCode::NOT_FOUND);

    // B cannot list A's project members.
    let (status, _) = call(
        &app,
        Method::GET,
        &format!("/api/projects/{project}/members"),
        Some(&token_b),
        None,
    )
    .await;
    assert!(status == StatusCode::FORBIDDEN || status == StatusCode::NOT_FOUND);

    // B cannot add a member to A's project.
    let (status, _) = call(
        &app,
        Method::POST,
        &format!("/api/projects/{project}/members"),
        Some(&token_b),
        Some(json!({ "user_id": "me", "role": "owner" })),
    )
    .await;
    assert!(status == StatusCode::FORBIDDEN || status == StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn user_b_cannot_read_user_a_comments() {
    let app = app();
    let (_a, token_a) = register(&app, "alice@test.com").await;
    let project = create_project(&app, &token_a, "Alice's Project").await;
    let task = create_task(&app, &token_a, &project, "Alice's task").await;

    // A adds a comment.
    let (status, _) = call(
        &app,
        Method::POST,
        &format!("/api/tasks/{task}/comments"),
        Some(&token_a),
        Some(json!({ "content": "Alice.s comment" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    let (_b, token_b) = register(&app, "bob@test.com").await;

    // B cannot read A's comments.
    let (status, _) = call(
        &app,
        Method::GET,
        &format!("/api/tasks/{task}/comments"),
        Some(&token_b),
        None,
    )
    .await;
    assert!(status == StatusCode::FORBIDDEN || status == StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn user_b_cannot_read_user_a_activity() {
    let app = app();
    let (_a, token_a) = register(&app, "alice@test.com").await;
    let project = create_project(&app, &token_a, "Alice's Project").await;

    let (_b, token_b) = register(&app, "bob@test.com").await;

    let (status, _) = call(
        &app,
        Method::GET,
        &format!("/api/projects/{project}/activity"),
        Some(&token_b),
        None,
    )
    .await;
    assert!(status == StatusCode::FORBIDDEN || status == StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn user_a_can_access_own_data() {
    let app = app();
    let (_a, token_a) = register(&app, "alice@test.com").await;
    let project = create_project(&app, &token_a, "Alice's Project").await;
    let _task = create_task(&app, &token_a, &project, "Alice's task").await;

    // A can read own snapshot.
    let (status, _) = call(&app, Method::GET, "/api/snapshot", Some(&token_a), None).await;
    assert_eq!(status, StatusCode::OK);

    // A can read own tasks.
    let (status, _) = call(&app, Method::GET, "/api/tasks", Some(&token_a), None).await;
    assert_eq!(status, StatusCode::OK);

    // A can read own project activity.
    let (status, _) = call(
        &app,
        Method::GET,
        &format!("/api/projects/{project}/activity"),
        Some(&token_a),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
}

#[tokio::test]
async fn login_rate_limit_triggers_after_repeated_failures() {
    let app = app();
    let (_a, _token_a) = register(&app, "alice@test.com").await;

    // Fail login 5 times, then the 6th should be locked out.
    for _ in 0..5 {
        let (status, _) = call(
            &app,
            Method::POST,
            "/api/auth/login",
            None,
            Some(json!({ "email": "alice@test.com", "password": "wrong" })),
        )
        .await;
        assert_eq!(status, StatusCode::UNAUTHORIZED);
    }
    let (status, _) = call(
        &app,
        Method::POST,
        "/api/auth/login",
        None,
        Some(json!({ "email": "alice@test.com", "password": "wrong" })),
    )
    .await;
    assert_eq!(status, StatusCode::TOO_MANY_REQUESTS);
}

#[tokio::test]
async fn invalid_token_is_rejected() {
    let app = app();
    let (status, _) = call(
        &app,
        Method::GET,
        "/api/snapshot",
        Some("not-a-valid-token"),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
}

// ---------------------------------------------------------------- F-1/F-2 regression

#[tokio::test]
async fn user_b_cannot_upload_attachment_to_user_a_task() {
    let app = app();
    let (_a, token_a) = register(&app, "alice@test.com").await;
    let project = create_project(&app, &token_a, "Alice's Project").await;
    let task = create_task(&app, &token_a, &project, "Alice's task").await;

    let (_b, token_b) = register(&app, "bob@test.com").await;

    // B 向 A 的任务上传附件 → 403
    let status = call_multipart(
        &app,
        Method::POST,
        &format!("/api/tasks/{task}/attachments"),
        Some(&token_b),
    )
    .await;
    assert!(
        status == StatusCode::FORBIDDEN || status == StatusCode::NOT_FOUND,
        "B should not upload to A's task, got {status}"
    );
}

#[tokio::test]
async fn user_a_cannot_patch_task_into_user_b_project() {
    let app = app();
    let (_a, token_a) = register(&app, "alice@test.com").await;
    let project_a = create_project(&app, &token_a, "Alice's Project").await;
    let task = create_task(&app, &token_a, &project_a, "Alice's task").await;

    let (_b, token_b) = register(&app, "bob@test.com").await;
    let project_b = create_project(&app, &token_b, "Bob's Project").await;

    // A 尝试把任务 PATCH 到 B 的项目 → 403/404
    let (status, _) = call(
        &app,
        Method::PATCH,
        &format!("/api/tasks/{task}"),
        Some(&token_a),
        Some(json!({ "project_id": project_b })),
    )
    .await;
    assert!(
        status == StatusCode::FORBIDDEN || status == StatusCode::NOT_FOUND,
        "A should not move task into B's project, got {status}"
    );
}
