//! Whether the internet answers, for the Network menu bar item (approved mock `network-offline-face`, owner 2027-01-02).
//!
//! macOS says "connected" as long as the router answers, so a router whose own line is down looks the same as a quiet,
//! healthy connection. This looks a name up (the system resolver) and opens a connection to 1.1.1.1 on port 443, both
//! at once and each bounded by `WAIT`; nothing is sent over the connection, which is closed at once. The owner chose
//! this check (a DNS lookup and a connection to 1.1.1.1). It runs only while the Network item is on
//! (assets/officekit-workspace.js `officekitRefreshNetworkReach`).
use serde::Serialize;
use std::io;
use std::net::{SocketAddr, TcpStream, ToSocketAddrs};
use std::sync::mpsc;
use std::time::Duration;

/// The address the check connects to, and the name it looks up.
const TARGET: ([u8; 4], u16) = ([1, 1, 1, 1], 443);
const NAME: &str = "one.one.one.one:443";
/// Longest wait for each half of the check.
const WAIT: Duration = Duration::from_secs(2);

#[derive(Serialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Reach {
    /// The name resolved and the connection opened.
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

fn resolves(name: String, wait: Duration) -> bool {
    let (send, receive) = mpsc::channel();
    // The system resolver has no timeout of its own: it answers on its own thread, and a late answer is dropped.
    std::thread::spawn(move || {
        let found = name
            .to_socket_addrs()
            .map(|mut found| found.next().is_some())
            .unwrap_or(false);
        let _ = send.send(found);
    });
    receive.recv_timeout(wait).unwrap_or(false)
}

/// Looks `name` up and connects to `target` at the same time.
pub fn probe(target: SocketAddr, name: &str, wait: Duration) -> Reach {
    let lookup = {
        let name = name.to_string();
        std::thread::spawn(move || resolves(name, wait))
    };
    let connect = TcpStream::connect_timeout(&target, wait).map(drop);
    let named = lookup.join().unwrap_or(false);
    classify(&connect, named)
}

#[tauri::command]
pub async fn network_reach() -> Reach {
    tauri::async_runtime::spawn_blocking(|| probe(SocketAddr::from(TARGET), NAME, WAIT))
        .await
        .unwrap_or(Reach::NoInternet)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;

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
    fn a_listening_address_and_a_resolving_name_are_online() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let target = listener.local_addr().unwrap();
        assert_eq!(
            probe(target, "localhost:443", Duration::from_secs(2)),
            Reach::Online
        );
    }

    #[test]
    fn a_closed_port_or_a_name_that_does_not_resolve_is_no_internet() {
        let closed = {
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            listener.local_addr().unwrap()
        };
        assert_eq!(
            probe(closed, "localhost:443", Duration::from_secs(2)),
            Reach::NoInternet
        );
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let open = listener.local_addr().unwrap();
        assert_eq!(
            probe(
                open,
                "officekit-no-such-name.invalid:443",
                Duration::from_secs(2)
            ),
            Reach::NoInternet
        );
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
