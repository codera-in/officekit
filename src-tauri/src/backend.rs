//! Keeps the Python API running: starts it again when it ends on its own.
//!
//! A restart uses the same port and tokens, so the page and every Rust feature carry on without
//! being told. The licence is pushed again after each start, because a new process has none.

use std::sync::mpsc::{Receiver, RecvTimeoutError};
use std::time::{Duration, Instant, SystemTime};

/// Waits before the second, third and later attempts in a row. The first is immediate.
const RESTART_DELAYS: [Duration; 3] = [
    Duration::from_secs(1),
    Duration::from_secs(5),
    Duration::from_secs(60),
];
/// A process that ran this long was healthy, so its end does not count towards the delays.
const STABLE_AFTER: Duration = Duration::from_secs(60);
/// How often a wait looks at the wall clock. The timer behind it stands still while the Mac sleeps.
const WALL_CLOCK_CHECK: Duration = Duration::from_secs(30);

/// What the supervisor needs from the app; tests supply their own.
pub trait Host {
    type Child;
    /// `Ok(None)` once the app is quitting.
    fn start(&self) -> Result<Option<Self::Child>, String>;
    /// Waits until the API answers. An error means it ended or took too long; it is then stopped.
    fn wait_until_ready(&self, child: &mut Self::Child) -> Result<(), String>;
    /// Blocks until the process ends and returns how long it ran.
    fn wait_until_ended(&self, child: Self::Child) -> Duration;
    /// Called after every successful restart.
    fn restarted(&self);
    fn wait(&self, delay: Duration);
}

/// Watches a ready process and replaces it whenever it ends. Returns when the app is quitting.
pub fn supervise<H: Host>(host: &H, mut child: H::Child) {
    let mut failures = 0_usize;
    loop {
        if host.wait_until_ended(child) >= STABLE_AFTER {
            failures = 0;
        }
        child = loop {
            if let Some(last) = failures.checked_sub(1) {
                host.wait(RESTART_DELAYS[last.min(RESTART_DELAYS.len() - 1)]);
            }
            failures += 1;
            match host.start() {
                Ok(None) => return,
                Ok(Some(mut started)) => match host.wait_until_ready(&mut started) {
                    Ok(()) => break started,
                    Err(error) => eprintln!("OfficeKit local API did not restart: {error}"),
                },
                Err(error) => eprintln!("OfficeKit local API did not restart: {error}"),
            }
        };
        host.restarted();
    }
}

/// Waits for `delay` or until told to go now, whichever is first. Time asleep counts, so work that
/// fell due during sleep runs within half a minute of waking. Returns false when the sender is gone.
pub fn wait_or_nudge(
    nudges: &Receiver<()>,
    delay: Duration,
    wall_clock: impl Fn() -> SystemTime,
) -> bool {
    let started = Instant::now();
    let wall_started = wall_clock();
    loop {
        let awake = started.elapsed();
        // A clock set back reads as no time passed; the timer still ends the wait.
        let wall = wall_clock()
            .duration_since(wall_started)
            .unwrap_or_default();
        let left = delay.saturating_sub(awake.max(wall));
        if left.is_zero() {
            return true;
        }
        match nudges.recv_timeout(left.min(WALL_CLOCK_CHECK)) {
            Ok(()) => return true,
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => return false,
        }
    }
}

#[cfg(test)]
mod tests {
    use std::cell::RefCell;
    use std::sync::mpsc;

    use super::*;

    /// Each start takes the next planned outcome: how long the process runs, or why it fails.
    struct Fake {
        plan: RefCell<Vec<Result<u64, &'static str>>>,
        log: RefCell<Vec<String>>,
    }

    impl Fake {
        fn run(first: u64, plan: &[Result<u64, &'static str>]) -> Vec<String> {
            let fake = Self {
                plan: RefCell::new(plan.iter().rev().copied().collect()),
                log: RefCell::default(),
            };
            supervise(&fake, Ok(first));
            fake.log.into_inner()
        }

        fn note(&self, line: impl Into<String>) {
            self.log.borrow_mut().push(line.into());
        }
    }

    impl Host for Fake {
        type Child = Result<u64, &'static str>;

        fn start(&self) -> Result<Option<Self::Child>, String> {
            match self.plan.borrow_mut().pop() {
                None => Ok(None),
                Some(Err("spawn")) => Err("spawn".into()),
                Some(outcome) => Ok(Some(outcome)),
            }
        }

        fn wait_until_ready(&self, child: &mut Self::Child) -> Result<(), String> {
            child.map(|_| ()).map_err(str::to_string)
        }

        fn wait_until_ended(&self, child: Self::Child) -> Duration {
            Duration::from_secs(child.expect("only a ready process is watched"))
        }

        fn restarted(&self) {
            self.note("restarted");
        }

        fn wait(&self, delay: Duration) {
            self.note(format!("wait {}", delay.as_secs()));
        }
    }

    #[test]
    fn a_process_that_ends_is_started_again_at_once() {
        assert_eq!(
            Fake::run(3600, &[Ok(3600), Ok(90)]),
            ["restarted", "restarted"]
        );
    }

    #[test]
    fn quitting_does_not_start_it_again() {
        assert!(Fake::run(3600, &[]).is_empty());
    }

    #[test]
    fn repeated_failures_wait_longer_and_never_give_up() {
        let plan = [
            Err("ended early"),
            Err("spawn"),
            Err("ended early"),
            Err("ended early"),
            Ok(3600),
            Ok(3600),
        ];
        assert_eq!(
            Fake::run(3600, &plan),
            [
                "wait 1",
                "wait 5",
                "wait 60",
                "wait 60",
                "restarted",
                "restarted"
            ],
            "a stable run starts the count again"
        );
    }

    #[test]
    fn a_process_that_ends_soon_after_every_start_is_not_restarted_in_a_tight_loop() {
        assert_eq!(
            Fake::run(1, &[Ok(1), Ok(1), Ok(1)]),
            [
                "restarted",
                "wait 1",
                "restarted",
                "wait 5",
                "restarted",
                "wait 60"
            ]
        );
    }

    #[test]
    fn a_wait_ends_on_a_nudge_after_sleep_or_when_the_app_is_done_with_it() {
        let hour = Duration::from_secs(3600);
        let (sender, nudges) = mpsc::channel();
        sender.send(()).unwrap();
        assert!(wait_or_nudge(&nudges, hour, SystemTime::now));

        // The wall clock moved on an hour while the timer did not: the Mac slept.
        let reads = RefCell::new(0);
        let woke = || {
            *reads.borrow_mut() += 1;
            SystemTime::UNIX_EPOCH + hour * u32::from(*reads.borrow() > 1)
        };
        assert!(wait_or_nudge(&nudges, hour, woke));

        // The clock was set back: the timer still ends the wait.
        let reads = RefCell::new(0);
        let set_back = || {
            *reads.borrow_mut() += 1;
            SystemTime::UNIX_EPOCH + hour * u32::from(*reads.borrow() == 1)
        };
        assert!(wait_or_nudge(&nudges, Duration::from_millis(20), set_back));

        drop(sender);
        assert!(!wait_or_nudge(&nudges, hour, SystemTime::now));
    }
}
