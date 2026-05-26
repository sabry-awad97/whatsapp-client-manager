//! Configuration for the WhatsApp plugin.
//!
//! Allows users to customize storage paths for the database and account registry.

use serde::{Deserialize, Serialize};
use std::path::PathBuf;

/// Configuration for the WhatsApp plugin.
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
#[derive(Debug, Default, Clone, Serialize, Deserialize)]
pub struct Config {
    /// Custom path for the SQLite database file.
    /// If `None`, uses the default platform-specific path.
    pub db_path: Option<PathBuf>,

    /// Custom path for the accounts registry JSON file.
    /// If `None`, uses the default platform-specific path.
    pub registry_path: Option<PathBuf>,
}

impl Config {
    /// Create a new configuration with default values.
    pub fn new() -> Self {
        Self::default()
    }

    /// Create a configuration builder.
    pub fn builder() -> ConfigBuilder {
        ConfigBuilder::default()
    }
}

/// Builder for [`Config`].
#[derive(Debug, Default)]
pub struct ConfigBuilder {
    db_path: Option<PathBuf>,
    registry_path: Option<PathBuf>,
}

impl ConfigBuilder {
    /// Set a custom database path.
    ///
    /// # Example
    ///
    /// ```rust
    /// let config = Config::builder()
    ///     .db_path("/custom/path/whatsapp.db")
    ///     .build();
    /// ```
    pub fn db_path<P: Into<PathBuf>>(mut self, path: P) -> Self {
        self.db_path = Some(path.into());
        self
    }

    /// Set a custom registry path.
    ///
    /// # Example
    ///
    /// ```rust
    /// let config = Config::builder()
    ///     .registry_path("/custom/path/accounts.json")
    ///     .build();
    /// ```
    pub fn registry_path<P: Into<PathBuf>>(mut self, path: P) -> Self {
        self.registry_path = Some(path.into());
        self
    }

    /// Build the configuration.
    pub fn build(self) -> Config {
        Config {
            db_path: self.db_path,
            registry_path: self.registry_path,
        }
    }
}
