//! Maps capture-bar actions to typed Media Toolkit operations and runs them through the
//! existing local job queue (`file-selections` → `media-jobs` → `media-artifacts`).

use serde_json::{json, Value};
use std::net::SocketAddr;
use std::path::Path;
use std::time::{Duration, Instant};
use uuid::Uuid;

use super::originals::CaptureError;
use super::settings::{AutoAction, ConvertFormat};

const POLL_INTERVAL: Duration = Duration::from_millis(350);
const JOB_TIMEOUT: Duration = Duration::from_secs(60);
const MAX_JSON_BYTES: u64 = 1024 * 1024;
const MAX_ARTIFACT_BYTES: u64 = 64 * 1024 * 1024;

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
}

pub struct JobOutput {
    pub bytes: Vec<u8>,
    pub output_name: String,
}

impl Sidecar {
    fn url(&self, path: &str) -> String {
        format!("http://{}{path}", self.address)
    }

    fn get_json(&self, path: &str) -> Result<Value, CaptureError> {
        ureq::get(self.url(path))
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
        ureq::post(self.url(path))
            .header("Authorization", &format!("Bearer {}", self.api_token))
            .send_json(body)
            .map_err(|_| CaptureError::CompressFailed)?
            .into_body()
            .with_config()
            .limit(MAX_JSON_BYTES)
            .read_json::<Value>()
            .map_err(|_| CaptureError::CompressFailed)
    }

    /// The operations and output template of a saved image pipeline.
    pub fn pipeline(&self, id: Uuid) -> Result<(Vec<Value>, Option<String>), CaptureError> {
        let list = self.get_json("/api/media-pipelines")?;
        let pipeline = list
            .as_array()
            .and_then(|items| {
                items
                    .iter()
                    .find(|item| item["id"].as_str() == Some(&id.to_string()))
            })
            .filter(|item| item["media"].as_str() == Some("image"))
            .ok_or(CaptureError::CompressFailed)?;
        let ops = pipeline["operations"]
            .as_array()
            .cloned()
            .ok_or(CaptureError::CompressFailed)?;
        let template = pipeline["outputNameTemplate"].as_str().map(str::to_string);
        Ok((ops, template))
    }

    /// Saved image pipelines as `(id, name)` for the menu.
    pub fn image_pipelines(&self) -> Vec<(String, String)> {
        self.get_json("/api/media-pipelines")
            .ok()
            .and_then(|list| list.as_array().cloned())
            .unwrap_or_default()
            .into_iter()
            .filter(|item| item["media"].as_str() == Some("image"))
            .filter_map(|item| {
                Some((
                    item["id"].as_str()?.to_string(),
                    item["name"].as_str()?.chars().take(64).collect(),
                ))
            })
            .take(20)
            .collect()
    }

    /// Runs `operations` on one local file and returns the artifact bytes.
    pub fn run(&self, path: &Path, operations: Vec<Value>) -> Result<JobOutput, CaptureError> {
        // The shared intake registration: rejects folders and symlinks, canonicalizes,
        // and sends the native grant header.
        let selection = crate::workspace_native::register_file_intake(
            vec![path.to_path_buf()],
            self.address,
            &self.native_token,
            &self.api_token,
        )
        .map_err(|_| CaptureError::CompressFailed)?;
        let selection_id = selection["id"]
            .as_str()
            .ok_or(CaptureError::CompressFailed)?
            .to_string();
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
        ureq::get(self.url(&format!("/api/media-artifacts/{artifact_id}")))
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
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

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
}
