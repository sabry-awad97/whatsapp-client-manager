//! # tauri-plugin-whatsapp
//!
//! Multi-account WhatsApp automation plugin for Tauri 2.
//!
//! ## Usage
//!
//! ```rust
//! // src-tauri/src/lib.rs
//! pub fn run() {
//!     tauri::Builder::default()
//!         .plugin(tauri_plugin_whatsapp::init())
//!         // ... other plugins
//!         .run(tauri::generate_context!())
//!         .expect("error while running tauri application");
//! }
//! ```
//!
//! That's it. The plugin handles:
//! - Registering all commands (`wa_list_accounts`, `wa_add_account`, …)
//! - Managing `WhatsAppState` (DashMap of live clients)
//! - Booting saved accounts on startup
//! - Graceful disconnect on app exit
//!
//! ## Event names
//!
//! All events are scoped to a device: `whatsapp:{device_id}:{suffix}`
//!
//! | Suffix          | Trigger                          |
//! |-----------------|----------------------------------|
//! | `state`         | connect / disconnect / logout    |
//! | `pair:qr`       | QR code ready to scan            |
//! | `pair:code`     | 8-char pair code ready           |
//! | `pair:success`  | pairing completed                |
//! | `pair:error`    | pairing failed                   |
//! | `message`       | incoming or outgoing message     |
//! | `receipt`       | delivery / read receipt          |
//! | `presence`      | contact presence update          |
//! | `chatstate`     | typing / recording indicator     |
//! | `offline_sync`  | offline message sync progress    |
//! | `error`         | non-fatal error                  |

mod commands;
mod config;
mod dto;
mod error;
mod events;
mod registry;
mod runtime;
mod state;

pub use config::{Config, ConfigBuilder};
pub use dto::*;
pub use error::Error;
pub use state::WhatsAppState;

use tauri::{
    plugin::{Builder as PluginBuilder, TauriPlugin},
    Manager,
};

/// Initialise the plugin with default configuration.
///
/// Call `.plugin(tauri_plugin_whatsapp::init())` in your `tauri::Builder` chain.
///
/// Uses the concrete `tauri::Wry` runtime — the same runtime Tauri desktop
/// apps use. `tauri::generate_handler!` is not runtime-generic, so the
/// plugin cannot be generic over `R: Runtime` either.
///
/// # Example
///
/// ```rust
/// tauri::Builder::default()
///     .plugin(tauri_plugin_whatsapp::init())
///     .run(tauri::generate_context!())
///     .expect("error while running tauri application");
/// ```
pub fn init() -> TauriPlugin<tauri::Wry> {
    init_with_config(Config::default())
}

/// Initialise the plugin with custom configuration.
///
/// This allows you to specify custom paths for the database and account registry.
///
/// # Example
///
/// ```rust
/// use tauri_plugin_whatsapp::{Config, init_with_config};
///
/// let config = Config::builder()
///     .db_path("/custom/path/whatsapp.db")
///     .registry_path("/custom/path/accounts.json")
///     .build();
///
/// tauri::Builder::default()
///     .plugin(init_with_config(config))
///     .run(tauri::generate_context!())
///     .expect("error while running tauri application");
/// ```
pub fn init_with_config(config: Config) -> TauriPlugin<tauri::Wry> {
    PluginBuilder::new("whatsapp")
        .invoke_handler(tauri::generate_handler![
            commands::wa_list_accounts,
            commands::wa_add_account,
            commands::wa_remove_account,
            commands::wa_status,
            commands::wa_request_pair_code,
            commands::wa_send_text_message,
            commands::wa_mark_read,
            commands::wa_set_presence,
            commands::wa_disconnect,
            commands::wa_get_db_path,
            commands::wa_get_registry_path,
        ])
        .setup(|app, _api| {
            // Register configuration state
            app.manage(config);

            // Register shared state.
            app.manage(WhatsAppState::new());

            // Boot all previously-saved accounts in the background.
            let handle = app.clone();
            tauri::async_runtime::spawn(async move {
                let db = match runtime::db_path(&handle) {
                    Ok(p) => p,
                    Err(e) => {
                        log::error!("whatsapp plugin: db_path: {e}");
                        return;
                    }
                };
                let reg = match runtime::registry_path(&handle) {
                    Ok(p) => p,
                    Err(e) => {
                        log::error!("whatsapp plugin: registry_path: {e}");
                        return;
                    }
                };
                let entries = match registry::load(&reg) {
                    Ok(e) => e,
                    Err(e) => {
                        log::error!("whatsapp plugin: load registry: {e}");
                        return;
                    }
                };
                if entries.is_empty() {
                    log::info!("whatsapp plugin: no saved accounts");
                    return;
                }
                for entry in entries {
                    let h = handle.clone();
                    let db = db.clone();
                    tauri::async_runtime::spawn(async move {
                        if let Err(e) = runtime::spawn_bot(h, db, entry.device_id).await {
                            log::error!("whatsapp plugin: spawn device {}: {e}", entry.device_id);
                        }
                    });
                }
            });

            Ok(())
        })
        .on_event(|app, event| {
            // Gracefully disconnect all accounts when the app exits.
            if let tauri::RunEvent::Exit = event {
                let clients = app.state::<WhatsAppState>().all_clients();
                if !clients.is_empty() {
                    log::info!(
                        "whatsapp plugin: disconnecting {} account(s)",
                        clients.len()
                    );
                    tauri::async_runtime::block_on(async move {
                        for client in clients {
                            client.disconnect().await;
                        }
                    });
                }
            }
        })
        .build()
}
