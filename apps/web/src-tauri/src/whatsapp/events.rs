//! Translates `wa_rs::types::events::Event` into typed Tauri events.
//!
//! Every match arm performs a non-blocking `app.emit(...)` and returns. We
//! never await IPC inside the bot's event handler — doing so would stall
//! the run loop.

use tauri::{AppHandle, Emitter, Runtime};

use wa_rs::types::events::Event;
use wa_rs_core::types::message::MessageInfo;
use wa_rs_proto::whatsapp as wa;

use crate::whatsapp::dto::{
    ChatStateEvent, ErrorEvent, MessageEvent, MessageKind, OfflineSyncEvent, PairErrorEvent,
    PairSuccessEvent, PairingCodeEvent, PresenceEvent, ReceiptEvent, StateEvent,
};

/// Tauri event names that the JS frontend can `listen()` to.
mod ev {
    pub const STATE: &str = "whatsapp:state";
    pub const PAIR_QR: &str = "whatsapp:pair:qr";
    pub const PAIR_CODE: &str = "whatsapp:pair:code";
    pub const PAIR_SUCCESS: &str = "whatsapp:pair:success";
    pub const PAIR_ERROR: &str = "whatsapp:pair:error";
    pub const MESSAGE: &str = "whatsapp:message";
    pub const RECEIPT: &str = "whatsapp:receipt";
    pub const PRESENCE: &str = "whatsapp:presence";
    pub const CHAT_STATE: &str = "whatsapp:chatstate";
    pub const OFFLINE_SYNC: &str = "whatsapp:offline_sync";
    pub const ERROR: &str = "whatsapp:error";
}

/// Forwards a single event to the webview.
///
/// This is invoked from inside `wa_rs`'s event handler closure. It must
/// stay synchronous and cheap — every branch translates the event into a
/// small DTO and fires an `emit` exactly once.
pub fn dispatch<R: Runtime>(app: &AppHandle<R>, event: Event) {
    match event {
        // ---- Connection lifecycle ---------------------------------------
        Event::Connected(_) => {
            emit(app, ev::STATE, &StateEvent::Connected);
        }
        Event::Disconnected(_) => {
            emit(app, ev::STATE, &StateEvent::Disconnected);
        }
        Event::LoggedOut(_) => {
            emit(app, ev::STATE, &StateEvent::LoggedOut { reason: None });
        }
        Event::StreamReplaced(_) => {
            emit(app, ev::STATE, &StateEvent::StreamReplaced);
        }
        Event::ConnectFailure(inner) => {
            // ConnectFailure has its own Serialize impl; we re-stringify it
            // for the `reason` field via Debug. This keeps the wire shape
            // stable without depending on individual field names.
            emit(
                app,
                ev::STATE,
                &StateEvent::ConnectFailure {
                    reason: format!("{inner:?}"),
                },
            );
        }
        Event::TemporaryBan(inner) => {
            emit(
                app,
                ev::STATE,
                &StateEvent::TemporaryBan {
                    reason: format!("{inner:?}"),
                    expires_in_secs: 0,
                },
            );
        }
        Event::StreamError(inner) => {
            emit(
                app,
                ev::ERROR,
                &ErrorEvent {
                    message: format!("stream error: {inner:?}"),
                },
            );
        }

        // ---- Pairing ---------------------------------------------------
        Event::PairingQrCode { code, timeout } => {
            emit(
                app,
                ev::PAIR_QR,
                &PairingCodeEvent {
                    code,
                    timeout_secs: timeout.as_secs(),
                },
            );
        }
        Event::PairingCode { code, timeout } => {
            emit(
                app,
                ev::PAIR_CODE,
                &PairingCodeEvent {
                    code,
                    timeout_secs: timeout.as_secs(),
                },
            );
        }
        Event::PairSuccess(success) => {
            // `PairSuccess` is Serialize. We forward it as JSON and let the
            // frontend rename via TypeScript types if needed.
            forward_serializable(app, ev::PAIR_SUCCESS, &success).unwrap_or_else(|_| {
                // Fallback: emit a typed empty event so the UI can at least
                // transition state.
                emit(
                    app,
                    ev::PAIR_SUCCESS,
                    &PairSuccessEvent {
                        jid: String::new(),
                        lid: String::new(),
                        push_name: String::new(),
                        platform: String::new(),
                    },
                );
            });
        }
        Event::PairError(err) => {
            forward_serializable(app, ev::PAIR_ERROR, &err).unwrap_or_else(|_| {
                emit(
                    app,
                    ev::PAIR_ERROR,
                    &PairErrorEvent {
                        reason: format!("{err:?}"),
                    },
                );
            });
        }
        Event::QrScannedWithoutMultidevice(_) => {
            emit(
                app,
                ev::ERROR,
                &ErrorEvent {
                    message: "QR scanned but the phone does not have multi-device enabled"
                        .to_string(),
                },
            );
        }
        Event::ClientOutdated(_) => {
            emit(
                app,
                ev::ERROR,
                &ErrorEvent {
                    message: "WhatsApp client version is outdated; bump wa-rs and rebuild"
                        .to_string(),
                },
            );
        }

        // ---- Messages --------------------------------------------------
        Event::Message(message, info) => {
            let payload = build_message_event(*message, &info);
            emit(app, ev::MESSAGE, &payload);
        }
        Event::Receipt(receipt) => {
            // Forward the whole struct. The Tauri side gets the rich shape
            // wa-rs ships with, and we keep a lightweight ReceiptEvent
            // type around for forward compatibility.
            forward_serializable(app, ev::RECEIPT, &receipt).unwrap_or_else(|_| {
                emit(
                    app,
                    ev::RECEIPT,
                    &ReceiptEvent {
                        chat: String::new(),
                        from: String::new(),
                        message_ids: Vec::new(),
                        kind: format!("{receipt:?}"),
                    },
                );
            });
        }
        Event::UndecryptableMessage(inner) => {
            // We could not decrypt — surface as an error so the UI can show
            // a "waiting for this message" placeholder. wa-rs already
            // handles the retry receipt internally.
            emit(
                app,
                ev::ERROR,
                &ErrorEvent {
                    message: format!("undecryptable message: {inner:?}"),
                },
            );
        }
        Event::Notification(_node) => {
            // We do not forward raw protocol nodes to the UI — they are
            // a stability hazard. Drop on the floor for now.
        }

        // ---- Presence / chat state -------------------------------------
        Event::ChatPresence(update) => {
            forward_serializable(app, ev::CHAT_STATE, &update).unwrap_or_else(|_| {
                emit(
                    app,
                    ev::CHAT_STATE,
                    &ChatStateEvent {
                        chat: String::new(),
                        from: String::new(),
                        state: format!("{update:?}"),
                    },
                );
            });
        }
        Event::Presence(update) => {
            forward_serializable(app, ev::PRESENCE, &update).unwrap_or_else(|_| {
                emit(
                    app,
                    ev::PRESENCE,
                    &PresenceEvent {
                        from: String::new(),
                        online: false,
                        last_seen_ms: None,
                    },
                );
            });
        }

        // ---- History / offline sync ------------------------------------
        Event::HistorySync(_) => {
            // We disabled history sync via `skip_history_sync()`; receiving
            // one here would mean the toggle was flipped at runtime. Drop.
        }
        Event::OfflineSyncPreview(preview) => {
            emit(
                app,
                ev::OFFLINE_SYNC,
                &OfflineSyncEvent::Preview {
                    total: preview.total,
                    messages: preview.messages,
                    notifications: preview.notifications,
                    receipts: preview.receipts,
                },
            );
        }
        Event::OfflineSyncCompleted(completed) => {
            emit(
                app,
                ev::OFFLINE_SYNC,
                &OfflineSyncEvent::Completed {
                    count: completed.count,
                },
            );
        }

        // ---- Everything else: opaque, log only -------------------------
        other => {
            log::debug!("unhandled WhatsApp event: {other:?}");
        }
    }
}

/// Try to serialize `value` and emit it. Returns Err on serialization
/// failure so the caller can fall back to a typed payload.
fn forward_serializable<R, T>(
    app: &AppHandle<R>,
    name: &str,
    value: &T,
) -> Result<(), serde_json::Error>
where
    R: Runtime,
    T: serde::Serialize,
{
    let json = serde_json::to_value(value)?;
    if let Err(e) = app.emit(name, json) {
        log::warn!("failed to emit {name}: {e}");
    }
    Ok(())
}

/// Emit a typed payload, swallowing emit errors with a warning.
fn emit<R, T>(app: &AppHandle<R>, name: &str, payload: &T)
where
    R: Runtime,
    T: serde::Serialize + ?Sized,
{
    if let Err(e) = app.emit(name, payload) {
        log::warn!("failed to emit {name}: {e}");
    }
}

/// Translate a `wa::Message` + `MessageInfo` into the narrow [`MessageEvent`]
/// we ship to the frontend.
fn build_message_event(message: wa::Message, info: &MessageInfo) -> MessageEvent {
    let (kind, text, caption) = classify_message(&message);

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

/// Best-effort classification of a `wa::Message` payload.
fn classify_message(msg: &wa::Message) -> (MessageKind, Option<String>, Option<String>) {
    // Plain text — the most common case.
    if let Some(text) = msg.conversation.clone() {
        return (MessageKind::Text, Some(text), None);
    }

    // Extended text (formatted, with link previews / quotes).
    if let Some(ext) = &msg.extended_text_message {
        return (MessageKind::Text, ext.text.clone(), None);
    }

    // Image / video / audio / document — extract caption where applicable.
    if let Some(img) = &msg.image_message {
        return (MessageKind::Image, None, img.caption.clone());
    }
    if let Some(vid) = &msg.video_message {
        return (MessageKind::Video, None, vid.caption.clone());
    }
    if let Some(audio) = &msg.audio_message {
        let _ = audio;
        return (MessageKind::Audio, None, None);
    }
    if let Some(doc) = &msg.document_message {
        return (MessageKind::Document, None, doc.caption.clone());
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
    if let Some(reaction) = &msg.reaction_message {
        return (MessageKind::Reaction, reaction.text.clone(), None);
    }

    (MessageKind::Other, None, None)
}
