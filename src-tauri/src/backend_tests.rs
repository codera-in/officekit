use std::cell::RefCell;
use std::net::TcpListener;

use super::*;

const TICK: Duration = Duration::from_millis(40);
const SOON: Duration = Duration::from_secs(10);

/// A backend that counts as running at `address`, without a process.
pub fn running(address: SocketAddr) -> Arc<Backend> {
    let backend = Backend::new(address, None);
    backend.ready();
    backend
}

pub fn in_state(address: SocketAddr, state: State) -> Arc<Backend> {
    let backend = running(address);
    put_in_state(&backend, state);
    backend
}

pub fn put_in_state(backend: &Backend, state: State) {
    backend.set(&mut backend.lock(), state);
}

fn nowhere() -> SocketAddr {
    ([127, 0, 0, 1], 9).into()
}

/// A process that lives until it is told to end.
#[derive(Default)]
struct Fake {
    log: Mutex<Vec<&'static str>>,
    /// Starts that fail before one works.
    broken_starts: Mutex<usize>,
    holds_work: Mutex<bool>,
    ignores_stop: Mutex<bool>,
    /// Attempts to end it that do not work.
    survives_kills: Mutex<usize>,
    alive: Mutex<bool>,
    ended: Condvar,
}

impl Fake {
    fn note(&self, line: &'static str) {
        self.log.lock().unwrap().push(line);
    }

    fn log(&self) -> Vec<&'static str> {
        self.log.lock().unwrap().clone()
    }

    fn end(&self) {
        *self.alive.lock().unwrap() = false;
        self.ended.notify_all();
    }
}

impl Host for Arc<Fake> {
    type Child = ();

    fn start(&self) -> Result<Option<()>, String> {
        self.note("start");
        *self.alive.lock().unwrap() = true;
        Ok(Some(()))
    }

    fn wait_until_ready(&self, _child: &mut ()) -> Result<(), String> {
        std::thread::sleep(TICK / 4);
        let mut broken = self.broken_starts.lock().unwrap();
        if *broken > 0 {
            *broken -= 1;
            return Err("ended early".into());
        }
        Ok(())
    }

    fn ended_within(&self, _child: &mut (), wait: Duration) -> bool {
        let (alive, _) = self
            .ended
            // The real waits between two looks are shorter than the idle time, so they are here too.
            .wait_timeout_while(self.alive.lock().unwrap(), wait.min(TICK), |alive| *alive)
            .unwrap();
        !*alive
    }

    fn ask_to_stop(&self) -> bool {
        self.note("ask");
        if *self.holds_work.lock().unwrap() {
            return false;
        }
        if !*self.ignores_stop.lock().unwrap() {
            self.end();
        }
        true
    }

    fn goes_on(&self) {
        self.note("goes on");
    }

    fn kill(&self) {
        self.note("kill");
        let mut survives = self.survives_kills.lock().unwrap();
        if *survives > 0 {
            *survives -= 1;
        } else {
            self.end();
        }
    }
}

struct Rig {
    backend: Arc<Backend>,
    fake: Arc<Fake>,
    runtime: tokio::runtime::Runtime,
    thread: Option<std::thread::JoinHandle<()>>,
}

impl Rig {
    fn new(idle_stop: Option<Duration>) -> Self {
        let backend = Backend::new(nowhere(), idle_stop);
        let fake = Arc::new(Fake::default());
        let thread = std::thread::spawn({
            let (backend, fake) = (backend.clone(), fake.clone());
            move || backend.run(&fake)
        });
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        Self {
            backend,
            fake,
            runtime,
            thread: Some(thread),
        }
    }

    fn enter(&self) -> Result<Use, Unavailable> {
        self.runtime.block_on(self.backend.enter())
    }

    fn state(&self) -> State {
        self.backend.snapshot().state
    }

    fn until(&self, state: State) {
        let started = Instant::now();
        while self.state() != state {
            assert!(started.elapsed() < SOON, "still {:?}", self.state());
            std::thread::sleep(Duration::from_millis(1));
        }
    }
}

impl Drop for Rig {
    fn drop(&mut self) {
        self.backend.quit();
        self.fake.end();
        self.thread.take().unwrap().join().unwrap();
    }
}

#[test]
fn nothing_starts_until_something_needs_it() {
    let rig = Rig::new(None);
    std::thread::sleep(TICK);
    assert_eq!(rig.state(), State::Stopped);
    assert!(rig.fake.log().is_empty());
    assert!(rig.enter().is_ok());
    assert_eq!(rig.state(), State::Ready);
    drop(rig.enter());
    assert_eq!(rig.fake.log(), ["start"], "one process serves everyone");
}

#[test]
fn a_prewarm_starts_it_without_waiting() {
    let rig = Rig::new(None);
    rig.backend.prewarm();
    rig.backend.prewarm();
    rig.until(State::Ready);
    rig.backend.prewarm();
    std::thread::sleep(TICK);
    assert_eq!(rig.fake.log(), ["start"]);
}

#[test]
fn a_new_version_is_started_once_ahead_of_time() {
    let folder = std::env::temp_dir().join(format!("officekit-first-{}", uuid::Uuid::new_v4()));
    let marker = folder.join("new").join("python-started");
    let starts = |version: &str, broken: usize| {
        let rig = Rig::new(None);
        *rig.fake.broken_starts.lock().unwrap() = broken;
        rig.runtime
            .block_on(rig.backend.start_once_for(version, &marker));
        rig.fake.log().len()
    };
    assert_eq!(starts("1.0.1", 1), 1);
    assert!(!marker.exists(), "a failed start does not count");
    assert_eq!(starts("1.0.1", 0), 1);
    assert_eq!(starts("1.0.1", 0), 0);
    assert_eq!(starts("1.0.2", 0), 1);
    assert_eq!(starts("1.0.2", 0), 0);
    std::fs::remove_dir_all(folder).unwrap();
}

#[test]
fn it_stops_when_idle_and_the_next_request_starts_it_again() {
    let rig = Rig::new(Some(TICK));
    drop(rig.enter().unwrap());
    rig.until(State::Stopped);
    assert_eq!(rig.fake.log(), ["start", "ask"]);
    drop(rig.enter().unwrap());
    assert_eq!(rig.fake.log(), ["start", "ask", "start"]);
}

#[test]
fn a_request_in_progress_keeps_it_up() {
    let rig = Rig::new(Some(TICK));
    let using = rig.enter().unwrap();
    std::thread::sleep(TICK * 4);
    assert_eq!(rig.state(), State::Ready);
    assert_eq!(rig.fake.log(), ["start"]);
    drop(using);
    rig.until(State::Stopped);
}

#[test]
fn it_counts_as_stopped_only_once_the_process_is_gone() {
    let rig = Rig::new(Some(TICK));
    *rig.fake.ignores_stop.lock().unwrap() = true;
    *rig.fake.survives_kills.lock().unwrap() = 2;
    drop(rig.enter().unwrap());
    rig.until(State::Stopped);
    assert_eq!(rig.fake.log(), ["start", "ask", "kill", "kill", "kill"]);
}

#[test]
fn work_it_still_holds_keeps_it_up_and_requests_go_on() {
    let rig = Rig::new(Some(TICK));
    *rig.fake.holds_work.lock().unwrap() = true;
    drop(rig.enter().unwrap());
    let started = Instant::now();
    while !rig.fake.log().contains(&"ask") {
        assert!(started.elapsed() < SOON);
        std::thread::sleep(Duration::from_millis(1));
    }
    drop(rig.enter().unwrap());
    assert_eq!(rig.state(), State::Ready);
    // The host hears of it once requests are taken again, and passes on what was missed.
    while !rig.fake.log().contains(&"goes on") {
        assert!(started.elapsed() < SOON);
        std::thread::sleep(Duration::from_millis(1));
    }
    assert_eq!(
        rig.fake
            .log()
            .iter()
            .filter(|line| **line == "start")
            .count(),
        1
    );
}

#[test]
fn a_process_that_ends_by_itself_is_started_by_the_next_request_only() {
    let rig = Rig::new(None);
    drop(rig.enter().unwrap());
    rig.fake.end();
    rig.until(State::Stopped);
    std::thread::sleep(TICK);
    assert_eq!(rig.fake.log(), ["start"]);
    drop(rig.enter().unwrap());
    assert_eq!(rig.fake.log(), ["start", "start"]);
}

#[test]
fn a_failed_start_is_reported_at_once_and_can_be_tried_again() {
    let rig = Rig::new(None);
    *rig.fake.broken_starts.lock().unwrap() = 1;
    assert_eq!(rig.enter().err(), Some(Unavailable));
    assert_eq!(rig.state(), State::Failed);
    // Polls right after a failure do not start one process after another.
    assert_eq!(rig.enter().err(), Some(Unavailable));
    rig.backend.prewarm();
    assert_eq!(rig.fake.log(), ["start"]);
    std::thread::sleep(RETRY_DELAYS[0]);
    assert!(rig.enter().is_ok());
    assert_eq!(rig.fake.log(), ["start", "start"]);
}

#[test]
fn quitting_refuses_requests_and_ends_the_supervisor() {
    let rig = Rig::new(None);
    drop(rig.enter().unwrap());
    rig.backend.quit();
    assert_eq!(rig.enter().err(), Some(Unavailable));
    assert!(!rig.backend.stopped_within(TICK));
    rig.fake.end();
    assert!(rig.backend.stopped_within(SOON));
}

#[test]
fn the_page_sees_the_state_in_plain_words() {
    let value = serde_json::to_value(Backend::new(nowhere(), None).snapshot()).unwrap();
    assert_eq!(value["state"], "stopped");
    assert!(value["sinceMs"].is_u64());
}

#[test]
fn a_connection_that_fails_is_tried_again_while_the_process_is_up() {
    // The port is taken and given up again, so nothing answers on it at first.
    let address = TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap();
    let backend = running(address);
    let opened = std::thread::spawn(move || {
        std::thread::sleep(CONNECT_RETRY * 2);
        TcpListener::bind(address).unwrap()
    });
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap();
    let (using, _) = runtime.block_on(backend.connect()).ok().unwrap();
    assert_eq!(backend.lock().in_flight, 1, "the failed tries are over");
    drop(using);
    assert_eq!(backend.lock().in_flight, 0);
    opened.join().unwrap();
}

#[test]
fn a_wait_counts_time_asleep_and_survives_a_clock_set_back() {
    let hour = Duration::from_secs(3600);
    // The wall clock moved on an hour while the timer did not: the Mac slept.
    let reads = RefCell::new(0);
    wait_awake_or_asleep(hour, || {
        *reads.borrow_mut() += 1;
        SystemTime::UNIX_EPOCH + hour * u32::from(*reads.borrow() > 1)
    });

    // The clock was set back: the timer still ends the wait.
    let reads = RefCell::new(0);
    wait_awake_or_asleep(Duration::from_millis(20), || {
        *reads.borrow_mut() += 1;
        SystemTime::UNIX_EPOCH + hour * u32::from(*reads.borrow() == 1)
    });
}
