# Research: `wa-rs` crate

> Source: <https://crates.io/crates/wa-rs> · <https://docs.rs/wa-rs/0.2.0/wa_rs/> · <https://github.com/homunbot/wa-rs>
> Latest version analyzed: **0.2.0**, MIT licensed.
> **Fork** of `whatsapp-rust` (oxidezap/whatsapp-rust) by João Lucas de Oliveira Lopes, with **stable Rust support** and bug fixes.
> Originally inspired by [whatsmeow](https://github.com/tulir/whatsmeow) (Go) and [Baileys](https://github.com/WhiskeySockets/Baileys) (TypeScript).

This document captures what we need to know to embed `wa-rs` inside our Tauri 2 backend. For the concrete integration plan against `apps/web/src-tauri`, see `apps/web/src-tauri/src/INTEGRATION.md`.

---

## 1. What is `wa-rs`?

A high-performance, async Rust implementation of the **WhatsApp Web multi-device protocol**. It does **not** use the official WhatsApp Business Cloud API; it speaks the same wire protocol that the WhatsApp Web/Desktop client uses, including:

- **Noise XX / IK / XXfallback** handshakes for transport encryption.
- **Signal Protocol** (Double Ratchet + Sender Keys) for end-to-end encryption.
- **WhatsApp binary protocol** (custom XML-like nodes encoded with token dictionary + AES-256-GCM framing).
- **App-state sync** (contacts, mutes, pins, archives, etc.).
- **Media pipeline** (AES-256-CBC + HMAC-SHA256, CDN upload/download).

> ⚠️ **Compliance note from upstream README:** "This is an unofficial, open-source reimplementation. Using custom WhatsApp clients may violate Meta's Terms of Service and could result in account suspension. Use at your own risk." We must surface this disclaimer in our app UI before pairing.

### Why `wa-rs` and not `whatsapp-rust`?

`whatsapp-rust` requires a **nightly** Rust toolchain because it uses `#![feature(portable_simd)]`. `wa-rs` removes that feature gate and replaces SIMD code paths with scalar implementations — letting us compile on **stable Rust** (1.77.2+, our Tauri scaffold's `rust-version`). It also dispatches `Event::PairError` on socket failures during pairing instead of silently returning, which matters for our UI error handling.

---

## 2. Workspace layout

`wa-rs` is a workspace of small crates we depend on individually:

```
wa-rs/
├── src/                          # Main client library (the `wa-rs` crate, path: wa_rs)
├── wacore/                       # Platform-agnostic core (wa-rs-core)
│   ├── binary/                   # Wire protocol (wa-rs-binary)
│   ├── libsignal/                # Signal Protocol (wa-rs-libsignal)
│   ├── noise/                    # Noise XX/IK/XXfallback (wa-rs-noise)
│   ├── appstate/                 # App-state mutation processing (wa-rs-appstate)
│   └── derive/                   # Proc macros (wa-rs-derive)
├── waproto/                      # Protocol Buffers types (wa-rs-proto)
├── storages/sqlite-storage/      # Default SQLite backend (wa-rs-sqlite-storage)
├── transports/tokio-transport/   # Default Tokio WebSocket transport (wa-rs-tokio-transport)
└── http_clients/ureq-client/     # Default ureq HTTP client (wa-rs-ureq-http)
```

### Crates we depend on

| Cargo name              | Rust path               | Purpose                                                     | Required     |
| ----------------------- | ----------------------- | ----------------------------------------------------------- | ------------ |
| `wa-rs`                 | `wa_rs`                 | High-level `Bot` / `Client` API                             | ✅           |
| `wa-rs-core`            | `wa_rs_core`            | Re-exported by `wa-rs`; only needed directly for some types | (transitive) |
| `wa-rs-proto`           | `wa_rs_proto`           | Protobuf message types (`wa::Message`, `wa::MessageKey`, …) | ✅           |
| `wa-rs-sqlite-storage`  | `wa_rs_sqlite_storage`  | Default `Backend` impl backed by SQLite                     | ✅           |
| `wa-rs-tokio-transport` | `wa_rs_tokio_transport` | Default WebSocket transport                                 | ✅           |
| `wa-rs-ureq-http`       | `wa_rs_ureq_http`       | Default media HTTP client (note: not `-client`)             | ✅           |

The trait-based abstractions (`Backend`, `TransportFactory`, `HttpClient`) are pluggable. The defaults (`SqliteStore`, `TokioWebSocketTransportFactory`, `UreqHttpClient`) are what we will use.

> Unlike the upstream `whatsapp-rust`, **`wa-rs` does not have a `Runtime` trait abstraction**. It is hard-wired to Tokio via the `tokio-native` feature. This is not a problem for us — Tauri 2 already runs on Tokio.

---

## 3. Toolchain & feature flags

### Toolchain

The crate's manifest declares `edition = "2024"` (Rust 2024 edition), but **does not require nightly** for any feature gates. Compatible with stable Rust ≥ 1.85 (Rust 2024 GA). Our Tauri scaffold pins `rust-version = "1.77.2"` and `edition = "2021"`, which we will leave alone — Cargo handles edition compatibility per-package, so a crate using edition 2024 builds fine inside a workspace consumer using edition 2021.

That said, the host toolchain on this machine is `rustc 1.92` (verified), so we are well above the floor.

No `rust-toolchain.toml` shenanigans needed.

### Feature matrix (`wa-rs`)

Defaults on (we keep all of these):

- `sqlite-storage` — pulls in `wa-rs-sqlite-storage`.
- `tokio-native` — multi-threaded Tokio (`tokio/rt-multi-thread`).
- `tokio-transport` — pulls in `wa-rs-tokio-transport`.
- `ureq-client` — pulls in `wa-rs-ureq-http`.

Optional (off by default):

- `signal` — Tokio's Unix signal handling. We **do not** want this — Tauri owns Ctrl+C handling.
- `debug-snapshots` — DB snapshots on critical errors, for debugging.
- `danger-skip-tls-verify` — disables TLS verification on the transport. Never enable in production.

> Compared with `whatsapp-rust`, `wa-rs` has **fewer feature flags** and **no SIMD/runtime/cache toggles**. It's intentionally smaller and more opinionated.

---

## 4. Authentication flows

Two methods, both supported, can run **concurrently** (whichever finishes first wins):

### 4.1 QR code pairing (default)

1. Connect with no stored session.
2. Server emits a `pair-device` IQ with up to 5 refs.
3. Library generates QR strings (`ref,noise_pub,identity_pub,adv_secret`) and emits `Event::PairingQrCode { code, timeout }`.
4. First QR is valid for ~60s, subsequent ones for ~20s each.
5. User scans with **WhatsApp → Settings → Linked Devices → Link a Device**.
6. `Event::PairSuccess(PairSuccess { id, lid, business_name, platform })` fires; session is persisted.
7. On socket failure during pairing the library now dispatches `Event::PairError(...)` (this is the behavior fix vs. upstream).

### 4.2 Pair code (phone number)

1. Caller invokes `client.pair_with_code(PairCodeOptions { phone_number, .. })`.
2. Library returns an 8-character Crockford Base32 code (random or caller-supplied via `custom_code`).
3. User enters code in **WhatsApp → Linked Devices → Link with phone number instead**.
4. Same `Event::PairSuccess` outcome.

`PairCodeOptions` (verified via docs.rs):

```rust
pub struct PairCodeOptions {
    pub phone_number: String,           // e.g. "15551234567" (no leading zeros, no `+`)
    pub show_push_notification: bool,   // default: true
    pub custom_code: Option<String>,    // 8 Crockford-Base32 chars, or None for random
    pub platform_id: PlatformId,        // required (e.g. PlatformId::Chrome)
    pub platform_display: String,       // required (e.g. "Chrome (Linux)")
}
```

> ⚠️ **API difference from `whatsapp-rust`:** `platform_id` and `platform_display` are **required fields**, not `Option`. Use `PairCodeOptions::default()` for sensible defaults, or always provide them explicitly.

### 4.3 What gets persisted

After successful pair:

- Phone JID (`pn`) and LID JID.
- Identity / noise / signed-pre-key keypairs.
- Registration ID, push name.
- ADV signed device identity.
- Server cert chain (so the next connect can use Noise IK and skip a round trip).

All of this is stored in the `Backend` impl (SQLite by default). On subsequent app launches, the same DB → same session → no re-pairing.

---

## 5. The Bot builder (recommended entry point)

```rust
use std::sync::Arc;
use wa_rs::bot::Bot;
use wa_rs::types::events::Event;
use wa_rs_sqlite_storage::SqliteStore;
use wa_rs_tokio_transport::TokioWebSocketTransportFactory;
use wa_rs_ureq_http::UreqHttpClient;

let backend = Arc::new(SqliteStore::new("whatsapp.db").await?);

let mut bot = Bot::builder()
    .with_backend(backend)
    .with_transport_factory(TokioWebSocketTransportFactory::new())
    .with_http_client(UreqHttpClient::new())
    .skip_history_sync()                          // bots usually don't need full history
    .on_event(|event, client| async move {
        match event {                             // NB: by-value Event, not Arc<Event>
            Event::PairingQrCode { code, .. }    => println!("QR:\n{code}"),
            Event::Connected(_)                  => println!("connected"),
            Event::Message(msg, info)            => println!("from {}: {:?}", info.source.sender, msg),
            _ => {}
        }
    })
    .build()
    .await?;

let handle = bot.run().await?;                    // returns tokio::task::JoinHandle<()>
let _ = handle.await;                             // keep running until disconnect
```

Verified `bot.run()` signature: `pub async fn run(&mut self) -> anyhow::Result<tokio::task::JoinHandle<()>>`. The outer `Result` covers startup errors; awaiting the inner `JoinHandle` waits for the run loop to exit. The handle is a normal Tokio handle, so `handle.abort()` cancels the background task.

> ⚠️ **API difference from `whatsapp-rust`:**
>
> - `wa-rs` does **not** have a `with_runtime(...)` builder method (no `Runtime` trait — Tokio is hard-wired).
> - `bot.run()` returns `JoinHandle<()>`, not a custom `BotHandle`. Awaiting it returns `Result<(), JoinError>`.
> - `on_event` closures receive `Event` **by value** (and `Arc<Client>` by clone), not `Arc<Event>`. So you `match event` directly, no `&*` dereference needed.

### Multi-account scoping

For multiple WhatsApp numbers in one process, give each its own `device_id` inside the same SQLite DB (the multi-account API mirrors `whatsapp-rust`):

```rust
let backend1 = Arc::new(SqliteStore::new_for_device("whatsapp.db", 1).await?);
let backend2 = Arc::new(SqliteStore::new_for_device("whatsapp.db", 2).await?);
```

Every table is scoped by `device_id`, so the rows do not collide.

---

## 6. The event model

`Event` is at `wa_rs::types::events::Event` (re-exported from `wa-rs-core`). Variants we care about (verified against the docs.rs index):

| Category        | Variants we'll handle                                                                                                                                     |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Connection      | `Connected`, `Disconnected`, `LoggedOut`, `StreamReplaced`, `StreamError`, `ConnectFailure`, `TemporaryBan`                                               |
| Pairing         | `PairingQrCode { code, timeout }`, `PairingCode { code, timeout }`, `PairSuccess(...)`, `PairError(...)`, `QrScannedWithoutMultidevice`, `ClientOutdated` |
| Messages        | `Message(Box<wa::Message>, Arc<MessageInfo>)`, `Receipt(...)`, `UndecryptableMessage(...)`                                                                |
| Presence        | `ChatPresence(...)`, `Presence(...)`                                                                                                                      |
| User updates    | `PictureUpdate(...)`, `PushNameUpdate(...)`, `SelfPushNameUpdated(...)`, `UserAboutUpdate(...)`                                                           |
| Group/community | `GroupUpdate(...)`                                                                                                                                        |
| Chat state      | `PinUpdate`, `MuteUpdate`, `ArchiveUpdate`, `StarUpdate`, `MarkChatAsReadUpdate`, `DeleteChatUpdate`, `DeleteMessageForMeUpdate`                          |
| History sync    | `HistorySync(...)`, `OfflineSyncPreview(...)`, `OfflineSyncCompleted(...)`                                                                                |
| Devices         | `DeviceListUpdate(...)`, `IdentityChange(...)`, `BusinessStatusUpdate(...)`                                                                               |
| Calls           | `IncomingCall(...)`                                                                                                                                       |
| Misc            | `DisappearingModeChanged(...)`, `Notification(Arc<OwnedNodeRef>)`, `RawNode(...)`                                                                         |

Always include a wildcard `_ => {}` arm: the enum has many variants and may grow with new releases.

### `LazyHistorySync` (RAM optimization)

History sync emits `Event::HistorySync(Box<LazyHistorySync>)`. The `LazyHistorySync` only carries:

- `sync_type()`, `chunk_order()`, `progress()` — cheap metadata.
- `raw_bytes() -> &[u8]` — decompressed protobuf bytes (still encoded).
- `get() -> Option<&wa::HistorySync>` — full decode, cached via `OnceLock`.

If we don't call `.get()`, we never pay the multi-MB decode cost. Combined with `skip_history_sync()` on the builder, we have very granular control over history processing.

---

## 7. Sending messages

Verified `Client` API surface (selected):

```rust
// Plain text / wrapped message — auto-routes DM vs group vs newsletter.
pub async fn send_message(&self, to: Jid, message: wa::Message) -> Result<String, anyhow::Error>;

// With extra options (extra stanza nodes, custom message id, ephemeral expiration).
pub async fn send_message_with_options(
    &self, to: Jid, message: wa::Message, options: SendOptions,
) -> Result<String, anyhow::Error>;

pub async fn edit_message(&self, to: Jid, original_id: impl Into<String>, new_content: wa::Message) -> Result<String>;
pub async fn revoke_message(&self, to: Jid, message_id: impl Into<String>, revoke_type: RevokeType) -> Result<()>;
pub async fn mark_as_read(&self, chat: &Jid, sender: Option<&Jid>, message_ids: Vec<String>) -> Result<()>;
pub async fn upload(&self, data: Vec<u8>, media_type: MediaType) -> Result<UploadResponse>;
pub async fn download(&self, downloadable: &dyn Downloadable) -> Result<Vec<u8>>;
pub async fn download_to_writer<W: Write + Seek + Send + 'static>(&self, downloadable: &dyn Downloadable, writer: W) -> Result<W>;
```

Examples:

```rust
use wa_rs_proto::whatsapp as wa;

// Plain text DM
let id = client.send_message(
    "15551234567@s.whatsapp.net".parse()?,
    wa::Message {
        conversation: Some("hello".into()),
        ..Default::default()
    },
).await?;
println!("sent {id}");

// Image with caption (after upload)
use wa_rs::download::MediaType;
let upload = client.upload(image_bytes, MediaType::Image).await?;
let msg = wa::Message {
    image_message: Some(Box::new(wa::message::ImageMessage {
        url: Some(upload.url),
        direct_path: Some(upload.direct_path),
        media_key: Some(upload.media_key.to_vec()),
        file_sha256: Some(upload.file_sha256.to_vec()),
        file_enc_sha256: Some(upload.file_enc_sha256.to_vec()),
        file_length: Some(upload.file_length),
        media_key_timestamp: Some(upload.media_key_timestamp),
        mimetype: Some("image/jpeg".into()),
        caption: Some("look at this".into()),
        ..Default::default()
    })),
    ..Default::default()
};
client.send_message(jid, msg).await?;
```

> ⚠️ **API difference from `whatsapp-rust`:** `upload(data, media_type)` takes only two arguments — there is no `UploadOptions` parameter. The returned `UploadResponse` has the same field shape but **field types may differ slightly** (`media_key` as `[u8; 32]` array vs. `Vec<u8>`). Use `.to_vec()` to convert when populating protobuf messages, since the proto fields are `Option<Vec<u8>>`.

---

## 8. Receiving messages

Inside the event handler we get `Event::Message(Box<wa::Message>, Arc<MessageInfo>)`. The library has already:

1. Decrypted the Signal/sender-key payload.
2. Auto-acked delivery receipts.
3. Auto-handled retry receipts on decryption failure.
4. Auto-handled PDO recovery for `<unavailable>` messages (e.g., already-viewed view-once).

### Read receipts (manual)

The library does **not** send `<read>` receipts automatically. Call:

```rust
client.mark_as_read(
    &chat_jid,
    None,                                  // or Some(&sender_jid) in groups
    vec![message_id.to_string()],
).await?;
```

### Media download

The `Downloadable` trait is automatically implemented for `ImageMessage`, `VideoMessage`, `AudioMessage`, `DocumentMessage`, `StickerMessage`, and others.

```rust
if let Some(img) = &msg.image_message {
    let bytes = client.download(img.as_ref()).await?;            // buffered
    // or, for large files:
    let file = std::fs::File::create("video.mp4")?;
    let _file = client.download_to_writer(vid.as_ref(), file).await?;  // streaming, ~40KB RAM
}
```

The streaming variant uses ~40KB of RAM regardless of file size. It also auto-retries on auth-token expiry / 404 / 410 (URL expired) by refreshing media credentials.

---

## 9. Feature surface (high level)

`Client` exposes namespaced feature accessors. Verified on docs.rs:

| Accessor             | Purpose                                                                  |
| -------------------- | ------------------------------------------------------------------------ |
| `client.blocking()`  | Block / unblock contacts; query block list.                              |
| `client.groups()`    | Create / leave groups; manage participants, subject; invite links; etc.  |
| `client.presence()`  | Set self-presence; subscribe / unsubscribe to other users' presence.     |
| `client.chatstate()` | Send composing / recording / paused indicators.                          |
| `client.contacts()`  | `is_on_whatsapp(&[Jid])`, profile pictures, user info.                   |
| `client.tc_token()`  | Issue / fetch / prune trusted-contact privacy tokens (mostly automatic). |
| `client.mex()`       | Raw MEX (GraphQL) queries / mutations.                                   |

The bulk of these we do not need on day 1. We will start with **send / receive / contacts / presence** and grow from there.

> ⚠️ Note: `wa-rs` 0.2.0 has **fewer feature accessors** than the upstream `whatsapp-rust` 0.6.0 — there is no `client.community()`, `client.newsletter()`, `client.polls()`, `client.profile()`, `client.chat_actions()`, `client.status()`, `client.signal()`, or `client.media_reupload()`. Communities, newsletters, polls, status updates, and profile editing are all out of scope for this fork. If we need any of those, we either fall back to `whatsapp-rust` (nightly) or send raw IQ stanzas via `client.send_iq(...)`.

---

## 10. Storage backend

`SqliteStore` (`wa-rs-sqlite-storage`) implements the storage traits required by `Backend`. It uses Diesel + r2d2 with WAL mode and embedded migrations.

```toml
wa-rs-sqlite-storage = "0.2"
```

Schema highlights (created automatically on first run):

- `device` — single-row device state (keys, JIDs, push name, app version, server cert chain, NCT salt, …).
- `identities`, `sessions`, `prekeys`, `signed_prekeys`, `sender_keys` — Signal protocol storage.
- `app_state_keys`, `app_state_versions`, `app_state_mutation_macs` — app state sync.
- `sender_key_devices` — per-device SKDM tracking.
- `lid_pn_mapping`, `device_registry`, `tc_tokens`, `base_keys`, `sent_messages` — protocol bookkeeping.

Every table is keyed by `device_id` so multi-account is safe in one DB file.

> ⚠️ Verify on first build whether the SQLite is bundled (links libsqlite3 from source) or system-linked (requires libsqlite3 on host). Upstream `whatsapp-rust` ships with a `bundled-sqlite` default; `wa-rs` may have a different default — we will see when `cargo check` runs.

### Custom backends

We can implement the storage traits ourselves if we ever need to share state across processes. For day 1 we will not.

---

## 11. Connection lifecycle & reconnection

The library handles reconnection automatically. Highlights (verified from `Client` docs):

- `client.is_connected() -> bool`
- `client.is_logged_in() -> bool`
- `client.wait_for_socket(timeout)` — wait until the noise socket is established (useful before requesting a pair code).
- `client.wait_for_connected(timeout)` — wait until logged in.
- `client.connect()` / `client.disconnect()` — manual lifecycle.
- `client.enable_auto_reconnect: Arc<AtomicBool>` — toggle auto-reconnect at runtime.
- **Stream errors** are dispatched as discrete events:
  - `401` → `LoggedOut` (must re-pair). Auto-reconnect disabled.
  - `409` → `StreamReplaced`. Auto-reconnect disabled.
  - `429` → bumps backoff.
  - `503` → normal backoff.
  - `515` → expected (post-pairing); reconnects immediately with no backoff.
  - `516` → `LoggedOut` (device removed remotely).
- **Keepalive** runs every 15–30s. If 20s pass after a send with no receive, the socket is considered dead and reconnects.

We do not need to implement any retry logic ourselves. We just listen to events.

---

## 12. Logging

The crate uses the `log` facade. Inside Tauri we will route this through `tauri-plugin-log`'s builder (already wired in `lib.rs`), which is essentially `env_logger` under the hood — `RUST_LOG` works for fine-grained filtering.

Useful targets to know:

- `Client/Keepalive`, `Client/Send`, `Client/Recv`, `Client/IQ`, `Client/Ack`
- `Client/Pair`, `Client/PairCode`
- `Client/OfflineSync`, `Client/AppState`
- `Client/Group`, `Client/Contacts`, `Client/Receipt`, `Client/PDO`
- `Chatstate`, `PresenceHandler`

Example:

```bash
$Env:RUST_LOG = "info,Client/Pair=debug,Client/PairCode=debug,Client/Send=debug"
cargo tauri dev
```

---

## 13. Compliance & security checklist (read before shipping)

1. **ToS warning.** Show the upstream disclaimer in the pairing screen.
2. **End-to-end encryption is preserved.** Plaintext only ever lives in this Rust process; never expose Signal session bytes or media keys over IPC. The only payloads crossing into the webview should be already-decrypted plaintext / decoded protobufs / decrypted media.
3. **Storage on disk.** The SQLite DB contains long-term identity keys, signed pre-keys, and Signal sessions. Treat it like a credential store. Place it under the OS-appropriate per-user app-data directory (`tauri::path::PathResolver::app_local_data_dir`) and rely on OS-level disk encryption.
4. **Multi-instance.** Two processes pointing at the same SQLite file will fight over the WAL. We must ensure only one Tauri instance per `device_id` is running. Tauri 2's single-instance plugin or our own lockfile is sufficient. Out of scope for the integration spike.
5. **Logout vs disconnect.** `client.disconnect()` is graceful socket close; pairing state is preserved. Wiping the SQLite file (or its rows for a given `device_id`) is the only way to fully sign out — `wa-rs` 0.2.0 does **not** expose a `client.logout()` method (unlike upstream `whatsapp-rust`). To sign out, we (a) call `disconnect()`, (b) delete the DB file.
6. **Proxy / corporate networks.** The default transport ignores OS proxy settings. If a user is behind a corporate proxy we'd implement a custom `TransportFactory`. Not blocking day 1.
7. **Clock drift.** The protocol uses TC token buckets keyed by Unix timestamp. A wildly skewed system clock (>±1 day) will cause token mismatches.

---

## 14. Open questions / things to validate during the integration spike

These will be resolved on first compile / first run and the answers folded back into `INTEGRATION.md`:

- [x] Does `wa-rs-sqlite-storage` bundle SQLite or link against the system libsqlite3? **Verified at integration time:** it does **not** bundle. We pin `libsqlite3-sys = { version = "0.35", features = ["bundled"] }` in our `Cargo.toml` so Cargo's feature unification turns on bundled mode for diesel's transitive dependency.
- [ ] Can the bundled `ureq 3.x` rustls/webpki-roots TLS stack reach `web.whatsapp.com` from this network without extra cert-pinning shenanigans?
- [ ] How big is the resulting `app.exe` after adding `wa-rs`? **First measurement:** debug build is ~40 MB (no symbol stripping, no LTO). Release with `lto = "thin"`, `codegen-units = 1`, `strip = "symbols"` should land closer to ~12 MB.
- [ ] Multi-account: do we want one Tauri window per account, or one window with an account picker? Affects whether we run multiple `Bot`s in one process.

---

## 15. Reference URLs

- crates.io: <https://crates.io/crates/wa-rs>
- docs.rs: <https://docs.rs/wa-rs/0.2.0/wa_rs/>
- GitHub (fork): <https://github.com/homunbot/wa-rs>
- Upstream (nightly): <https://github.com/oxidezap/whatsapp-rust>
- Upstream documentation portal (still mostly applicable): <https://whatsapp-rust.jlucaso.com/>
- Inspiration: <https://github.com/tulir/whatsmeow> (Go), <https://github.com/WhiskeySockets/Baileys> (TypeScript)

---

**Next step:** see `apps/web/src-tauri/src/INTEGRATION.md` for the concrete integration design against this codebase.
