//! Plugin-managed state: a DashMap from `i32` device_id → `Arc<Client>`.
//!
//! `i32` matches `SqliteStore::new_for_device`'s parameter type exactly,
//! eliminating all cast noise at call sites.
//!
//! DashMap gives lock-free concurrent reads and fine-grained shard locking
//! on writes — better than a single `RwLock<HashMap>` under contention.

use std::sync::Arc;

use dashmap::DashMap;
use wa_rs::Client;

use crate::error::Error;

/// Shared plugin state registered via `tauri::Builder::manage`.
///
/// Accessible in every command via `tauri::State<'_, WhatsAppState>`.
#[derive(Default)]
pub struct WhatsAppState {
    clients: DashMap<i32, Arc<Client>>,
}

impl WhatsAppState {
    pub fn new() -> Self {
        Self::default()
    }

    /// Returns a clone of the `Arc<Client>` for `device_id`, or `None`.
    pub fn get(&self, device_id: i32) -> Option<Arc<Client>> {
        self.clients.get(&device_id).map(|r| Arc::clone(&r))
    }

    /// Returns the client or a `NotReady` error suitable for IPC.
    pub fn get_or_err(&self, device_id: i32) -> Result<Arc<Client>, Error> {
        self.get(device_id).ok_or(Error::NotReady)
    }

    /// Insert a client after a bot has successfully built.
    pub fn insert(&self, device_id: i32, client: Arc<Client>) {
        self.clients.insert(device_id, client);
    }

    /// Remove a client when its run loop exits or the account is deleted.
    pub fn remove(&self, device_id: i32) {
        self.clients.remove(&device_id);
    }

    /// All currently-running device IDs.
    pub fn device_ids(&self) -> Vec<i32> {
        self.clients.iter().map(|r| *r.key()).collect()
    }

    /// All live clients — used for graceful shutdown on app exit.
    pub fn all_clients(&self) -> Vec<Arc<Client>> {
        self.clients.iter().map(|r| Arc::clone(r.value())).collect()
    }
}
