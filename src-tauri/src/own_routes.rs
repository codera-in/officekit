//! The `/api` routes the app answers itself. Everything not listed here goes to Python through the gateway, so this
//! list and `API-CONTRACT.md` ("Routes answered by Rust") must agree.
use crate::{
    global_clipboard, license_gate, paid_features_unlocked, tool_search, unix_now, update_check,
};
#[cfg(target_os = "macos")]
use crate::{system_processes, system_stats};
use serde::Deserialize;
use serde_json::{json, Value};
use std::sync::LazyLock;
use tauri::Manager;

const CLIPBOARD: &str = "/api/clipboard/";

/// What a private beta build ships (`release-profile.json`).
#[derive(Deserialize)]
struct PrivateBeta {
    tool_ids: Vec<String>,
    routes: Vec<(String, String)>,
}

static PRIVATE_BETA: LazyLock<PrivateBeta> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../../release-profile.json"))
        .expect("the bundled release profile is valid")
});

fn is_private_beta() -> bool {
    env!("OFFICEKIT_RELEASE_PROFILE") == "private-beta"
}

fn is_listed(method: &str, path: &str) -> bool {
    match (method, path) {
        ("GET", "/api/health" | "/api/release" | "/api/tools/search") => true,
        ("GET", "/api/system/check-update") => true,
        // Read with macOS calls. Python answers these on other systems.
        (
            "GET",
            "/api/system/metrics"
            | "/api/system/resources"
            | "/api/system/info"
            | "/api/system/processes",
        )
        | ("POST", "/api/system/processes/terminate") => cfg!(target_os = "macos"),
        _ => path.starts_with(CLIPBOARD),
    }
}

/// Whether the app answers this route. A private beta build leaves out some routes; Python refuses those.
pub fn owns(method: &str, path: &str) -> bool {
    let shipped = |route: &(String, String)| route.0 == method && route.1 == path;
    is_listed(method, path) && (!is_private_beta() || PRIVATE_BETA.routes.iter().any(shipped))
}

/// Whether this build has the clipboard. A private beta does not.
pub fn has_clipboard() -> bool {
    owns("GET", "/api/clipboard/global-settings")
}

fn refusal(status: u16, detail: impl Into<String>) -> (u16, Value) {
    (status, json!({ "detail": detail.into() }))
}

fn parameter(target: &str, name: &str) -> Option<String> {
    let (_, query) = target.split_once('?')?;
    form_urlencoded::parse(query.as_bytes())
        .find(|(key, _)| key == name)
        .map(|(_, value)| value.into_owned())
}

fn search(target: &str) -> (u16, Value) {
    let query = parameter(target, "q").unwrap_or_default();
    if query.chars().count() > tool_search::MAX_QUERY_CHARS {
        return refusal(422, "The search is longer than 256 characters.");
    }
    let only = is_private_beta().then_some(PRIVATE_BETA.tool_ids.as_slice());
    (200, tool_search::payload(&query, only))
}

/// What this build ships, its version and the edition the licence gives (null while locked).
fn release(is_licensed: bool) -> Value {
    let ids: &[String] = if is_private_beta() {
        &PRIVATE_BETA.tool_ids
    } else {
        &[]
    };
    json!({
        "profile": env!("OFFICEKIT_RELEASE_PROFILE"),
        "tool_ids": ids,
        "version": env!("CARGO_PKG_VERSION"),
        "edition": is_licensed.then_some("paid"),
    })
}

#[cfg(target_os = "macos")]
fn processes(target: &str) -> (u16, Value) {
    let limit = parameter(target, "limit").map_or(Some(30), |limit| limit.parse().ok());
    let sort = parameter(target, "sort_by").map_or(Some(system_processes::Sort::Cpu), |name| {
        system_processes::Sort::parse(&name)
    });
    match (limit.filter(|limit| (1..=100).contains(limit)), sort) {
        (Some(limit), Some(sort)) => (200, system_processes::list(limit, sort)),
        (None, _) => refusal(422, "The limit must be between 1 and 100."),
        (_, None) => refusal(422, "Sort by cpu, memory, gpu or energy."),
    }
}

#[cfg(target_os = "macos")]
fn terminate(body: Option<&Value>) -> (u16, Value) {
    #[derive(Deserialize)]
    #[serde(deny_unknown_fields)]
    struct Request {
        pid: i64,
        #[serde(default)]
        force: bool,
    }
    let request = body.and_then(|body| Request::deserialize(body).ok());
    let Some(request) = request.filter(|request| (2..=4_194_304).contains(&request.pid)) else {
        return refusal(422, "The process number is invalid.");
    };
    match system_processes::terminate(request.pid, request.force) {
        Ok(answer) => (200, answer),
        Err(system_processes::Refusal(status, message)) => refusal(status, message),
    }
}

/// The routes that need a licence, as in Python's licence gate.
fn answer_licensed(method: &str, path: &str, target: &str, body: Option<&Value>) -> (u16, Value) {
    #[cfg(target_os = "macos")]
    match (method, path) {
        ("GET", "/api/system/metrics") => return (200, system_stats::metrics()),
        ("GET", "/api/system/processes") => return processes(target),
        ("POST", "/api/system/processes/terminate") => return terminate(body),
        ("GET", "/api/system/resources") => {
            return system_stats::resources().map_or_else(
                || refusal(503, "System resource information is unavailable."),
                |answer| (200, answer),
            )
        }
        ("GET", "/api/system/info") => {
            return system_stats::info().map_or_else(
                || refusal(503, "System information is unavailable."),
                |answer| (200, answer),
            )
        }
        _ => {}
    }
    let _ = (target, body);
    match (method, path) {
        ("GET", "/api/system/check-update") => {
            (200, update_check::check(env!("CARGO_PKG_VERSION")))
        }
        _ => refusal(404, "Not Found"),
    }
}

/// Answers a route that `owns` accepted. Blocks, so the gateway runs it off its event loop.
pub fn answer(
    app: &tauri::AppHandle,
    method: &str,
    target: &str,
    body: Option<&Value>,
) -> (u16, Value) {
    let path = target.split('?').next().unwrap_or(target);
    if path.starts_with(CLIPBOARD) {
        return global_clipboard::answer_api(app, method, target, body);
    }
    match path {
        "/api/health" => {
            let health = json!({
                "status": "ok", "service": "officekit-api", "version": env!("CARGO_PKG_VERSION"),
            });
            (200, health)
        }
        "/api/release" => {
            let gate = app.try_state::<license_gate::LicenseGate>();
            let paid =
                gate.is_some_and(|gate| license_gate::require_paid(&gate, unix_now()).is_ok());
            (200, release(paid))
        }
        "/api/tools/search" => search(target),
        _ if !paid_features_unlocked(app) => (403, global_clipboard::license_required()),
        _ => answer_licensed(method, path, target, body),
    }
}

/// The launcher's list of tools.
pub fn launcher_tools() -> Value {
    let only = is_private_beta().then_some(PRIVATE_BETA.tool_ids.as_slice());
    tool_search::payload("", only)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_listed_routes_are_answered_here() {
        for (method, path) in [
            ("GET", "/api/health"),
            ("GET", "/api/release"),
            ("GET", "/api/tools/search"),
        ] {
            assert!(owns(method, path), "{method} {path}");
        }
        // Left out of a private beta.
        for (method, path) in [
            ("GET", "/api/system/check-update"),
            ("GET", "/api/clipboard/history"),
            ("DELETE", "/api/clipboard/clips/x"),
        ] {
            assert_eq!(owns(method, path), !is_private_beta(), "{method} {path}");
        }
        assert_eq!(has_clipboard(), !is_private_beta());
        for (method, path) in [
            ("POST", "/api/release"),
            ("PUT", "/api/license/entitlement"),
            ("GET", "/api/system/network"),
            ("GET", "/api/system/metrics/x"),
            ("POST", "/api/pdf/merge"),
            ("GET", "/api/clipboard"),
        ] {
            assert!(!owns(method, path), "{method} {path}");
        }
        let is_mac = cfg!(target_os = "macos");
        for (method, path) in [
            ("GET", "/api/system/metrics"),
            ("POST", "/api/system/processes/terminate"),
        ] {
            let shipped =
                !is_private_beta() || PRIVATE_BETA.routes.contains(&(method.into(), path.into()));
            assert_eq!(owns(method, path), is_mac && shipped, "{method} {path}");
        }
    }

    #[test]
    fn a_search_is_decoded_and_bounded() {
        let (status, found) = search("/api/tools/search?q=pdf%20merge&x=1");
        assert_eq!(
            (status, &found["tools"][0]["id"]),
            (200, &json!("pdf_merge"))
        );
        let all = search("/api/tools/search").1["tools"]
            .as_array()
            .unwrap()
            .len();
        assert_eq!(launcher_tools()["tools"].as_array().unwrap().len(), all);
        assert_eq!(
            search(&format!("/api/tools/search?q={}", "a".repeat(257))).0,
            422
        );
        assert_eq!(
            search(&format!("/api/tools/search?q={}", "a".repeat(256))).0,
            200
        );
    }

    #[test]
    fn the_release_names_the_edition_only_with_a_licence() {
        assert_eq!(release(true)["edition"], "paid");
        assert!(release(false)["edition"].is_null());
        assert_eq!(release(false)["version"], env!("CARGO_PKG_VERSION"));
        assert!(PRIVATE_BETA
            .routes
            .contains(&("GET".into(), "/api/release".into())));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn process_requests_are_validated_before_anything_runs() {
        for target in ["?limit=0", "?limit=101", "?limit=x", "?sort_by=name"] {
            assert_eq!(processes(target).0, 422, "{target}");
        }
        for body in [
            json!({}),
            json!({"pid": 1}),
            json!({"pid": -5}),
            json!({"pid": "20"}),
            json!({"pid": 4_194_305}),
            json!({"pid": 20, "force": 1}),
            json!({"pid": 20, "extra": true}),
        ] {
            assert_eq!(terminate(Some(&body)).0, 422, "{body}");
        }
        assert_eq!(terminate(None).0, 422);
        let own = json!({"pid": std::process::id()});
        assert_eq!(terminate(Some(&own)).0, 403);
    }
}
