//! Bot lifecycle helpers used by commands and the plugin init hook.

use std::path::PathBuf;
use std::sync::Arc;

use tauri::{AppHandle, Manager};
use wa_rs::bot::Bot;
use wa_rs_sqlite_storage::SqliteStore;
use wa_rs_tokio_transport::TokioWebSocketTransportFactory;
use wa_rs_ureq_http::UreqHttpClient;

use crate::{config::Config, error::Error, events, state::WhatsAppState};

// ---- Path helpers --------------------------------------------------------

pub fn app_local_data(app: &AppHandle<tauri::Wry>) -> Result<PathBuf, Error> {
    let dir = app
        .path()
        .app_local_data_dir()
        .map_err(|e| Error::Wa(anyhow::anyhow!("app_local_data_dir: {e}")))?;
    std::fs::create_dir_all(&dir)?;
    Ok(dir)
}

/// Shared SQLite file for all accounts.
///
/// # Platform-specific default paths
///
/// - **Windows**: `C:\Users\{username}\AppData\Local\com.tauri.dev\whatsapp.db`
/// - **macOS**: `~/Library/Application Support/com.tauri.dev/whatsapp.db`
/// - **Linux**: `~/.local/share/com.tauri.dev/whatsapp.db`
///
/// The actual path depends on the app identifier configured in `tauri.conf.json`.
///
/// # Custom paths
///
/// You can override the default path by providing a custom path in the plugin configuration:
///
/// ```rust
/// let config = Config::builder()
///     .db_path("/custom/path/whatsapp.db")
///     .build();
/// ```
pub fn db_path(app: &AppHandle<tauri::Wry>) -> Result<PathBuf, Error> {
    // Check if custom path is configured
    if let Some(config) = app.try_state::<Config>() {
        if let Some(custom_path) = &config.db_path {
            // Ensure parent directory exists
            if let Some(parent) = custom_path.parent() {
                std::fs::create_dir_all(parent)?;
            }
            return Ok(custom_path.clone());
        }
    }

    // Fall back to default path
    Ok(app_local_data(app)?.join("whatsapp.db"))
}

/// Account registry JSON file.
///
/// # Platform-specific default paths
///
/// - **Windows**: `C:\Users\{username}\AppData\Local\com.tauri.dev\accounts.json`
/// - **macOS**: `~/Library/Application Support/com.tauri.dev/accounts.json`
/// - **Linux**: `~/.local/share/com.tauri.dev/accounts.json`
///
/// The actual path depends on the app identifier configured in `tauri.conf.json`.
///
/// # Custom paths
///
/// You can override the default path by providing a custom path in the plugin configuration:
///
/// ```rust
/// let config = Config::builder()
///     .registry_path("/custom/path/accounts.json")
///     .build();
/// ```
pub fn registry_path(app: &AppHandle<tauri::Wry>) -> Result<PathBuf, Error> {
    // Check if custom path is configured
    if let Some(config) = app.try_state::<Config>() {
        if let Some(custom_path) = &config.registry_path {
            // Ensure parent directory exists
            if let Some(parent) = custom_path.parent() {
                std::fs::create_dir_all(parent)?;
            }
            return Ok(custom_path.clone());
        }
    }

    // Fall back to default path
    Ok(app_local_data(app)?.join("accounts.json"))
}

// ---- Bot lifecycle -------------------------------------------------------

/// Build a `wa_rs::Bot` for `device_id`, register its client in
/// [`WhatsAppState`], and start the run loop on Tauri's Tokio runtime.
///
/// `device_id` is `i32` to match `SqliteStore::new_for_device` exactly.
pub async fn spawn_bot(
    app: AppHandle<tauri::Wry>,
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
            async move {
                events::dispatch(&app, device_id, event);
            }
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
