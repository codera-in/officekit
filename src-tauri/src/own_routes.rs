//! The `/api` routes the app answers itself. Everything not listed here goes to Python through the gateway, so this
//! list and `API-CONTRACT.md` ("Routes answered by Rust") must agree.
use crate::folder_watches::{FolderWatches, WatchError};
use crate::{
    global_clipboard, license_gate, paid_features_unlocked, tool_search, unix_now, update_check,
};
#[cfg(target_os = "macos")]
use crate::{system_processes, system_stats};
use serde::Deserialize;
use serde_json::{json, Value};
use std::borrow::Cow;
use std::sync::LazyLock;
use tauri::Manager;

const CLIPBOARD: &str = "/api/clipboard/";
const FOLDER_WATCHES: &str = "/api/media-folder-watches";
const PIPELINES: &str = "/api/media-pipelines/";

/// The id in `<collection>/<id>`, when the path is exactly that.
fn item_id<'a>(path: &'a str, collection: &str) -> Option<&'a str> {
    let id = path
        .strip_prefix(collection.trim_end_matches('/'))?
        .strip_prefix('/')?;
    (!id.is_empty() && !id.contains('/')).then_some(id)
}

/// The path as Python reads it: `%34` is `4`.
fn decoded(path: &str) -> Cow<'_, str> {
    percent_encoding::percent_decode_str(path).decode_utf8_lossy()
}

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
        ("GET", FOLDER_WATCHES) => true,
        ("PATCH" | "DELETE", _) if item_id(path, FOLDER_WATCHES).is_some() => true,
        _ => path.starts_with(CLIPBOARD),
    }
}

/// Whether a request deletes a pipeline a watched folder uses. The app refuses those; Python handles the rest.
pub fn deletes_watched_pipeline(watches: &FolderWatches, method: &str, path: &str) -> bool {
    method == "DELETE"
        && item_id(&decoded(path), PIPELINES)
            .and_then(|id| id.parse().ok())
            .is_some_and(|id| watches.uses_pipeline(id))
}

fn folder_watches(
    watches: &FolderWatches,
    method: &str,
    path: &str,
    body: Option<&Value>,
) -> (u16, Value) {
    #[derive(Deserialize)]
    #[serde(deny_unknown_fields)]
    struct Update {
        paused: bool,
    }
    if method == "GET" {
        return (200, watches.list());
    }
    let id = item_id(path, FOLDER_WATCHES).and_then(|id| id.parse().ok());
    let answer = match (method, id) {
        (_, None) => Err(WatchError::Missing),
        ("PATCH", Some(id)) => {
            let Some(update) = body.and_then(|body| Update::deserialize(body).ok()) else {
                return refusal(422, "The watched-folder state is invalid.");
            };
            watches
                .set_paused(id, update.paused)
                .map(|watch| (200, watch))
        }
        (_, Some(id)) => watches.remove(id).map(|()| (204, Value::Null)),
    };
    answer.unwrap_or_else(|error| match error {
        WatchError::Missing => refusal(404, "Watched folder is unavailable."),
        WatchError::Busy => refusal(
            409,
            "Wait for active folder jobs to finish before removing this folder.",
        ),
    })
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

/// Whether this build has watched folders. A private beta has no page to manage them.
pub fn has_folder_watches() -> bool {
    owns("GET", FOLDER_WATCHES)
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
        _ if decoded(path).starts_with(PIPELINES) => refusal(
            409,
            "Remove or reconfigure watched folders before deleting this pipeline.",
        ),
        _ if path.starts_with(FOLDER_WATCHES) => {
            folder_watches(&app.state::<FolderWatches>(), method, path, body)
        }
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
            ("GET", "/api/media-folder-watches"),
            ("PATCH", "/api/media-folder-watches/x"),
            ("DELETE", "/api/media-folder-watches/x"),
        ] {
            assert_eq!(owns(method, path), !is_private_beta(), "{method} {path}");
        }
        assert_eq!(has_clipboard(), !is_private_beta());
        assert_eq!(has_folder_watches(), !is_private_beta());
        for (method, path) in [
            ("POST", "/api/release"),
            ("PUT", "/api/license/entitlement"),
            ("GET", "/api/system/network"),
            ("GET", "/api/system/metrics/x"),
            ("POST", "/api/pdf/merge"),
            ("GET", "/api/clipboard"),
            ("POST", "/api/media-folder-watches"),
            ("GET", "/api/media-folder-watches/x"),
            ("DELETE", "/api/media-folder-watches"),
            ("DELETE", "/api/media-folder-watches/x/y"),
            ("DELETE", "/api/media-pipelines/x"),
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
    fn watched_folders_are_listed_changed_and_removed_and_keep_their_pipeline() {
        use crate::folder_watches::{Job, Prepare, Progress, SubmitError};
        struct Idle;
        impl Prepare for Idle {
            fn submit(
                &self,
                _: &crate::folder_watches::Marker,
                _: &crate::media_pipelines::Pipeline,
                _: u32,
            ) -> Result<Job, SubmitError> {
                Err(SubmitError::Unavailable)
            }
            fn progress(&self, _: &Job) -> Progress {
                Progress::Working
            }
            fn copy(&self, _: &str, _: u64, _: &mut std::fs::File) -> std::io::Result<()> {
                Ok(())
            }
            fn finished(&self, _: &Job) {}
        }
        let folder =
            std::env::temp_dir().join(format!("officekit-routes-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(folder.join("incoming")).unwrap();
        let pipelines = folder.join("media-pipelines.json");
        let pipeline = "4f2a7c1e-8d3b-4e5f-9a6b-7c8d9e0f1a2b";
        let saved = json!([{ "id": pipeline, "name": "Web", "media": "image", "state": "paused",
            "operations": [{ "operationId": "image-optimize", "options": {} }] }]);
        std::fs::write(&pipelines, saved.to_string()).unwrap();
        let watches = FolderWatches::new(std::sync::Arc::new(Idle), Some(pipelines));
        let watch = watches
            .add(&folder.join("incoming"), pipeline.parse().unwrap())
            .unwrap();
        let path = format!("{FOLDER_WATCHES}/{}", watch["id"].as_str().unwrap());
        let call = |method: &str, path: &str, body: Option<Value>| {
            folder_watches(&watches, method, path, body.as_ref())
        };

        assert_eq!(call("GET", FOLDER_WATCHES, None), (200, json!([watch])));
        for body in [
            None,
            Some(json!({})),
            Some(json!({"paused": 1})),
            Some(json!({"paused": true, "x": 1})),
        ] {
            assert_eq!(call("PATCH", &path, body).0, 422);
        }
        let (status, paused) = call("PATCH", &path, Some(json!({"paused": true})));
        assert_eq!((status, &paused["state"]), (200, &json!("paused")));
        for id in ["x".to_string(), uuid::Uuid::new_v4().to_string()] {
            let missing = format!("{FOLDER_WATCHES}/{id}");
            assert_eq!(call("DELETE", &missing, None).0, 404);
            assert_eq!(
                call("PATCH", &missing, Some(json!({"paused": true}))).0,
                404
            );
        }

        let deletes = |method: &str, id: &str| {
            deletes_watched_pipeline(&watches, method, &format!("{PIPELINES}{id}"))
        };
        assert!(deletes("DELETE", pipeline));
        let encoded = pipeline.replacen('4', "%34", 1);
        assert!(deletes("DELETE", &encoded));
        assert!(deletes_watched_pipeline(
            &watches,
            "DELETE",
            &format!("/api/media%2Dpipelines%2F{encoded}")
        ));
        assert!(!deletes("PUT", pipeline));
        assert!(!deletes("DELETE", "x"));
        assert_eq!(call("DELETE", &path, None), (204, Value::Null));
        assert!(!deletes("DELETE", pipeline), "nothing uses it any more");
        let _ = std::fs::remove_dir_all(folder);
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
