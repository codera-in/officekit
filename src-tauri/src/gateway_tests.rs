use std::io::{Read, Write};
use std::net::{Shutdown, SocketAddr, TcpListener as StdListener, TcpStream as StdStream};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Instant;

use super::*;
use crate::backend::tests::running;

const TOKEN: &str = "0123456789abcdef0123456789abcdef";
const AGENT: &str = "fedcba9876543210fedcba9876543210";

/// A running gateway in front of `backend`, with one native route group under `/api/own/`.
struct Running {
    address: SocketAddr,
    _runtime: tokio::runtime::Runtime,
}

fn start(backend: SocketAddr) -> Running {
    serve(gateway(backend))
}

fn gateway(backend: SocketAddr) -> Arc<Gateway> {
    Gateway::new(
        TOKEN.into(),
        AgentAccess {
            token: AGENT.into(),
            allows: |method, path| method == "GET" && path.ends_with("/for-agents"),
        },
        running(backend),
        |_, path| path.starts_with("/api/own/"),
        Arc::new(|method, target, body| {
            (
                201,
                json!({"method": method, "target": target, "body": body}),
            )
        }),
    )
}

fn serve(gateway: Arc<Gateway>) -> Running {
    let runtime = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .enable_all()
        .build()
        .unwrap();
    let listener = StdListener::bind("127.0.0.1:0").unwrap();
    let address = listener.local_addr().unwrap();
    runtime.spawn(gateway.serve(listener));
    Running {
        address,
        _runtime: runtime,
    }
}

fn exchange(address: SocketAddr, request: &[u8]) -> String {
    let mut stream = StdStream::connect(address).unwrap();
    stream
        .set_read_timeout(Some(Duration::from_secs(20)))
        .unwrap();
    stream.write_all(request).unwrap();
    let mut response = Vec::new();
    let _ = stream.read_to_end(&mut response);
    String::from_utf8_lossy(&response).into_owned()
}

fn ask(address: SocketAddr, line: &str, headers: &str, body: &str) -> String {
    let request = format!(
        "{line} HTTP/1.1\r\nHost: {address}\r\nConnection: close\r\nContent-Length: {}\r\n{headers}\r\n{body}",
        body.len()
    );
    exchange(address, request.as_bytes())
}

fn signed(extra: &str) -> String {
    format!("Authorization: Bearer {TOKEN}\r\n{extra}")
}

/// A stand-in for Python: answers each connection with `answer` and hands back what it was sent.
fn backend(
    answer: &'static [u8],
) -> (
    SocketAddr,
    Arc<AtomicUsize>,
    std::sync::mpsc::Receiver<String>,
) {
    let listener = StdListener::bind("127.0.0.1:0").unwrap();
    let address = listener.local_addr().unwrap();
    let calls = Arc::new(AtomicUsize::new(0));
    let (sender, received) = std::sync::mpsc::channel();
    let counter = calls.clone();
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let mut stream = stream.unwrap();
            counter.fetch_add(1, Ordering::SeqCst);
            let request = read_request(&mut stream);
            let _ = stream.write_all(answer);
            let _ = stream.shutdown(Shutdown::Both);
            let _ = sender.send(request);
        }
    });
    (address, calls, received)
}

fn read_request(stream: &mut StdStream) -> String {
    let mut request = Vec::new();
    let mut buffer = [0_u8; 4096];
    loop {
        let text = String::from_utf8_lossy(&request).into_owned();
        if let Some((head, body)) = text.split_once("\r\n\r\n") {
            let length = head
                .lines()
                .find_map(|line| {
                    line.to_lowercase()
                        .strip_prefix("content-length: ")?
                        .parse()
                        .ok()
                })
                .unwrap_or(0_usize);
            if body.len() >= length {
                return text;
            }
        }
        match stream.read(&mut buffer) {
            Ok(0) | Err(_) => return text,
            Ok(count) => request.extend_from_slice(&buffer[..count]),
        }
    }
}

/// An address nothing listens on.
fn closed() -> SocketAddr {
    StdListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
}

#[test]
fn only_a_trusted_caller_with_the_token_gets_past_the_door() {
    let (address, calls, _) = backend(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\n{}");
    let running = start(address);
    let wrong = "0".repeat(TOKEN.len());
    for (headers, status) in [
        (String::new(), "401"),
        (format!("Authorization: Bearer {wrong}\r\n"), "401"),
        (format!("Authorization: Bearer {}\r\n", &TOKEN[1..]), "401"),
        (format!("Authorization: Bearer {TOKEN}0\r\n"), "401"),
        (format!("Authorization: Basic {TOKEN}\r\n"), "401"),
        (signed("Origin: https://example.com\r\n"), "403"),
        (signed("Origin: null\r\n"), "403"),
    ] {
        for path in ["/api/tools", "/api/own/thing"] {
            let answer = ask(running.address, &format!("GET {path}"), &headers, "");
            assert!(
                answer.starts_with(&format!("HTTP/1.1 {status}")),
                "{headers}{answer}"
            );
        }
    }
    let foreign = format!(
        "GET /api/tools HTTP/1.1\r\nHost: evil.example\r\nConnection: close\r\n{}\r\n",
        signed("")
    );
    assert!(exchange(running.address, foreign.as_bytes()).starts_with("HTTP/1.1 400"));
    let outside = ask(running.address, "GET /index.html", &signed(""), "");
    assert!(outside.starts_with("HTTP/1.1 404"));
    assert_eq!(calls.load(Ordering::SeqCst), 0, "Python saw none of them");
}

#[test]
fn a_refusal_and_an_own_answer_can_be_read_by_the_page() {
    let running = start(closed());
    for headers in [
        "Origin: tauri://localhost\r\n".to_string(),
        signed("Origin: tauri://localhost\r\n"),
    ] {
        let answer = ask(running.address, "GET /api/own/thing", &headers, "").to_lowercase();
        assert!(
            answer.contains("access-control-allow-origin: tauri://localhost\r\n"),
            "{answer}"
        );
        assert!(answer.contains("vary: origin\r\n"));
    }
    let preflight = ask(
        running.address,
        "OPTIONS /api/anything",
        "Origin: tauri://localhost\r\nAccess-Control-Request-Method: DELETE\r\n",
        "",
    )
    .to_lowercase();
    assert!(preflight.starts_with("http/1.1 200"));
    assert!(preflight.contains("access-control-allow-methods: get, post, put, patch, delete\r\n"));
    assert!(preflight.contains("authorization"));
    assert!(
        preflight.contains("x-officekit-work") && preflight.contains("x-officekit-upload-bytes")
    );
    assert!(!preflight.contains("native-grant"));
}

#[test]
fn own_routes_are_answered_without_python() {
    let running = start(closed());
    let answer = ask(
        running.address,
        "POST /api/own/clips?limit=2",
        &signed(""),
        "{\"a\":1}",
    );
    assert!(answer.starts_with("HTTP/1.1 201"), "{answer}");
    let body: Value = serde_json::from_str(answer.split_once("\r\n\r\n").unwrap().1).unwrap();
    assert_eq!(
        body,
        json!({"method": "POST", "target": "/api/own/clips?limit=2", "body": {"a": 1}})
    );
    let broken = ask(
        running.address,
        "POST /api/own/clips",
        &signed(""),
        "{not json",
    );
    assert!(broken.starts_with("HTTP/1.1 422"), "{broken}");
    let huge = format!(
        "POST /api/own/clips HTTP/1.1\r\nHost: localhost\r\n{}Content-Length: {}\r\n\r\n",
        signed("Connection: close\r\n"),
        MAX_NATIVE_BODY_BYTES + 1
    );
    let refused = exchange(running.address, huge.as_bytes());
    assert!(refused.starts_with("HTTP/1.1 413"), "{refused}");
}

#[test]
fn other_routes_reach_python_unchanged_without_the_native_grant() {
    let (address, _, received) = backend(
        b"HTTP/1.1 206 Partial Content\r\nContent-Type: image/png\r\nX-PDF-Geometry: 1\r\nConnection: close\r\nContent-Length: 4\r\n\r\n\x89PNG",
    );
    let running = start(address);
    let answer = ask(
        running.address,
        "PATCH /api/pdf%20x/7?q=a%26b",
        &signed("X-OfficeKit-Native-Grant: stolen\r\nX-OfficeKit-Upload-Bytes: 7\r\nRange: bytes=0-3\r\nX-Hop: 1\r\nConnection: X-Hop\r\n"),
        "payload",
    );
    assert!(answer.starts_with("HTTP/1.1 206"), "{answer}");
    let lower = answer.to_lowercase();
    assert!(
        lower.contains("x-pdf-geometry: 1\r\n") && lower.contains("content-type: image/png\r\n")
    );
    assert!(answer.ends_with("PNG"));
    let sent = received.recv().unwrap();
    assert!(
        sent.starts_with("PATCH /api/pdf%20x/7?q=a%26b HTTP/1.1\r\n"),
        "{sent}"
    );
    let lower = sent.to_lowercase();
    assert!(lower.contains("range: bytes=0-3\r\n") && lower.contains("authorization: bearer"));
    // Python compares these two to refuse a file that arrived empty.
    assert!(
        lower.contains("content-length: 7\r\n")
            && lower.contains("x-officekit-upload-bytes: 7\r\n")
    );
    assert!(!lower.contains("native-grant") && !lower.contains("x-hop"));
    assert!(sent.ends_with("\r\n\r\npayload"));
}

#[test]
fn the_agent_token_opens_agent_routes_only() {
    let (address, calls, received) = backend(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\n{}");
    let running = start(address);
    let agent = format!("Authorization: Bearer {AGENT}\r\n");
    for (line, status) in [
        ("GET /api/for-agents", "200"),
        ("GET /api/own/for-agents", "201"),
        ("POST /api/for-agents", "401"),
        ("GET /api/tools", "401"),
        ("GET /api/own/thing", "401"),
    ] {
        let answer = ask(running.address, line, &agent, "");
        assert!(
            answer.starts_with(&format!("HTTP/1.1 {status}")),
            "{line}: {answer}"
        );
    }
    assert_eq!(calls.load(Ordering::SeqCst), 1);
    let sent = received.recv().unwrap().to_lowercase();
    assert!(sent.contains(&format!("authorization: bearer {AGENT}\r\n")));
}

#[test]
fn the_apps_own_calls_keep_the_native_grant_and_need_the_token() {
    let (address, calls, received) = backend(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\n{}");
    let running = serve(Gateway::for_app(TOKEN.into(), running(address)));
    let grant = "X-OfficeKit-Native-Grant: grant\r\n";
    for headers in [
        grant.to_string(),
        format!("Authorization: Bearer {AGENT}\r\n{grant}"),
    ] {
        assert!(ask(running.address, "GET /api/for-agents", &headers, "").contains(" 401 "));
    }
    assert_eq!(calls.load(Ordering::SeqCst), 0, "Python saw none of them");
    let answer = ask(running.address, "POST /api/own/thing", &signed(grant), "{}");
    assert!(answer.starts_with("HTTP/1.1 200"), "{answer}");
    assert!(received
        .recv()
        .unwrap()
        .to_lowercase()
        .contains("x-officekit-native-grant: grant\r\n"));
}

#[test]
fn a_python_that_cannot_start_is_reported() {
    let backend = Backend::new(closed(), None);
    backend.quit();
    let running = serve(Gateway::for_app(TOKEN.into(), backend));
    let answer = ask(running.address, "GET /api/tools", &signed(""), "");
    assert!(
        answer.starts_with("HTTP/1.1 503") && answer.contains("backend_unavailable"),
        "{answer}"
    );
}

#[test]
fn a_request_python_dropped_is_reported_and_never_sent_twice() {
    let (address, calls, _received) = backend(b"");
    let running = start(address);
    let answer = ask(running.address, "POST /api/rename", &signed(""), "{}");
    assert!(answer.starts_with("HTTP/1.1 502"), "{answer}");
    assert!(answer.contains("backend_restarted"));
    assert_eq!(calls.load(Ordering::SeqCst), 1);
}

#[test]
fn requests_beyond_the_limit_are_turned_away() {
    let listener = StdListener::bind("127.0.0.1:0").unwrap();
    let running = start(listener.local_addr().unwrap());
    let head = format!(
        "GET /api/slow HTTP/1.1\r\nHost: localhost\r\n{}\r\n",
        signed("")
    );
    let mut held = Vec::new();
    for _ in 0..MAX_IN_FLIGHT {
        let mut caller = StdStream::connect(running.address).unwrap();
        caller.write_all(head.as_bytes()).unwrap();
        held.push((caller, listener.accept().unwrap().0));
    }
    let refused = || {
        let answer = ask(running.address, "GET /api/slow", &signed(""), "");
        assert!(
            answer.starts_with("HTTP/1.1 503") && answer.contains("backend_busy"),
            "{answer}"
        );
    };
    refused();

    // An answer that has begun still counts until its last byte.
    for (caller, python) in &mut held {
        python
            .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 10\r\n\r\nabc")
            .unwrap();
        let mut seen = Vec::new();
        while !seen.ends_with(b"abc") {
            let mut buffer = [0_u8; 1024];
            let count = caller.read(&mut buffer).unwrap();
            assert!(count > 0, "the answer ended early");
            seen.extend_from_slice(&buffer[..count]);
        }
    }
    refused();

    let (_caller, mut python) = held.pop().unwrap();
    python.write_all(b"defghij").unwrap();
    std::thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        read_request(&mut stream);
        let _ = stream.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\n{}");
    });
    let deadline = Instant::now() + Duration::from_secs(5);
    while !ask(running.address, "GET /api/slow", &signed(""), "").starts_with("HTTP/1.1 200") {
        assert!(Instant::now() < deadline, "the place was not given back");
        std::thread::sleep(Duration::from_millis(20));
    }
}

#[test]
fn own_routes_have_a_limit_of_their_own() {
    let (python, _, _received) = backend(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\n{}");
    let gateway = gateway(python);
    let running = serve(gateway.clone());
    let unfinished = format!(
        "POST /api/own/thing HTTP/1.1\r\nHost: localhost\r\nContent-Length: 2\r\n{}\r\n{{",
        signed("")
    );
    let mut held: Vec<StdStream> = (0..MAX_IN_FLIGHT)
        .map(|_| {
            let mut caller = StdStream::connect(running.address).unwrap();
            caller.write_all(unfinished.as_bytes()).unwrap();
            caller
        })
        .collect();
    let deadline = Instant::now() + Duration::from_secs(20);
    // Asking before every place is taken would take one, and turn away a request that is to hold it.
    while gateway.own_in_flight.available_permits() > 0 {
        assert!(Instant::now() < deadline, "not every place was taken");
        std::thread::sleep(Duration::from_millis(5));
    }
    let own = || ask(running.address, "GET /api/own/thing", &signed(""), "");
    let refused = own();
    assert!(
        refused.starts_with("HTTP/1.1 503") && refused.contains("backend_busy"),
        "{refused}"
    );
    let forwarded = ask(running.address, "GET /api/tools", &signed(""), "");
    assert!(forwarded.starts_with("HTTP/1.1 200"), "{forwarded}");
    held.pop().unwrap().write_all(b"}").unwrap();
    while !own().starts_with("HTTP/1.1 201") {
        assert!(Instant::now() < deadline, "the place was not given back");
        std::thread::sleep(Duration::from_millis(20));
    }
}

/// The cost of the extra hop. Run with:
/// `cargo test --release --lib gateway::tests::measure -- --ignored --nocapture`
#[test]
#[ignore = "a measurement, not a check"]
fn measure_the_added_time() {
    let runtime = tokio::runtime::Runtime::new().unwrap();
    let listener = StdListener::bind("127.0.0.1:0").unwrap();
    let address = listener.local_addr().unwrap();
    listener.set_nonblocking(true).unwrap();
    runtime.spawn(async move {
        let listener = TcpListener::from_std(listener).unwrap();
        while let Ok((stream, _)) = listener.accept().await {
            tokio::spawn(async move {
                let service = service_fn(|request: Request<Incoming>| async move {
                    let size = request.into_body().collect().await?.to_bytes().len();
                    Ok::<_, hyper::Error>(Response::new(Full::new(Bytes::from(size.to_string()))))
                });
                let _ = hyper::server::conn::http1::Builder::new()
                    .serve_connection(TokioIo::new(stream), service)
                    .await;
            });
        }
    });
    let running = start(address);
    let upload = "x".repeat(50 * 1024 * 1024);
    for (label, target) in [("direct", address), ("gateway", running.address)] {
        let mut times: Vec<u128> = (0..1000)
            .map(|_| {
                let started = Instant::now();
                assert!(ask(target, "GET /api/tools", &signed(""), "").contains(" 200 "));
                started.elapsed().as_micros()
            })
            .collect();
        times.sort_unstable();
        let mut large: Vec<u128> = (0..9)
            .map(|_| {
                let started = Instant::now();
                assert!(ask(target, "POST /api/tools", &signed(""), &upload).contains(" 200 "));
                started.elapsed().as_millis()
            })
            .collect();
        large.sort_unstable();
        println!(
            "{label}: small request median {} us, p95 {} us; 50 MB upload median {} ms",
            times[500], times[950], large[4]
        );
    }
}
