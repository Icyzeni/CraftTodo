use std::net::SocketAddr;

use todoist_server::store::DbInner;
use todoist_server::ws::WsHub;

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    // Refuse to run with an unset/insecure JWT secret: tokens signed with a
    // hardcoded fallback could be forged by anyone who read the source.
    if std::env::var("TODOIST_JWT_SECRET").is_err() {
        panic!("TODOIST_JWT_SECRET 环境变量未设置，服务无法启动");
    }

    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "info,tower_http=warn".into()),
        )
        .init();

    let db_path = std::env::var("TODOIST_DB").unwrap_or_else(|_| "todoist.db".into());
    let db = DbInner::open(&db_path)?;
    let hub = WsHub::new();
    let app = todoist_server::router(db, hub);

    let port: u16 = std::env::var("PORT")
        .ok()
        .and_then(|p| p.parse().ok())
        .unwrap_or(8787);
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    let listener = tokio::net::TcpListener::bind(addr).await?;
    tracing::info!("todoist-server listening on http://{addr} (db: {db_path})");
    axum::serve(listener, app).await?;
    Ok(())
}
