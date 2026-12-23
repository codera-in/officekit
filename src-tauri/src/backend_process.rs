//! The Python API as a process: how it is started, given the licence, asked to stop and ended.
//! `backend.rs` decides when.

use std::io::Read;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering::SeqCst};
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread;
use std::time::{Duration, Instant};

use serde_json::json;
use tauri_plugin_shell::process::{CommandChild, CommandEvent};
use tauri_plugin_shell::ShellExt;

use crate::backend::{Backend, Host, State};
use crate::license_gate::{
    EntitlementPush, EntitlementTransport, LicenseGate, LoopbackEntitlementClient, PushError,
};

/// How long a new process may take until it answers. The first start after an update is slow.
const HEALTH_WAIT: Duration = Duration::from_secs(120);
/// How long the licence push to a new process is tried before it is used without. Locked tools then
/// say so until the next regular push.
const LICENCE_WAIT: Duration = Duration::from_secs(10);
const POLL: Duration = Duration::from_millis(50);
/// Python answers within this whether it can stop.
const ASK_TIMEOUT: Duration = Duration::from_secs(5);
/// How long a quit waits for Python to clean up, and how long while a batch rename moves files.
const QUIT_WAIT: Duration = Duration::from_secs(3);
const RENAME_WAIT: Duration = Duration::from_secs(30);

/// The secrets of one app launch. Python gets the same ones at every start.
#[derive(Clone)]
pub struct Tokens {
    pub api: String,
    pub native: String,
    pub agent: String,
}

#[derive(Default)]
struct Slot {
    child: Option<CommandChild>,
    quitting: bool,
}

pub struct PythonProcess {
    app: tauri::AppHandle,
    backend: Arc<Backend>,
    tokens: Tokens,
    gate: LicenseGate,
    licence: LoopbackEntitlementClient,
    slot: Mutex<Slot>,
    licence_state: LicenceState,
}

/// What a licence change needs to know about the process besides the state of [`Backend`].
#[derive(Default)]
struct LicenceState {
    /// The process on the port proved that it is ours. Before that it gets no token.
    verified: AtomicBool,
    /// A change came while Python was asked to stop and may not have reached it.
    missed: AtomicBool,
    /// Python answered the last idle stop with a no, so it goes on.
    refused: AtomicBool,
}

type Events = tauri::async_runtime::Receiver<CommandEvent>;

impl PythonProcess {
    pub fn new(
        app: tauri::AppHandle,
        backend: Arc<Backend>,
        tokens: Tokens,
        gate: LicenseGate,
    ) -> Result<Arc<Self>, PushError> {
        let licence =
            LoopbackEntitlementClient::new(backend.address(), &tokens.api, &tokens.native)?;
        Ok(Arc::new(Self {
            app,
            backend,
            tokens,
            gate,
            licence,
            slot: Mutex::default(),
            licence_state: LicenceState::default(),
        }))
    }

    fn slot(&self) -> MutexGuard<'_, Slot> {
        self.slot.lock().unwrap_or_else(|error| error.into_inner())
    }

    fn end(&self) {
        self.licence_state.verified.store(false, SeqCst);
        if let Some(child) = self.slot().child.take() {
            if let Err(error) = child.kill() {
                eprintln!("OfficeKit local API could not be ended: {error}");
            }
        }
    }

    fn request_stop(&self, reason: &str, force: bool) -> StopAnswer {
        request_stop(self.backend.address(), &self.tokens, reason, force)
    }

    /// At quit: lets Python remove its temporary folders, then makes sure it is gone.
    pub fn quit(&self) {
        // The slot stays locked during a start, so a process that is just being made is not missed.
        self.slot().quitting = true;
        self.backend.quit();
        if matches!(
            self.backend.snapshot().state,
            State::Ready | State::Stopping
        ) && self.request_stop("quit", true) == StopAnswer::Stopping
            && !self.backend.stopped_within(QUIT_WAIT)
            && crate::clipboard_store::support_directory()
                .is_some_and(|directory| is_renaming(&directory.join("rename-journal")))
        {
            self.backend.stopped_within(RENAME_WAIT - QUIT_WAIT);
        }
        self.end();
    }

    fn give_licence(&self) {
        let deadline = Instant::now() + LICENCE_WAIT;
        while let Err(error) = self.gate.push_current(crate::unix_now, &self.licence) {
            if Instant::now() >= deadline {
                eprintln!("OfficeKit licence push failed: {}", error.label());
                return;
            }
            thread::sleep(POLL);
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum StopAnswer {
    Stopping,
    Refused,
    /// None that says what Python will do: it may still stop.
    Unknown,
}

fn request_stop(
    address: std::net::SocketAddr,
    tokens: &Tokens,
    reason: &str,
    force: bool,
) -> StopAnswer {
    let answer = ureq::post(format!("http://{address}/api/runtime-shutdowns"))
        .config()
        .timeout_global(Some(ASK_TIMEOUT))
        .http_status_as_error(false)
        .build()
        .header("Authorization", format!("Bearer {}", tokens.api))
        .header("X-OfficeKit-Native-Grant", &tokens.native)
        .send_json(json!({"reason": reason, "force": force}));
    match answer.map(|answer| answer.status().as_u16()) {
        Ok(202) => StopAnswer::Stopping,
        Ok(409) => StopAnswer::Refused,
        _ => StopAnswer::Unknown,
    }
}

/// Whether a batch rename is moving files: its journal entry begins with that state.
fn is_renaming(journal: &Path) -> bool {
    let Ok(entries) = std::fs::read_dir(journal) else {
        return false;
    };
    entries.flatten().any(|entry| {
        let mut start = Vec::new();
        entry.path().extension().is_some_and(|kind| kind == "json")
            && std::fs::File::open(entry.path())
                .and_then(|file| file.take(64).read_to_end(&mut start))
                .is_ok()
            && String::from_utf8_lossy(&start).contains("\"state\":\"moving\"")
    })
}

impl Host for Arc<PythonProcess> {
    type Child = Events;

    fn start(&self) -> Result<Option<Events>, String> {
        let mut slot = self.slot();
        if slot.quitting {
            return Ok(None);
        }
        let command = self
            .app
            .shell()
            .sidecar("officekit-backend")
            .map_err(|error| format!("OfficeKit backend sidecar is missing: {error}"))?
            .env("OFFICEKIT_API_TOKEN", &self.tokens.api)
            .env("OFFICEKIT_NATIVE_GRANT_TOKEN", &self.tokens.native)
            .env("OFFICEKIT_AGENT_TOKEN", &self.tokens.agent)
            // The app itself tells agents where to call, so Python does not.
            .env("OFFICEKIT_GATEWAY", "1")
            .env("OFFICEKIT_APP_VERSION", env!("CARGO_PKG_VERSION"))
            .env(
                "OFFICEKIT_RELEASE_MANIFEST_URL",
                crate::update_check::MANIFEST_URL,
            )
            .env(
                "OFFICEKIT_RELEASE_PROFILE",
                env!("OFFICEKIT_RELEASE_PROFILE"),
            )
            .env(
                "OFFICEKIT_API_PORT",
                self.backend.address().port().to_string(),
            )
            // Python exits on its own when this process is gone without a clean shutdown.
            .env("OFFICEKIT_PARENT_PID", std::process::id().to_string());
        #[cfg(debug_assertions)]
        let command = {
            let candidate = format!(
                "{}/../.build/backend-sidecar/dist/officekit-backend/officekit-backend",
                env!("CARGO_MANIFEST_DIR")
            );
            if Path::new(&candidate).is_file() {
                command.env("OFFICEKIT_BACKEND_EXECUTABLE", candidate)
            } else {
                command
            }
        };
        let (events, child) = command
            .spawn()
            .map_err(|error| format!("OfficeKit backend failed to start: {error}"))?;
        slot.child = Some(child);
        Ok(Some(events))
    }

    fn wait_until_ready(&self, events: &mut Events) -> Result<(), String> {
        let deadline = Instant::now() + HEALTH_WAIT;
        while Instant::now() < deadline {
            if events
                .try_recv()
                .is_ok_and(|event| crate::startup_event_is_failure(&event))
            {
                self.end();
                return Err("it exited before it became healthy".into());
            }
            if crate::backend_is_ready(self.backend.address(), &self.tokens.api) {
                // Before the licence is read: a change from here on is pushed as well.
                self.licence_state.verified.store(true, SeqCst);
                self.give_licence();
                return Ok(());
            }
            thread::sleep(POLL);
        }
        self.end();
        Err("it did not become healthy in time".into())
    }

    fn ended_within(&self, events: &mut Events, wait: Duration) -> bool {
        let ended = async {
            while let Some(event) = events.recv().await {
                if let CommandEvent::Terminated(end) = event {
                    // An idle stop ends with 0; anything else is worth a line.
                    if end.code != Some(0) {
                        eprintln!(
                            "OfficeKit local API ended (code {:?}, signal {:?})",
                            end.code, end.signal
                        );
                    }
                    return;
                }
            }
        };
        let ended = tauri::async_runtime::block_on(async {
            tokio::time::timeout(wait, ended).await.is_ok()
        });
        if ended {
            self.licence_state.verified.store(false, SeqCst);
        }
        ended
    }

    fn ask_to_stop(&self) -> bool {
        let answer = self.request_stop("idle", false);
        self.licence_state
            .refused
            .store(answer == StopAnswer::Refused, SeqCst);
        answer == StopAnswer::Stopping
    }

    fn goes_on(&self) {
        give_missed(
            &self.licence_state,
            || crate::backend_is_ready(self.backend.address(), &self.tokens.api),
            || self.give_licence(),
        );
    }

    fn kill(&self) {
        self.end();
    }
}

/// Licence changes while Python is stopped need no push: it gets the licence at its next start.
impl EntitlementTransport for PythonProcess {
    fn put(&self, body: &EntitlementPush) -> Result<(), PushError> {
        push_if_running(&self.backend, &self.licence_state, || {
            self.licence.put(body)
        })
    }

    fn delete(&self) -> Result<(), PushError> {
        push_if_running(&self.backend, &self.licence_state, || self.licence.delete())
    }
}

/// Only a Python that said no goes on for sure. Without an answer it may still stop, and another program may then get
/// its port. It also proves again who it is before it gets a token. Otherwise the change stays missed: the next start
/// or the regular push gives it.
fn give_missed(licence: &LicenceState, is_ours: impl FnOnce() -> bool, give: impl FnOnce()) {
    if licence.missed.load(SeqCst) && licence.refused.load(SeqCst) && is_ours() {
        licence.missed.store(false, SeqCst);
        give();
    }
}

fn push_if_running(
    backend: &Backend,
    licence: &LicenceState,
    push: impl Fn() -> Result<(), PushError>,
) -> Result<(), PushError> {
    match backend.snapshot().state {
        State::Ready => push(),
        // Another program may have the port. The start gives Python the licence as it is by then.
        State::Starting if !licence.verified.load(SeqCst) => Ok(()),
        State::Starting => push(),
        State::Stopping => {
            // It may still refuse to stop, and then needs the change: `goes_on` gives it. When that has already
            // run, Python is ready again. If it does stop, the next start gives it.
            licence.missed.store(true, SeqCst);
            match push() {
                Err(_) if backend.snapshot().state != State::Ready => Ok(()),
                Err(_) => push(),
                done => done,
            }
        }
        State::Stopped | State::Failed => Ok(()),
    }
}

#[cfg(test)]
#[path = "backend_process_tests.rs"]
mod tests;
