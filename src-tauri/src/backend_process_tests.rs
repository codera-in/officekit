use std::io::Write;
use std::net::{SocketAddr, TcpListener};

use super::*;

fn tokens() -> Tokens {
    Tokens {
        api: "a".repeat(40),
        native: "n".repeat(40),
        agent: "g".repeat(40),
    }
}

/// Answers one request with `status` and hands back what it was sent.
fn serve_once(status: &'static str) -> (SocketAddr, thread::JoinHandle<String>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = listener.local_addr().unwrap();
    let server = thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        stream
            .set_read_timeout(Some(Duration::from_secs(5)))
            .unwrap();
        let mut request = String::new();
        let mut buffer = [0_u8; 4096];
        while !request.contains("}") {
            let count = stream.read(&mut buffer).unwrap();
            assert!(count > 0, "cut off: {request}");
            request.push_str(&String::from_utf8_lossy(&buffer[..count]));
        }
        write!(
            stream,
            "HTTP/1.1 {status}\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{{}}"
        )
        .unwrap();
        request
    });
    (address, server)
}

#[test]
fn python_is_asked_with_the_grant_and_only_202_counts_as_stopping() {
    let (address, server) = serve_once("202 Accepted");
    assert_eq!(
        request_stop(address, &tokens(), "idle", false),
        StopAnswer::Stopping
    );
    let request = server.join().unwrap();
    assert!(request.starts_with("POST /api/runtime-shutdowns HTTP/1.1\r\n"));
    let lower = request.to_lowercase();
    assert!(lower.contains(&format!("authorization: bearer {}\r\n", "a".repeat(40))));
    assert!(lower.contains(&format!("x-officekit-native-grant: {}\r\n", "n".repeat(40))));
    let body: serde_json::Value =
        serde_json::from_str(request.split_once("\r\n\r\n").unwrap().1).unwrap();
    assert_eq!(body, json!({"reason": "idle", "force": false}));

    for (status, expected) in [
        ("409 Conflict", StopAnswer::Refused),
        ("401 Unauthorized", StopAnswer::Unknown),
        ("200 OK", StopAnswer::Unknown),
    ] {
        let (address, server) = serve_once(status);
        assert_eq!(
            request_stop(address, &tokens(), "quit", true),
            expected,
            "{status}"
        );
        server.join().unwrap();
    }
    let nobody = ([127, 0, 0, 1], 9).into();
    assert_eq!(
        request_stop(nobody, &tokens(), "quit", true),
        StopAnswer::Unknown
    );
}

#[test]
fn a_rename_counts_only_while_it_moves_files() {
    let folder = std::env::temp_dir().join(format!("officekit-renaming-{}", uuid::Uuid::new_v4()));
    assert!(!is_renaming(&folder));
    std::fs::create_dir(&folder).unwrap();
    std::fs::write(
        folder.join("a.json"),
        r#"{"version":1,"state":"undo","pid":7}"#,
    )
    .unwrap();
    std::fs::write(
        folder.join("b.json.x.tmp"),
        r#"{"version":1,"state":"moving"}"#,
    )
    .unwrap();
    std::fs::write(folder.join("c.json"), "").unwrap();
    assert!(!is_renaming(&folder));
    std::fs::write(
        folder.join("d.json"),
        r#"{"version":1,"state":"moving","pid":7}"#,
    )
    .unwrap();
    assert!(is_renaming(&folder));
    std::fs::remove_dir_all(folder).unwrap();
}

#[test]
fn a_licence_change_reaches_a_running_python_and_waits_for_the_start_otherwise() {
    let nowhere = ([127, 0, 0, 1], 9).into();
    let unavailable = || Err(PushError::Unavailable);
    let licence = LicenceState::default();
    let nobody = || panic!("nothing to push to");
    let stopped = Backend::new(nowhere, None);
    assert_eq!(push_if_running(&stopped, &licence, nobody), Ok(()));
    let running = crate::backend::tests::in_state(nowhere, State::Ready);
    assert_eq!(
        push_if_running(&running, &licence, unavailable),
        Err(PushError::Unavailable)
    );
    assert_eq!(push_if_running(&running, &licence, || Ok(())), Ok(()));

    // Until it has proved that it is ours, whatever has the port gets no token.
    let starting = crate::backend::tests::in_state(nowhere, State::Starting);
    assert_eq!(push_if_running(&starting, &licence, nobody), Ok(()));
    licence.verified.store(true, SeqCst);
    assert_eq!(
        push_if_running(&starting, &licence, unavailable),
        Err(PushError::Unavailable)
    );

    // Asked to stop, it may still say no and go on with the licence it has.
    assert!(!licence.missed.load(SeqCst));
    let stopping = crate::backend::tests::in_state(nowhere, State::Stopping);
    let pushes = std::cell::Cell::new(0);
    let failing = || {
        pushes.set(pushes.get() + 1);
        unavailable()
    };
    assert_eq!(push_if_running(&stopping, &licence, failing), Ok(()));
    assert_eq!(pushes.get(), 1);
    assert!(licence.missed.load(SeqCst), "given again if it goes on");

    // It said no while the push was failing: pushed again, and a failure is reported.
    let refused = crate::backend::tests::in_state(nowhere, State::Stopping);
    let pushes = std::cell::Cell::new(0);
    let failing = || {
        pushes.set(pushes.get() + 1);
        crate::backend::tests::put_in_state(&refused, State::Ready);
        unavailable()
    };
    assert_eq!(
        push_if_running(&refused, &licence, failing),
        Err(PushError::Unavailable)
    );
    assert_eq!(pushes.get(), 2);
}

#[test]
fn a_missed_licence_change_is_given_only_to_a_python_that_proves_itself_again() {
    let licence = LicenceState::default();
    give_missed(
        &licence,
        || panic!("nothing was missed"),
        || panic!("given"),
    );
    licence.missed.store(true, SeqCst);
    give_missed(&licence, || true, || panic!("it may still stop"));
    licence.refused.store(true, SeqCst);
    give_missed(&licence, || false, || panic!("given to a stranger"));
    assert!(licence.missed.load(SeqCst), "kept for the next time");
    let given = std::cell::Cell::new(false);
    give_missed(&licence, || true, || given.set(true));
    assert!(given.get() && !licence.missed.load(SeqCst));
}

/// The same process as in the app, started from the source checkout instead of the bundle.
struct FromSource {
    home: std::path::PathBuf,
    backend: Arc<Backend>,
    gate: LicenseGate,
    pid: Mutex<u32>,
}

impl Host for FromSource {
    type Child = std::process::Child;

    fn start(&self) -> Result<Option<Self::Child>, String> {
        let child = std::process::Command::new("python3")
            .arg("backend_main.py")
            .current_dir(Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap())
            .env("HOME", &self.home)
            .env("OFFICEKIT_API_TOKEN", tokens().api)
            .env("OFFICEKIT_NATIVE_GRANT_TOKEN", tokens().native)
            .env("OFFICEKIT_AGENT_TOKEN", tokens().agent)
            .env("OFFICEKIT_GATEWAY", "1")
            .env("OFFICEKIT_APP_VERSION", env!("CARGO_PKG_VERSION"))
            .env(
                "OFFICEKIT_API_PORT",
                self.backend.address().port().to_string(),
            )
            .env("OFFICEKIT_PARENT_PID", std::process::id().to_string())
            .spawn()
            .map_err(|error| error.to_string())?;
        *self.pid.lock().unwrap() = child.id();
        Ok(Some(child))
    }

    fn wait_until_ready(&self, child: &mut Self::Child) -> Result<(), String> {
        let started = Instant::now();
        while !crate::backend_is_ready(self.backend.address(), &tokens().api) {
            assert_eq!(child.try_wait().unwrap(), None, "it ended early");
            assert!(started.elapsed() < Duration::from_secs(30));
            thread::sleep(POLL);
        }
        let client =
            LoopbackEntitlementClient::new(self.backend.address(), &tokens().api, &tokens().native);
        self.gate
            .push_current(crate::unix_now, &client.unwrap())
            .map_err(|error| error.label())
    }

    fn ended_within(&self, child: &mut Self::Child, wait: Duration) -> bool {
        let deadline = Instant::now() + wait;
        loop {
            if let Some(status) = child.try_wait().unwrap() {
                println!("ended: {status}");
                return true;
            }
            if Instant::now() >= deadline {
                return false;
            }
            thread::sleep(POLL.min(wait));
        }
    }

    fn ask_to_stop(&self) -> bool {
        request_stop(self.backend.address(), &tokens(), "idle", false) == StopAnswer::Stopping
    }

    fn kill(&self) {
        panic!("it should have stopped by itself");
    }
}

/// Needs `python3` with the app's requirements and about 20 seconds.
#[test]
#[ignore = "starts the real Python API several times"]
fn a_real_python_starts_for_a_request_and_stops_when_idle() {
    use crate::gateway::{AgentAccess, Gateway};
    let home = std::env::temp_dir().join(format!("officekit-live-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir(&home).unwrap();
    let port = TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap();
    let backend = Backend::new(port, Some(Duration::from_secs(1)));
    let gate = LicenseGate::new();
    gate.evaluate_locally(crate::unix_now().unwrap(), || {
        crate::license_gate::Evaluation::Active(crate::license_gate::GateSummary {
            activation_id: "a".repeat(22),
            features: Vec::new(),
            expires_at: None,
        })
    });
    let host = Arc::new(FromSource {
        home: home.clone(),
        backend: backend.clone(),
        gate,
        pid: Mutex::default(),
    });
    let supervisor = thread::spawn({
        let (backend, host) = (backend.clone(), host.clone());
        move || backend.run(&*host)
    });
    let runtime = tokio::runtime::Runtime::new().unwrap();
    let listen = || TcpListener::bind("127.0.0.1:0").unwrap();
    let (page, own) = (listen(), listen());
    let (page_at, own_at) = (page.local_addr().unwrap(), own.local_addr().unwrap());
    let agents = AgentAccess {
        token: tokens().agent,
        allows: crate::agent_session::is_agent_route,
    };
    let native: Arc<crate::gateway::NativeRoutes> = Arc::new(|_, _, _| panic!("not used"));
    runtime.spawn(
        Gateway::new(tokens().api, agents, backend.clone(), |_, _| false, native).serve(page),
    );
    runtime.spawn(Gateway::for_app(tokens().api, backend.clone()).serve(own));
    let get = |at: SocketAddr, path: &str, token: &str| {
        let started = Instant::now();
        let status = ureq::get(format!("http://{at}{path}"))
            .config()
            .http_status_as_error(false)
            .build()
            .header("Authorization", format!("Bearer {token}"))
            .call()
            .unwrap()
            .status()
            .as_u16();
        println!("{path} {status} after {:?}", started.elapsed());
        status
    };
    let until_stopped = || {
        let started = Instant::now();
        while backend.snapshot().state != State::Stopped {
            assert!(started.elapsed() < Duration::from_secs(20));
            thread::sleep(POLL);
        }
    };

    assert_eq!(get(page_at, "/api/media-pipelines", &tokens().agent), 401);
    assert_eq!(
        *host.pid.lock().unwrap(),
        0,
        "a refused request starts nothing"
    );
    // A paid route on the very first request: the licence got there before it.
    assert_eq!(get(page_at, "/api/media-pipelines", &tokens().api), 200);
    let first = *host.pid.lock().unwrap();
    assert_eq!(get(page_at, "/api/units/catalog", &tokens().agent), 200);
    assert_eq!(*host.pid.lock().unwrap(), first);
    until_stopped();

    assert_eq!(get(own_at, "/api/units/catalog", &tokens().api), 200);
    let second = *host.pid.lock().unwrap();
    assert_ne!(second, first);
    // Killed from outside: the next request starts it again.
    let killed = std::process::Command::new("kill")
        .args(["-9", &second.to_string()])
        .status();
    assert!(killed.unwrap().success());
    until_stopped();
    assert_eq!(get(page_at, "/api/units/catalog", &tokens().api), 200);
    let third = *host.pid.lock().unwrap();

    // A chosen file is work it holds, so it is not stopped.
    let file = home.join("chosen.txt");
    std::fs::write(&file, "text").unwrap();
    let selected = ureq::post(format!("http://{own_at}/api/file-selections"))
        .header("Authorization", format!("Bearer {}", tokens().api))
        .header("X-OfficeKit-Native-Grant", tokens().native)
        .send_json(json!({"paths": [file.canonicalize().unwrap()], "access": "read"}))
        .unwrap();
    println!("selection {}", selected.status());
    thread::sleep(Duration::from_secs(4));
    assert_eq!(backend.snapshot().state, State::Ready);
    assert_eq!(*host.pid.lock().unwrap(), third);

    backend.quit();
    assert_eq!(
        request_stop(port, &tokens(), "quit", true),
        StopAnswer::Stopping
    );
    assert!(backend.stopped_within(QUIT_WAIT));
    supervisor.join().unwrap();
    let left: Vec<_> = std::fs::read_dir(home.join(".officekit"))
        .into_iter()
        .flatten()
        .flatten()
        .filter(|entry| entry.file_name() == "agent-session.json")
        .collect();
    assert!(
        left.is_empty(),
        "the app writes the agent session, not Python"
    );
    std::fs::remove_dir_all(home).unwrap();
}
