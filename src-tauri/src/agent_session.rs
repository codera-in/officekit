//! How agents reach the running app: `~/.officekit/agent-session.json` with the local API's port and
//! a token of its own, readable by this user only. `officekit/mcp/session.py` reads it and ignores a
//! file whose process is gone. The token opens only the routes in `agent-routes.json`.

use std::collections::HashSet;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::LazyLock;

use serde_json::{json, Value};

/// Method and path of every agent action, written by `python3 -m officekit.tool_catalog --write`.
static ROUTES: LazyLock<HashSet<(String, String)>> = LazyLock::new(|| {
    serde_json::from_str(include_str!("agent-routes.json"))
        .expect("the bundled agent routes are valid")
});

pub fn is_agent_route(method: &str, path: &str) -> bool {
    ROUTES.contains(&(method.to_string(), path.to_string()))
}

fn session_path() -> Option<PathBuf> {
    let set = |key: &str| {
        std::env::var_os(key)
            .filter(|value| !value.is_empty())
            .map(PathBuf::from)
    };
    let home = set(if cfg!(windows) { "USERPROFILE" } else { "HOME" });
    session_path_in(set("OFFICEKIT_AGENT_SESSION"), home)
}

/// `~` is the home folder, as it is for the reader (`session_path` in Python).
fn session_path_in(configured: Option<PathBuf>, home: Option<PathBuf>) -> Option<PathBuf> {
    match configured {
        Some(path) => match path.strip_prefix("~") {
            Ok(rest) => Some(home?.join(rest)),
            Err(_) => Some(path),
        },
        None => Some(home?.join(".officekit").join("agent-session.json")),
    }
}

/// Tells agents where to call. When it cannot be written they report that the app is not reachable;
/// the app itself is unaffected.
pub fn publish(port: u16, token: &str) {
    let written = session_path()
        .ok_or_else(|| std::io::Error::other("no home folder"))
        .and_then(|path| write(&path, port, token));
    if let Err(error) = written {
        eprintln!(
            "OfficeKit could not publish its agent session: {}",
            error.kind()
        );
    }
}

/// At exit. Leaves the file alone when another OfficeKit has written its own since.
pub fn withdraw(token: &str) {
    if let Some(path) = session_path() {
        remove(&path, token);
    }
}

fn write(path: &Path, port: u16, token: &str) -> std::io::Result<()> {
    let folder = path
        .parent()
        .ok_or_else(|| std::io::Error::other("no folder"))?;
    let mut builder = std::fs::DirBuilder::new();
    builder.recursive(true);
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt};
        builder.mode(0o700);
        options.mode(0o600);
    }
    builder.create(folder)?;
    let temporary = folder.join(format!(".agent-session.{}.tmp", uuid::Uuid::new_v4()));
    let session = json!({"version": 1, "port": port, "token": token, "pid": std::process::id()});
    let result = options.open(&temporary).and_then(|mut file| {
        file.write_all(session.to_string().as_bytes())?;
        file.sync_all()?;
        std::fs::rename(&temporary, path)
    });
    if result.is_err() {
        let _ = std::fs::remove_file(&temporary);
    }
    result
}

fn remove(path: &Path, token: &str) {
    let is_ours = |path: &Path| {
        std::fs::read(path)
            .ok()
            .and_then(|bytes| serde_json::from_slice::<Value>(&bytes).ok())
            .is_some_and(|session| session["token"] == token)
    };
    if !is_ours(path) {
        return;
    }
    // Another OfficeKit may write its own right now, so the file is looked at again once it is out of the way.
    let aside = path.with_file_name(format!(".agent-session.{}.tmp", uuid::Uuid::new_v4()));
    if std::fs::rename(path, &aside).is_ok() {
        if !is_ours(&aside) {
            // Does nothing when there is a newer one by now.
            let _ = std::fs::hard_link(&aside, path);
        }
        let _ = std::fs::remove_file(&aside);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_session_is_private_complete_and_removed_only_by_its_owner() {
        let folder =
            std::env::temp_dir().join(format!("officekit-session-{}", uuid::Uuid::new_v4()));
        let path = folder.join("new").join("agent-session.json");
        write(&path, 8000, "first").unwrap();
        write(&path, 8001, "second").unwrap();
        let session: Value = serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
        assert_eq!(
            session,
            json!({"version": 1, "port": 8001, "token": "second", "pid": std::process::id()})
        );
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = |path: &Path| path.metadata().unwrap().permissions().mode() & 0o777;
            assert_eq!(mode(&path), 0o600);
            assert_eq!(mode(path.parent().unwrap()), 0o700);
        }
        assert_eq!(
            std::fs::read_dir(path.parent().unwrap()).unwrap().count(),
            1
        );
        remove(&path, "first");
        assert!(path.exists());
        remove(&path, "second");
        assert!(!path.exists());
        remove(&path, "second");
        // A folder in the file's place: nothing is left behind.
        std::fs::create_dir(&path).unwrap();
        assert!(write(&path, 8000, "third").is_err());
        assert_eq!(
            std::fs::read_dir(path.parent().unwrap()).unwrap().count(),
            1
        );
        std::fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn the_session_path_can_start_at_the_home_folder() {
        let path = |configured: Option<&str>, home: Option<&str>| {
            session_path_in(configured.map(Into::into), home.map(Into::into))
        };
        let home = Some("/Users/me");
        assert_eq!(
            path(None, home),
            Some("/Users/me/.officekit/agent-session.json".into())
        );
        assert_eq!(
            path(Some("~/x/s.json"), home),
            Some("/Users/me/x/s.json".into())
        );
        assert_eq!(path(Some("/tmp/s.json"), None), Some("/tmp/s.json".into()));
        assert_eq!(path(Some("~/s.json"), None), None);
        assert_eq!(path(None, None), None);
    }

    #[test]
    fn only_registry_actions_are_agent_routes() {
        assert!(is_agent_route("POST", "/api/math/eval"));
        assert!(is_agent_route("GET", "/api/system/metrics"));
        for (method, path) in [
            ("GET", "/api/math/eval"),
            ("POST", "/api/math/eval/"),
            ("GET", "/api/clipboard/history"),
            ("POST", "/api/system/processes/terminate"),
            ("POST", "/api/runtime-shutdowns"),
            ("PUT", "/api/license/entitlement"),
        ] {
            assert!(!is_agent_route(method, path), "{method} {path}");
        }
    }
}
