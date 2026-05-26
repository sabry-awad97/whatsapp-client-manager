//! Serde DTOs that cross the IPC boundary.
//!
//! These types are intentionally narrow and hand-rolled. We do not expose
//! `wa_rs_proto::whatsapp::Message` directly because:
//!
//! 1. The protobuf shape is huge and noisy — most fields are irrelevant to
//!    the UI.
//! 2. Protobuf field types (`Option<Vec<u8>>` everywhere, repeated nested
//!    `Box`es) are awkward in TypeScript.
//! 3. We want to keep the front-end contract stable across `wa-rs` upgrades.

use serde::Serialize;

#[derive(Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct StatusDto {
    /// Whether a session is paired and stored.
    pub paired: bool,
    /// Whether the WhatsApp socket is currently connected.
    pub connected: bool,
    /// Whether we have completed the post-handshake login.
    pub logged_in: bool,
    /// Phone-number JID of this device, if known.
    pub pn: Option<String>,
    /// Linked-identifier JID of this device, if known.
    pub lid: Option<String>,
    /// Display name set on the device.
    pub push_name: Option<String>,
}

#[derive(Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SentDto {
    pub message_id: String,
    pub chat_jid: String,
}

#[derive(Serialize, Debug, Clone)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum StateEvent {
    Connected,
    Disconnected,
    LoggedOut {
        reason: Option<String>,
    },
    StreamReplaced,
    ConnectFailure {
        reason: String,
    },
    TemporaryBan {
        reason: String,
        expires_in_secs: i64,
    },
}

#[derive(Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct PairingCodeEvent {
    pub code: String,
    pub timeout_secs: u64,
}

#[derive(Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct PairSuccessEvent {
    pub jid: String,
    pub lid: String,
    pub push_name: String,
    pub platform: String,
}

#[derive(Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct PairErrorEvent {
    pub reason: String,
}

#[derive(Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct MessageEvent {
    pub id: String,
    pub chat: String,
    pub sender: String,
    pub from_me: bool,
    pub timestamp_ms: i64,
    pub kind: MessageKind,
    /// Plain text content if the message is text-shaped.
    pub text: Option<String>,
    /// Caption attached to a media message, if any.
    pub caption: Option<String>,
    pub is_group: bool,
    pub push_name: Option<String>,
}

#[derive(Serialize, Debug, Clone)]
#[serde(rename_all = "snake_case")]
pub enum MessageKind {
    Text,
    Image,
    Video,
    Audio,
    Document,
    Sticker,
    Location,
    Contact,
    Reaction,
    Other,
}

#[derive(Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ReceiptEvent {
    pub chat: String,
    pub from: String,
    pub message_ids: Vec<String>,
    pub kind: String,
}

#[derive(Serialize, Debug, Clone)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum OfflineSyncEvent {
    Preview {
        total: i32,
        messages: i32,
        notifications: i32,
        receipts: i32,
    },
    Completed {
        count: i32,
    },
}

#[derive(Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ChatStateEvent {
    pub chat: String,
    pub from: String,
    /// One of `composing`, `recording`, `paused`, `idle`.
    pub state: String,
}

#[derive(Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct PresenceEvent {
    pub from: String,
    pub online: bool,
    pub last_seen_ms: Option<i64>,
}

#[derive(Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ErrorEvent {
    pub message: String,
}
