//! Tauri commands exposed to the React frontend.
//!
//! Day-1 surface only — pairing, sending text, marking read, and presence.
//! Each command is `async fn` returning `Result<_, AppError>`, so the JS
//! side sees a stable error shape.

use std::str::FromStr;

use wa_rs::pair_code::PairCodeOptions;
use wa_rs::Jid;
use wa_rs_proto::whatsapp as wa;

use crate::error::AppError;
use crate::whatsapp::dto::{SentDto, StatusDto};
use crate::whatsapp::runtime::WaState;

/// Probe for the current pairing / connection state.
///
/// Always succeeds, even if the bot has not finished booting yet — in that
/// case it returns a "not paired, not connected" placeholder.
#[tauri::command]
pub async fn wa_status(state: tauri::State<'_, WaState>) -> Result<StatusDto, AppError> {
    let Some(client) = state.client() else {
        return Ok(StatusDto {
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

/// Request a pair code (8-character Crockford-Base32) for the supplied
/// phone number. The frontend should display the returned string and
/// instruct the user to enter it on the linked phone.
#[tauri::command]
pub async fn wa_request_pair_code(
    state: tauri::State<'_, WaState>,
    phone_number: String,
    custom_code: Option<String>,
) -> Result<String, AppError> {
    let client = state.client_or_err()?;

    let phone_number = phone_number.trim().to_string();
    if phone_number.is_empty() {
        return Err(AppError::InvalidInput(
            "phone number cannot be empty".into(),
        ));
    }

    // wa-rs requires the noise socket to be up before we can ask for a
    // pair code. If the client has only just spawned and not yet
    // connected, give it a few seconds.
    client
        .wait_for_socket(std::time::Duration::from_secs(15))
        .await?;

    let options = PairCodeOptions {
        phone_number,
        custom_code,
        ..Default::default()
    };

    client
        .pair_with_code(options)
        .await
        .map_err(|e| AppError::Wa(anyhow::anyhow!("pair code request failed: {e:?}")))
}

/// Send a plain-text WhatsApp message.
#[tauri::command]
pub async fn wa_send_text_message(
    state: tauri::State<'_, WaState>,
    chat_jid: String,
    text: String,
) -> Result<SentDto, AppError> {
    let client = state.client_or_err()?;

    let to = Jid::from_str(&chat_jid).map_err(|e| AppError::InvalidJid(e.to_string()))?;
    if text.is_empty() {
        return Err(AppError::InvalidInput("message text is empty".into()));
    }

    let message = wa::Message {
        conversation: Some(text),
        ..Default::default()
    };

    let id = client.send_message(to.clone(), message).await?;
    Ok(SentDto {
        message_id: id,
        chat_jid: to.to_string(),
    })
}

/// Send read receipts for one or more messages in a chat.
///
/// For group messages, the caller must supply the **sender** JID; for DMs,
/// pass `None`.
#[tauri::command]
pub async fn wa_mark_read(
    state: tauri::State<'_, WaState>,
    chat_jid: String,
    sender_jid: Option<String>,
    message_ids: Vec<String>,
) -> Result<(), AppError> {
    let client = state.client_or_err()?;

    if message_ids.is_empty() {
        return Ok(());
    }

    let chat = Jid::from_str(&chat_jid).map_err(|e| AppError::InvalidJid(e.to_string()))?;
    let sender = match sender_jid {
        Some(s) if !s.is_empty() => {
            Some(Jid::from_str(&s).map_err(|e| AppError::InvalidJid(e.to_string()))?)
        }
        _ => None,
    };

    client
        .mark_as_read(&chat, sender.as_ref(), message_ids)
        .await?;
    Ok(())
}

/// Toggle our own presence between available (online) and unavailable
/// (offline).
#[tauri::command]
pub async fn wa_set_presence(
    state: tauri::State<'_, WaState>,
    online: bool,
) -> Result<(), AppError> {
    let client = state.client_or_err()?;

    if online {
        client.presence().set_available().await?;
    } else {
        client.presence().set_unavailable().await?;
    }
    Ok(())
}

/// Gracefully close the WhatsApp socket. The bot's run loop will exit,
/// wa-rs auto-reconnect won't fight us because we don't ask it to.
#[tauri::command]
pub async fn wa_disconnect(state: tauri::State<'_, WaState>) -> Result<(), AppError> {
    let client = state.client_or_err()?;
    // Disable auto-reconnect so the run loop does not immediately reconnect.
    client
        .enable_auto_reconnect
        .store(false, std::sync::atomic::Ordering::Relaxed);
    client.disconnect().await;
    Ok(())
}
