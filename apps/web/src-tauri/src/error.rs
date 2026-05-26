//! Error type that crosses the IPC boundary into the React frontend.
//!
//! Every `#[tauri::command]` returns `Result<T, AppError>`. We hand-roll the
//! `Serialize` impl so the wire shape is a stable `{ code, message }` object
//! the JS side can pattern-match on, instead of an opaque `toString()`.

use serde::Serialize;
use thiserror::Error;

#[derive(Debug, Error)]
pub enum AppError {
    /// The bot has not finished spawning yet, or has been disconnected.
    #[error("whatsapp client not ready")]
    NotReady,

    /// User-supplied JID could not be parsed.
    #[error("invalid jid: {0}")]
    InvalidJid(String),

    /// User-supplied input failed a precondition check.
    #[error("invalid input: {0}")]
    InvalidInput(String),

    /// Anything bubbling up from `wa-rs` ends here. We keep the original
    /// error chain via `#[from]` so logs can still see the source.
    #[error(transparent)]
    Wa(#[from] anyhow::Error),

    #[error("io error: {0}")]
    Io(#[from] std::io::Error),

    #[error("tauri error: {0}")]
    Tauri(#[from] tauri::Error),
}

#[derive(Serialize)]
struct WireError<'a> {
    code: &'a str,
    message: String,
}

impl Serialize for AppError {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        let code = match self {
            AppError::NotReady => "not_ready",
            AppError::InvalidJid(_) => "invalid_jid",
            AppError::InvalidInput(_) => "invalid_input",
            AppError::Wa(_) => "whatsapp_error",
            AppError::Io(_) => "io_error",
            AppError::Tauri(_) => "tauri_error",
        };
        WireError {
            code,
            message: self.to_string(),
        }
        .serialize(serializer)
    }
}
