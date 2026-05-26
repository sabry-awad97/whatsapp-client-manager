/**
 * Thin wrapper over the Tauri IPC surface — multi-account edition.
 *
 * Every command that operates on an account takes a `deviceId: number`.
 * Every event subscription takes a `deviceId` and listens to the
 * per-device event name `whatsapp:{deviceId}:{suffix}`.
 *
 * Keep in sync with `src-tauri/src/whatsapp/dto.rs` and `commands.rs`.
 */

import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

// ---- DTO mirrors --------------------------------------------------------

export type AccountDto = {
  deviceId: number;
  label: string;
  running: boolean;
  connected: boolean;
  paired: boolean;
  pushName: string | null;
  pn: string | null;
};

export type StatusDto = {
  deviceId: number;
  paired: boolean;
  connected: boolean;
  loggedIn: boolean;
  pn: string | null;
  lid: string | null;
  pushName: string | null;
};

export type SentDto = {
  deviceId: number;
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
export type ErrorEventPayload = { message: string };
export type ReceiptEventPayload = Record<string, unknown>;
export type PairSuccessEventPayload = Record<string, unknown>;
export type PairErrorEventPayload = Record<string, unknown>;

// Plugin command prefix — all commands live inside the "whatsapp" plugin.
const CMD = (name: string) => `plugin:whatsapp|${name}`;

// ---- Account lifecycle commands ----------------------------------------

export function listAccounts(): Promise<AccountDto[]> {
  return invoke<AccountDto[]>(CMD("wa_list_accounts"));
}

export function addAccount(label: string): Promise<number> {
  return invoke<number>(CMD("wa_add_account"), { label });
}

export function removeAccount(deviceId: number): Promise<void> {
  return invoke<void>(CMD("wa_remove_account"), { deviceId });
}

// ---- Per-account commands -----------------------------------------------

export function status(deviceId: number): Promise<StatusDto> {
  return invoke<StatusDto>(CMD("wa_status"), { deviceId });
}

export function requestPairCode(
  deviceId: number,
  phoneNumber: string,
  customCode?: string,
): Promise<string> {
  return invoke<string>(CMD("wa_request_pair_code"), {
    deviceId,
    phoneNumber,
    customCode: customCode ?? null,
  });
}

export function sendText(
  deviceId: number,
  chatJid: string,
  text: string,
): Promise<SentDto> {
  return invoke<SentDto>(CMD("wa_send_text_message"), {
    deviceId,
    chatJid,
    text,
  });
}

export function markRead(
  deviceId: number,
  chatJid: string,
  messageIds: string[],
  senderJid?: string,
): Promise<void> {
  return invoke<void>(CMD("wa_mark_read"), {
    deviceId,
    chatJid,
    senderJid: senderJid ?? null,
    messageIds,
  });
}

export function setPresence(deviceId: number, online: boolean): Promise<void> {
  return invoke<void>(CMD("wa_set_presence"), { deviceId, online });
}

export function disconnect(deviceId: number): Promise<void> {
  return invoke<void>(CMD("wa_disconnect"), { deviceId });
}

// ---- Configuration commands ---------------------------------------------

export function getDbPath(): Promise<string> {
  return invoke<string>(CMD("wa_get_db_path"));
}

export function getRegistryPath(): Promise<string> {
  return invoke<string>(CMD("wa_get_registry_path"));
}

// ---- Per-device event subscriptions ------------------------------------
//
// Event names follow the pattern `whatsapp:{deviceId}:{suffix}`.

function devEv(deviceId: number, suffix: string): string {
  return `whatsapp:${deviceId}:${suffix}`;
}

export function onState(
  deviceId: number,
  cb: (e: StateEvent) => void,
): Promise<UnlistenFn> {
  return listen<StateEvent>(devEv(deviceId, "state"), (e) => cb(e.payload));
}

export function onQrCode(
  deviceId: number,
  cb: (e: PairingCodeEvent) => void,
): Promise<UnlistenFn> {
  return listen<PairingCodeEvent>(devEv(deviceId, "pair:qr"), (e) =>
    cb(e.payload),
  );
}

export function onPairCode(
  deviceId: number,
  cb: (e: PairingCodeEvent) => void,
): Promise<UnlistenFn> {
  return listen<PairingCodeEvent>(devEv(deviceId, "pair:code"), (e) =>
    cb(e.payload),
  );
}

export function onPairSuccess(
  deviceId: number,
  cb: (e: PairSuccessEventPayload) => void,
): Promise<UnlistenFn> {
  return listen<PairSuccessEventPayload>(devEv(deviceId, "pair:success"), (e) =>
    cb(e.payload),
  );
}

export function onPairError(
  deviceId: number,
  cb: (e: PairErrorEventPayload) => void,
): Promise<UnlistenFn> {
  return listen<PairErrorEventPayload>(devEv(deviceId, "pair:error"), (e) =>
    cb(e.payload),
  );
}

export function onMessage(
  deviceId: number,
  cb: (e: MessageEvent) => void,
): Promise<UnlistenFn> {
  return listen<MessageEvent>(devEv(deviceId, "message"), (e) => cb(e.payload));
}

export function onReceipt(
  deviceId: number,
  cb: (e: ReceiptEventPayload) => void,
): Promise<UnlistenFn> {
  return listen<ReceiptEventPayload>(devEv(deviceId, "receipt"), (e) =>
    cb(e.payload),
  );
}

export function onPresence(
  deviceId: number,
  cb: (e: PresenceEventPayload) => void,
): Promise<UnlistenFn> {
  return listen<PresenceEventPayload>(devEv(deviceId, "presence"), (e) =>
    cb(e.payload),
  );
}

export function onChatState(
  deviceId: number,
  cb: (e: ChatStateEventPayload) => void,
): Promise<UnlistenFn> {
  return listen<ChatStateEventPayload>(devEv(deviceId, "chatstate"), (e) =>
    cb(e.payload),
  );
}

export function onOfflineSync(
  deviceId: number,
  cb: (e: OfflineSyncEvent) => void,
): Promise<UnlistenFn> {
  return listen<OfflineSyncEvent>(devEv(deviceId, "offline_sync"), (e) =>
    cb(e.payload),
  );
}

export function onError(
  deviceId: number,
  cb: (e: ErrorEventPayload) => void,
): Promise<UnlistenFn> {
  return listen<ErrorEventPayload>(devEv(deviceId, "error"), (e) =>
    cb(e.payload),
  );
}
