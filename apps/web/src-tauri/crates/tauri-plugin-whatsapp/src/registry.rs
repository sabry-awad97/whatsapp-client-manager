//! Account registry — persists `accounts.json` in `AppLocalData`.
//!
//! Each entry stores a `device_id: i32` (matching `SqliteStore`) and a
//! human-readable label. The file is read once at startup and written on
//! every add/remove.

use std::path::Path;

use serde::{Deserialize, Serialize};

use crate::error::Error;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountEntry {
    pub device_id: i32,
    pub label: String,
}

pub fn load(path: &Path) -> Result<Vec<AccountEntry>, Error> {
    if !path.exists() {
        return Ok(Vec::new());
    }
    let bytes = std::fs::read(path)?;
    serde_json::from_slice(&bytes)
        .map_err(|e| Error::Wa(anyhow::anyhow!("accounts.json parse error: {e}")))
}

pub fn save(path: &Path, entries: &[AccountEntry]) -> Result<(), Error> {
    let bytes = serde_json::to_vec_pretty(entries)
        .map_err(|e| Error::Wa(anyhow::anyhow!("accounts.json serialize error: {e}")))?;
    std::fs::write(path, bytes)?;
    Ok(())
}

pub fn add(path: &Path, device_id: i32, label: String) -> Result<(), Error> {
    let mut entries = load(path)?;
    if !entries.iter().any(|e| e.device_id == device_id) {
        entries.push(AccountEntry { device_id, label });
        save(path, &entries)?;
    }
    Ok(())
}

pub fn remove(path: &Path, device_id: i32) -> Result<(), Error> {
    let mut entries = load(path)?;
    entries.retain(|e| e.device_id != device_id);
    save(path, &entries)
}

/// Next available device_id: max existing + 1, or 1 on first account.
pub fn next_device_id(path: &Path) -> Result<i32, Error> {
    let entries = load(path)?;
    Ok(entries.iter().map(|e| e.device_id).max().unwrap_or(0) + 1)
}
