/**
 * Thin wrapper over the Tauri IPC surface exposed by `src-tauri/src/whatsapp/commands.rs`.
 *
 * Every function here corresponds 1:1 to a `#[tauri::command]` on the Rust
 * side; the typed event helpers correspond to the events emitted from
 * `src-tauri/src/whatsapp/events.rs`.
 *
 * Keep this file in sync with the Rust DTOs in `src-tauri/src/whatsapp/dto.rs`.
 */

import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

// ---- DTO mirrors --------------------------------------------------------

export type StatusDto = {
  paired: boolean;
  connected: boolean;
  loggedIn: boolean;
  pn: string | null;
  lid: string | null;
  pushName: string | null;
};

export type SentDto = {
  messageId: string;
  chatJid: string;
};

// ---- Event payloads -----------------------------------------------------

export type StateEvent =
  | { kind: "connected" }
  | { kind: "disconnected" }
  | { kind: "logged_out"; reason?: string | null }
  | { kind: "stream_replaced" }
  | { kind: "connect_failure"; reason: string }
  | { kind: "temporary_ban"; reason: string; expiresInSecs: number };

export type PairingCodeEvent = {
  code: string;
  timeoutSecs: number;
};

export type MessageKind =
  | "text"
  | "image"
  | "video"
  | "audio"
  | "document"
  | "sticker"
  | "location"
  | "contact"
  | "reaction"
  | "other";

export type MessageEvent = {
  id: string;
  chat: string;
  sender: string;
  fromMe: boolean;
  timestampMs: number;
  kind: MessageKind;
  text: string | null;
  caption: string | null;
  isGroup: boolean;
  pushName: string | null;
};

export type OfflineSyncEvent =
  | {
      kind: "preview";
      total: number;
      messages: number;
      notifications: number;
      receipts: number;
    }
  | { kind: "completed"; count: number };

export type ChatStateEventPayload = {
  chat: string;
  from: string;
  state: string;
};

export type PresenceEventPayload = {
  from: string;
  online: boolean;
  lastSeenMs: number | null;
};

export type ErrorEventPayload = {
  message: string;
};

// We forward `wa_rs::types::events::Receipt` by serde, so its shape is
// whatever wa-rs ships. Treat as opaque for now.
export type ReceiptEventPayload = Record<string, unknown>;
export type PairSuccessEventPayload = Record<string, unknown>;
export type PairErrorEventPayload = Record<string, unknown>;

// ---- Commands -----------------------------------------------------------

export function status(): Promise<StatusDto> {
  return invoke<StatusDto>("wa_status");
}

export function requestPairCode(
  phoneNumber: string,
  customCode?: string,
): Promise<string> {
  return invoke<string>("wa_request_pair_code", {
    phoneNumber,
    customCode: customCode ?? null,
  });
}

export function sendText(chatJid: string, text: string): Promise<SentDto> {
  return invoke<SentDto>("wa_send_text_message", { chatJid, text });
}

export function markRead(
  chatJid: string,
  messageIds: string[],
  senderJid?: string,
): Promise<void> {
  return invoke<void>("wa_mark_read", {
    chatJid,
    senderJid: senderJid ?? null,
    messageIds,
  });
}

export function setPresence(online: boolean): Promise<void> {
  return invoke<void>("wa_set_presence", { online });
}

export function disconnect(): Promise<void> {
  return invoke<void>("wa_disconnect");
}

// ---- Event subscriptions ------------------------------------------------

export function onState(cb: (e: StateEvent) => void): Promise<UnlistenFn> {
  return listen<StateEvent>("whatsapp:state", (e) => cb(e.payload));
}

export function onQrCode(
  cb: (e: PairingCodeEvent) => void,
): Promise<UnlistenFn> {
  return listen<PairingCodeEvent>("whatsapp:pair:qr", (e) => cb(e.payload));
}

export function onPairCode(
  cb: (e: PairingCodeEvent) => void,
): Promise<UnlistenFn> {
  return listen<PairingCodeEvent>("whatsapp:pair:code", (e) => cb(e.payload));
}

export function onPairSuccess(
  cb: (e: PairSuccessEventPayload) => void,
): Promise<UnlistenFn> {
  return listen<PairSuccessEventPayload>("whatsapp:pair:success", (e) =>
    cb(e.payload),
  );
}

export function onPairError(
  cb: (e: PairErrorEventPayload) => void,
): Promise<UnlistenFn> {
  return listen<PairErrorEventPayload>("whatsapp:pair:error", (e) =>
    cb(e.payload),
  );
}

export function onMessage(cb: (e: MessageEvent) => void): Promise<UnlistenFn> {
  return listen<MessageEvent>("whatsapp:message", (e) => cb(e.payload));
}

export function onReceipt(
  cb: (e: ReceiptEventPayload) => void,
): Promise<UnlistenFn> {
  return listen<ReceiptEventPayload>("whatsapp:receipt", (e) => cb(e.payload));
}

export function onPresence(
  cb: (e: PresenceEventPayload) => void,
): Promise<UnlistenFn> {
  return listen<PresenceEventPayload>("whatsapp:presence", (e) =>
    cb(e.payload),
  );
}

export function onChatState(
  cb: (e: ChatStateEventPayload) => void,
): Promise<UnlistenFn> {
  return listen<ChatStateEventPayload>("whatsapp:chatstate", (e) =>
    cb(e.payload),
  );
}

export function onOfflineSync(
  cb: (e: OfflineSyncEvent) => void,
): Promise<UnlistenFn> {
  return listen<OfflineSyncEvent>("whatsapp:offline_sync", (e) =>
    cb(e.payload),
  );
}

export function onError(
  cb: (e: ErrorEventPayload) => void,
): Promise<UnlistenFn> {
  return listen<ErrorEventPayload>("whatsapp:error", (e) => cb(e.payload));
}
