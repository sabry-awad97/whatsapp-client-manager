//! IPC data-transfer objects.
//!
//! All types use `i32` for `device_id` to match `SqliteStore::new_for_device`.
//! `serde(rename_all = "camelCase")` keeps the JS side idiomatic.

use serde::Serialize;

#[derive(Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct AccountDto {
    pub device_id: i32,
    pub label: String,
    pub running: bool,
    pub connected: bool,
    pub paired: bool,
    pub push_name: Option<String>,
    pub pn: Option<String>,
}

#[derive(Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct StatusDto {
    pub device_id: i32,
    pub paired: bool,
    pub connected: bool,
    pub logged_in: bool,
    pub pn: Option<String>,
    pub lid: Option<String>,
    pub push_name: Option<String>,
}

#[derive(Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SentDto {
    pub device_id: i32,
    pub message_id: String,
    pub chat_jid: String,
}

// ---- Event payloads -------------------------------------------------------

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
    pub text: Option<String>,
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
