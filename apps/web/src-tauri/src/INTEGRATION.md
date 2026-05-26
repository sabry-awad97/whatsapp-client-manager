# Integrating `wa-rs` into the Tauri backend

> Reads-along companion to `Research.md` at the workspace root. Read that first if you have not seen the crate before.
>
> Target: `apps/web/src-tauri/src/` — the Tauri 2 backend for our web app at `apps/web`.

---

## 0. Verification of the current state

Before designing anything, here is what the existing `src-tauri` looks like (verified from `Cargo.toml`, `src/lib.rs`, `src/main.rs`, `tauri.conf.json`, `capabilities/default.json`):

| Item                      | Current value                                                         | Notes                                                                                        |
| ------------------------- | --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Tauri                     | `2.11.2`                                                              | Stable v2.                                                                                   |
| `tauri-plugin-log`        | `2.8.0`                                                               | Already wired via `app.handle().plugin(...)` in `lib.rs:setup`.                              |
| Edition                   | `2021`                                                                | We will not bump this.                                                                       |
| `rust-version`            | `1.77.2`                                                              | Stable.                                                                                      |
| `lib`                     | `crate-type = ["staticlib", "cdylib", "rlib"]`                        | Library name is `app_lib`.                                                                   |
| Existing `[dependencies]` | `serde`, `serde_json`, `log`, `tauri`, `tauri-plugin-log`             | Minimal.                                                                                     |
| Frontend                  | Vite + React + TanStack Router (`apps/web/src`), running on port 3001 | `tauri.conf.json` knows about it.                                                            |
| Capabilities              | `core:default` only                                                   | We will need to add a couple more for the WhatsApp surface.                                  |
| Mock data lives at        | `apps/web/src/domain/mocks/`                                          | Suggests the data model exists; this integration replaces the mocks with live WhatsApp data. |
| Host toolchain            | `rustc 1.92`                                                          | Verified in this session.                                                                    |

The current `lib.rs` is essentially the Tauri 2 default scaffold:

```rust
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
```

There is no async runtime, no command, no managed state — perfect blank canvas.

---

## 1. Goals

1. **Run a single, long-lived `wa_rs::bot::Bot` per Tauri process.**
2. **Persist the WhatsApp session** to an OS-appropriate per-user data directory (no relative `whatsapp.db` in CWD).
3. **Expose pairing** (QR + pair code) and **basic chat operations** (send text, mark read, set presence) to the React frontend via Tauri commands and events.
4. **Forward `wa-rs` events** into the Tauri event bus so the React side can subscribe with `listen()` and update the UI.
5. **Stay on stable Rust and Tauri 2.** No nightly, no SIMD.

We are explicitly out of scope on day 1 for: media uploads/downloads, group admin, polls, status, business features. Those slot in later as additional commands.

---

## 2. Architecture overview

```
                              ┌────────────────────────────────────────────────┐
   React UI (apps/web/src) ◄──┤              Tauri 2 main process              │
                              │                                                │
       invoke()               │  ┌──────────────────────────────────────────┐  │
       ────────────────────►  │  │  wa_rs::bot::Bot (Tokio task)            │  │
                              │  │                                          │  │
       listen("...")          │  │   • Bot::run() → JoinHandle              │  │
       ◄────────────────────  │  │   • event handler closure                │  │
                              │  │   • Arc<Client> for outbound calls       │  │
                              │  └──────────────┬───────────────────────────┘  │
                              │                 │                              │
                              │                 ▼                              │
                              │     SqliteStore @ AppLocalData/whatsapp.db     │
                              └────────────────────────────────────────────────┘
```

Key principles:

- **Single source of truth = the `Client`.** Held in `tauri::State<WaState>`. Tauri commands borrow it; the run loop writes it.
- **Events flow in one direction.** `Event` from `wa-rs` → emitted on the `AppHandle` as a Tauri event → JS `listen()` callback updates UI.
- **Heavy work stays in Rust.** Decryption, encryption, media, app-state sync — none of that ever crosses IPC.
- **The Tokio runtime that runs the bot is the same one that runs Tauri.** Tauri 2 already runs Tokio internally (default feature), and `wa-rs` is hard-wired to Tokio. We use `tauri::async_runtime::spawn` to spawn the run loop.

---

## 3. File layout

```
apps/web/src-tauri/src/
├── lib.rs                      # Tauri builder, registers plugin/commands/state
├── main.rs                     # unchanged (just calls app_lib::run)
├── INTEGRATION.md              # ← this file
├── error.rs                    # AppError enum + serde::Serialize impl for IPC errors
├── paths.rs                    # resolve AppLocalData paths (DB location)
└── whatsapp/
    ├── mod.rs                  # public surface: WaState + spawn_bot
    ├── runtime.rs              # WaState, bot lifecycle (start)
    ├── events.rs               # Event → tauri::Emitter mapping (typed payloads)
    ├── commands.rs             # #[tauri::command] functions
    └── dto.rs                  # serde DTOs that cross IPC
```

Why this split:

- `error.rs` keeps a single place where every `Result<T, anyhow::Error>` we return to JS gets stringified into a stable JSON shape.
- `paths.rs` isolates OS-path logic so we can test it without `tauri::AppHandle`.
- `whatsapp/runtime.rs` owns the lifecycle of the `Bot`.
- `whatsapp/events.rs` is the only place that knows the wire format of frontend events.
- `whatsapp/dto.rs` defines the IPC schema. We do **not** expose `wa::Message` directly.

---

## 4. `Cargo.toml` deltas (verified against docs.rs)

```toml
[package]
name = "app"
version = "0.1.0"
edition = "2021"
rust-version = "1.77.2"
# … (unchanged)

[lib]
name = "app_lib"
crate-type = ["staticlib", "cdylib", "rlib"]

[build-dependencies]
tauri-build = { version = "2.6.2", features = [] }

[dependencies]
serde_json = "1.0.150"
serde = { version = "1.0.228", features = ["derive"] }
log = "0.4.30"
tauri = { version = "2.11.2", features = [] }
tauri-plugin-log = "2.8.0"

# --- wa-rs integration ---
wa-rs                  = { version = "0.2", default-features = true }  # sqlite-storage, tokio-native, tokio-transport, ureq-client are defaults
wa-rs-core             = "0.2"   # for Event, MessageInfo, JID parsing
wa-rs-proto            = "0.2"   # for wa::Message construction
wa-rs-sqlite-storage   = "0.2"
wa-rs-tokio-transport  = "0.2"
wa-rs-ureq-http        = "0.2"

# Force `wa-rs-sqlite-storage`'s transitive `libsqlite3-sys` to bundle
# SQLite from source instead of linking against a system `sqlite3.lib`.
# Without this, Windows MSVC builds fail with `LNK1181: cannot open
# input file 'sqlite3.lib'`.
libsqlite3-sys = { version = "0.35", features = ["bundled"] }

# --- runtime/IPC plumbing ---
tokio = { version = "1.48", features = ["sync", "macros"] }   # tauri pulls in rt-multi-thread
anyhow = "1"
thiserror = "1"
```

> **Why we list `wa-rs-core` / `wa-rs-proto` explicitly** even though `wa-rs` re-exports `wa_rs_proto`: doing so lets us write `use wa_rs_core::types::events::Event` and `use wa_rs_proto::whatsapp as wa` directly, instead of going through `wa_rs::types::events::Event` (which exists too) and `wa_rs::wa_rs_proto::whatsapp` (re-export). Both forms compile; the explicit form keeps imports short.

### Release profile (recommended, optional)

Add to the workspace `Cargo.toml` (or here):

```toml
[profile.release]
lto = "thin"
codegen-units = 1
strip = "symbols"
panic = "abort"
```

---

## 5. State and lifecycle

### 5.1 `WaState` (managed via `tauri::State`)

```rust
// src/whatsapp/runtime.rs
use std::sync::Arc;
use tokio::sync::OnceCell;
use wa_rs::Client;

/// What every Tauri command sees.
pub struct WaState {
    /// Filled in once the bot has booted at least once.
    /// `OnceCell` so commands invoked during startup can wait cleanly.
    inner: OnceCell<Arc<Client>>,
}

impl WaState {
    pub fn new() -> Self {
        Self { inner: OnceCell::new() }
    }

    /// Cheap clone for command implementations.
    pub fn client(&self) -> Option<Arc<Client>> {
        self.inner.get().cloned()
    }

    /// Borrow the client or return a clean error.
    pub fn client_or_err(&self) -> Result<Arc<Client>, crate::error::AppError> {
        self.inner.get().cloned().ok_or(crate::error::AppError::NotReady)
    }

    pub(crate) fn install(&self, client: Arc<Client>) -> Result<(), Arc<Client>> {
        self.inner.set(client)
    }
}

impl Default for WaState {
    fn default() -> Self { Self::new() }
}
```

### 5.2 Bot lifecycle

```rust
// src/whatsapp/runtime.rs (continued)
use tauri::{AppHandle, Manager};
use wa_rs::bot::Bot;
use wa_rs_sqlite_storage::SqliteStore;
use wa_rs_tokio_transport::TokioWebSocketTransportFactory;
use wa_rs_ureq_http::UreqHttpClient;

pub async fn spawn_bot(app: AppHandle, db_path: std::path::PathBuf) -> Result<(), crate::error::AppError> {
    let backend = Arc::new(
        SqliteStore::new(db_path.to_string_lossy().as_ref()).await?,
    );

    let app_for_events = app.clone();
    let mut bot = Bot::builder()
        .with_backend(backend)
        .with_transport_factory(TokioWebSocketTransportFactory::new())
        .with_http_client(UreqHttpClient::new())
        .skip_history_sync()
        .on_event(move |event, _client| {
            let app = app_for_events.clone();
            async move { crate::whatsapp::events::dispatch(&app, event); }
        })
        .build()
        .await?;

    let client = bot.client();                         // Arc<Client>
    let _ = app.state::<WaState>().install(client);

    // bot.run() returns JoinHandle<()>. Awaiting it waits for the run loop to exit.
    tauri::async_runtime::spawn(async move {
        match bot.run().await {
            Ok(handle) => {
                if let Err(e) = handle.await {
                    log::error!("WhatsApp bot run loop ended: {e:?}");
                }
            }
            Err(e) => log::error!("WhatsApp bot failed to start: {e:?}"),
        }
    });

    Ok(())
}
```

### 5.3 Wiring it into `lib.rs`

```rust
// src/lib.rs (rewritten)
mod error;
mod paths;
mod whatsapp;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(
            tauri_plugin_log::Builder::default()
                .level(log::LevelFilter::Info)
                .build(),
        )
        .manage(whatsapp::runtime::WaState::new())
        .invoke_handler(tauri::generate_handler![
            whatsapp::commands::wa_status,
            whatsapp::commands::wa_request_pair_code,
            whatsapp::commands::wa_send_text_message,
            whatsapp::commands::wa_mark_read,
            whatsapp::commands::wa_set_presence,
            whatsapp::commands::wa_disconnect,
        ])
        .setup(|app| {
            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                let db = match paths::db_path(&handle) {
                    Ok(p) => p,
                    Err(e) => { log::error!("db path: {e:?}"); return; }
                };
                if let Err(e) = whatsapp::runtime::spawn_bot(handle, db).await {
                    log::error!("bot spawn: {e:?}");
                }
            });
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
```

The set of commands listed above is the **day-1 surface**. We grow the list as features land.

---

## 6. Frontend ↔ backend contract

### 6.1 Events emitted to the webview

| Tauri event name        | Source                                                                       | Payload (TypeScript)                                                                                                 |
| ----------------------- | ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `whatsapp:state`        | `Connected`, `Disconnected`, `LoggedOut`, `StreamReplaced`, `ConnectFailure` | `{ kind: "connected" \| "disconnected" \| "logged_out" \| "stream_replaced" \| "connect_failure"; reason?: string }` |
| `whatsapp:pair:qr`      | `Event::PairingQrCode`                                                       | `{ code: string; timeoutSecs: number }`                                                                              |
| `whatsapp:pair:code`    | `Event::PairingCode`                                                         | `{ code: string; timeoutSecs: number }`                                                                              |
| `whatsapp:pair:success` | `Event::PairSuccess`                                                         | `{ jid: string; lid: string; pushName: string; platform: string }`                                                   |
| `whatsapp:pair:error`   | `Event::PairError`                                                           | `{ reason: string }`                                                                                                 |
| `whatsapp:message`      | `Event::Message`                                                             | `MessagePayload` (see `dto.rs`)                                                                                      |
| `whatsapp:receipt`      | `Event::Receipt`                                                             | `{ chat: string; from: string; messageIds: string[]; type: string }`                                                 |
| `whatsapp:offline_sync` | `OfflineSyncPreview`, `OfflineSyncCompleted`                                 | `{ kind: "preview" \| "completed"; total?: number; processed?: number }`                                             |
| `whatsapp:error`        | non-fatal handler errors                                                     | `{ message: string }`                                                                                                |

`MessagePayload` is a hand-rolled subset: `{ id, chat, sender, fromMe, timestampMs, kind, text, caption }`. For media we ship metadata (mime, length, dimensions) but **not** the bytes — those come on demand via a future `wa_download_media` command.

### 6.2 Commands exposed to the webview

```rust
#[tauri::command]
pub async fn wa_status(state: tauri::State<'_, WaState>) -> Result<StatusDto, AppError>;

#[tauri::command]
pub async fn wa_request_pair_code(
    state: tauri::State<'_, WaState>,
    phone_number: String,
    custom_code: Option<String>,
) -> Result<String, AppError>;

#[tauri::command]
pub async fn wa_send_text_message(
    state: tauri::State<'_, WaState>,
    chat_jid: String,
    text: String,
) -> Result<SentDto, AppError>;

#[tauri::command]
pub async fn wa_mark_read(
    state: tauri::State<'_, WaState>,
    chat_jid: String,
    sender_jid: Option<String>,
    message_ids: Vec<String>,
) -> Result<(), AppError>;

#[tauri::command]
pub async fn wa_set_presence(
    state: tauri::State<'_, WaState>,
    online: bool,
) -> Result<(), AppError>;

#[tauri::command]
pub async fn wa_disconnect(state: tauri::State<'_, WaState>) -> Result<(), AppError>;
```

Every command is `async fn` and returns `Result<_, AppError>`. The frontend sees Tauri's standard error envelope.

### 6.3 Capabilities

The default `core:default` permission set in Tauri 2.11 already covers `app.emit(...)` from Rust → webview and `listen(...)` from JS. We will not need to extend `capabilities/default.json` for the day-1 surface.

If we later add JS → Rust events (i.e., `emit()` from JS) we will need to add `core:event:default` (or the more granular `core:event:allow-emit-to`).

---

## 7. Error handling

```rust
// src/error.rs
use serde::Serialize;
use thiserror::Error;

#[derive(Debug, Error)]
pub enum AppError {
    #[error("whatsapp client not ready")]
    NotReady,
    #[error(transparent)]
    Wa(#[from] anyhow::Error),
    #[error("invalid jid: {0}")]
    InvalidJid(String),
    #[error("io error: {0}")]
    Io(#[from] std::io::Error),
    #[error("tauri error: {0}")]
    Tauri(#[from] tauri::Error),
}

#[derive(Serialize)]
struct WireError<'a> { code: &'a str, message: String }

impl serde::Serialize for AppError { /* … see implementation in src/error.rs … */ }
```

This gives the React side a stable `{ code, message }` shape.

---

## 8. Paths & multi-account strategy (day 1)

We will use **one account per Tauri app data directory**. Multi-account is out of scope until the UI design clarifies whether we want windows-per-account or tabs.

```rust
// src/paths.rs
use std::path::PathBuf;
use tauri::Manager;

pub fn db_path<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> Result<PathBuf, crate::error::AppError> {
    let dir = app.path().app_local_data_dir()?;     // %LOCALAPPDATA%\<bundle id>\
    std::fs::create_dir_all(&dir)?;
    Ok(dir.join("whatsapp.db"))
}
```

> The bundle identifier currently is `com.tauri.dev` per `tauri.conf.json`. We will tighten it before shipping.

---

## 9. Shutdown semantics

Tauri 2 emits `RunEvent::Exit` on app quit. We hook it to disconnect the bot cleanly so the server does not race on next reconnect:

```rust
.run(|app, event| {
    if let tauri::RunEvent::Exit = event {
        if let Some(client) = app.state::<whatsapp::runtime::WaState>().client() {
            tauri::async_runtime::block_on(async move {
                client.disconnect().await;
            });
        }
    }
})
```

> We do **not** call any kind of `logout()` here — `wa-rs` 0.2.0 does not expose one. `disconnect()` just gracefully closes the socket so the run loop exits.

---

## 10. Frontend integration sketch

Inside `apps/web/src` we will add a dedicated module that wraps `invoke()` / `listen()`. See the file `apps/web/src/lib/whatsapp/client.ts` (added in this iteration).

The existing TanStack Query hooks under `apps/web/src/hooks/` — `use-network-status.ts`, `use-clients.ts`, `use-messages.ts`, `use-activities.ts`, `use-metrics.ts` — will switch one at a time from the `apps/web/src/domain/mocks` data to the live event/command stream.

Suggested replacement order:

1. `use-network-status.ts` — wire to `whatsapp:state` events.
2. `use-clients.ts` — driven by `wa_status` + `whatsapp:pair:*` for pairing.
3. `use-messages.ts` — populated by `whatsapp:message` events and `wa_send_text_message`.
4. `use-activities.ts` / `use-metrics.ts` — derive from the cached message/event stream.

---

## 11. Step-by-step implementation plan

A linear checklist:

1. **Add dependencies** (`Cargo.toml` deltas in §4). Run `cargo check` from `apps/web/src-tauri/`. Expect first build to be slow (~5–10 min).

   On Windows MSVC the **first link** will fail with `LNK1181: cannot open input file 'sqlite3.lib'` if you skip the `libsqlite3-sys` workaround. Verified during this spike — see the risks table.

2. **Create the new modules** (`error.rs`, `paths.rs`, `whatsapp/{mod,runtime,events,commands,dto}.rs`).
3. **Wire `lib.rs`**: register plugin, manage `WaState`, register commands, spawn bot in `setup`, add `RunEvent::Exit` hook.
4. **Implement `dispatch`** in `whatsapp/events.rs`. Start with `Connected`, `Disconnected`, `PairingQrCode` to keep the diff small. Verify pairing works end-to-end with a tiny React harness.
5. **Implement `wa_status`, `wa_request_pair_code`**. Test pair code flow.
6. **Add `Event::Message` → `whatsapp:message`** mapping + `wa_send_text_message` command. Echo bot test.
7. **Add receipts and presence events**.
8. **Add `wa_mark_read`, `wa_set_presence`, `wa_disconnect`**.
9. **Replace mocks** in `apps/web/src/domain/mocks` consumer-by-consumer.
10. **Stabilize**: log filtering, error UI strings, OS-specific QA, bundle size check.

---

## 12. Risks & mitigations

| Risk                                                                                  | Likelihood    | Mitigation                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------------------------------------------------------------------- | ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `wa-rs-sqlite-storage` fails to link on Windows MSVC because SQLite is system-linked. | **Confirmed** | We add `libsqlite3-sys = { version = "0.35", features = ["bundled"] }` directly to our `Cargo.toml`. Cargo's feature unification then propagates `bundled` to diesel's transitive dependency, so SQLite compiles from source and statically links. Verified end-to-end: `cargo build -p app` produces `app_lib.dll` and `app.exe` cleanly on Windows MSVC. |
| Multi-process collision on the SQLite WAL if user double-launches the app.            | Medium        | Ship Tauri's `single-instance` plugin before public release. Out of scope for the integration spike.                                                                                                                                                                                                                                                       |
| Tauri events dropped if emitted before the webview registers a `listen()`.            | Medium        | The bot emits the latest QR as soon as the server delivers refs. We can cache the last-seen QR/state in `WaState` and let `wa_status` return it on demand so the UI can hydrate even if it missed the event. (Day-2 work.)                                                                                                                                 |
| Long-running futures inside the event handler block the bot loop.                     | Low           | Our `dispatch` does only `app.emit("…", payload)` calls, which are non-blocking. We never `await` IPC inside the closure.                                                                                                                                                                                                                                  |
| Storage on disk contains long-term identity keys.                                     | Always        | Documented. Add an "in-app data path" indicator in Settings so the user knows where to back it up / wipe it.                                                                                                                                                                                                                                               |
| Account linked elsewhere (`StreamReplaced`).                                          | Always        | Show a clear "you are now signed out, your other device took over" banner. Auto-reconnect is disabled by the library — we must not re-enable it.                                                                                                                                                                                                           |
| Breaking changes when bumping `wa-rs 0.2 → 0.3`.                                      | Medium        | Crate version is below 1.0; we hold the version pinned in `Cargo.toml` and do controlled bumps.                                                                                                                                                                                                                                                            |

---

## 13. What this design intentionally does **not** do

- It does not introduce **its own** Tokio runtime separately from Tauri's. We piggyback on Tauri's runtime via `tauri::async_runtime::spawn`. (We have no choice — `wa-rs` is hard-wired to Tokio anyway.)
- It does not expose **any** raw `wa-rs` types over IPC. Everything that crosses the boundary is a hand-written DTO.
- It does not implement **media uploads/downloads**. Doing media right is its own design.
- It does not implement **multi-account**. Single-account first.
- It does not implement **its own `Backend`**. The bundled `SqliteStore` is good enough.
- It does not implement **logout** — `wa-rs` 0.2 does not expose one. To sign out, disconnect and delete the DB file.

---

## 14. Definition of done (for this integration spike)

- `cargo check -p app` passes on stable Rust on at least Windows.
- The Tauri app boots, emits a QR, the user can pair their phone, and `whatsapp:state` reports `connected` afterwards.
- The user can send a text message from the React UI and it lands in the recipient's chat.
- Incoming messages produce `whatsapp:message` events visible in the React side.
- App restart re-uses the saved session — no new QR scan required.
- Logging routes through `tauri-plugin-log`.

---

## 15. References

- This file's companion research note: `../../../../Research.md`
- docs.rs: <https://docs.rs/wa-rs/0.2.0/wa_rs/>
- Tauri 2 plugin / event model: <https://v2.tauri.app/concept/inter-process-communication/>
- Existing scaffold being modified: `lib.rs`, `Cargo.toml`, `tauri.conf.json`, `capabilities/default.json` in `apps/web/src-tauri/`
