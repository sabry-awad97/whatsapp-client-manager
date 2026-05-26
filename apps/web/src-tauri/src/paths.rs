//! OS-correct path resolution.
//!
//! The SQLite database that backs `wa-rs` carries long-term identity keys
//! and Signal sessions. It must live under the per-user app-data directory,
//! never in the current working directory.

use std::path::PathBuf;

use tauri::Manager;

use crate::error::AppError;

/// Resolves the absolute path of the WhatsApp SQLite database, creating any
/// missing parent directories as a side-effect.
///
/// On Windows this is `%LOCALAPPDATA%\<bundle id>\whatsapp.db`,
/// on macOS `~/Library/Application Support/<bundle id>/whatsapp.db`,
/// on Linux `~/.local/share/<bundle id>/whatsapp.db`.
pub fn db_path<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> Result<PathBuf, AppError> {
    let dir = app
        .path()
        .app_local_data_dir()
        .map_err(|e| AppError::Wa(anyhow::anyhow!("failed to resolve app_local_data_dir: {e}")))?;
    std::fs::create_dir_all(&dir)?;
    Ok(dir.join("whatsapp.db"))
}
