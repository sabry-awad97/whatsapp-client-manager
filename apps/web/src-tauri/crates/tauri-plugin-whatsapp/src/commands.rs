//! All Tauri commands exposed by the plugin.
//!
//! Every per-account command takes `device_id: i32` — matching the `i32`
//! that `SqliteStore::new_for_device` expects, so no casts are needed.

use std::str::FromStr;
use std::sync::atomic::Ordering;

use tauri::AppHandle;
use wa_rs::pair_code::PairCodeOptions;
use wa_rs::Jid;
use wa_rs_proto::whatsapp as wa;

use crate::{
    dto::{AccountDto, SentDto, StatusDto},
    error::Error,
    registry,
    runtime::{db_path, registry_path, spawn_bot},
    state::WhatsAppState,
};

// ---- Account lifecycle ---------------------------------------------------

#[tauri::command]
pub async fn wa_list_accounts(
    state: tauri::State<'_, WhatsAppState>,
    app: AppHandle,
) -> Result<Vec<AccountDto>, Error> {
    let reg = registry_path(&app)?;
    let entries = registry::load(&reg)?;
    let running = state.device_ids();

    Ok(entries
        .into_iter()
        .map(|e| {
            let is_running = running.contains(&e.device_id);
            // For running accounts, pull live status from the client.
            let (connected, paired, push_name, pn) = if is_running {
                if let Some(client) = state.get(e.device_id) {
                    // These are sync checks — no await needed.
                    let connected = client.is_connected();
                    let logged_in = client.is_logged_in();
                    // paired = has a stored session (approximated by logged_in here;
                    // the authoritative check is wa_status which is async).
                    (connected, logged_in, None, None)
                } else {
                    (false, false, None, None)
                }
            } else {
                (false, false, None, None)
            };
            AccountDto {
                device_id: e.device_id,
                label: e.label,
                running: is_running,
                connected,
                paired,
                push_name,
                pn,
            }
        })
        .collect())
}

#[tauri::command]
pub async fn wa_add_account(
    _state: tauri::State<'_, WhatsAppState>,
    app: AppHandle,
    label: String,
) -> Result<i32, Error> {
    let db = db_path(&app)?;
    let reg = registry_path(&app)?;
    let device_id = registry::next_device_id(&reg)?;
    registry::add(&reg, device_id, label)?;
    spawn_bot(app, db, device_id).await?;
    Ok(device_id)
}

#[tauri::command]
pub async fn wa_remove_account(
    state: tauri::State<'_, WhatsAppState>,
    app: AppHandle,
    device_id: i32,
) -> Result<(), Error> {
    if let Some(client) = state.get(device_id) {
        client.enable_auto_reconnect.store(false, Ordering::Relaxed);
        client.disconnect().await;
        state.remove(device_id);
    }
    let reg = registry_path(&app)?;
    registry::remove(&reg, device_id)
}

// ---- Per-account operations ----------------------------------------------

#[tauri::command]
pub async fn wa_status(
    state: tauri::State<'_, WhatsAppState>,
    device_id: i32,
) -> Result<StatusDto, Error> {
    let Some(client) = state.get(device_id) else {
        return Ok(StatusDto {
            device_id,
            paired: false,
            connected: false,
            logged_in: false,
            pn: None,
            lid: None,
            push_name: None,
        });
    };
    let pn = client.get_pn().await;
    let lid = client.get_lid().await;
    let push_name = client.get_push_name().await;
    Ok(StatusDto {
        device_id,
        paired: pn.is_some(),
        connected: client.is_connected(),
        logged_in: client.is_logged_in(),
        pn: pn.as_ref().map(|j| j.to_string()),
        lid: lid.as_ref().map(|j| j.to_string()),
        push_name: if push_name.is_empty() {
            None
        } else {
            Some(push_name)
        },
    })
}

#[tauri::command]
pub async fn wa_request_pair_code(
    state: tauri::State<'_, WhatsAppState>,
    device_id: i32,
    phone_number: String,
    custom_code: Option<String>,
) -> Result<String, Error> {
    let client = state.get_or_err(device_id)?;
    let phone_number = phone_number.trim().to_string();
    if phone_number.is_empty() {
        return Err(Error::InvalidInput("phone number cannot be empty".into()));
    }
    client
        .wait_for_socket(std::time::Duration::from_secs(15))
        .await?;
    client
        .pair_with_code(PairCodeOptions {
            phone_number,
            custom_code,
            ..Default::default()
        })
        .await
        .map_err(|e| Error::Wa(anyhow::anyhow!("pair code failed: {e:?}")))
}

#[tauri::command]
pub async fn wa_send_text_message(
    state: tauri::State<'_, WhatsAppState>,
    device_id: i32,
    chat_jid: String,
    text: String,
) -> Result<SentDto, Error> {
    let client = state.get_or_err(device_id)?;
    if text.is_empty() {
        return Err(Error::InvalidInput("message text is empty".into()));
    }
    let to = Jid::from_str(&chat_jid).map_err(|e| Error::InvalidJid(e.to_string()))?;
    let id = client
        .send_message(
            to.clone(),
            wa::Message {
                conversation: Some(text),
                ..Default::default()
            },
        )
        .await?;
    Ok(SentDto {
        device_id,
        message_id: id,
        chat_jid: to.to_string(),
    })
}

#[tauri::command]
pub async fn wa_mark_read(
    state: tauri::State<'_, WhatsAppState>,
    device_id: i32,
    chat_jid: String,
    sender_jid: Option<String>,
    message_ids: Vec<String>,
) -> Result<(), Error> {
    if message_ids.is_empty() {
        return Ok(());
    }
    let client = state.get_or_err(device_id)?;
    let chat = Jid::from_str(&chat_jid).map_err(|e| Error::InvalidJid(e.to_string()))?;
    let sender = match sender_jid {
        Some(s) if !s.is_empty() => {
            Some(Jid::from_str(&s).map_err(|e| Error::InvalidJid(e.to_string()))?)
        }
        _ => None,
    };
    client
        .mark_as_read(&chat, sender.as_ref(), message_ids)
        .await?;
    Ok(())
}

#[tauri::command]
pub async fn wa_set_presence(
    state: tauri::State<'_, WhatsAppState>,
    device_id: i32,
    online: bool,
) -> Result<(), Error> {
    let client = state.get_or_err(device_id)?;
    if online {
        client.presence().set_available().await?
    } else {
        client.presence().set_unavailable().await?
    }
    Ok(())
}

#[tauri::command]
pub async fn wa_disconnect(
    state: tauri::State<'_, WhatsAppState>,
    device_id: i32,
) -> Result<(), Error> {
    let client = state.get_or_err(device_id)?;
    client.enable_auto_reconnect.store(false, Ordering::Relaxed);
    client.disconnect().await;
    Ok(())
}

// ---- Configuration -------------------------------------------------------

/// Get the current database path (either custom or default).
#[tauri::command]
pub async fn wa_get_db_path(app: AppHandle) -> Result<String, Error> {
    let path = db_path(&app)?;
    Ok(path.to_string_lossy().to_string())
}

/// Get the current registry path (either custom or default).
#[tauri::command]
pub async fn wa_get_registry_path(app: AppHandle) -> Result<String, Error> {
    let path = registry_path(&app)?;
    Ok(path.to_string_lossy().to_string())
}
