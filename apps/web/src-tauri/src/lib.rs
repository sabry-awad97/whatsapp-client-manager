//! Tauri 2 entry point.
//!
//! Wires up:
//!
//! - `tauri-plugin-log` (existing).
//! - The [`whatsapp::runtime::WaState`] managed handle.
//! - The day-1 IPC command surface.
//! - A `setup` hook that spawns the `wa-rs` bot on Tauri's Tokio runtime
//!   once the app is ready.
//! - A `RunEvent::Exit` hook that gracefully closes the WhatsApp socket
//!   when the user quits the app.

mod error;
mod paths;
mod whatsapp;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(
            tauri_plugin_log::Builder::default()
                .level(log::LevelFilter::Info)
                // Bump a few wa-rs targets to debug for development; once
                // the app is stable we can drop these or expose them via
                // RUST_LOG.
                .level_for("Client/Pair", log::LevelFilter::Debug)
                .level_for("Client/PairCode", log::LevelFilter::Debug)
                .level_for("Client/Send", log::LevelFilter::Debug)
                .level_for("Client/Recv", log::LevelFilter::Debug)
                .level_for("Client/Keepalive", log::LevelFilter::Debug)
                .build(),
        )
        .manage(whatsapp::runtime::WaState::new())
        .invoke_handler(tauri::generate_handler![
            whatsapp::commands::wa_status,
            whatsapp::commands::wa_request_pair_code,
            whatsapp::commands::wa_send_text_message,
            whatsapp::commands::wa_mark_read,
            whatsapp::commands::wa_set_presence,
            whatsapp::commands::wa_disconnect,
        ])
        .setup(|app| {
            // Boot the WhatsApp bot in the background. We do not block
            // setup on it — the app should launch its window even if
            // the network is down, and surface the connection state via
            // events.
            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                let db = match paths::db_path(&handle) {
                    Ok(p) => p,
                    Err(e) => {
                        log::error!("failed to resolve database path: {e}");
                        return;
                    }
                };

                if let Err(e) = whatsapp::runtime::spawn_bot(handle, db).await {
                    log::error!("failed to spawn WhatsApp bot: {e}");
                }
            });

            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                use tauri::Manager;
                if let Some(client) = app.state::<whatsapp::runtime::WaState>().client() {
                    log::info!("disconnecting WhatsApp on app exit");
                    tauri::async_runtime::block_on(async move {
                        client.disconnect().await;
                    });
                }
            }
        });
}
