//! WhatsApp integration module.
//!
//! Wraps the `wa-rs` client behind a Tauri-friendly façade:
//!
//! - [`runtime`] owns the bot lifecycle and the [`runtime::WaState`] that
//!   `#[tauri::command]` functions borrow.
//! - [`events`] translates `wa_rs::types::events::Event` values into typed
//!   payloads on the Tauri event bus.
//! - [`commands`] exposes the day-1 IPC surface to the React frontend.
//! - [`dto`] defines the on-the-wire JSON shape of those events / commands.

pub mod commands;
pub mod dto;
pub mod events;
pub mod runtime;
