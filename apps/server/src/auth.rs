//! User authentication: bcrypt password hashing and JWT bearer tokens.
//!
//! Tokens carry the user id (`sub` claim) and live for 7 days. The signing
//! secret comes from `TODOIST_JWT_SECRET`; the server refuses to start
//! without it rather than falling back to an insecure default.

use async_trait::async_trait;
use axum::extract::{FromRequestParts, State};
use axum::http::request::Parts;
use axum::http::HeaderMap;
use axum::Json;
use jsonwebtoken::{decode, encode, DecodingKey, EncodingKey, Header, Validation};
use serde::{Deserialize, Serialize};

use crate::error::AppError;
use crate::model::{AuthResponse, LoginInput, RegisterInput, User};
use crate::routes::AppState;

/// The subject of a token: the user id.
pub type UserId = String;

const TOKEN_TTL_SECS: u64 = 7 * 24 * 3600;

/// Claims carried inside the JWT.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Claims {
    pub sub: UserId,
    pub iat: usize,
    pub exp: usize,
}

fn secret() -> String {
    std::env::var("TODOIST_JWT_SECRET").unwrap_or_else(|_| {
        panic!("TODOIST_JWT_SECRET 环境变量未设置，服务无法启动")
    })
}

/// bcrypt hash of a plaintext password.
pub fn hash_password(plain: &str) -> Result<String, AppError> {
    Ok(bcrypt::hash(plain, bcrypt::DEFAULT_COST)?)
}

/// Check a plaintext password against a stored bcrypt hash.
pub fn verify_password(plain: &str, hash: &str) -> bool {
    bcrypt::verify(plain, hash).unwrap_or(false)
}

/// Issue a JWT valid for 7 days.
pub fn create_token(user_id: &str) -> Result<String, AppError> {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(|e| AppError::BadRequest(e.to_string()))?
        .as_secs();
    let claims = Claims {
        sub: user_id.to_string(),
        iat: now as usize,
        exp: (now + TOKEN_TTL_SECS) as usize,
    };
    Ok(encode(
        &Header::default(),
        &claims,
        &EncodingKey::from_secret(secret().as_bytes()),
    )?)
}

/// Verify a JWT and return the user id it was issued for.
pub fn verify_token(token: &str) -> Option<UserId> {
    decode::<Claims>(
        token,
        &DecodingKey::from_secret(secret().as_bytes()),
        &Validation::default(),
    )
    .ok()
    .map(|data| data.claims.sub)
}

/// Extract the bearer token from an `Authorization` header.
pub fn bearer_token(headers: &HeaderMap) -> Option<String> {
    let value = headers.get(axum::http::header::AUTHORIZATION)?.to_str().ok()?;
    value
        .split_whitespace()
        .nth(1)
        .filter(|token| !token.is_empty())
        .map(str::to_string)
}

// ---------------------------------------------------------------- routes

/// `POST /api/auth/register` { email, password, name } -> { user, token }
pub async fn register(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<RegisterInput>,
) -> Result<Json<AuthResponse>, AppError> {
    // Rate limit: max 5 registrations per IP per 60s.
    // 生产环境反向代理应设置 X-Forwarded-For；直连场景回退到 "unknown"。
    let ip = headers
        .get("x-forwarded-for")
        .and_then(|v| v.to_str().ok())
        .map(|s| s.split(',').next().unwrap_or(s).trim().to_string())
        .unwrap_or_else(|| "unknown".to_string());
    let rk = format!("register:{ip}");
    if !state.limiter.touch(&rk, 60, 5) {
        return Err(AppError::TooManyRequests("注册过于频繁，请稍后再试".into()));
    }
    let email = normalize_email(&input.email);
    if !email.contains('@') {
        return Err(AppError::BadRequest("邮箱格式不正确".into()));
    }
    if input.password.chars().count() < 6 {
        return Err(AppError::BadRequest("密码至少需要 6 个字符".into()));
    }
    let name = input.name.clone().unwrap_or_else(|| email.clone());
    let user = state.call(move |db| db.create_user(&email, &input.password, &name)).await?;
    let token = create_token(&user.id)?;
    Ok(Json(AuthResponse { user, token }))
}

/// `POST /api/auth/login` { email, password } -> { user, token }
pub async fn login(
    State(state): State<AppState>,
    Json(input): Json<LoginInput>,
) -> Result<Json<AuthResponse>, AppError> {
    let email = normalize_email(&input.email);
    // Rate limit: lockout after 5 failures in 300s; cap total attempts at 20/60s.
    // 全局维度：防止分布式撞库（不同 email 共享全局尝试上限）。
    if !state.limiter.touch("login:global", 60, 100) {
        return Err(AppError::TooManyRequests("登录尝试过于频繁，请稍后再试".into()));
    }
    let email_key = format!("login:{email}");
    let fail_key = format!("loginfail:{email}");
    let failures = state.limiter.count(&fail_key, 300);
    if failures >= 5 {
        return Err(AppError::TooManyRequests("登录失败次数过多，请 5 分钟后再试".into()));
    }
    if !state.limiter.touch(&email_key, 60, 20) {
        return Err(AppError::TooManyRequests("登录尝试过于频繁，请稍后再试".into()));
    }
    let record = state
        .call(move |db| db.get_user_by_email(&email))
        .await?
        .ok_or_else(|| AppError::Unauthorized("邮箱或密码不正确".into()))?;
    // bcrypt verify 在 spawn_blocking 中执行，避免阻塞 async runtime。
    let pw = input.password.clone();
    let hash = record.password_hash.clone();
    let valid = state
        .call(move |_db| Ok(crate::auth::verify_password(&pw, &hash)))
        .await?;
    if !valid {
        state.limiter.record_failure(&fail_key);
        return Err(AppError::Unauthorized("邮箱或密码不正确".into()));
    }
    let token = create_token(&record.id)?;
    Ok(Json(AuthResponse {
        user: record.to_public(),
        token,
    }))
}

/// `GET /api/auth/me` — the caller identified by their bearer token.
pub async fn me(
    State(state): State<AppState>,
    AuthUser(user_id): AuthUser,
) -> Result<Json<User>, AppError> {
    let record = state
        .call(move |db| db.get_user_by_id(&user_id))
        .await?
        .ok_or_else(|| AppError::Unauthorized("用户不存在".into()))?;
    Ok(Json(record.to_public()))
}

fn normalize_email(email: &str) -> String {
    email.trim().to_lowercase()
}

// ---------------------------------------------------------------- extractor

/// Extractor for routes that require a logged-in user. Validates the
/// `Authorization: Bearer <token>` header, inserts the user id into request
/// extensions and hands it to the handler.
#[derive(Debug, Clone)]
pub struct AuthUser(pub UserId);

#[async_trait]
impl<S> FromRequestParts<S> for AuthUser
where
    S: Send + Sync,
{
    type Rejection = AppError;

    async fn from_request_parts(parts: &mut Parts, _state: &S) -> Result<Self, Self::Rejection> {
        let user_id = bearer_token(&parts.headers)
            .as_deref()
            .and_then(verify_token)
            .ok_or_else(|| AppError::Unauthorized("缺少或无效的登录凭证".into()))?;
        parts.extensions.insert(AuthUser(user_id.clone()));
        Ok(AuthUser(user_id))
    }
}
