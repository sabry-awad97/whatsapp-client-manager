//! Bot lifecycle helpers used by commands and the plugin init hook.

use std::path::PathBuf;
use std::sync::Arc;

use tauri::{AppHandle, Manager, Runtime};
use wa_rs::bot::Bot;
use wa_rs_sqlite_storage::SqliteStore;
use wa_rs_tokio_transport::TokioWebSocketTransportFactory;
use wa_rs_ureq_http::UreqHttpClient;

use crate::{error::Error, events, state::WhatsAppState};

// ---- Path helpers --------------------------------------------------------

pub fn app_local_data<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, Error> {
    let dir = app
        .path()
        .app_local_data_dir()
        .map_err(|e| Error::Wa(anyhow::anyhow!("app_local_data_dir: {e}")))?;
    std::fs::create_dir_all(&dir)?;
    Ok(dir)
}

/// Shared SQLite file for all accounts.
pub fn db_path<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, Error> {
    Ok(app_local_data(app)?.join("whatsapp.db"))
}

/// Account registry JSON file.
pub fn registry_path<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, Error> {
    Ok(app_local_data(app)?.join("accounts.json"))
}

// ---- Bot lifecycle -------------------------------------------------------

/// Build a `wa_rs::Bot` for `device_id`, register its client in
/// [`WhatsAppState`], and start the run loop on Tauri's Tokio runtime.
///
/// `device_id` is `i32` to match `SqliteStore::new_for_device` exactly.
pub async fn spawn_bot<R: Runtime + 'static>(
    app: AppHandle<R>,
    db_path: PathBuf,
    device_id: i32,
) -> Result<(), Error> {
    log::info!("device {device_id}: opening {}", db_path.display());

    let backend = Arc::new(
        SqliteStore::new_for_device(db_path.to_string_lossy().as_ref(), device_id)
            .await
            .map_err(|e| Error::Wa(anyhow::anyhow!("sqlite init device {device_id}: {e}")))?,
    );

    let app_ev = app.clone();
    let mut bot = Bot::builder()
        .with_backend(backend)
        .with_transport_factory(TokioWebSocketTransportFactory::new())
        .with_http_client(UreqHttpClient::new())
        .skip_history_sync()
        .on_event(move |event, _client| {
            let app = app_ev.clone();
            async move { events::dispatch(&app, device_id, event); }
        })
        .build()
        .await?;

    let client = bot.client();
    app.state::<WhatsAppState>().insert(device_id, client);
    log::info!("device {device_id}: bot built, starting run loop");

    let app_cleanup = app.clone();
    tauri::async_runtime::spawn(async move {
        match bot.run().await {
            Ok(handle) => {
                if let Err(e) = handle.await {
                    log::error!("device {device_id}: run loop error: {e:?}");
                } else {
                    log::info!("device {device_id}: run loop exited cleanly");
                }
            }
            Err(e) => log::error!("device {device_id}: failed to start: {e:?}"),
        }
        app_cleanup.state::<WhatsAppState>().remove(device_id);
    });

    Ok(())
}
