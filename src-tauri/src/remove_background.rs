//! Remove background for the Screenshot editor (UI item 7).
//!
//! Apple Vision (`VNGenerateForegroundInstanceMaskRequest`, macOS 14+) finds the foreground subjects of
//! one image on this Mac. Nothing is uploaded or downloaded, nothing is written to disk and image content
//! is never logged. The image comes in as base64, is bounded here and again in Swift, and goes back as base64.
//!
//! * `remove_background_status` says whether this Mac can do it (the tool greys out otherwise).
//! * `remove_background_analyze` finds the subjects and returns a small subject map the editor hit-tests.
//! * `remove_background_apply` keeps the chosen subjects on a transparent or one-colour background.

use base64::{engine::general_purpose::STANDARD, Engine as _};
use serde::Serialize;

/// Largest encoded image, matching the Screenshot editor and the Swift side.
const MAX_IMAGE_BYTES: usize = 64 * 1024 * 1024;
/// Most subjects one image can offer, matching the Swift side.
const MAX_SUBJECTS: usize = 32;
/// The words shown on an older system.
const UNSUPPORTED_MESSAGE: &str = "Needs macOS 14";

/// What the editor needs to know before it offers the tool.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoveBackgroundStatus {
    pub available: bool,
    pub reason: Option<String>,
}

/// The subjects found: their ids and a map (one byte per pixel, the subject id or 0) at most 1024 px wide or tall.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SubjectAnalysis {
    pub subjects: Vec<u32>,
    pub label_width: u32,
    pub label_height: u32,
    pub labels: String,
}

/// The cut-out image as a base64 PNG.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CutoutImage {
    pub image: String,
    pub width: u32,
    pub height: u32,
}

/// Decodes the base64 image and refuses empty or oversized input before any native code sees it.
fn decode_image(encoded: &str) -> Result<Vec<u8>, String> {
    // Four base64 characters carry three bytes, so this bounds the decode before it allocates.
    if encoded.is_empty() || encoded.len() > MAX_IMAGE_BYTES / 3 * 4 + 4 {
        return Err("Choose an image up to 64 MiB.".into());
    }
    let bytes = STANDARD
        .decode(encoded)
        .map_err(|_| "That image could not be read.".to_string())?;
    if bytes.is_empty() || bytes.len() > MAX_IMAGE_BYTES {
        return Err("Choose an image up to 64 MiB.".into());
    }
    Ok(bytes)
}

/// The subjects to keep: 1 to 32 distinct ids from 1 to 255.
fn validate_keep(keep: &[u32]) -> Result<Vec<u32>, String> {
    if keep.is_empty() || keep.len() > MAX_SUBJECTS {
        return Err("Keep at least one subject.".into());
    }
    let mut unique = keep.to_vec();
    unique.sort_unstable();
    unique.dedup();
    if unique.iter().any(|id| !(1..=255).contains(id)) {
        return Err("That subject does not exist.".into());
    }
    Ok(unique)
}

/// "none" or "#RRGGBB" (either case); anything else is refused so no text reaches native code unchecked.
fn validate_background(background: &str) -> Result<String, String> {
    let bytes = background.as_bytes();
    let valid = background == "none"
        || (bytes.len() == 7 && bytes[0] == b'#' && bytes[1..].iter().all(u8::is_ascii_hexdigit));
    if valid {
        Ok(background.to_string())
    } else {
        Err("Choose none, white or a colour for the background.".into())
    }
}

/// What the native side reports, as the words the user sees.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn status_message(status: i32) -> &'static str {
    match status {
        1 => "Choose an image up to 64 MiB and 40 million pixels.",
        2 => UNSUPPORTED_MESSAGE,
        3 => "No subject found. Try an image with a clear person, animal or object.",
        _ => "The background could not be removed. Your image is unchanged.",
    }
}

#[cfg(target_os = "macos")]
mod native {
    use super::{status_message, MAX_SUBJECTS};
    use std::ffi::{c_void, CString};

    unsafe extern "C" {
        fn officekit_remove_background_available() -> i32;
        fn officekit_remove_background_run(
            mode: i32,
            bytes: *const u8,
            length: usize,
            keep: *const u32,
            keep_length: usize,
            fill: *const std::ffi::c_char,
            context: *mut c_void,
            callback: extern "C" fn(
                *mut c_void,
                i32,
                *const u8,
                usize,
                i32,
                i32,
                *const u32,
                usize,
            ),
        );
    }

    #[derive(Default)]
    pub struct Reply {
        pub status: i32,
        pub bytes: Vec<u8>,
        pub width: u32,
        pub height: u32,
        pub subjects: Vec<u32>,
    }

    extern "C" fn on_reply(
        context: *mut c_void,
        status: i32,
        bytes: *const u8,
        length: usize,
        width: i32,
        height: i32,
        ids: *const u32,
        id_count: usize,
    ) {
        // SAFETY: `context` is the `Reply` that `run` owns for the whole synchronous call, and the Swift
        // side passes buffers that are valid until this callback returns; both are copied here.
        let reply = unsafe { &mut *(context as *mut Reply) };
        reply.status = status;
        if status == 0 && !bytes.is_null() && id_count <= MAX_SUBJECTS {
            reply.bytes = unsafe { std::slice::from_raw_parts(bytes, length) }.to_vec();
            reply.width = width.max(0) as u32;
            reply.height = height.max(0) as u32;
            if !ids.is_null() {
                reply.subjects = unsafe { std::slice::from_raw_parts(ids, id_count) }.to_vec();
            }
        }
    }

    pub fn available() -> bool {
        unsafe { officekit_remove_background_available() == 1 }
    }

    pub fn run(mode: i32, image: &[u8], keep: &[u32], fill: &str) -> Result<Reply, String> {
        let fill = CString::new(fill)
            .map_err(|_| "Choose none, white or a colour for the background.".to_string())?;
        let mut reply = Reply {
            status: -1,
            ..Reply::default()
        };
        unsafe {
            officekit_remove_background_run(
                mode,
                image.as_ptr(),
                image.len(),
                keep.as_ptr(),
                keep.len(),
                fill.as_ptr(),
                &mut reply as *mut Reply as *mut c_void,
                on_reply,
            );
        }
        if reply.status == 0 {
            Ok(reply)
        } else {
            Err(status_message(reply.status).to_string())
        }
    }
}

/// Whether this Mac can remove backgrounds.
#[tauri::command]
pub fn remove_background_status() -> RemoveBackgroundStatus {
    #[cfg(target_os = "macos")]
    {
        let available = native::available();
        RemoveBackgroundStatus {
            available,
            reason: (!available).then(|| UNSUPPORTED_MESSAGE.to_string()),
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        RemoveBackgroundStatus {
            available: false,
            reason: Some(UNSUPPORTED_MESSAGE.to_string()),
        }
    }
}

/// Finds the foreground subjects of one image.
#[tauri::command]
pub async fn remove_background_analyze(image: String) -> Result<SubjectAnalysis, String> {
    #[cfg(target_os = "macos")]
    {
        let bytes = decode_image(&image)?;
        drop(image);
        tauri::async_runtime::spawn_blocking(move || {
            let reply = native::run(0, &bytes, &[], "none")?;
            Ok(SubjectAnalysis {
                subjects: reply.subjects,
                label_width: reply.width,
                label_height: reply.height,
                labels: STANDARD.encode(&reply.bytes),
            })
        })
        .await
        .map_err(|_| "The background could not be removed. Your image is unchanged.".to_string())?
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = image;
        Err(UNSUPPORTED_MESSAGE.to_string())
    }
}

/// Keeps the chosen subjects on a transparent ("none") or one-colour ("#RRGGBB") background.
#[tauri::command]
pub async fn remove_background_apply(
    image: String,
    keep: Vec<u32>,
    background: String,
) -> Result<CutoutImage, String> {
    let keep = validate_keep(&keep)?;
    let background = validate_background(&background)?;
    #[cfg(target_os = "macos")]
    {
        let bytes = decode_image(&image)?;
        drop(image);
        tauri::async_runtime::spawn_blocking(move || {
            let reply = native::run(1, &bytes, &keep, &background)?;
            Ok(CutoutImage {
                image: STANDARD.encode(&reply.bytes),
                width: reply.width,
                height: reply.height,
            })
        })
        .await
        .map_err(|_| "The background could not be removed. Your image is unchanged.".to_string())?
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (image, keep, background);
        Err(UNSUPPORTED_MESSAGE.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_image_must_be_present_decodable_and_bounded() {
        assert!(decode_image("").is_err());
        assert!(decode_image("not base64!!").is_err());
        assert_eq!(
            decode_image(&STANDARD.encode([1u8, 2, 3])),
            Ok(vec![1, 2, 3])
        );
        let too_long = "A".repeat(MAX_IMAGE_BYTES / 3 * 4 + 8);
        assert_eq!(
            decode_image(&too_long),
            Err("Choose an image up to 64 MiB.".to_string())
        );
    }

    #[test]
    fn keep_is_one_to_32_distinct_ids_from_1_to_255() {
        assert_eq!(validate_keep(&[2, 1, 2]), Ok(vec![1, 2]));
        assert!(validate_keep(&[]).is_err());
        assert!(validate_keep(&[0]).is_err());
        assert!(validate_keep(&[256]).is_err());
        let many: Vec<u32> = (1..=33).collect();
        assert!(validate_keep(&many).is_err());
    }

    #[test]
    fn the_background_is_none_or_a_six_digit_colour() {
        assert_eq!(validate_background("none"), Ok("none".to_string()));
        assert_eq!(validate_background("#FFFFFF"), Ok("#FFFFFF".to_string()));
        assert_eq!(validate_background("#1f6Eeb"), Ok("#1f6Eeb".to_string()));
        for bad in [
            "",
            "white",
            "#fff",
            "#12345G",
            "123456",
            "#1234567",
            "none ",
            "#12345\u{ff11}",
        ] {
            assert!(validate_background(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn native_statuses_become_plain_messages() {
        assert_eq!(status_message(2), "Needs macOS 14");
        assert!(status_message(3).starts_with("No subject found"));
        assert!(status_message(1).contains("64 MiB"));
        assert!(status_message(4).contains("unchanged"));
        assert!(status_message(99).contains("unchanged"));
    }

    #[test]
    fn replies_serialise_in_camel_case() {
        let json = serde_json::to_string(&SubjectAnalysis {
            subjects: vec![1, 2],
            label_width: 4,
            label_height: 3,
            labels: "AA==".into(),
        })
        .unwrap();
        assert_eq!(
            json,
            r#"{"subjects":[1,2],"labelWidth":4,"labelHeight":3,"labels":"AA=="}"#
        );
        let status = serde_json::to_string(&RemoveBackgroundStatus {
            available: false,
            reason: Some("Needs macOS 14".into()),
        })
        .unwrap();
        assert_eq!(status, r#"{"available":false,"reason":"Needs macOS 14"}"#);
    }

    #[cfg(not(target_os = "macos"))]
    #[test]
    fn other_systems_report_the_tool_unavailable() {
        assert!(!remove_background_status().available);
    }
}
