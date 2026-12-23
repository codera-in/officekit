//! Runs the Python API only while something needs it.
//!
//! A request gets its connection from [`Backend::connect`], which starts Python when it is not
//! running and waits until it is ready. After [`IDLE_STOP_AFTER`] without a request Python is asked to stop; it
//! refuses while it still holds work. Every start uses the same port and tokens, so nobody has to
//! be told about a restart.

use std::net::SocketAddr;
use std::path::Path;
use std::sync::{Arc, Condvar, Mutex, MutexGuard};
use std::time::{Duration, Instant, SystemTime};

use tokio::net::TcpStream;
use tokio::sync::watch;

pub const IDLE_STOP_AFTER: Duration = Duration::from_secs(300);
/// When Python still held work, it is asked again after this.
const ASK_AGAIN_AFTER: Duration = Duration::from_secs(60);
/// A process that agreed to stop and has not after this long is ended.
const STOP_WAIT: Duration = Duration::from_secs(30);
/// How long a request waits for a start.
const START_WAIT: Duration = Duration::from_secs(60);

/// The deadline for a request to Python that may take `seconds` itself: it may have to start Python first.
pub const fn with_start(seconds: u64) -> Duration {
    Duration::from_secs(seconds + START_WAIT.as_secs())
}
const CONNECT_RETRY: Duration = Duration::from_millis(100);
/// After failed starts in a row, requests are refused at once for this long instead of trying again.
const RETRY_DELAYS: [Duration; 3] = [
    Duration::from_millis(500),
    Duration::from_secs(2),
    Duration::from_secs(5),
];
/// How often a wait looks at the wall clock. The timer behind it stands still while the Mac sleeps.
const WALL_CLOCK_CHECK: Duration = Duration::from_secs(30);

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "lowercase")]
pub enum State {
    Stopped,
    Starting,
    Ready,
    Stopping,
    Failed,
}

/// `BackendState` in `API-CONTRACT.md`.
#[derive(Clone, Copy, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub state: State,
    /// How long it has been in this state.
    since_ms: u64,
}

/// Python could not be started.
#[derive(Debug, PartialEq, Eq)]
pub struct Unavailable;

/// What the supervisor needs from the app; tests supply their own.
pub trait Host {
    type Child;
    /// `Ok(None)` once the app is quitting.
    fn start(&self) -> Result<Option<Self::Child>, String>;
    /// Waits until the API answers and has the licence. An error means it ended or took too long; it
    /// is then stopped.
    fn wait_until_ready(&self, child: &mut Self::Child) -> Result<(), String>;
    /// Whether the process ended, waiting at most this long for it.
    fn ended_within(&self, child: &mut Self::Child, wait: Duration) -> bool;
    /// Asks it to stop. False when it still holds work or did not answer.
    fn ask_to_stop(&self) -> bool;
    /// It refused to stop and takes requests again.
    fn goes_on(&self) {}
    fn kill(&self);
}

struct Inner {
    state: State,
    since: Instant,
    /// Requests handed over whose answer has not begun. Python itself counts the rest.
    in_flight: usize,
    /// When Python may next be asked to stop, if nothing uses it before then.
    ask_at: Instant,
    wanted: bool,
    failures: usize,
    retry_at: Option<Instant>,
    quitting: bool,
}

pub struct Backend {
    address: SocketAddr,
    inner: Mutex<Inner>,
    wake: Condvar,
    changes: watch::Sender<State>,
    idle_stop: Option<Duration>,
}

/// Python stays up while this exists.
pub struct Use(Arc<Backend>);

impl Drop for Use {
    fn drop(&mut self) {
        let mut inner = self.0.lock();
        inner.in_flight -= 1;
        self.0.used(&mut inner);
    }
}

enum Entry {
    Ready(Use),
    Wait,
    Refused,
}

impl Backend {
    /// Without `idle_stop`, Python stays up once started.
    pub fn new(address: SocketAddr, idle_stop: Option<Duration>) -> Arc<Self> {
        let now = Instant::now();
        Arc::new(Self {
            address,
            inner: Mutex::new(Inner {
                state: State::Stopped,
                since: now,
                in_flight: 0,
                ask_at: now,
                wanted: false,
                failures: 0,
                retry_at: None,
                quitting: false,
            }),
            wake: Condvar::new(),
            changes: watch::Sender::new(State::Stopped),
            idle_stop,
        })
    }

    /// Python's private port.
    pub fn address(&self) -> SocketAddr {
        self.address
    }

    fn lock(&self) -> MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(|error| error.into_inner())
    }

    fn set(&self, inner: &mut Inner, state: State) {
        inner.state = state;
        inner.since = Instant::now();
        self.changes.send_replace(state);
        self.wake.notify_all();
    }

    fn used(&self, inner: &mut Inner) {
        if let Some(after) = self.idle_stop {
            inner.ask_at = Instant::now() + after;
        }
    }

    pub fn snapshot(&self) -> Snapshot {
        let inner = self.lock();
        Snapshot {
            state: inner.state,
            since_ms: u64::try_from(inner.since.elapsed().as_millis()).unwrap_or(u64::MAX),
        }
    }

    pub fn changes(&self) -> watch::Receiver<State> {
        self.changes.subscribe()
    }

    /// Starts Python if it is not running, without waiting for it.
    pub fn prewarm(&self) {
        let mut inner = self.lock();
        self.used(&mut inner);
        self.want(&mut inner);
    }

    /// Starts Python once for each app version. macOS checks new files at their first start, which takes
    /// about half a minute, so that is over before somebody needs a tool. A start that fails is tried
    /// again at the next launch.
    pub async fn start_once_for(&self, version: &str, marker: &Path) {
        if std::fs::read_to_string(marker).is_ok_and(|started| started == version) {
            return;
        }
        let mut changes = self.changes();
        self.prewarm();
        let ended = |state: &State| matches!(state, State::Ready | State::Failed);
        let ready = matches!(changes.wait_for(ended).await.as_deref(), Ok(State::Ready));
        if ready {
            let written = marker
                .parent()
                .map_or(Ok(()), std::fs::create_dir_all)
                .and_then(|()| std::fs::write(marker, version));
            if let Err(error) = written {
                eprintln!("OfficeKit could not note its first start: {}", error.kind());
            }
        }
    }

    /// False when a start failed a moment ago and is not tried again yet.
    fn want(&self, inner: &mut Inner) -> bool {
        if inner.state == State::Failed && inner.retry_at.is_some_and(|at| Instant::now() < at) {
            return false;
        }
        if inner.state != State::Ready {
            inner.wanted = true;
            self.wake.notify_all();
        }
        true
    }

    fn try_enter(self: &Arc<Self>) -> Entry {
        let mut inner = self.lock();
        if inner.quitting {
            Entry::Refused
        } else if inner.state == State::Ready {
            inner.in_flight += 1;
            Entry::Ready(Use(self.clone()))
        } else if self.want(&mut inner) {
            Entry::Wait
        } else {
            Entry::Refused
        }
    }

    /// Waits until Python is ready, starting it if needed, and keeps it up until the answer is dropped.
    async fn enter(self: &Arc<Self>) -> Result<Use, Unavailable> {
        let mut changes = self.changes.subscribe();
        loop {
            changes.borrow_and_update();
            match self.try_enter() {
                Entry::Ready(using) => return Ok(using),
                Entry::Refused => return Err(Unavailable),
                Entry::Wait => {}
            }
            changes.changed().await.map_err(|_| Unavailable)?;
        }
    }

    /// A connection to a Python that is ready. It stays up until the `Use` is dropped.
    pub async fn connect(self: &Arc<Self>) -> Result<(Use, TcpStream), Unavailable> {
        let connected = async {
            loop {
                let using = self.enter().await?;
                // It fails when Python ended a moment ago. Nothing was sent, so trying again cannot
                // run a request twice.
                if let Ok(stream) = TcpStream::connect(self.address).await {
                    return Ok((using, stream));
                }
                drop(using);
                tokio::time::sleep(CONNECT_RETRY).await;
            }
        };
        tokio::time::timeout(START_WAIT, connected)
            .await
            .unwrap_or(Err(Unavailable))
    }

    /// No start and no request from here on.
    pub fn quit(&self) {
        self.lock().quitting = true;
        self.wake.notify_all();
    }

    /// Waits until no process is running. False when that takes longer than `wait`.
    pub fn stopped_within(&self, wait: Duration) -> bool {
        let running = |inner: &mut Inner| !matches!(inner.state, State::Stopped | State::Failed);
        let (inner, _) = self
            .wake
            .wait_timeout_while(self.lock(), wait, running)
            .unwrap_or_else(|error| error.into_inner());
        matches!(inner.state, State::Stopped | State::Failed)
    }

    /// Starts and stops the process as it is needed. Returns when the app is quitting.
    pub fn run<H: Host>(&self, host: &H) {
        while self.wait_until_wanted() {
            let started = host.start().and_then(|child| match child {
                Some(mut child) => host.wait_until_ready(&mut child).map(|()| Some(child)),
                None => Ok(None),
            });
            match started {
                Ok(Some(child)) => {
                    self.ready();
                    self.watch(host, child);
                    self.set(&mut self.lock(), State::Stopped);
                }
                Ok(None) => {
                    self.set(&mut self.lock(), State::Stopped);
                    return;
                }
                Err(error) => {
                    eprintln!("OfficeKit local API did not start: {error}");
                    self.failed();
                }
            }
        }
    }

    /// Returns when the process has ended.
    fn watch<H: Host>(&self, host: &H, mut child: H::Child) {
        loop {
            if host.ended_within(&mut child, self.until_ask()) {
                return;
            }
            if !self.begin_stop() {
                continue;
            }
            if host.ask_to_stop() {
                // Until it is really gone it still has the port, so no other one can start.
                while !host.ended_within(&mut child, STOP_WAIT) {
                    host.kill();
                }
                return;
            }
            let mut inner = self.lock();
            inner.ask_at = Instant::now() + ASK_AGAIN_AFTER;
            inner.wanted = false;
            self.set(&mut inner, State::Ready);
            drop(inner);
            host.goes_on();
        }
    }

    fn wait_until_wanted(&self) -> bool {
        let mut inner = self
            .wake
            .wait_while(self.lock(), |inner| !inner.wanted && !inner.quitting)
            .unwrap_or_else(|error| error.into_inner());
        if inner.quitting {
            return false;
        }
        self.set(&mut inner, State::Starting);
        true
    }

    fn ready(&self) {
        let mut inner = self.lock();
        inner.wanted = false;
        inner.failures = 0;
        inner.retry_at = None;
        self.used(&mut inner);
        self.set(&mut inner, State::Ready);
    }

    fn failed(&self) {
        let mut inner = self.lock();
        inner.wanted = false;
        let delay = RETRY_DELAYS[inner.failures.min(RETRY_DELAYS.len() - 1)];
        inner.failures += 1;
        inner.retry_at = Some(Instant::now() + delay);
        self.set(&mut inner, State::Failed);
    }

    fn until_ask(&self) -> Duration {
        if self.idle_stop.is_none() {
            return Duration::from_secs(3600);
        }
        self.lock().ask_at.saturating_duration_since(Instant::now())
    }

    /// Holds new requests back while Python is asked, unless something is using it.
    fn begin_stop(&self) -> bool {
        let mut inner = self.lock();
        let idle = self.idle_stop.is_some()
            && !inner.quitting
            && inner.in_flight == 0
            && Instant::now() >= inner.ask_at;
        if idle {
            self.set(&mut inner, State::Stopping);
        } else if inner.in_flight > 0 || inner.quitting {
            // Looked at again when that is over, or in a minute.
            inner.ask_at = inner.ask_at.max(Instant::now() + ASK_AGAIN_AFTER);
        }
        idle
    }
}

/// Waits for `delay`. Time asleep counts, so work that fell due during sleep runs within half a
/// minute of waking.
pub fn wait_awake_or_asleep(delay: Duration, wall_clock: impl Fn() -> SystemTime) {
    let started = Instant::now();
    let wall_started = wall_clock();
    loop {
        // A clock set back reads as no time passed; the timer still ends the wait.
        let wall = wall_clock()
            .duration_since(wall_started)
            .unwrap_or_default();
        let left = delay.saturating_sub(started.elapsed().max(wall));
        if left.is_zero() {
            return;
        }
        std::thread::sleep(left.min(WALL_CLOCK_CHECK));
    }
}

#[cfg(test)]
#[path = "backend_tests.rs"]
pub mod tests;
