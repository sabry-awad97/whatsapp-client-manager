//! Translates `wa_rs::Event` into per-device Tauri events.
//!
//! Event names follow `whatsapp:{device_id}:{suffix}` so the frontend can
//! subscribe per-account with a single `listen()` call.

use tauri::{AppHandle, Emitter, Runtime};
use wa_rs::types::events::Event;
use wa_rs_core::types::message::MessageInfo;
use wa_rs_proto::whatsapp as wa;

use crate::dto::{
    ChatStateEvent, ErrorEvent, MessageEvent, MessageKind, OfflineSyncEvent, PairErrorEvent,
    PairSuccessEvent, PairingCodeEvent, PresenceEvent, ReceiptEvent, StateEvent,
};

#[inline]
fn ev(device_id: i32, suffix: &str) -> String {
    format!("whatsapp:{device_id}:{suffix}")
}

/// Dispatch one `wa_rs` event to the webview, tagged with `device_id`.
pub fn dispatch<R: Runtime>(app: &AppHandle<R>, device_id: i32, event: Event) {
    match event {
        Event::Connected(_) => emit(app, &ev(device_id, "state"), &StateEvent::Connected),
        Event::Disconnected(_) => emit(app, &ev(device_id, "state"), &StateEvent::Disconnected),
        Event::LoggedOut(_) => emit(
            app,
            &ev(device_id, "state"),
            &StateEvent::LoggedOut { reason: None },
        ),
        Event::StreamReplaced(_) => emit(app, &ev(device_id, "state"), &StateEvent::StreamReplaced),
        Event::ConnectFailure(inner) => emit(
            app,
            &ev(device_id, "state"),
            &StateEvent::ConnectFailure {
                reason: format!("{inner:?}"),
            },
        ),
        Event::TemporaryBan(inner) => emit(
            app,
            &ev(device_id, "state"),
            &StateEvent::TemporaryBan {
                reason: format!("{inner:?}"),
                expires_in_secs: 0,
            },
        ),
        Event::StreamError(inner) => emit(
            app,
            &ev(device_id, "error"),
            &ErrorEvent {
                message: format!("stream error: {inner:?}"),
            },
        ),

        Event::PairingQrCode { code, timeout } => emit(
            app,
            &ev(device_id, "pair:qr"),
            &PairingCodeEvent {
                code,
                timeout_secs: timeout.as_secs(),
            },
        ),
        Event::PairingCode { code, timeout } => emit(
            app,
            &ev(device_id, "pair:code"),
            &PairingCodeEvent {
                code,
                timeout_secs: timeout.as_secs(),
            },
        ),
        Event::PairSuccess(success) => {
            forward_serializable(app, &ev(device_id, "pair:success"), &success).unwrap_or_else(
                |_| {
                    emit(
                        app,
                        &ev(device_id, "pair:success"),
                        &PairSuccessEvent {
                            jid: String::new(),
                            lid: String::new(),
                            push_name: String::new(),
                            platform: String::new(),
                        },
                    );
                },
            );
        }
        Event::PairError(err) => {
            forward_serializable(app, &ev(device_id, "pair:error"), &err).unwrap_or_else(|_| {
                emit(
                    app,
                    &ev(device_id, "pair:error"),
                    &PairErrorEvent {
                        reason: format!("{err:?}"),
                    },
                );
            });
        }
        Event::QrScannedWithoutMultidevice(_) => emit(
            app,
            &ev(device_id, "error"),
            &ErrorEvent {
                message: "QR scanned but multi-device is not enabled on this phone".into(),
            },
        ),
        Event::ClientOutdated(_) => emit(
            app,
            &ev(device_id, "error"),
            &ErrorEvent {
                message: "wa-rs client version outdated; rebuild with a newer version".into(),
            },
        ),

        Event::Message(message, info) => emit(
            app,
            &ev(device_id, "message"),
            &build_message_event(*message, &info),
        ),
        Event::Receipt(receipt) => {
            forward_serializable(app, &ev(device_id, "receipt"), &receipt).unwrap_or_else(|_| {
                emit(
                    app,
                    &ev(device_id, "receipt"),
                    &ReceiptEvent {
                        chat: String::new(),
                        from: String::new(),
                        message_ids: Vec::new(),
                        kind: format!("{receipt:?}"),
                    },
                );
            });
        }
        Event::UndecryptableMessage(inner) => emit(
            app,
            &ev(device_id, "error"),
            &ErrorEvent {
                message: format!("undecryptable message: {inner:?}"),
            },
        ),
        Event::Notification(_) => { /* raw protocol nodes — drop */ }

        Event::ChatPresence(update) => {
            forward_serializable(app, &ev(device_id, "chatstate"), &update).unwrap_or_else(|_| {
                emit(
                    app,
                    &ev(device_id, "chatstate"),
                    &ChatStateEvent {
                        chat: String::new(),
                        from: String::new(),
                        state: format!("{update:?}"),
                    },
                );
            });
        }
        Event::Presence(update) => {
            forward_serializable(app, &ev(device_id, "presence"), &update).unwrap_or_else(|_| {
                emit(
                    app,
                    &ev(device_id, "presence"),
                    &PresenceEvent {
                        from: String::new(),
                        online: false,
                        last_seen_ms: None,
                    },
                );
            });
        }

        Event::HistorySync(_) => { /* skip_history_sync() is set */ }
        Event::OfflineSyncPreview(p) => emit(
            app,
            &ev(device_id, "offline_sync"),
            &OfflineSyncEvent::Preview {
                total: p.total,
                messages: p.messages,
                notifications: p.notifications,
                receipts: p.receipts,
            },
        ),
        Event::OfflineSyncCompleted(c) => emit(
            app,
            &ev(device_id, "offline_sync"),
            &OfflineSyncEvent::Completed { count: c.count },
        ),

        other => log::debug!("device {device_id}: unhandled event: {other:?}"),
    }
}

fn forward_serializable<R: Runtime, T: serde::Serialize>(
    app: &AppHandle<R>,
    name: &str,
    value: &T,
) -> Result<(), serde_json::Error> {
    let json = serde_json::to_value(value)?;
    if let Err(e) = app.emit(name, json) {
        log::warn!("emit {name}: {e}");
    }
    Ok(())
}

fn emit<R: Runtime, T: serde::Serialize + ?Sized>(app: &AppHandle<R>, name: &str, payload: &T) {
    if let Err(e) = app.emit(name, payload) {
        log::warn!("emit {name}: {e}");
    }
}

fn build_message_event(message: wa::Message, info: &MessageInfo) -> MessageEvent {
    let (kind, text, caption) = classify(&message);
    MessageEvent {
        id: info.id.clone(),
        chat: info.source.chat.to_string(),
        sender: info.source.sender.to_string(),
        from_me: info.source.is_from_me,
        timestamp_ms: info.timestamp.timestamp_millis(),
        kind,
        text,
        caption,
        is_group: info.source.is_group,
        push_name: if info.push_name.is_empty() {
            None
        } else {
            Some(info.push_name.clone())
        },
    }
}

fn classify(msg: &wa::Message) -> (MessageKind, Option<String>, Option<String>) {
    if let Some(t) = msg.conversation.clone() {
        return (MessageKind::Text, Some(t), None);
    }
    if let Some(e) = &msg.extended_text_message {
        return (MessageKind::Text, e.text.clone(), None);
    }
    if let Some(i) = &msg.image_message {
        return (MessageKind::Image, None, i.caption.clone());
    }
    if let Some(v) = &msg.video_message {
        return (MessageKind::Video, None, v.caption.clone());
    }
    if msg.audio_message.is_some() {
        return (MessageKind::Audio, None, None);
    }
    if let Some(d) = &msg.document_message {
        return (MessageKind::Document, None, d.caption.clone());
    }
    if msg.sticker_message.is_some() {
        return (MessageKind::Sticker, None, None);
    }
    if msg.location_message.is_some() {
        return (MessageKind::Location, None, None);
    }
    if msg.contact_message.is_some() {
        return (MessageKind::Contact, None, None);
    }
    if let Some(r) = &msg.reaction_message {
        return (MessageKind::Reaction, r.text.clone(), None);
    }
    (MessageKind::Other, None, None)
}
