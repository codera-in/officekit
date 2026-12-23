//! Asks Python to prepare one local file: a grant for that file, a media job, and the prepared copy.

use std::fs::File;
use std::io;
use std::net::SocketAddr;
use std::sync::LazyLock;
use std::time::Duration;

use serde_json::{json, Value};

use crate::folder_watches::{is_unchanged, Job, Marker, Prepare, Progress, SubmitError};
use crate::media_pipelines::Pipeline;

const MAX_JSON_BYTES: u64 = 1024 * 1024;
/// `MAX_MEDIA_OUTPUT_BYTES` in Python.
const MAX_OUTPUT_BYTES: u64 = 32 * 1024 * 1024 * 1024;
const REQUEST_TIMEOUT: Duration = crate::backend::with_start(20);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(2);
/// A copy may be gigabytes on a slow disk. One slower than this has stopped, and would hold up every other watch.
const SLOWEST_COPY_BYTES_PER_SECOND: u64 = 1024 * 1024;

fn copy_timeout(bytes: u64) -> Duration {
    Duration::from_secs(60 + bytes / SLOWEST_COPY_BYTES_PER_SECOND)
}

/// Small requests have one deadline for everything. A copy gets its own by size.
fn agent(timeout: Option<Duration>) -> ureq::Agent {
    ureq::Agent::new_with_config(
        ureq::config::Config::builder()
            .max_redirects(0)
            .http_status_as_error(false)
            .timeout_connect(Some(CONNECT_TIMEOUT))
            .timeout_recv_response(Some(REQUEST_TIMEOUT))
            .timeout_global(timeout)
            .build(),
    )
}

static REQUESTS: LazyLock<ureq::Agent> = LazyLock::new(|| agent(Some(REQUEST_TIMEOUT)));
static COPIES: LazyLock<ureq::Agent> = LazyLock::new(|| agent(None));

pub struct MediaWorker {
    pub address: SocketAddr,
    pub api_token: String,
    pub native_token: String,
}

type Answer = Result<(u16, Value), ureq::Error>;

fn read(response: Result<ureq::http::Response<ureq::Body>, ureq::Error>) -> Answer {
    let response = response?;
    let status = response.status().as_u16();
    let value = response
        .into_body()
        .with_config()
        .limit(MAX_JSON_BYTES)
        .read_json()
        .unwrap_or(Value::Null);
    Ok((status, value))
}

/// Why a request was not accepted. A locked licence and a restart both pass, so the file waits for them.
fn refusal(status: u16, value: &Value) -> SubmitError {
    let is_full = value["detail"].as_str().is_some_and(|detail| {
        detail.starts_with("The media queue is full")
            || detail.starts_with("The file queue is full")
    });
    match status {
        503 if is_full => SubmitError::QueueFull,
        // Made by the gateway: Python is busy or could not start.
        503 if value["error"]["code"].is_string() => SubmitError::Unavailable,
        401 | 403 | 502 => SubmitError::Unavailable,
        _ => SubmitError::Refused,
    }
}

impl MediaWorker {
    fn url(&self, path: &str) -> String {
        format!("http://{}/api/{path}", self.address)
    }

    fn bearer(&self) -> String {
        format!("Bearer {}", self.api_token)
    }

    fn get(&self, path: &str) -> Answer {
        read(
            REQUESTS
                .get(self.url(path))
                .header("Authorization", self.bearer())
                .call(),
        )
    }

    fn post(&self, path: &str, body: Value) -> Answer {
        read(
            REQUESTS
                .post(self.url(path))
                .header("Authorization", self.bearer())
                .header("X-OfficeKit-Native-Grant", &self.native_token)
                .send_json(body),
        )
    }

    fn release(&self, selection: &str) {
        let _ = REQUESTS
            .delete(self.url(&format!("file-selections/{selection}")))
            .header("Authorization", self.bearer())
            .call();
    }

    fn start(
        &self,
        selection: &str,
        source: &Marker,
        pipeline: &Pipeline,
        sequence: u32,
    ) -> Result<String, SubmitError> {
        let expect = |answer: Answer, accepted: u16| match answer {
            Ok((status, value)) if status == accepted => Ok(value),
            Ok((status, value)) => Err(refusal(status, &value)),
            Err(_) => Err(SubmitError::Unavailable),
        };
        let manifest = expect(self.get(&format!("file-selections/{selection}")), 200)?;
        let file = match manifest["files"].as_array().map(Vec::as_slice) {
            Some([file]) => file["id"].as_str().ok_or(SubmitError::Refused)?,
            _ => return Err(SubmitError::Changed),
        };
        // The grant was asked for by path. Python holds on to the file it found there, so if this is still the one
        // that settled, that is the one Python reads.
        if !is_unchanged(source) {
            return Err(SubmitError::Changed);
        }
        let request = json!({
            "items": [{
                "source": { "kind": "selection", "selectionId": selection, "fileId": file },
                "operations": pipeline.operations,
                "outputNameTemplate": pipeline.output_name_template,
            }],
            "outputSequenceStart": sequence,
        });
        let accepted = expect(self.post("media-jobs", request), 202)?;
        accepted["id"]
            .as_str()
            .map(str::to_string)
            .ok_or(SubmitError::Refused)
    }
}

impl Prepare for MediaWorker {
    fn submit(
        &self,
        source: &Marker,
        pipeline: &Pipeline,
        sequence: u32,
    ) -> Result<Job, SubmitError> {
        let grant = json!({ "paths": [source.0], "access": "read" });
        let (status, value) = self
            .post("file-selections", grant)
            .map_err(|_| SubmitError::Unavailable)?;
        let selection = match value["id"].as_str() {
            Some(id) if status == 201 => id.to_string(),
            _ => return Err(refusal(status, &value)),
        };
        match self.start(&selection, source, pipeline, sequence) {
            Ok(id) => Ok(Job { id, selection }),
            Err(error) => {
                self.release(&selection);
                Err(error)
            }
        }
    }

    fn progress(&self, job: &Job) -> Progress {
        let value = match self.get(&format!("media-jobs/{}", job.id)) {
            Ok((200, value)) => value,
            Ok((404, _)) => return Progress::Lost,
            _ => return Progress::Working,
        };
        if matches!(value["state"].as_str(), Some("queued" | "running")) {
            return Progress::Working;
        }
        let item = &value["items"][0];
        match (
            item["state"].as_str(),
            item["artifactId"].as_str(),
            item["outputName"].as_str(),
            item["outputBytes"].as_u64(),
        ) {
            (Some("ready"), Some(artifact), Some(name), Some(bytes)) => Progress::Ready {
                artifact: artifact.into(),
                name: name.into(),
                bytes,
            },
            _ => Progress::Failed,
        }
    }

    fn copy(&self, artifact: &str, bytes: u64, out: &mut File) -> io::Result<()> {
        let response = COPIES
            .get(self.url(&format!("media-artifacts/{artifact}")))
            .header("Authorization", self.bearer())
            .config()
            .timeout_recv_body(Some(copy_timeout(bytes)))
            .build()
            .call()
            .map_err(io::Error::other)?;
        if response.status() != 200 || bytes > MAX_OUTPUT_BYTES {
            return Err(io::Error::other("the prepared copy is unavailable"));
        }
        let mut body = response
            .into_body()
            .into_with_config()
            .limit(bytes + 1)
            .reader();
        if io::copy(&mut body, out)? != bytes {
            return Err(io::Error::other("the prepared copy is incomplete"));
        }
        Ok(())
    }

    fn finished(&self, job: &Job) {
        self.release(&job.selection);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::capture_bar::media::fake_sidecar::{json_body, stub};
    use std::sync::Arc;

    fn pipeline() -> Pipeline {
        serde_json::from_value(json!({
            "id": "4f2a7c1e-8d3b-4e5f-9a6b-7c8d9e0f1a2b", "name": "Web", "media": "image",
            "operations": [{ "operationId": "image-optimize", "options": {} }],
            "outputNameTemplate": "%f-%i.{ext}", "state": "paused",
        }))
        .unwrap()
    }

    /// A worker whose job request is answered with `job`, and the requests it made.
    fn worker(
        job: (u16, Value),
        progress: (u16, Value),
    ) -> (
        MediaWorker,
        Arc<std::sync::Mutex<Vec<crate::capture_bar::media::fake_sidecar::Seen>>>,
    ) {
        let (sidecar, seen) = stub(Arc::new(move |method, path| match (method, path) {
            ("POST", "/api/file-selections") => (201, br#"{"id":"sel-1"}"#.to_vec()),
            ("GET", "/api/file-selections/sel-1") => json_body(json!({"files": [{"id": "f-1"}]})),
            ("DELETE", "/api/file-selections/sel-1") => (204, Vec::new()),
            ("POST", "/api/media-jobs") => (job.0, job.1.to_string().into_bytes()),
            ("GET", "/api/media-jobs/job-1") => (progress.0, progress.1.to_string().into_bytes()),
            ("GET", "/api/media-artifacts/art-1") => (200, b"PREPARED".to_vec()),
            _ => (404, b"{}".to_vec()),
        }));
        let worker = MediaWorker {
            address: sidecar.address,
            api_token: sidecar.api_token,
            native_token: sidecar.native_token,
        };
        (worker, seen)
    }

    fn job() -> Job {
        Job {
            id: "job-1".into(),
            selection: "sel-1".into(),
        }
    }

    /// A file on disk and what identifies it.
    fn source() -> Marker {
        let path =
            std::env::temp_dir().join(format!("officekit-source-{}.png", uuid::Uuid::new_v4()));
        std::fs::write(&path, "source").unwrap();
        crate::folder_watches::marker(&path)
    }

    #[test]
    fn a_grant_for_anything_but_the_settled_file_is_given_back() {
        let changed = source();
        let (worker, seen) = worker((202, json!({"id": "job-1"})), (200, Value::Null));
        std::fs::remove_file(&changed.0).unwrap();
        std::fs::write(&changed.0, "another file").unwrap();
        assert_eq!(
            worker.submit(&changed, &pipeline(), 1),
            Err(SubmitError::Changed)
        );
        let methods: Vec<String> = seen
            .lock()
            .unwrap()
            .iter()
            .map(|s| s.method.clone())
            .collect();
        assert_eq!(methods, ["POST", "GET", "DELETE"], "no job was made");
        let _ = std::fs::remove_file(changed.0);
    }

    #[test]
    fn a_folder_that_took_the_files_place_is_not_prepared() {
        for files in [json!([]), json!([{"id": "f-1"}, {"id": "f-2"}])] {
            let (sidecar, seen) = stub(Arc::new(move |method, path| match (method, path) {
                ("POST", "/api/file-selections") => (201, br#"{"id":"sel-1"}"#.to_vec()),
                ("GET", _) => json_body(json!({ "files": files })),
                _ => (204, Vec::new()),
            }));
            let worker = MediaWorker {
                address: sidecar.address,
                api_token: sidecar.api_token,
                native_token: sidecar.native_token,
            };
            let source = source();
            assert_eq!(
                worker.submit(&source, &pipeline(), 1),
                Err(SubmitError::Changed)
            );
            assert_eq!(seen.lock().unwrap().last().unwrap().method, "DELETE");
            let _ = std::fs::remove_file(source.0);
        }
    }

    #[test]
    fn a_copy_has_a_deadline_by_size() {
        assert_eq!(copy_timeout(0), Duration::from_secs(60));
        assert_eq!(copy_timeout(600 * 1024 * 1024), Duration::from_secs(660));
    }

    #[test]
    fn a_file_is_granted_alone_and_submitted_with_the_pipeline() {
        let (worker, seen) = worker((202, json!({"id": "job-1"})), (200, Value::Null));
        let source = source();
        let submitted = worker.submit(&source, &pipeline(), 7);
        let _ = std::fs::remove_file(&source.0);
        assert_eq!(submitted, Ok(job()));
        let seen = seen.lock().unwrap();
        assert_eq!(seen[0].body, json!({"paths": [source.0], "access": "read"}));
        assert_eq!(seen[0].grant.as_deref(), Some("grant-token"));
        assert_eq!(seen[0].bearer.as_deref(), Some("Bearer api-token"));
        assert_eq!(
            seen[2].body,
            json!({
                "items": [{
                    "source": {"kind": "selection", "selectionId": "sel-1", "fileId": "f-1"},
                    "operations": [{"operationId": "image-optimize", "options": {}}],
                    "outputNameTemplate": "%f-%i.{ext}",
                }],
                "outputSequenceStart": 7,
            })
        );
    }

    #[test]
    fn a_refused_job_says_why_and_gives_the_grant_back() {
        let detail = |text: &str| json!({ "detail": text });
        for (status, body, reason) in [
            (
                503,
                detail("The media queue is full. Try again when a job finishes."),
                SubmitError::QueueFull,
            ),
            (
                503,
                detail("The file queue is full. Wait for an operation to finish and try again."),
                SubmitError::QueueFull,
            ),
            (
                503,
                detail("This media operation is not available in this workbench yet."),
                SubmitError::Refused,
            ),
            (
                503,
                json!({"error": {"code": "backend_unavailable", "message": "x"}}),
                SubmitError::Unavailable,
            ),
            (403, detail("license_required"), SubmitError::Unavailable),
            (422, detail("invalid"), SubmitError::Refused),
            (202, json!({}), SubmitError::Refused),
        ] {
            let (worker, seen) = worker((status, body), (200, Value::Null));
            let source = source();
            let submitted = worker.submit(&source, &pipeline(), 1);
            let _ = std::fs::remove_file(source.0);
            assert_eq!(submitted, Err(reason));
            assert_eq!(seen.lock().unwrap().last().unwrap().method, "DELETE");
        }
    }

    #[test]
    fn progress_is_read_and_a_forgotten_job_is_lost() {
        let item = json!({"state": "ready", "artifactId": "art-1", "outputName": "a.webp", "outputBytes": 8});
        for (status, body, expected) in [
            (
                200,
                json!({"state": "queued", "items": []}),
                Progress::Working,
            ),
            (
                200,
                json!({"state": "running", "items": []}),
                Progress::Working,
            ),
            (404, json!({}), Progress::Lost),
            (500, json!({}), Progress::Working),
            (
                200,
                json!({"state": "completed", "items": [{"state": "failed"}]}),
                Progress::Failed,
            ),
            (
                200,
                json!({"state": "completed", "items": [item]}),
                Progress::Ready {
                    artifact: "art-1".into(),
                    name: "a.webp".into(),
                    bytes: 8,
                },
            ),
        ] {
            let (worker, _) = worker((202, Value::Null), (status, body));
            assert_eq!(worker.progress(&job()), expected);
        }
    }

    #[test]
    fn a_copy_must_have_the_promised_size() {
        let (worker, _) = worker((202, Value::Null), (200, Value::Null));
        let path = std::env::temp_dir().join(format!("officekit-copy-{}", uuid::Uuid::new_v4()));
        let mut file = File::create(&path).unwrap();
        worker.copy("art-1", 8, &mut file).unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), b"PREPARED");
        assert!(worker.copy("art-1", 7, &mut file).is_err());
        assert!(worker.copy("art-1", 9, &mut file).is_err());
        assert!(worker.copy("missing", 8, &mut file).is_err());
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn without_python_a_file_waits() {
        let closed = std::net::TcpListener::bind("127.0.0.1:0")
            .unwrap()
            .local_addr()
            .unwrap();
        let worker = MediaWorker {
            address: closed,
            api_token: "a".into(),
            native_token: "n".into(),
        };
        assert_eq!(
            worker.submit(&source(), &pipeline(), 1),
            Err(SubmitError::Unavailable)
        );
        assert_eq!(worker.progress(&job()), Progress::Working);
    }
}
