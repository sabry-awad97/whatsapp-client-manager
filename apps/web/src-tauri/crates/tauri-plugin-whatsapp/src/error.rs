use serde::Serialize;
use thiserror::Error;

#[derive(Debug, Error)]
pub enum Error {
    #[error("whatsapp client not ready — bot may still be booting")]
    NotReady,

    #[error("invalid jid: {0}")]
    InvalidJid(String),

    #[error("invalid input: {0}")]
    InvalidInput(String),

    #[error(transparent)]
    Wa(#[from] anyhow::Error),

    #[error("io error: {0}")]
    Io(#[from] std::io::Error),

    #[error("tauri error: {0}")]
    Tauri(#[from] tauri::Error),
}

/// Stable `{ code, message }` wire shape for the JS side.
#[derive(Serialize)]
struct Wire<'a> {
    code: &'a str,
    message: String,
}

impl Serialize for Error {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        let code = match self {
            Error::NotReady => "not_ready",
            Error::InvalidJid(_) => "invalid_jid",
            Error::InvalidInput(_) => "invalid_input",
            Error::Wa(_) => "whatsapp_error",
            Error::Io(_) => "io_error",
            Error::Tauri(_) => "tauri_error",
        };
        Wire {
            code,
            message: self.to_string(),
        }
        .serialize(s)
    }
}
