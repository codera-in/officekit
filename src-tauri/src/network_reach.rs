//! Whether the internet answers, for the Network menu bar item (approved mock `network-offline-face`, owner 2027-01-02).
//!
//! macOS says "connected" as long as the router answers, so a router whose own line is down looks the same as a quiet,
//! healthy connection. This looks a name up (the system resolver) and opens a connection to 1.1.1.1 on port 443, both
//! at once and together bounded by `WAIT` (the first connection gets half of it); nothing is sent over the connection, which is closed at once. The owner
//! chose this check (a DNS lookup and a connection to 1.1.1.1). When 1.1.1.1 itself does not answer but the name did,
//! the connection is tried once more to an address the name gave (1.0.0.1, or the IPv6 or NAT64 address), so one
//! blocked address or an IPv6-only network is not taken for no internet. It runs only while the Network item is on
//! (assets/officekit-workspace.js `officekitRefreshNetworkReach`), and only the main window may ask.
use serde::Serialize;
use std::io;
use std::net::{SocketAddr, TcpStream, ToSocketAddrs};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc;
use std::time::{Duration, Instant};

/// The address the check connects to, and the name it looks up.
const TARGET: ([u8; 4], u16) = ([1, 1, 1, 1], 443);
const NAME: &str = "one.one.one.one:443";
/// Longest the whole check takes.
const WAIT: Duration = Duration::from_secs(2);
/// The share of `WAIT` the first connection may use, so a firewall that silently drops 1.1.1.1 still leaves time for
/// the second try.
const FIRST_TRY_SHARE: u32 = 2;

#[derive(Serialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Reach {
    /// The name resolved and a connection opened.
    Online,
    /// There is a network, but the internet does not answer (or names do not resolve).
    NoInternet,
    /// This Mac has no route at all: Wi-Fi off, no cable.
    NoNetwork,
}

/// The verdict from the connection attempt and the lookup. Only "no route" means no network: a router whose line is
/// down may answer "host unreachable" itself, and that is still a network without internet.
pub fn classify(connect: &io::Result<()>, named: bool) -> Reach {
    match connect {
        Err(error) if error.kind() == io::ErrorKind::NetworkUnreachable => Reach::NoNetwork,
        Err(_) => Reach::NoInternet,
        Ok(()) if named => Reach::Online,
        Ok(()) => Reach::NoInternet,
    }
}

/// The system resolver has no timeout of its own, so a lookup answers on its own thread and a late answer is dropped.
/// Only one lookup runs at a time: while one hangs (a dead resolver answers after about 30 s), the next check counts
/// the name as not found instead of starting another thread.
static LOOKUP_RUNNING: AtomicBool = AtomicBool::new(false);

fn system_lookup(name: &str) -> Vec<SocketAddr> {
    name.to_socket_addrs()
        .map(|found| found.collect())
        .unwrap_or_default()
}

fn remaining(deadline: Instant) -> Duration {
    deadline.saturating_duration_since(Instant::now())
}

/// The connection result after a second try: only a success replaces the first result.
fn after_retry(first: io::Result<()>, retry: io::Result<()>) -> io::Result<()> {
    if retry.is_ok() {
        retry
    } else {
        first
    }
}

fn tcp_connect(address: &SocketAddr, wait: Duration) -> io::Result<()> {
    TcpStream::connect_timeout(address, wait).map(drop)
}

/// Looks `name` up with `lookup` and connects to `target` at the same time, all within `wait`.
pub fn probe(
    target: SocketAddr,
    name: &str,
    wait: Duration,
    lookup: fn(&str) -> Vec<SocketAddr>,
) -> Reach {
    probe_with(target, name, wait, lookup, tcp_connect)
}

fn probe_with(
    target: SocketAddr,
    name: &str,
    wait: Duration,
    lookup: fn(&str) -> Vec<SocketAddr>,
    connect_to: fn(&SocketAddr, Duration) -> io::Result<()>,
) -> Reach {
    let deadline = Instant::now() + wait;
    let (send, receive) = mpsc::channel();
    let asked = LOOKUP_RUNNING
        .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
        .is_ok();
    if asked {
        let name = name.to_string();
        std::thread::spawn(move || {
            // Cleared on the way out even if the lookup panics, so one bad lookup never stops every later check.
            struct Done;
            impl Drop for Done {
                fn drop(&mut self) {
                    LOOKUP_RUNNING.store(false, Ordering::Release);
                }
            }
            let _done = Done;
            let _ = send.send(lookup(&name));
        });
    }
    let mut connect = connect_to(&target, wait / FIRST_TRY_SHARE);
    let found = if asked {
        receive
            .recv_timeout(remaining(deadline))
            .unwrap_or_default()
    } else {
        Vec::new()
    };
    // 1.1.1.1 did not answer but the name did: one more try at an address the name gave, IPv4 first (1.0.0.1), so an
    // IPv4-only network does not try IPv6. Only a success counts: a failed retry keeps the first verdict, so a missing
    // IPv6 route never reads as "no network".
    if connect.is_err() && !found.is_empty() {
        let left = remaining(deadline);
        let others = || found.iter().filter(|address| **address != target);
        let other = others()
            .find(|address| address.is_ipv4() == target.is_ipv4())
            .or_else(|| others().next());
        if let (Some(other), false) = (other, left.is_zero()) {
            connect = after_retry(connect, connect_to(other, left));
        }
    }
    classify(&connect, !found.is_empty())
}

/// Only the main window may start the check.
fn may_ask(window_label: &str) -> bool {
    window_label == "main"
}

/// `None` when the check could not run at all (another window asked, or the check itself failed): that is not an
/// answer about the internet, and the web layer changes nothing.
#[tauri::command]
pub async fn network_reach(window: tauri::WebviewWindow) -> Option<Reach> {
    if !may_ask(window.label()) {
        return None;
    }
    tauri::async_runtime::spawn_blocking(|| {
        probe(SocketAddr::from(TARGET), NAME, WAIT, system_lookup)
    })
    .await
    .ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;
    use std::sync::Mutex;

    // The lookup flag is shared by every probe, so the probe tests take turns.
    static ONE_AT_A_TIME: Mutex<()> = Mutex::new(());

    fn names_nothing(_: &str) -> Vec<SocketAddr> {
        Vec::new()
    }
    fn names_localhost(_: &str) -> Vec<SocketAddr> {
        vec!["127.0.0.1:9".parse().unwrap()]
    }

    #[test]
    fn it_checks_1_1_1_1_on_443_and_looks_up_cloudflare() {
        assert_eq!(SocketAddr::from(TARGET), "1.1.1.1:443".parse().unwrap());
        assert_eq!(NAME, "one.one.one.one:443");
        assert_eq!(WAIT, Duration::from_secs(2));
    }

    #[test]
    fn only_no_route_means_no_network() {
        let unreachable = Err(io::Error::from(io::ErrorKind::NetworkUnreachable));
        assert_eq!(classify(&unreachable, false), Reach::NoNetwork);
        // A router with its line down can answer "host unreachable": that is a network without internet.
        let host = Err(io::Error::from(io::ErrorKind::HostUnreachable));
        assert_eq!(classify(&host, true), Reach::NoInternet);
        assert_eq!(
            classify(&Err(io::Error::from(io::ErrorKind::TimedOut)), true),
            Reach::NoInternet
        );
    }

    #[test]
    fn online_needs_both_the_connection_and_the_name() {
        assert_eq!(classify(&Ok(()), true), Reach::Online);
        assert_eq!(classify(&Ok(()), false), Reach::NoInternet);
    }

    #[test]
    fn a_listening_address_and_a_name_are_online_and_no_name_is_no_internet() {
        let _turn = ONE_AT_A_TIME.lock().unwrap();
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let open = listener.local_addr().unwrap();
        let wait = Duration::from_secs(2);
        assert_eq!(probe(open, "x", wait, names_localhost), Reach::Online);
        assert_eq!(probe(open, "x", wait, names_nothing), Reach::NoInternet);
        // The real resolver for a name every Mac resolves locally.
        assert_eq!(
            probe(open, "localhost:443", wait, system_lookup),
            Reach::Online
        );
    }

    #[test]
    fn a_blocked_target_is_tried_again_at_an_address_the_name_gave() {
        let _turn = ONE_AT_A_TIME.lock().unwrap();
        let closed = TcpListener::bind("127.0.0.1:0")
            .unwrap()
            .local_addr()
            .unwrap();
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        static OTHER: Mutex<Option<SocketAddr>> = Mutex::new(None);
        *OTHER.lock().unwrap() = Some(listener.local_addr().unwrap());
        fn names_other(_: &str) -> Vec<SocketAddr> {
            vec![OTHER.lock().unwrap().unwrap()]
        }
        let wait = Duration::from_secs(2);
        assert_eq!(probe(closed, "x", wait, names_other), Reach::Online);
        // Nothing answers anywhere: no internet.
        assert_eq!(probe(closed, "x", wait, names_nothing), Reach::NoInternet);
    }

    #[test]
    fn the_second_try_prefers_ipv4_and_only_a_success_counts() {
        let _turn = ONE_AT_A_TIME.lock().unwrap();
        let closed = TcpListener::bind("127.0.0.1:0")
            .unwrap()
            .local_addr()
            .unwrap();
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        static V4: Mutex<Option<SocketAddr>> = Mutex::new(None);
        *V4.lock().unwrap() = Some(listener.local_addr().unwrap());
        // The name gives an IPv6 address first (which fails here) and the IPv4 one second.
        fn v6_first(_: &str) -> Vec<SocketAddr> {
            vec!["[::1]:1".parse().unwrap(), V4.lock().unwrap().unwrap()]
        }
        let wait = Duration::from_secs(2);
        assert_eq!(probe(closed, "x", wait, v6_first), Reach::Online);
        // Only an IPv6 address that fails: the first verdict stands (no internet, not no network).
        fn v6_only(_: &str) -> Vec<SocketAddr> {
            vec!["[::1]:1".parse().unwrap()]
        }
        assert_eq!(probe(closed, "x", wait, v6_only), Reach::NoInternet);
    }

    #[test]
    fn a_panicking_lookup_does_not_stop_later_checks() {
        let _turn = ONE_AT_A_TIME.lock().unwrap();
        fn panics(_: &str) -> Vec<SocketAddr> {
            panic!("resolver broke")
        }
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let open = listener.local_addr().unwrap();
        let wait = Duration::from_millis(500);
        assert_eq!(probe(open, "x", wait, panics), Reach::NoInternet);
        std::thread::sleep(Duration::from_millis(100));
        assert!(!LOOKUP_RUNNING.load(Ordering::Acquire));
        assert_eq!(probe(open, "x", wait, names_localhost), Reach::Online);
    }

    #[test]
    fn a_failed_second_try_never_turns_no_internet_into_no_network() {
        let timed_out = || Err(io::Error::from(io::ErrorKind::TimedOut));
        let no_route = || Err(io::Error::from(io::ErrorKind::NetworkUnreachable));
        // 1.1.1.1 timed out; the IPv6 retry has no route (an IPv4-only network): still no internet.
        assert_eq!(
            classify(&after_retry(timed_out(), no_route()), true),
            Reach::NoInternet
        );
        assert_eq!(
            classify(&after_retry(timed_out(), Ok(())), true),
            Reach::Online
        );
    }

    #[test]
    fn a_silently_dropped_first_try_still_leaves_time_for_the_second() {
        let _turn = ONE_AT_A_TIME.lock().unwrap();
        // A firewall that drops 1.1.1.1 without an answer: the first try waits its whole timeout and fails.
        fn firewall(address: &SocketAddr, wait: Duration) -> io::Result<()> {
            if address.ip() == std::net::IpAddr::from([1, 1, 1, 1]) {
                std::thread::sleep(wait);
                Err(io::Error::from(io::ErrorKind::TimedOut))
            } else {
                Ok(())
            }
        }
        fn names_other(_: &str) -> Vec<SocketAddr> {
            vec!["1.0.0.1:443".parse().unwrap()]
        }
        let wait = Duration::from_millis(400);
        let started = Instant::now();
        assert_eq!(
            probe_with(SocketAddr::from(TARGET), "x", wait, names_other, firewall),
            Reach::Online
        );
        assert!(
            started.elapsed() < wait + Duration::from_millis(100),
            "still within the wait"
        );
    }

    #[test]
    fn only_the_main_window_may_ask() {
        assert!(may_ask("main"));
        for other in ["coach-workspace", "ergonomics", "quick-access", ""] {
            assert!(!may_ask(other), "{other}");
        }
    }

    #[test]
    fn a_hung_lookup_never_starts_a_second_one() {
        let _turn = ONE_AT_A_TIME.lock().unwrap();
        fn hangs(_: &str) -> Vec<SocketAddr> {
            std::thread::sleep(Duration::from_millis(600));
            vec!["127.0.0.1:9".parse().unwrap()]
        }
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let open = listener.local_addr().unwrap();
        let short = Duration::from_millis(100);
        let started = Instant::now();
        assert_eq!(probe(open, "x", short, hangs), Reach::NoInternet);
        assert!(
            started.elapsed() < Duration::from_millis(500),
            "bounded by the wait"
        );
        // The first lookup is still running: the next check does not start another and counts no name.
        assert!(LOOKUP_RUNNING.load(Ordering::Acquire));
        assert_eq!(probe(open, "x", short, names_localhost), Reach::NoInternet);
        std::thread::sleep(Duration::from_millis(700));
        assert!(!LOOKUP_RUNNING.load(Ordering::Acquire));
        assert_eq!(probe(open, "x", short, names_localhost), Reach::Online);
    }

    #[test]
    fn it_answers_in_snake_case_for_the_web_layer() {
        assert_eq!(
            serde_json::to_value(Reach::NoInternet).unwrap(),
            serde_json::json!("no_internet")
        );
        assert_eq!(
            serde_json::to_value(Reach::NoNetwork).unwrap(),
            serde_json::json!("no_network")
        );
        assert_eq!(
            serde_json::to_value(Reach::Online).unwrap(),
            serde_json::json!("online")
        );
    }
}
