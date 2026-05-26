//! Bot lifecycle and shared state.
//!
//! [`WaState`] is registered with `tauri::Builder::manage` and holds the
//! [`Arc<wa_rs::Client>`] once the bot has booted. [`spawn_bot`] is called
//! from `setup` to build the [`wa_rs::bot::Bot`] and start its run loop on
//! Tauri's existing Tokio runtime.

use std::path::PathBuf;
use std::sync::Arc;

use tauri::{AppHandle, Manager};
use tokio::sync::OnceCell;

use wa_rs::bot::Bot;
use wa_rs::Client;
use wa_rs_sqlite_storage::SqliteStore;
use wa_rs_tokio_transport::TokioWebSocketTransportFactory;
use wa_rs_ureq_http::UreqHttpClient;

use crate::error::AppError;
use crate::whatsapp::events;

/// Shared, thread-safe handle to the live WhatsApp `Client`.
///
/// The inner [`OnceCell`] is filled exactly once, when [`spawn_bot`]
/// completes the `Bot::builder().build()` call. Tauri commands invoked
/// before that point will see [`AppError::NotReady`].
#[derive(Default)]
pub struct WaState {
    inner: OnceCell<Arc<Client>>,
}

impl WaState {
    pub fn new() -> Self {
        Self::default()
    }

    /// Cheap clone of the client `Arc`, or `None` if the bot has not booted.
    pub fn client(&self) -> Option<Arc<Client>> {
        self.inner.get().cloned()
    }

    /// Borrow the client or surface a clean error to the IPC layer.
    pub fn client_or_err(&self) -> Result<Arc<Client>, AppError> {
        self.inner.get().cloned().ok_or(AppError::NotReady)
    }

    pub(crate) fn install(&self, client: Arc<Client>) -> Result<(), Arc<Client>> {
        // tokio::sync::OnceCell::set returns SetError; map back to the
        // payload so callers don't need to depend on tokio's error type.
        self.inner.set(client).map_err(|e| match e {
            tokio::sync::SetError::AlreadyInitializedError(c) => c,
            tokio::sync::SetError::InitializingError(c) => c,
        })
    }
}

/// Build the [`Bot`], install the [`Arc<Client>`] into [`WaState`], and
/// spawn the run loop on Tauri's Tokio runtime.
///
/// Errors before the bot is built propagate to the caller; once the run
/// loop is spawned, any subsequent error inside it is logged but does not
/// crash the host process.
pub async fn spawn_bot(app: AppHandle, db_path: PathBuf) -> Result<(), AppError> {
    log::info!("opening WhatsApp database at {}", db_path.display());

    let backend = Arc::new(
        SqliteStore::new(db_path.to_string_lossy().as_ref())
            .await
            .map_err(|e| AppError::Wa(anyhow::anyhow!("sqlite store init: {e}")))?,
    );

    let app_for_events = app.clone();

    let mut bot = Bot::builder()
        .with_backend(backend)
        .with_transport_factory(TokioWebSocketTransportFactory::new())
        .with_http_client(UreqHttpClient::new())
        // We do not need full chat history for this app's UI — disable to
        // avoid downloading/decompressing multi-MB blobs at every connect.
        .skip_history_sync()
        .on_event(move |event, _client| {
            // Cheap clone of the AppHandle (it's Arc internally).
            let app = app_for_events.clone();
            async move {
                events::dispatch(&app, event);
            }
        })
        .build()
        .await?;

    let client = bot.client();

    if let Err(_existing) = app.state::<WaState>().install(client.clone()) {
        // This branch is only reachable if `spawn_bot` is called twice in the
        // same process, which we currently never do.
        log::warn!("WaState was already initialized; ignoring duplicate install");
    }

    log::info!("WhatsApp bot built; starting run loop");

    // bot.run() returns Ok(JoinHandle<()>) once startup succeeds.
    // We spawn a supervisor that waits on that handle and logs any
    // panics, but never lets them tear down the Tauri app.
    tauri::async_runtime::spawn(async move {
        match bot.run().await {
            Ok(handle) => {
                if let Err(e) = handle.await {
                    log::error!("WhatsApp run loop ended unexpectedly: {e:?}");
                } else {
                    log::info!("WhatsApp run loop exited cleanly");
                }
            }
            Err(e) => log::error!("WhatsApp run loop failed to start: {e:?}"),
        }
    });

    Ok(())
}
