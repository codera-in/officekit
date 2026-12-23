//! Maps capture-bar actions to typed Media Toolkit operations and runs them through the
//! existing local job queue (`file-selections` → `media-jobs` → `media-artifacts`).

use serde_json::{json, Value};
use std::net::SocketAddr;
use std::path::Path;
use std::time::{Duration, Instant};
use uuid::Uuid;

use super::originals::CaptureError;
use super::settings::{AutoAction, ConvertFormat, PrivacySettings};
use crate::media_pipelines::{self, Pipeline};

/// The media job API's operation limit (`MAX_MEDIA_OPERATIONS` in the sidecar).
pub const MAX_MEDIA_OPERATIONS: usize = 8;

const POLL_INTERVAL: Duration = Duration::from_millis(if cfg!(test) { 5 } else { 350 });
const JOB_TIMEOUT: Duration = Duration::from_millis(if cfg!(test) { 300 } else { 60_000 });
const MAX_JSON_BYTES: u64 = 1024 * 1024;
const MAX_ARTIFACT_BYTES: u64 = if cfg!(test) { 1024 } else { 64 * 1024 * 1024 };

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Preset {
    Lossless,
    Balanced,
    Smallest,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum MediaAction {
    Optimize(Preset),
    Convert(&'static str),
    Downscale(u32),
    Fit(u64),
    Strip,
    Pipeline(Uuid),
}

const CONVERT_FORMATS: [&str; 6] = ["png", "jpeg", "webp", "avif", "heic", "pdf"];
const DOWNSCALE: [u32; 3] = [75, 50, 25];
const FIT_BYTES: [u64; 5] = [500_000, 1_000_000, 2_000_000, 5_000_000, 10_000_000];

/// Parses one action string from the panel. Anything outside the allowlist is `None`.
pub fn parse_action(action: &str) -> Option<MediaAction> {
    match action {
        "aggressive" => return Some(MediaAction::Optimize(Preset::Smallest)),
        "strip" => return Some(MediaAction::Strip),
        _ => {}
    }
    let (kind, value) = action.split_once(':')?;
    match kind {
        "compression" => match value {
            "lossless" => Some(MediaAction::Optimize(Preset::Lossless)),
            "balanced" => Some(MediaAction::Optimize(Preset::Balanced)),
            "smallest" => Some(MediaAction::Optimize(Preset::Smallest)),
            _ => None,
        },
        "convert" => CONVERT_FORMATS
            .iter()
            .find(|format| **format == value)
            .map(|format| MediaAction::Convert(format)),
        "downscale" => value
            .parse::<u32>()
            .ok()
            .filter(|pct| DOWNSCALE.contains(pct))
            .map(MediaAction::Downscale),
        "fit" => value
            .parse::<u64>()
            .ok()
            .filter(|bytes| FIT_BYTES.contains(bytes))
            .map(MediaAction::Fit),
        "pipeline" => Uuid::parse_str(value).ok().map(MediaAction::Pipeline),
        _ => None,
    }
}

/// The action that auto-compress runs on a new capture; `None` when it is off.
pub fn auto_action(action: &AutoAction) -> Option<MediaAction> {
    match action {
        AutoAction::Compress => Some(MediaAction::Optimize(Preset::Balanced)),
        AutoAction::Convert { format } => Some(MediaAction::Convert(match format {
            ConvertFormat::Png => "png",
            ConvertFormat::Jpeg => "jpeg",
            ConvertFormat::Webp => "webp",
            ConvertFormat::Avif => "avif",
            ConvertFormat::Heic => "heic",
        })),
        AutoAction::Pipeline { pipeline_id } => Some(MediaAction::Pipeline(*pipeline_id)),
        AutoAction::Off => None,
    }
}

fn op(id: &str, options: Value) -> Value {
    json!({ "operationId": id, "options": options })
}

/// The card's Privacy row: `privacy:mask` is `Some(true)`, `privacy:off` is `Some(false)`.
/// Privacy is a per-card flag, not a `MediaAction`.
pub fn parse_privacy(action: &str) -> Option<bool> {
    match action {
        "privacy:mask" => Some(true),
        "privacy:off" => Some(false),
        _ => None,
    }
}

/// The `image-pii-mask` operation for the saved Privacy settings.
pub fn mask_operation(privacy: &PrivacySettings) -> Value {
    op(
        "image-pii-mask",
        json!({
            "style": privacy.mask_style,
            "faces": privacy.mask_faces,
            "barcodes": privacy.mask_barcodes,
        }),
    )
}

/// Puts the mask (when on) in front of a recipe's operations, so every job on a masked card
/// masks first (MP-3). `None` when the job would exceed the operation limit.
pub fn with_mask(mask: Option<Value>, ops: Vec<Value>) -> Option<Vec<Value>> {
    let ops: Vec<Value> = mask.into_iter().chain(ops).collect();
    (ops.len() <= MAX_MEDIA_OPERATIONS).then_some(ops)
}

/// What `image-pii-mask` reports on its artifact: counts and a flag, never values.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct MaskCounts {
    pub text: u64,
    pub faces: u64,
    pub codes: u64,
    /// Apple Vision was unavailable, so faces and codes were not checked.
    pub degraded: bool,
}

impl MaskCounts {
    /// Reads the counts from a job item's `attributes`; anything missing or of the wrong type is
    /// `None`, so the card never claims a count it was not given.
    pub fn from_attributes(attributes: &Value) -> Option<Self> {
        Some(Self {
            text: attributes["maskedText"].as_u64()?,
            faces: attributes["maskedFaces"].as_u64()?,
            codes: attributes["maskedCodes"].as_u64()?,
            degraded: attributes["degraded"].as_bool()?,
        })
    }

    pub fn found(&self) -> bool {
        self.text + self.faces + self.codes > 0
    }
}

/// Formats Compression › Lossless can keep pixel-exact. JPEG, AVIF and HEIC have no lossless
/// re-encode here, so the menu hides Lossless for them (owner, 2026-11-28: "WebP lossless,
/// hide for JPEG").
pub fn lossless_supported(format: &str) -> bool {
    matches!(format, "png" | "webp")
}

/// Operations for an action on a source in `format` (normalised extension). Lossless is
/// pixel-exact: PNG re-packs, WebP re-encodes losslessly, anything else is refused.
pub fn operations_for(
    action: &MediaAction,
    dims: Option<(u32, u32)>,
    format: &str,
) -> Option<Vec<Value>> {
    match (action, format) {
        (MediaAction::Optimize(Preset::Lossless), "webp") => Some(vec![op(
            "image-convert",
            json!({ "targetFormat": "webp", "lossless": true }),
        )]),
        (MediaAction::Optimize(Preset::Lossless), other) if !lossless_supported(other) => None,
        _ => operations(action, dims),
    }
}

/// Typed operations for an action. `dims` is the source size, needed only for Downscale;
/// pipelines are resolved by the caller from the saved pipeline.
pub fn operations(action: &MediaAction, dims: Option<(u32, u32)>) -> Option<Vec<Value>> {
    let ops = match action {
        MediaAction::Optimize(Preset::Lossless) => vec![op("image-optimize", json!({}))],
        MediaAction::Optimize(Preset::Balanced) => {
            vec![op(
                "image-optimize",
                json!({ "quality": 82, "lossyPng": true }),
            )]
        }
        MediaAction::Optimize(Preset::Smallest) => {
            vec![op(
                "image-optimize",
                json!({ "quality": 60, "lossyPng": true }),
            )]
        }
        // HEIC output is not an image-convert target; HEIC conversion stays on the native
        // side, so the caller handles it with `sips` instead of a job.
        MediaAction::Convert("heic") => return None,
        MediaAction::Convert(format) => {
            vec![op("image-convert", json!({ "targetFormat": format }))]
        }
        MediaAction::Downscale(pct) => {
            let (width, height) = dims?;
            let scale = |side: u32| ((u64::from(side) * u64::from(*pct)) / 100).max(1) as u32;
            vec![op(
                "image-resize",
                json!({ "maxWidth": scale(width).min(10_000), "maxHeight": scale(height).min(10_000) }),
            )]
        }
        MediaAction::Fit(bytes) => vec![op(
            "image-fit-size",
            json!({ "targetBytes": bytes, "targetFormat": "webp" }),
        )],
        MediaAction::Strip => vec![op("image-strip-metadata", json!({}))],
        MediaAction::Pipeline(_) => return None,
    };
    Some(ops)
}

/// Local sidecar connection used by the capture bar.
#[derive(Clone)]
pub struct Sidecar {
    pub address: SocketAddr,
    pub api_token: String,
    pub native_token: String,
    /// The saved pipelines file, read directly.
    pub pipelines: Option<std::path::PathBuf>,
}

pub struct JobOutput {
    pub bytes: Vec<u8>,
    pub output_name: String,
    /// The job item's artifact attributes (`{}` when it has none).
    pub attributes: Value,
}

/// Every sidecar request has a deadline, so a hung sidecar can never stall a job for good
/// or keep the file grant from being released.
const REQUEST_TIMEOUT: Duration = if cfg!(test) {
    Duration::from_millis(500)
} else {
    crate::backend::with_start(20)
};

/// Copy text: the server tries Vision (up to 30 s), then RapidOCR, then Tesseract (up to 30 s),
/// so the request outlasts the whole chain on a large image rather than giving up mid-read.
const TEXT_REQUEST_TIMEOUT: Duration = if cfg!(test) {
    Duration::from_millis(500)
} else {
    crate::backend::with_start(120)
};
/// The image-texts route's own input limit: 64 MiB, the same as an artifact.
pub const MAX_TEXT_IMAGE_BYTES: u64 = MAX_ARTIFACT_BYTES;
/// The text and line boxes of a large page stay well under this.
const MAX_TEXT_JSON_BYTES: u64 = 8 * 1024 * 1024;
/// The `code` the image-texts route answers 503 with when no text reader is available.
const TEXT_READING_UNAVAILABLE: &str = "TEXT_READING_UNAVAILABLE";

/// Formats the image-texts route accepts, with the Content-Type each is uploaded as.
const TEXT_UPLOAD_TYPES: &[(&str, &str)] = &[
    ("png", "image/png"),
    ("jpg", "image/jpeg"),
    ("jpeg", "image/jpeg"),
    ("webp", "image/webp"),
    ("bmp", "image/bmp"),
    ("tif", "image/tiff"),
    ("tiff", "image/tiff"),
    ("gif", "image/gif"),
];

/// The text read from an image: all of it, and how many lines it has.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ImageText {
    pub text: String,
    pub lines: usize,
}

/// Why no text came back.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TextError {
    /// The sidecar has no text reader on this Mac (503 `TEXT_READING_UNAVAILABLE`).
    Unavailable,
    /// Anything else: an unreadable file, a bad image, a timeout, a malformed answer.
    Failed,
}

/// The Content-Type the image-texts route accepts for a file with this extension.
pub fn text_upload_type(path: &Path) -> Option<&'static str> {
    let extension = path.extension()?.to_str()?.to_ascii_lowercase();
    TEXT_UPLOAD_TYPES
        .iter()
        .find(|(known, _)| *known == extension)
        .map(|(_, mime)| *mime)
}

/// A multipart filename that needs no quoting: the stem keeps letters, digits, spaces, `.`,
/// `-` and `_` (at most 64), and the extension is the file's own, lower-cased.
pub fn upload_file_name(path: &Path) -> Option<String> {
    let extension = path.extension()?.to_str()?.to_ascii_lowercase();
    if !TEXT_UPLOAD_TYPES
        .iter()
        .any(|(known, _)| *known == extension)
    {
        return None;
    }
    let stem: String = path
        .file_stem()
        .and_then(|stem| stem.to_str())
        .unwrap_or_default()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, ' ' | '.' | '-' | '_'))
        .take(64)
        .collect();
    let stem = stem.trim();
    let stem = if stem.is_empty() { "capture" } else { stem };
    Some(format!("{stem}.{extension}"))
}

fn multipart_head(boundary: &str, filename: &str, content_type: &str) -> String {
    format!(
        "--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{filename}\"\r\nContent-Type: {content_type}\r\n\r\n"
    )
}

fn multipart_tail(boundary: &str) -> String {
    format!("\r\n--{boundary}--\r\n")
}

/// One `file` part of a multipart/form-data body, closed by the final boundary (the tests'
/// view of what `read_text` sends).
#[cfg(test)]
pub fn multipart_body(boundary: &str, filename: &str, content_type: &str, bytes: &[u8]) -> Vec<u8> {
    let mut body = multipart_head(boundary, filename, content_type).into_bytes();
    body.extend_from_slice(bytes);
    body.extend_from_slice(multipart_tail(boundary).as_bytes());
    body
}

/// Reads the image-texts answer: the text (NUL characters dropped, so it can go on the
/// clipboard) and its line count. Anything malformed is `Failed`.
fn image_text_from(value: &Value) -> Result<ImageText, TextError> {
    let text = value["text"].as_str().ok_or(TextError::Failed)?;
    let lines = value["lines"].as_array().ok_or(TextError::Failed)?.len();
    let text = if text.contains('\0') {
        text.replace('\0', "")
    } else {
        text.to_string()
    };
    Ok(ImageText { text, lines })
}

fn agent() -> &'static ureq::Agent {
    static AGENT: std::sync::OnceLock<ureq::Agent> = std::sync::OnceLock::new();
    AGENT.get_or_init(|| {
        ureq::Agent::new_with_config(
            ureq::config::Config::builder()
                .max_redirects(0)
                .timeout_global(Some(REQUEST_TIMEOUT))
                .build(),
        )
    })
}

impl Sidecar {
    fn url(&self, path: &str) -> String {
        format!("http://{}{path}", self.address)
    }

    fn get_json(&self, path: &str) -> Result<Value, CaptureError> {
        agent()
            .get(self.url(path))
            .header("Authorization", &format!("Bearer {}", self.api_token))
            .call()
            .map_err(|_| CaptureError::CompressFailed)?
            .into_body()
            .with_config()
            .limit(MAX_JSON_BYTES)
            .read_json::<Value>()
            .map_err(|_| CaptureError::CompressFailed)
    }

    fn post_json(&self, path: &str, body: Value) -> Result<Value, CaptureError> {
        agent()
            .post(self.url(path))
            .header("Authorization", &format!("Bearer {}", self.api_token))
            .send_json(body)
            .map_err(|_| CaptureError::CompressFailed)?
            .into_body()
            .with_config()
            .limit(MAX_JSON_BYTES)
            .read_json::<Value>()
            .map_err(|_| CaptureError::CompressFailed)
    }

    /// Reads the text in one image through `POST /api/image-texts`. The text and the image
    /// bytes are never logged.
    pub fn read_text(&self, path: &Path) -> Result<ImageText, TextError> {
        let content_type = text_upload_type(path).ok_or(TextError::Failed)?;
        let filename = upload_file_name(path).ok_or(TextError::Failed)?;
        // The file is read straight into the request body, so the image is held once.
        let boundary = format!("officekit-{}", Uuid::new_v4().simple());
        let mut body = multipart_head(&boundary, &filename, content_type).into_bytes();
        let head_len = body.len();
        use std::io::Read;
        std::fs::File::open(path)
            .map_err(|_| TextError::Failed)?
            .take(MAX_TEXT_IMAGE_BYTES + 1)
            .read_to_end(&mut body)
            .map_err(|_| TextError::Failed)?;
        let file_len = (body.len() - head_len) as u64;
        if file_len == 0 || file_len > MAX_TEXT_IMAGE_BYTES {
            return Err(TextError::Failed);
        }
        body.extend_from_slice(multipart_tail(&boundary).as_bytes());
        let response = agent()
            .post(self.url("/api/image-texts"))
            .config()
            .timeout_global(Some(TEXT_REQUEST_TIMEOUT))
            .http_status_as_error(false)
            .build()
            .header("Authorization", &format!("Bearer {}", self.api_token))
            .header(
                "Content-Type",
                &format!("multipart/form-data; boundary={boundary}"),
            )
            .send(&body[..])
            .map_err(|_| TextError::Failed)?;
        let status = response.status().as_u16();
        let value = response
            .into_body()
            .with_config()
            .limit(MAX_TEXT_JSON_BYTES)
            .read_json::<Value>()
            .map_err(|_| TextError::Failed)?;
        match status {
            200 => image_text_from(&value),
            503 if value["code"].as_str() == Some(TEXT_READING_UNAVAILABLE) => {
                Err(TextError::Unavailable)
            }
            _ => Err(TextError::Failed),
        }
    }

    /// The saved pipelines for images. A missing or unusable file means none.
    fn saved_image_pipelines(&self) -> Vec<Pipeline> {
        self.pipelines
            .as_deref()
            .and_then(|path| media_pipelines::read(path).ok())
            .unwrap_or_default()
            .into_iter()
            .filter(|pipeline| pipeline.media == "image")
            .collect()
    }

    /// The operations of a saved image pipeline.
    pub fn pipeline(&self, id: Uuid) -> Result<Vec<Value>, CaptureError> {
        self.saved_image_pipelines()
            .into_iter()
            .find(|pipeline| pipeline.id == id)
            .map(|pipeline| pipeline.operations.into_iter().map(Value::Object).collect())
            .ok_or(CaptureError::CompressFailed)
    }

    /// Saved image pipelines as `(id, name)` for the menu.
    pub fn image_pipelines(&self) -> Vec<(String, String)> {
        self.saved_image_pipelines()
            .into_iter()
            .map(|pipeline| (pipeline.id.to_string(), pipeline.name))
            .take(20)
            .collect()
    }

    /// Runs `operations` on one local file and returns the artifact bytes.
    pub fn run(&self, path: &Path, operations: Vec<Value>) -> Result<JobOutput, CaptureError> {
        // The shared intake registration: rejects folders and symlinks, canonicalizes,
        // and sends the native grant header.
        let selection = crate::workspace_native::register_files(
            vec![path.to_path_buf()],
            "read",
            self.address,
            &self.native_token,
            &self.api_token,
        )
        .map_err(|_| CaptureError::CompressFailed)?;
        let selection_id = selection["id"]
            .as_str()
            .ok_or(CaptureError::CompressFailed)?
            .to_string();
        let result = self.run_selection(&selection_id, operations);
        // The read grant is released whether the job worked or not (ARCH-6).
        let _ = agent()
            .delete(self.url(&format!("/api/file-selections/{selection_id}")))
            .header("Authorization", &format!("Bearer {}", self.api_token))
            .call();
        result
    }

    fn run_selection(
        &self,
        selection_id: &str,
        operations: Vec<Value>,
    ) -> Result<JobOutput, CaptureError> {
        let manifest = self.get_json(&format!("/api/file-selections/{selection_id}"))?;
        let file_id = manifest["files"][0]["id"]
            .as_str()
            .ok_or(CaptureError::CompressFailed)?
            .to_string();
        let job = self.post_json(
            "/api/media-jobs",
            json!({ "items": [{
                "source": { "kind": "selection", "selectionId": selection_id, "fileId": file_id },
                "operations": operations,
            }] }),
        )?;
        let job_id = job["id"].as_str().ok_or(CaptureError::CompressFailed)?;
        let started = Instant::now();
        let item = loop {
            if started.elapsed() > JOB_TIMEOUT {
                return Err(CaptureError::CompressFailed);
            }
            std::thread::sleep(POLL_INTERVAL);
            let status = self.get_json(&format!("/api/media-jobs/{job_id}"))?;
            match status["state"].as_str() {
                Some("ready") => break status["items"][0].clone(),
                Some("partial" | "failed" | "cancelled") => {
                    return Err(CaptureError::CompressFailed)
                }
                _ => {}
            }
        };
        let artifact_id = item["artifactId"]
            .as_str()
            .ok_or(CaptureError::CompressFailed)?;
        let mut bytes = Vec::new();
        use std::io::Read;
        agent()
            .get(self.url(&format!("/api/media-artifacts/{artifact_id}")))
            .header("Authorization", &format!("Bearer {}", self.api_token))
            .call()
            .map_err(|_| CaptureError::CompressFailed)?
            .into_body()
            .as_reader()
            .take(MAX_ARTIFACT_BYTES + 1)
            .read_to_end(&mut bytes)
            .map_err(|_| CaptureError::CompressFailed)?;
        if bytes.is_empty() || bytes.len() as u64 > MAX_ARTIFACT_BYTES {
            return Err(CaptureError::CompressFailed);
        }
        Ok(JobOutput {
            bytes,
            output_name: item["outputName"].as_str().unwrap_or_default().to_string(),
            attributes: match &item["attributes"] {
                Value::Object(map) => Value::Object(map.clone()),
                _ => json!({}),
            },
        })
    }
}

/// A loopback fake of the sidecar's job API, shared with the runtime tests (MP-3 records the
/// operations of every job a card runs).
#[cfg(test)]
pub(crate) mod fake_sidecar {
    use super::Sidecar;
    use serde_json::Value;
    use std::io::{BufRead, BufReader, Read, Write};
    use std::net::TcpListener;
    use std::sync::{Arc, Mutex};

    /// One request the stub saw: method, path, and the two auth headers.
    #[derive(Debug, Clone)]
    pub struct Seen {
        pub method: String,
        pub path: String,
        pub bearer: Option<String>,
        pub grant: Option<String>,
        pub content_type: Option<String>,
        pub body: Value,
        /// The body as sent, for the multipart upload.
        pub raw: Vec<u8>,
    }

    pub type Route = dyn Fn(&str, &str) -> (u16, Vec<u8>) + Send + Sync;

    pub fn json_body(value: Value) -> (u16, Vec<u8>) {
        (200, value.to_string().into_bytes())
    }

    /// A loopback HTTP stub answering each request from `route(method, path)`.
    pub fn stub(route: Arc<Route>) -> (Sidecar, Arc<Mutex<Vec<Seen>>>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let seen = Arc::new(Mutex::new(Vec::new()));
        let log = seen.clone();
        std::thread::spawn(move || {
            for stream in listener.incoming().flatten() {
                let mut reader = BufReader::new(stream);
                let mut line = String::new();
                if reader.read_line(&mut line).is_err() || line.is_empty() {
                    continue;
                }
                let mut parts = line.split_whitespace();
                let method = parts.next().unwrap_or_default().to_string();
                let path = parts.next().unwrap_or_default().to_string();
                let (mut length, mut bearer, mut grant, mut content_type) =
                    (0usize, None, None, None);
                loop {
                    let mut header = String::new();
                    if reader.read_line(&mut header).is_err() || header.trim().is_empty() {
                        break;
                    }
                    let (name, value) = header.split_once(':').unwrap_or_default();
                    let value = value.trim().to_string();
                    match name.to_ascii_lowercase().as_str() {
                        "content-length" => length = value.parse().unwrap_or(0),
                        "authorization" => bearer = Some(value),
                        "x-officekit-native-grant" => grant = Some(value),
                        "content-type" => content_type = Some(value),
                        _ => {}
                    }
                }
                let mut body = vec![0u8; length];
                let _ = reader.read_exact(&mut body);
                log.lock().unwrap().push(Seen {
                    method: method.clone(),
                    path: path.clone(),
                    bearer,
                    grant,
                    content_type,
                    body: serde_json::from_slice(&body).unwrap_or(Value::Null),
                    raw: body,
                });
                let (status, payload) = route(&method, &path);
                let mut stream = reader.into_inner();
                let _ = write!(
                    stream,
                    "HTTP/1.1 {status} X\r\nContent-Length: {}\r\nContent-Type: application/json\r\nConnection: close\r\n\r\n",
                    payload.len()
                );
                let _ = stream.write_all(&payload);
            }
        });
        let sidecar = Sidecar {
            address,
            api_token: "api-token".into(),
            native_token: "grant-token".into(),
            pipelines: None,
        };
        (sidecar, seen)
    }

    /// Gives the client a saved pipelines file, written the way Python writes it.
    pub fn save_pipelines(sidecar: &mut Sidecar, pipelines: Value) -> std::path::PathBuf {
        let path =
            std::env::temp_dir().join(format!("officekit-pipelines-{}.json", uuid::Uuid::new_v4()));
        std::fs::write(&path, pipelines.to_string()).unwrap();
        sidecar.pipelines = Some(path.clone());
        path
    }

    /// The operations of every media job the stub was asked to run, in order.
    pub fn job_operations(seen: &Mutex<Vec<Seen>>) -> Vec<Vec<Value>> {
        seen.lock()
            .unwrap()
            .iter()
            .filter(|request| request.method == "POST" && request.path == "/api/media-jobs")
            .map(|request| {
                request.body["items"][0]["operations"]
                    .as_array()
                    .cloned()
                    .unwrap_or_default()
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::super::settings::MaskStyle;
    use super::fake_sidecar::{json_body, save_pipelines, stub, Route, Seen};
    use super::*;
    use std::net::TcpListener;
    use std::sync::Arc;

    /// The selection → manifest → job → status → artifact sequence, with a chosen job state.
    fn job_route(state: &'static str, artifact: &'static [u8]) -> Arc<Route> {
        Arc::new(move |method, path| match (method, path) {
            ("POST", "/api/file-selections") => json_body(json!({ "id": "sel-1" })),
            ("GET", "/api/file-selections/sel-1") => {
                json_body(json!({ "files": [{ "id": "file-1" }] }))
            }
            ("DELETE", "/api/file-selections/sel-1") => (204, Vec::new()),
            ("POST", "/api/media-jobs") => json_body(json!({ "id": "job-1" })),
            ("GET", "/api/media-jobs/job-1") => json_body(json!({
                "state": state,
                "items": [{ "artifactId": "art-1", "outputName": "Shot.webp" }],
            })),
            ("GET", "/api/media-artifacts/art-1") => (200, artifact.to_vec()),
            _ => (404, b"{}".to_vec()),
        })
    }

    fn screenshot() -> (std::path::PathBuf, std::path::PathBuf) {
        let dir = std::env::temp_dir().join(format!("officekit-capture-media-{}", Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("Shot.png");
        std::fs::write(&file, b"\x89PNG\r\n\x1a\nfake").unwrap();
        (dir, file)
    }

    #[test]
    fn a_ready_job_returns_the_artifact_and_releases_the_selection() {
        let (sidecar, seen) = stub(job_route("ready", b"RIFF0000WEBPdata"));
        let (dir, file) = screenshot();
        let ops =
            vec![json!({ "operationId": "image-convert", "options": { "targetFormat": "webp" } })];

        let output = sidecar.run(&file, ops.clone()).unwrap();

        assert_eq!(output.bytes, b"RIFF0000WEBPdata");
        assert_eq!(output.output_name, "Shot.webp");
        let seen = seen.lock().unwrap().clone();
        let selection = &seen[0];
        assert_eq!(
            (selection.method.as_str(), selection.path.as_str()),
            ("POST", "/api/file-selections")
        );
        assert_eq!(
            selection.grant.as_deref(),
            Some("grant-token"),
            "native grant on the selection"
        );
        assert_eq!(selection.body["access"], "read");
        assert!(seen
            .iter()
            .all(|request| request.bearer.as_deref() == Some("Bearer api-token")));
        let job = seen
            .iter()
            .find(|request| request.path == "/api/media-jobs")
            .unwrap();
        assert_eq!(job.body["items"][0]["operations"], Value::Array(ops));
        assert_eq!(job.body["items"][0]["source"]["selectionId"], "sel-1");
        assert_eq!(job.body["items"][0]["source"]["fileId"], "file-1");
        assert_eq!(job.grant, None, "the grant is only for the selection");
        assert_eq!(seen.last().unwrap().method, "DELETE");
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn a_failed_partial_or_cancelled_job_fails_and_still_releases_the_selection() {
        for state in ["failed", "partial", "cancelled"] {
            let (sidecar, seen) = stub(job_route(state, b"unused"));
            let (dir, file) = screenshot();
            assert_eq!(
                sidecar.run(&file, vec![]).map(|output| output.bytes),
                Err(CaptureError::CompressFailed),
                "{state}"
            );
            assert!(
                seen.lock()
                    .unwrap()
                    .iter()
                    .any(|request| request.method == "DELETE"),
                "{state}"
            );
            let _ = std::fs::remove_dir_all(dir);
        }
    }

    #[test]
    fn a_job_that_never_finishes_times_out() {
        let (sidecar, seen) = stub(job_route("running", b"unused"));
        let (dir, file) = screenshot();
        let started = Instant::now();
        assert_eq!(
            sidecar.run(&file, vec![]).map(|output| output.bytes),
            Err(CaptureError::CompressFailed)
        );
        assert!(started.elapsed() >= JOB_TIMEOUT);
        assert!(seen
            .lock()
            .unwrap()
            .iter()
            .any(|request| request.method == "DELETE"));
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn lossless_is_pixel_exact_for_each_format_or_refused() {
        let lossless = MediaAction::Optimize(Preset::Lossless);
        assert_eq!(
            operations_for(&lossless, None, "png"),
            operations(&lossless, None),
            "PNG re-packs without quality loss"
        );
        assert_eq!(
            operations_for(&lossless, None, "webp"),
            Some(vec![op(
                "image-convert",
                json!({ "targetFormat": "webp", "lossless": true })
            )])
        );
        for lossy in ["jpeg", "avif", "heic"] {
            assert_eq!(operations_for(&lossless, None, lossy), None, "{lossy}");
            assert!(!lossless_supported(lossy));
        }
        assert!(lossless_supported("png") && lossless_supported("webp"));
        // Other actions are unaffected by the format.
        let balanced = MediaAction::Optimize(Preset::Balanced);
        assert_eq!(
            operations_for(&balanced, None, "jpeg"),
            operations(&balanced, None)
        );
    }

    #[test]
    fn a_sidecar_that_stops_answering_cannot_stall_the_job() {
        let ready = job_route("running", b"unused");
        let (sidecar, _) = stub(Arc::new(move |method, path| {
            if path == "/api/media-jobs/job-1" {
                std::thread::sleep(Duration::from_secs(3));
            }
            ready(method, path)
        }));
        let (dir, file) = screenshot();
        let started = Instant::now();
        assert_eq!(
            sidecar.run(&file, vec![]).map(|output| output.bytes),
            Err(CaptureError::CompressFailed)
        );
        assert!(
            started.elapsed() < Duration::from_secs(3),
            "returned after {:?}",
            started.elapsed()
        );
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn an_empty_artifact_is_a_failure() {
        let (sidecar, _) = stub(job_route("ready", b""));
        let (dir, file) = screenshot();
        assert_eq!(
            sidecar.run(&file, vec![]).map(|output| output.bytes),
            Err(CaptureError::CompressFailed)
        );
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn an_artifact_over_the_cap_is_a_failure_and_one_at_the_cap_is_kept() {
        static AT_CAP: [u8; MAX_ARTIFACT_BYTES as usize] = [b'x'; MAX_ARTIFACT_BYTES as usize];
        static OVER_CAP: [u8; MAX_ARTIFACT_BYTES as usize + 1] =
            [b'x'; MAX_ARTIFACT_BYTES as usize + 1];
        let (dir, file) = screenshot();
        let (over, _) = stub(job_route("ready", &OVER_CAP));
        assert_eq!(
            over.run(&file, vec![]).map(|output| output.bytes.len()),
            Err(CaptureError::CompressFailed)
        );
        let (at, _) = stub(job_route("ready", &AT_CAP));
        assert_eq!(
            at.run(&file, vec![]).map(|output| output.bytes.len()),
            Ok(MAX_ARTIFACT_BYTES as usize)
        );
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn a_missing_file_or_an_unreachable_sidecar_fails_without_a_panic() {
        let (sidecar, seen) = stub(job_route("ready", b"x"));
        assert_eq!(
            sidecar
                .run(Path::new("/nonexistent/Shot.png"), vec![])
                .map(|output| output.bytes),
            Err(CaptureError::CompressFailed)
        );
        assert!(
            seen.lock().unwrap().is_empty(),
            "nothing is registered for a missing file"
        );

        let closed = TcpListener::bind("127.0.0.1:0")
            .unwrap()
            .local_addr()
            .unwrap();
        let down = Sidecar {
            address: closed,
            ..sidecar
        };
        let (dir, file) = screenshot();
        assert_eq!(
            down.run(&file, vec![]).map(|output| output.bytes),
            Err(CaptureError::CompressFailed)
        );
        assert!(down.image_pipelines().is_empty());
        let _ = std::fs::remove_dir_all(dir);
    }

    fn saved_pipelines() -> (
        Sidecar,
        Arc<std::sync::Mutex<Vec<Seen>>>,
        std::path::PathBuf,
    ) {
        let (mut sidecar, seen) = stub(Arc::new(|_, _| (404, b"{}".to_vec())));
        let step = json!({ "operationId": "image-optimize", "options": {} });
        let path = save_pipelines(
            &mut sidecar,
            json!([
                { "id": "4f2a7c1e-8d3b-4e5f-9a6b-7c8d9e0f1a2b", "name": "Web", "media": "image",
                  "operations": [step], "outputNameTemplate": null, "state": "paused" },
                { "id": "11111111-2222-4333-8444-555555555555", "name": "Podcast", "media": "audio",
                  "operations": [{ "operationId": "audio-normalize", "options": {} }], "state": "paused" },
            ]),
        );
        (sidecar, seen, path)
    }

    #[test]
    fn saved_image_pipelines_are_read_from_disk_without_calling_python() {
        let (sidecar, seen, path) = saved_pipelines();
        let web = "4f2a7c1e-8d3b-4e5f-9a6b-7c8d9e0f1a2b";
        assert_eq!(
            sidecar.image_pipelines(),
            [(web.to_string(), "Web".to_string())],
            "the audio pipeline is left out"
        );
        assert_eq!(
            sidecar.pipeline(Uuid::parse_str(web).unwrap()).unwrap(),
            vec![json!({ "operationId": "image-optimize", "options": {} })]
        );
        let audio = Uuid::parse_str("11111111-2222-4333-8444-555555555555").unwrap();
        for other in [audio, Uuid::new_v4()] {
            assert_eq!(sidecar.pipeline(other), Err(CaptureError::CompressFailed));
        }
        std::fs::write(&path, "damaged").unwrap();
        assert!(sidecar.image_pipelines().is_empty());
        assert!(seen.lock().unwrap().is_empty(), "Python is never asked");
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn every_menu_action_parses_and_nothing_else_does() {
        for action in [
            "aggressive",
            "strip",
            "compression:lossless",
            "compression:balanced",
            "compression:smallest",
            "convert:png",
            "convert:jpeg",
            "convert:webp",
            "convert:avif",
            "convert:heic",
            "convert:pdf",
            "downscale:75",
            "downscale:50",
            "downscale:25",
            "fit:500000",
            "fit:10000000",
            "pipeline:4f2a7c1e-8d3b-4e5f-9a6b-7c8d9e0f1a2b",
        ] {
            assert!(parse_action(action).is_some(), "{action}");
        }
        for action in [
            "",
            "convert:gif",
            "convert:",
            "downscale:30",
            "fit:123",
            "fit:-1",
            "compression:max",
            "pipeline:nope",
            "copy",
            "delete:all",
            "convert:png;rm",
        ] {
            assert!(parse_action(action).is_none(), "{action}");
        }
    }

    #[test]
    fn each_action_string_maps_to_exactly_its_action() {
        let id = Uuid::parse_str("4f2a7c1e-8d3b-4e5f-9a6b-7c8d9e0f1a2b").unwrap();
        for (input, expected) in [
            ("aggressive", MediaAction::Optimize(Preset::Smallest)),
            ("strip", MediaAction::Strip),
            (
                "compression:lossless",
                MediaAction::Optimize(Preset::Lossless),
            ),
            (
                "compression:balanced",
                MediaAction::Optimize(Preset::Balanced),
            ),
            (
                "compression:smallest",
                MediaAction::Optimize(Preset::Smallest),
            ),
            ("convert:png", MediaAction::Convert("png")),
            ("convert:jpeg", MediaAction::Convert("jpeg")),
            ("convert:webp", MediaAction::Convert("webp")),
            ("convert:avif", MediaAction::Convert("avif")),
            ("convert:heic", MediaAction::Convert("heic")),
            ("convert:pdf", MediaAction::Convert("pdf")),
            ("downscale:75", MediaAction::Downscale(75)),
            ("downscale:50", MediaAction::Downscale(50)),
            ("downscale:25", MediaAction::Downscale(25)),
            ("fit:500000", MediaAction::Fit(500_000)),
            ("fit:1000000", MediaAction::Fit(1_000_000)),
            ("fit:2000000", MediaAction::Fit(2_000_000)),
            ("fit:5000000", MediaAction::Fit(5_000_000)),
            ("fit:10000000", MediaAction::Fit(10_000_000)),
            (
                "pipeline:4f2a7c1e-8d3b-4e5f-9a6b-7c8d9e0f1a2b",
                MediaAction::Pipeline(id),
            ),
        ] {
            assert_eq!(parse_action(input), Some(expected), "{input}");
        }
    }

    /// ARCH-4: the operation limit is the sidecar's own, read from its Python source, so the
    /// two cannot drift apart silently.
    #[test]
    fn the_operation_limit_matches_the_sidecar() {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../officekit/engines/engine_media_models.py");
        let source = std::fs::read_to_string(path).unwrap();
        let limits: Vec<usize> = source
            .lines()
            .filter_map(|line| line.trim().strip_prefix("MAX_MEDIA_OPERATIONS"))
            .filter_map(|rest| rest.trim().strip_prefix('='))
            .map(|value| value.trim().parse().expect("a plain integer limit"))
            .collect();
        assert_eq!(limits, vec![MAX_MEDIA_OPERATIONS], "one definition, equal");
    }

    /// The fixture the Python contract test validates against the media engine, so a renamed
    /// option fails in both suites instead of on a user's screenshot.
    #[test]
    fn operations_match_the_shared_contract_fixture() {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../tests/fixtures/capture-bar-operations.json");
        let fixture: Value = serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
        let dims = (
            fixture["dims"][0].as_u64().unwrap() as u32,
            fixture["dims"][1].as_u64().unwrap() as u32,
        );
        let entries = fixture["actions"].as_array().unwrap();
        for entry in entries {
            let input = entry["action"].as_str().unwrap();
            let action = parse_action(input).unwrap_or_else(|| panic!("{input} parses"));
            assert_eq!(
                Value::Array(operations(&action, Some(dims)).unwrap()),
                entry["operations"],
                "{input}"
            );
        }
        // Every job-backed action is in the fixture; only HEIC and pipelines are native.
        let listed: Vec<&str> = entries
            .iter()
            .filter_map(|e| e["action"].as_str())
            .collect();
        for format in CONVERT_FORMATS.iter().filter(|format| **format != "heic") {
            assert!(
                listed.contains(&format!("convert:{format}").as_str()),
                "{format}"
            );
        }
        for pct in DOWNSCALE {
            assert!(
                listed.contains(&format!("downscale:{pct}").as_str()),
                "{pct}"
            );
        }
        for bytes in FIT_BYTES {
            assert!(listed.contains(&format!("fit:{bytes}").as_str()), "{bytes}");
        }
    }

    #[test]
    fn auto_compress_is_balanced_lossy_png_in_the_same_format() {
        let ops = operations(&auto_action(&AutoAction::Compress).unwrap(), None).unwrap();
        assert_eq!(
            ops,
            vec![json!({"operationId":"image-optimize","options":{"quality":82,"lossyPng":true}})]
        );
        assert!(auto_action(&AutoAction::Off).is_none());
    }

    #[test]
    fn aggressive_is_the_smallest_preset() {
        assert_eq!(
            parse_action("aggressive"),
            Some(MediaAction::Optimize(Preset::Smallest))
        );
        let ops = operations(&MediaAction::Optimize(Preset::Smallest), None).unwrap();
        assert_eq!(ops[0]["options"]["quality"], 60);
    }

    #[test]
    fn downscale_needs_dimensions_and_scales_both_sides() {
        assert!(operations(&MediaAction::Downscale(50), None).is_none());
        let ops = operations(&MediaAction::Downscale(50), Some((2880, 1800))).unwrap();
        assert_eq!(ops[0]["options"], json!({"maxWidth":1440,"maxHeight":900}));
        let tiny = operations(&MediaAction::Downscale(25), Some((1, 1))).unwrap();
        assert_eq!(tiny[0]["options"], json!({"maxWidth":1,"maxHeight":1}));
    }

    #[test]
    fn convert_and_fit_use_the_typed_option_names() {
        let ops = operations(&MediaAction::Convert("webp"), None).unwrap();
        assert_eq!(
            ops[0],
            json!({"operationId":"image-convert","options":{"targetFormat":"webp"}})
        );
        let ops = operations(&MediaAction::Fit(1_000_000), None).unwrap();
        assert_eq!(
            ops[0]["options"],
            json!({"targetBytes":1_000_000,"targetFormat":"webp"})
        );
        assert!(operations(&MediaAction::Convert("heic"), None).is_none());
    }

    fn privacy(style: MaskStyle, faces: bool, barcodes: bool) -> PrivacySettings {
        PrivacySettings {
            mask_style: style,
            mask_faces: faces,
            mask_barcodes: barcodes,
            mask_new: false,
        }
    }

    #[test]
    fn the_mask_operation_carries_the_style_and_both_switches() {
        assert_eq!(
            mask_operation(&PrivacySettings::default()),
            json!({"operationId":"image-pii-mask","options":{"style":"partial","faces":true,"barcodes":true}})
        );
        assert_eq!(
            mask_operation(&privacy(MaskStyle::Blur, false, true)),
            json!({"operationId":"image-pii-mask","options":{"style":"blur","faces":false,"barcodes":true}})
        );
        // The sidecar's style names, exactly as before (see STYLES in engine_pii_image_mask.py).
        for (style, name) in [
            (MaskStyle::Partial, "partial"),
            (MaskStyle::Box, "box"),
            (MaskStyle::Pixelate, "pixelate"),
            (MaskStyle::Blur, "blur"),
        ] {
            assert_eq!(
                mask_operation(&privacy(style, true, true))["options"]["style"],
                json!(name)
            );
        }
    }

    #[test]
    fn the_mask_always_runs_first_and_never_past_the_operation_limit() {
        let mask = mask_operation(&PrivacySettings::default());
        let optimize = op("image-optimize", json!({}));
        assert_eq!(
            with_mask(Some(mask.clone()), vec![optimize.clone()]),
            Some(vec![mask.clone(), optimize.clone()])
        );
        assert_eq!(
            with_mask(Some(mask.clone()), vec![]),
            Some(vec![mask.clone()]),
            "no recipe: the mask alone"
        );
        assert_eq!(
            with_mask(None, vec![optimize.clone()]),
            Some(vec![optimize.clone()]),
            "off: the recipe unchanged"
        );
        let seven = vec![optimize.clone(); MAX_MEDIA_OPERATIONS - 1];
        assert_eq!(
            with_mask(Some(mask.clone()), seven).map(|ops| ops.len()),
            Some(MAX_MEDIA_OPERATIONS)
        );
        let eight = vec![optimize.clone(); MAX_MEDIA_OPERATIONS];
        assert_eq!(with_mask(Some(mask), eight.clone()), None, "9 is refused");
        assert_eq!(with_mask(None, eight).map(|ops| ops.len()), Some(8));
        assert_eq!(
            with_mask(None, vec![optimize; MAX_MEDIA_OPERATIONS + 1]),
            None
        );
    }

    #[test]
    fn only_the_two_privacy_actions_parse_as_privacy_and_neither_is_a_media_action() {
        assert_eq!(parse_privacy("privacy:mask"), Some(true));
        assert_eq!(parse_privacy("privacy:off"), Some(false));
        for other in [
            "privacy:",
            "privacy:on",
            "privacy:mask;rm",
            "mask",
            "compression:balanced",
        ] {
            assert_eq!(parse_privacy(other), None, "{other}");
        }
        assert!(parse_action("privacy:mask").is_none());
        assert!(parse_action("privacy:off").is_none());
    }

    #[test]
    fn mask_counts_come_only_from_well_formed_attributes() {
        assert_eq!(
            MaskCounts::from_attributes(
                &json!({"maskedText":7,"maskedFaces":1,"maskedCodes":1,"degraded":false})
            ),
            Some(MaskCounts {
                text: 7,
                faces: 1,
                codes: 1,
                degraded: false
            })
        );
        let none = MaskCounts::from_attributes(
            &json!({"maskedText":0,"maskedFaces":0,"maskedCodes":0,"degraded":true,"no_op":true}),
        )
        .unwrap();
        assert!(!none.found() && none.degraded);
        for bad in [
            json!({}),
            json!(null),
            json!({"maskedText":"7","maskedFaces":0,"maskedCodes":0,"degraded":false}),
            json!({"maskedText":-1,"maskedFaces":0,"maskedCodes":0,"degraded":false}),
            json!({"maskedText":1.5,"maskedFaces":0,"maskedCodes":0,"degraded":false}),
            json!({"maskedText":1,"maskedFaces":0,"maskedCodes":0}),
            json!({"maskedText":1,"maskedFaces":0,"maskedCodes":0,"degraded":"no"}),
        ] {
            assert_eq!(MaskCounts::from_attributes(&bad), None, "{bad}");
        }
    }

    #[test]
    fn a_ready_job_reports_the_artifact_attributes() {
        let (sidecar, _) = stub(Arc::new(|method, path| match (method, path) {
            ("GET", "/api/media-jobs/job-1") => json_body(json!({
                "state": "ready",
                "items": [{ "artifactId": "art-1", "outputName": "Shot.png",
                            "attributes": { "maskedText": 2, "maskedFaces": 0, "maskedCodes": 1, "degraded": false } }],
            })),
            _ => job_route("ready", b"\x89PNG\r\n\x1a\nmasked")(method, path),
        }));
        let (dir, file) = screenshot();
        let output = sidecar.run(&file, vec![]).unwrap();
        assert_eq!(output.attributes["maskedText"], 2);
        assert_eq!(output.attributes["maskedCodes"], 1);
        // An item without attributes reads as an empty object, never a failure.
        let (plain, _) = stub(job_route("ready", b"RIFF0000WEBPdata"));
        assert_eq!(plain.run(&file, vec![]).unwrap().attributes, json!({}));
        let _ = std::fs::remove_dir_all(dir);
    }

    // --- Copy text (POST /api/image-texts) ----------------------------------------------

    fn text_route(status: u16, body: Value) -> Arc<Route> {
        Arc::new(move |method, path| match (method, path) {
            ("POST", "/api/image-texts") => (status, body.to_string().into_bytes()),
            _ => (404, b"{}".to_vec()),
        })
    }

    fn two_lines() -> Value {
        json!({
            "text": "Invoice 42\nTotal 9.99",
            "lines": [
                { "text": "Invoice 42", "x": 1, "y": 2, "width": 50, "height": 10 },
                { "text": "Total 9.99", "x": 1, "y": 20, "width": 50, "height": 10 },
            ],
            "width": 100, "height": 40, "language": "en", "engine": "vision",
        })
    }

    #[test]
    fn the_multipart_body_is_one_file_part_with_its_bytes_intact() {
        let bytes = b"\x89PNG\r\n\x1a\n\x00\xff--not-a-boundary\r\n";
        let body = multipart_body("officekit-abc", "Shot.png", "image/png", bytes);
        let head = b"--officekit-abc\r\nContent-Disposition: form-data; name=\"file\"; filename=\"Shot.png\"\r\nContent-Type: image/png\r\n\r\n";
        let tail = b"\r\n--officekit-abc--\r\n";
        assert!(body.starts_with(head));
        assert!(body.ends_with(tail));
        assert_eq!(&body[head.len()..body.len() - tail.len()], bytes);
        // An empty file is still a well-formed part.
        assert_eq!(
            multipart_body("b", "a.png", "image/png", b"").len(),
            "--b\r\nContent-Disposition: form-data; name=\"file\"; filename=\"a.png\"\r\nContent-Type: image/png\r\n\r\n\r\n--b--\r\n".len()
        );
    }

    #[test]
    fn the_upload_name_is_sanitised_and_keeps_a_supported_extension() {
        for (path, name, mime) in [
            ("/d/Shot.png", "Shot.png", "image/png"),
            ("/d/Photo.JPG", "Photo.jpg", "image/jpeg"),
            ("/d/a.webp", "a.webp", "image/webp"),
            ("/d/Scan.TIFF", "Scan.tiff", "image/tiff"),
            (
                "/d/Screenshot 2026-12-13 at 9.41.00.png",
                "Screenshot 2026-12-13 at 9.41.00.png",
                "image/png",
            ),
            ("/d/x\"; name=evil\r\n.png", "x nameevil.png", "image/png"),
            ("/d/\u{201c}\u{201d}.gif", "capture.gif", "image/gif"),
        ] {
            assert_eq!(
                upload_file_name(Path::new(path)).as_deref(),
                Some(name),
                "{path}"
            );
            assert_eq!(text_upload_type(Path::new(path)), Some(mime), "{path}");
        }
        let long = format!("/d/{}.png", "a".repeat(200));
        assert_eq!(
            upload_file_name(Path::new(&long)).unwrap(),
            format!("{}.png", "a".repeat(64))
        );
        for unsupported in ["/d/a.heic", "/d/a.avif", "/d/a.pdf", "/d/a", "/d/a.svg"] {
            assert_eq!(
                upload_file_name(Path::new(unsupported)),
                None,
                "{unsupported}"
            );
            assert_eq!(text_upload_type(Path::new(unsupported)), None);
        }
    }

    #[test]
    fn reading_text_uploads_the_file_and_returns_its_text_and_line_count() {
        let (sidecar, seen) = stub(text_route(200, two_lines()));
        let (dir, file) = screenshot();
        let text = sidecar.read_text(&file).unwrap();
        assert_eq!(
            text,
            ImageText {
                text: "Invoice 42\nTotal 9.99".into(),
                lines: 2
            }
        );
        let seen = seen.lock().unwrap().clone();
        assert_eq!(seen.len(), 1);
        let request = &seen[0];
        assert_eq!(
            (request.method.as_str(), request.path.as_str()),
            ("POST", "/api/image-texts")
        );
        assert_eq!(request.bearer.as_deref(), Some("Bearer api-token"));
        let content_type = request.content_type.clone().unwrap();
        let boundary = content_type
            .strip_prefix("multipart/form-data; boundary=")
            .expect("a multipart upload");
        assert!(boundary.len() >= 32, "a random boundary");
        assert_eq!(
            request.raw,
            multipart_body(boundary, "Shot.png", "image/png", b"\x89PNG\r\n\x1a\nfake")
        );
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn each_upload_gets_its_own_boundary() {
        let (sidecar, seen) = stub(text_route(200, two_lines()));
        let (dir, file) = screenshot();
        sidecar.read_text(&file).unwrap();
        sidecar.read_text(&file).unwrap();
        let seen = seen.lock().unwrap().clone();
        assert_ne!(seen[0].content_type, seen[1].content_type);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn no_text_is_an_empty_result_not_a_failure() {
        let (sidecar, _) = stub(text_route(
            200,
            json!({ "text": "", "lines": [], "width": 10, "height": 10, "language": null, "engine": "vision" }),
        ));
        let (dir, file) = screenshot();
        assert_eq!(
            sidecar.read_text(&file),
            Ok(ImageText {
                text: String::new(),
                lines: 0
            })
        );
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn a_reader_that_is_not_available_is_told_apart_from_a_failure() {
        let (dir, file) = screenshot();
        let (unavailable, _) = stub(text_route(
            503,
            json!({ "code": "TEXT_READING_UNAVAILABLE", "message": "x" }),
        ));
        assert_eq!(unavailable.read_text(&file), Err(TextError::Unavailable));
        for (status, body) in [
            (503, json!({ "code": "SOMETHING_ELSE" })),
            (422, json!({ "code": "INVALID_IMAGE" })),
            (415, json!({ "code": "UNSUPPORTED_MEDIA" })),
            (500, json!({})),
            (200, json!({ "text": "x" })),
            (200, json!({ "text": 7, "lines": [] })),
            (200, json!(null)),
        ] {
            let (sidecar, _) = stub(text_route(status, body.clone()));
            assert_eq!(
                sidecar.read_text(&file),
                Err(TextError::Failed),
                "{status} {body}"
            );
        }
        let (garbage, _) = stub(Arc::new(|_, _| (200, b"not json".to_vec())));
        assert_eq!(garbage.read_text(&file), Err(TextError::Failed));
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn nul_characters_never_reach_the_clipboard_text() {
        let (sidecar, _) = stub(text_route(
            200,
            json!({ "text": "a\u{0}b", "lines": [{ "text": "ab" }] }),
        ));
        let (dir, file) = screenshot();
        assert_eq!(sidecar.read_text(&file).unwrap().text, "ab");
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn a_sidecar_that_never_answers_the_text_request_times_out() {
        let (sidecar, _) = stub(Arc::new(|_, _| {
            std::thread::sleep(Duration::from_secs(3));
            (200, b"{}".to_vec())
        }));
        let (dir, file) = screenshot();
        let started = Instant::now();
        assert_eq!(sidecar.read_text(&file), Err(TextError::Failed));
        assert!(started.elapsed() < Duration::from_secs(3));
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn a_file_over_the_cap_missing_empty_or_unsupported_is_never_sent() {
        let (sidecar, seen) = stub(text_route(200, two_lines()));
        let dir = std::env::temp_dir().join(format!("officekit-capture-text-{}", Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let over = dir.join("Over.png");
        std::fs::write(&over, vec![b'x'; MAX_TEXT_IMAGE_BYTES as usize + 1]).unwrap();
        let empty = dir.join("Empty.png");
        std::fs::write(&empty, b"").unwrap();
        let heic = dir.join("Shot.heic");
        std::fs::write(&heic, b"ftypheic").unwrap();
        for path in [over, empty, heic, dir.join("Gone.png")] {
            assert_eq!(sidecar.read_text(&path), Err(TextError::Failed), "{path:?}");
        }
        assert!(seen.lock().unwrap().is_empty());
        let at_cap = dir.join("AtCap.png");
        std::fs::write(&at_cap, vec![b'x'; MAX_TEXT_IMAGE_BYTES as usize]).unwrap();
        assert!(
            sidecar.read_text(&at_cap).is_ok(),
            "a file at the cap is sent"
        );
        let request = seen.lock().unwrap()[0].clone();
        let boundary = request.content_type.as_deref().unwrap()
            ["multipart/form-data; boundary=".len()..]
            .to_string();
        assert_eq!(
            request.raw,
            multipart_body(
                &boundary,
                "AtCap.png",
                "image/png",
                &vec![b'x'; MAX_TEXT_IMAGE_BYTES as usize]
            )
        );
        let _ = std::fs::remove_dir_all(dir);
    }

    /// The mask-prefixed jobs in the shared fixture, which the media contract test also reads.
    #[test]
    fn masked_operations_match_the_shared_contract_fixture() {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../tests/fixtures/capture-bar-operations.json");
        let fixture: Value = serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
        let dims = (
            fixture["dims"][0].as_u64().unwrap() as u32,
            fixture["dims"][1].as_u64().unwrap() as u32,
        );
        let masked = &fixture["masked"];
        let settings: PrivacySettings =
            serde_json::from_value(masked["privacy"].clone()).expect("fixture privacy parses");
        let entries = masked["actions"].as_array().unwrap();
        assert!(entries.len() >= 8);
        for entry in entries {
            let recipe = match entry["action"].as_str() {
                Some(input) => operations(
                    &parse_action(input).unwrap_or_else(|| panic!("{input} parses")),
                    Some(dims),
                )
                .unwrap(),
                None => vec![],
            };
            let ops = with_mask(Some(mask_operation(&settings)), recipe).unwrap();
            assert_eq!(
                Value::Array(ops),
                entry["operations"],
                "{}",
                entry["action"]
            );
            assert_eq!(
                entry["operations"][0]["operationId"], "image-pii-mask",
                "the mask runs first"
            );
        }
    }
}
