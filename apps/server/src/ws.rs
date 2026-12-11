//! WebSocket real-time sync.
//!
//! A client opens `GET /api/ws` (token as a query param or Authorization
//! header), sends `{"type":"subscribe","project_id":"..."}` and then receives
//! one `update` message per store change in that project. The hub fans each
//! broadcast out to every subscriber; handlers publish with `WsHub::broadcast`,
//! which never blocks the request that published.

use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex};

use axum::extract::{Query, State};
use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::http::HeaderMap;
use axum::response::IntoResponse;
use serde::{Deserialize, Serialize};
use tokio::sync::broadcast;

use crate::auth::{self, UserId};
use crate::error::AppError;
use crate::routes::AppState;
use crate::store::Db;

/// Wire format shared by both directions of the socket.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WsMessage {
    #[serde(rename = "type")]
    pub kind: String,
    pub event: Option<String>,
    pub data: Option<serde_json::Value>,
    pub user_id: Option<UserId>,
}

impl WsMessage {
    fn connected(user_id: &UserId) -> Self {
        WsMessage {
            kind: "connected".into(),
            event: None,
            data: None,
            user_id: Some(user_id.clone()),
        }
    }

    fn update(event: &str, data: serde_json::Value) -> Self {
        WsMessage {
            kind: "update".into(),
            event: Some(event.into()),
            data: Some(data),
            user_id: None,
        }
    }
}

#[derive(Default)]
struct HubInner {
    /// project_id -> senders of the connections subscribed to it
    subscribers: HashMap<String, Vec<broadcast::Sender<WsMessage>>>,
}

/// Fan-out point for project updates. Cheap to clone; shared by the app.
#[derive(Clone, Default)]
pub struct WsHub {
    inner: Arc<Mutex<HubInner>>,
}

impl WsHub {
    pub fn new() -> Self {
        Self::default()
    }

    /// Register a connection's sender for a project.
    pub fn subscribe(&self, project_id: &str, tx: &broadcast::Sender<WsMessage>) {
        let mut inner = self.inner.lock().expect("hub mutex poisoned");
        let vec = inner.subscribers.entry(project_id.to_string()).or_default();
        if !vec.iter().any(|s| s.same_channel(tx)) {
            vec.push(tx.clone());
        }
    }

    /// Drop a connection's sender from a project.
    pub fn unsubscribe(&self, project_id: &str, tx: &broadcast::Sender<WsMessage>) {
        let mut inner = self.inner.lock().expect("hub mutex poisoned");
        if let Some(vec) = inner.subscribers.get_mut(project_id) {
            vec.retain(|s| !s.same_channel(tx));
        }
    }

    /// Hand a message to every subscriber of a project. Fire-and-forget: a
    /// silent or lagging client never holds up the handler that published.
    pub fn broadcast(&self, project_id: &str, event: &str, data: serde_json::Value) {
        let senders: Vec<_> = self
            .inner
            .lock()
            .expect("hub mutex poisoned")
            .subscribers
            .get(project_id)
            .cloned()
            .unwrap_or_default();
        let msg = WsMessage::update(event, data);
        for tx in senders {
            let _ = tx.send(msg.clone());
        }
    }
}

/// `GET /api/ws` — upgrades to a WebSocket once the token checks out.
pub async fn ws_socket(
    State(state): State<AppState>,
    Query(params): Query<WsAuthQuery>,
    headers: HeaderMap,
    ws: WebSocketUpgrade,
) -> Result<impl IntoResponse, AppError> {
    // Browsers cannot set request headers on a ws handshake, so the token
    // may also arrive as a query param.
    let user_id = params
        .token
        .or_else(|| auth::bearer_token(&headers))
        .as_deref()
        .and_then(auth::verify_token)
        .ok_or_else(|| AppError::Unauthorized("WebSocket 连接需要有效的 token".into()))?;
    Ok(ws.on_upgrade(move |socket| handle_socket(socket, state.hub.clone(), state.db.clone(), user_id)))
}

#[derive(Debug, Deserialize)]
pub struct WsAuthQuery {
    /// JWT, passed as a query param because browsers cannot set request
    /// headers on a WebSocket handshake.
    pub token: Option<String>,
}

/// One client's view of the socket: relays hub broadcasts to the socket and
/// applies subscribe/unsubscribe commands from the client.
async fn handle_socket(mut socket: WebSocket, hub: WsHub, db: Db, user_id: UserId) {
    let (tx, mut rx) = broadcast::channel::<WsMessage>(128);

    // Announce the connection.
    let hello = serde_json::to_string(&WsMessage::connected(&user_id)).unwrap_or_default();
    if socket.send(Message::Text(hello)).await.is_err() {
        return;
    }

    let mut subscribed: HashSet<String> = HashSet::new();

    loop {
        tokio::select! {
            incoming = socket.recv() => {
                match incoming {
                    Some(Ok(Message::Text(text))) => {
                        // Bad frames are ignored; the client can recover.
                        let _ = handle_client_message(&text, &hub, &db, &user_id, &tx, &mut subscribed).await;
                    }
                    Some(Ok(Message::Close(_))) | None => break,
                    Some(Ok(_)) => {} // ping/pong frames are handled by axum
                    Some(Err(_)) => break,
                }
            }
            outgoing = rx.recv() => {
                match outgoing {
                    Ok(msg) => {
                        let text = serde_json::to_string(&msg).unwrap_or_default();
                        if socket.send(Message::Text(text))
                            .await
                            .is_err()
                        {
                            break;
                        }
                    }
                    // Channel closed or the client lagged past the buffer.
                    Err(_) => break,
                }
            }
        }
    }

    for project_id in subscribed {
        hub.unsubscribe(&project_id, &tx);
    }
}

#[derive(Debug, Deserialize)]
struct ClientMessage {
    #[serde(rename = "type")]
    kind: String,
    project_id: Option<String>,
}

async fn handle_client_message(
    text: &str,
    hub: &WsHub,
    db: &Db,
    user_id: &UserId,
    tx: &broadcast::Sender<WsMessage>,
    subscribed: &mut HashSet<String>,
) -> Result<(), AppError> {
    let msg: ClientMessage = serde_json::from_str(text)?;
    match msg.kind.as_str() {
        "subscribe" => {
            let project_id = msg
                .project_id
                .as_deref()
                .filter(|p| !p.trim().is_empty())
                .ok_or_else(|| AppError::BadRequest("subscribe 需要 project_id".into()))?;
            // Only project members may subscribe to a project's task feed.
            if !db.is_project_member(project_id, user_id).unwrap_or(false) {
                return Err(AppError::Forbidden("你不是该项目的成员".into()));
            }
            hub.subscribe(project_id, tx);
            subscribed.insert(project_id.to_string());
            Ok(())
        }
        "unsubscribe" => {
            if let Some(project_id) = msg
                .project_id
                .as_deref()
                .filter(|p| !p.trim().is_empty())
            {
                hub.unsubscribe(project_id, tx);
                subscribed.remove(project_id);
            }
            Ok(())
        }
        other => Err(AppError::BadRequest(format!("未知的 WebSocket 消息类型: {other}"))),
    }
}
