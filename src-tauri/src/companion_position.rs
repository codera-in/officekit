//! Where the reminder card was dragged (approved 2026-12-05, item 7). The card opens where it was last left, if that
//! spot is still on a screen and the corner setting has not changed since. Otherwise it opens in its corner, as before.
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

const FILE: &str = "companion-position.json";
const MAX_BYTES: u64 = 512;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SavedPosition {
    pub x: i32,
    pub y: i32,
    /// The corner setting the card was placed under. A different corner now means the saved spot is ignored.
    pub corner: String,
}

pub fn path_in(dir: &Path) -> PathBuf {
    dir.join(FILE)
}

/// Reads the saved spot. A missing, oversized, or malformed file means "no saved spot", never an error.
pub fn load(dir: &Path) -> Option<SavedPosition> {
    let path = path_in(dir);
    let metadata = std::fs::metadata(&path).ok()?;
    if !metadata.is_file() || metadata.len() > MAX_BYTES {
        return None;
    }
    let text = std::fs::read_to_string(&path).ok()?;
    let saved: SavedPosition = serde_json::from_str(&text).ok()?;
    let corner_ok = matches!(
        saved.corner.as_str(),
        "top-left" | "top-right" | "bottom-left" | "bottom-right"
    );
    if corner_ok {
        Some(saved)
    } else {
        None
    }
}

/// Writes the spot through a temporary file, so a crash never leaves a half-written file behind.
pub fn save(dir: &Path, saved: &SavedPosition) -> std::io::Result<()> {
    std::fs::create_dir_all(dir)?;
    let text =
        serde_json::to_string(saved).map_err(|error| std::io::Error::other(error.to_string()))?;
    let temp = dir.join(format!("{FILE}.tmp"));
    std::fs::write(&temp, text)?;
    std::fs::rename(&temp, path_in(dir))
}

/// Whether a window of `width` x `height` at (`x`, `y`) overlaps any screen in `screens` (x, y, width, height).
pub fn fits_on_screen(
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    screens: &[(i32, i32, u32, u32)],
) -> bool {
    let right = x.saturating_add(width as i32);
    let bottom = y.saturating_add(height as i32);
    screens.iter().any(|&(sx, sy, sw, sh)| {
        let screen_right = sx.saturating_add(sw as i32);
        let screen_bottom = sy.saturating_add(sh as i32);
        x < screen_right && right > sx && y < screen_bottom && bottom > sy
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(name: &str) -> PathBuf {
        std::env::temp_dir().join(format!("officekit-companion-{name}-{}", std::process::id()))
    }

    #[test]
    fn a_saved_spot_round_trips() {
        let dir = scratch("round-trip");
        let saved = SavedPosition {
            x: 1200,
            y: 80,
            corner: "bottom-right".into(),
        };
        save(&dir, &saved).unwrap();
        assert_eq!(load(&dir), Some(saved));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_missing_or_broken_file_means_no_saved_spot() {
        let dir = scratch("missing");
        assert_eq!(load(&dir), None);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(path_in(&dir), "not json").unwrap();
        assert_eq!(load(&dir), None);
        std::fs::write(path_in(&dir), r#"{"x":1,"y":2,"corner":"middle"}"#).unwrap();
        assert_eq!(load(&dir), None, "an unknown corner is refused");
        std::fs::write(path_in(&dir), vec![b' '; (MAX_BYTES + 1) as usize]).unwrap();
        assert_eq!(load(&dir), None, "an oversized file is refused");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_spot_on_a_screen_that_is_gone_is_not_used() {
        let screens = [(0, 0, 1440, 900)];
        assert!(fits_on_screen(100, 100, 380, 240, &screens));
        // On a second display that was unplugged: nothing overlaps, so the corner is used instead.
        assert!(!fits_on_screen(3000, 100, 380, 240, &screens));
        // Partly visible at the edge still counts as on screen.
        assert!(fits_on_screen(1300, 800, 380, 240, &screens));
        // Exactly touching the edge does not.
        assert!(!fits_on_screen(1440, 0, 380, 240, &screens));
    }

    #[test]
    fn extreme_coordinates_do_not_overflow() {
        assert!(!fits_on_screen(
            i32::MAX,
            i32::MAX,
            380,
            240,
            &[(0, 0, 1440, 900)]
        ));
        assert!(!fits_on_screen(
            i32::MIN,
            i32::MIN,
            380,
            240,
            &[(0, 0, 1440, 900)]
        ));
    }
}
