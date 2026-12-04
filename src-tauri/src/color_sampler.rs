//! Color converter "Pick from screen" (approved mock color-converter, 2026-12-04).
//!
//! `color_sample_screen` shows macOS's colour sampler (`NSColorSampler`, the system magnifier)
//! and returns the one colour the user clicks, in sRGB, or `None` when they press Esc. The
//! sampler is drawn by macOS, so no screen-recording permission is needed and no other pixels
//! reach OfficeKit. Only one sampler can be open at a time.

use serde::Serialize;

/// One sampled colour: 8-bit sRGB channels plus opacity from 0 to 1.
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SampledColor {
    pub red: u8,
    pub green: u8,
    pub blue: u8,
    pub alpha: f64,
}

/// How long a sampler may stay open before the request gives up.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
const SAMPLER_TIMEOUT_SECONDS: u64 = 300;

/// Turns the Swift callback values into a colour. Status 1 is a pick, 0 is Esc, anything else
/// (no sRGB form) is an error. Channels must be finite; they are clamped to 0…1.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn sampled_color(status: i32, channels: [f64; 4]) -> Result<Option<SampledColor>, &'static str> {
    match status {
        0 => Ok(None),
        1 if channels.iter().all(|value| value.is_finite()) => {
            let unit = |value: f64| value.clamp(0.0, 1.0);
            let byte = |value: f64| (unit(value) * 255.0).round() as u8;
            Ok(Some(SampledColor {
                red: byte(channels[0]),
                green: byte(channels[1]),
                blue: byte(channels[2]),
                alpha: (unit(channels[3]) * 1000.0).round() / 1000.0,
            }))
        }
        _ => Err("That colour could not be read. Try another spot."),
    }
}

#[cfg(target_os = "macos")]
mod native {
    use super::{sampled_color, SampledColor, SAMPLER_TIMEOUT_SECONDS};
    use std::sync::{mpsc, Mutex, OnceLock};
    use std::time::Duration;

    unsafe extern "C" {
        fn officekit_color_sampler_show(callback: extern "C" fn(i32, f64, f64, f64, f64));
    }

    type Reply = Result<Option<SampledColor>, &'static str>;
    static PENDING: OnceLock<Mutex<Option<mpsc::Sender<Reply>>>> = OnceLock::new();

    fn pending() -> &'static Mutex<Option<mpsc::Sender<Reply>>> {
        PENDING.get_or_init(|| Mutex::new(None))
    }

    extern "C" fn on_sample(status: i32, red: f64, green: f64, blue: f64, alpha: f64) {
        let sender = pending().lock().ok().and_then(|mut slot| slot.take());
        if let Some(sender) = sender {
            let _ = sender.send(sampled_color(status, [red, green, blue, alpha]));
        }
    }

    pub fn sample() -> Result<Option<SampledColor>, String> {
        let receiver = {
            let mut slot = pending()
                .lock()
                .map_err(|_| "Pick from screen is unavailable.".to_string())?;
            if slot.is_some() {
                return Err("Pick from screen is already open.".to_string());
            }
            let (sender, receiver) = mpsc::channel();
            *slot = Some(sender);
            receiver
        };
        unsafe { officekit_color_sampler_show(on_sample) };
        let reply = receiver.recv_timeout(Duration::from_secs(SAMPLER_TIMEOUT_SECONDS));
        if let Ok(mut slot) = pending().lock() {
            slot.take();
        }
        match reply {
            Ok(result) => result.map_err(str::to_string),
            Err(_) => Ok(None),
        }
    }
}

/// Shows the macOS colour sampler and waits for the user to click a colour or press Esc.
#[tauri::command]
pub async fn color_sample_screen() -> Result<Option<SampledColor>, String> {
    #[cfg(target_os = "macos")]
    {
        tauri::async_runtime::spawn_blocking(native::sample)
            .await
            .map_err(|_| "Pick from screen is unavailable.".to_string())?
    }
    #[cfg(not(target_os = "macos"))]
    {
        Err("Pick from screen needs macOS.".to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_pick_becomes_8_bit_srgb_with_opacity() {
        assert_eq!(
            sampled_color(1, [31.0 / 255.0, 111.0 / 255.0, 235.0 / 255.0, 1.0]),
            Ok(Some(SampledColor {
                red: 31,
                green: 111,
                blue: 235,
                alpha: 1.0
            }))
        );
    }

    #[test]
    fn channels_outside_the_unit_range_are_clamped() {
        assert_eq!(
            sampled_color(1, [-0.2, 1.4, 0.5, 0.5004]),
            Ok(Some(SampledColor {
                red: 0,
                green: 255,
                blue: 128,
                alpha: 0.5
            }))
        );
    }

    #[test]
    fn esc_is_no_colour_and_bad_values_are_an_error() {
        assert_eq!(sampled_color(0, [0.0; 4]), Ok(None));
        assert!(sampled_color(2, [0.0; 4]).is_err());
        assert!(sampled_color(1, [f64::NAN, 0.0, 0.0, 1.0]).is_err());
        assert!(sampled_color(1, [0.0, f64::INFINITY, 0.0, 1.0]).is_err());
    }

    #[test]
    fn the_colour_serialises_in_camel_case() {
        let json = serde_json::to_string(&SampledColor {
            red: 1,
            green: 2,
            blue: 3,
            alpha: 0.5,
        })
        .unwrap();
        assert_eq!(json, r#"{"red":1,"green":2,"blue":3,"alpha":0.5}"#);
    }
}
