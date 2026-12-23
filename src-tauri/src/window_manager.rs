//! Rectangle-style window management for other apps' windows. Layout math lives here; the
//! native layer only reads and sets the focused window's frame through Accessibility.

use std::collections::{BTreeMap, HashMap};

pub const ACTION_PREFIX: &str = "window.";
const MAX_RESTORE_ENTRIES: usize = 32;
const MAX_SCREENS: usize = 16;
const RESIZE_STEP_PERCENT: i64 = 5;
const MIN_WINDOW_PERCENT: i64 = 25;
/// Apps round or snap the size they are given; frames this close count as the same.
const FRAME_TOLERANCE: i64 = 2;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Rect {
    pub x: i64,
    pub y: i64,
    pub w: i64,
    pub h: i64,
}

impl Rect {
    pub const fn new(x: i64, y: i64, w: i64, h: i64) -> Self {
        Self { x, y, w, h }
    }
    fn right(self) -> i64 {
        self.x + self.w
    }
    fn bottom(self) -> i64 {
        self.y + self.h
    }
    fn center(self) -> (i64, i64) {
        (self.x + self.w / 2, self.y + self.h / 2)
    }
    fn near(self, other: Rect) -> bool {
        (self.x - other.x).abs() <= FRAME_TOLERANCE
            && (self.y - other.y).abs() <= FRAME_TOLERANCE
            && (self.w - other.w).abs() <= FRAME_TOLERANCE
            && (self.h - other.h).abs() <= FRAME_TOLERANCE
    }
    fn overlap_area(self, other: Rect) -> i64 {
        let width = (self.right().min(other.right()) - self.x.max(other.x)).max(0);
        let height = (self.bottom().min(other.bottom()) - self.y.max(other.y)).max(0);
        width * height
    }
}

/// Layout names, in the order shown in the shortcut editor. Actions are `window.<name>`.
pub const LAYOUTS: &[&str] = &[
    "left-half",
    "right-half",
    "top-half",
    "bottom-half",
    "top-left",
    "top-right",
    "bottom-left",
    "bottom-right",
    "maximize",
    "center",
    "first-third",
    "center-third",
    "last-third",
    "first-two-thirds",
    "last-two-thirds",
    "center-half",
    "almost-maximize",
    "maximize-height",
    "larger",
    "smaller",
    "move-left",
    "move-right",
    "move-up",
    "move-down",
    "restore",
    "next-display",
    "previous-display",
    "center-two-thirds",
    "first-fourth",
    "second-fourth",
    "third-fourth",
    "last-fourth",
    "first-three-fourths",
    "center-three-fourths",
    "last-three-fourths",
    "top-left-sixth",
    "top-center-sixth",
    "top-right-sixth",
    "bottom-left-sixth",
    "bottom-center-sixth",
    "bottom-right-sixth",
];

/// Rectangle's default shortcuts: (layout, macOS key code, modifier mask ⌃=1 ⌥=2 ⇧=4 ⌘=8).
/// The menu bar menu's groups, in order; a titled group opens as its own submenu. The names are
/// the Settings page's (`assets/officekit-global-desktop.js`), which a test compares.
pub const MENU_GROUPS: &[(&str, &[(&str, &str)])] = &[
    (
        "",
        &[
            ("left-half", "Left half"),
            ("right-half", "Right half"),
            ("top-half", "Top half"),
            ("bottom-half", "Bottom half"),
            ("center-half", "Center half"),
        ],
    ),
    (
        "",
        &[
            ("top-left", "Top left"),
            ("top-right", "Top right"),
            ("bottom-left", "Bottom left"),
            ("bottom-right", "Bottom right"),
        ],
    ),
    (
        "",
        &[
            ("first-third", "First third"),
            ("center-third", "Center third"),
            ("last-third", "Last third"),
            ("first-two-thirds", "First two thirds"),
            ("center-two-thirds", "Center two thirds"),
            ("last-two-thirds", "Last two thirds"),
        ],
    ),
    (
        "",
        &[
            ("maximize", "Maximize"),
            ("almost-maximize", "Almost maximize"),
            ("maximize-height", "Maximize height"),
            ("center", "Center"),
            ("larger", "Larger"),
            ("smaller", "Smaller"),
            ("restore", "Restore"),
        ],
    ),
    (
        "",
        &[
            ("next-display", "Next display"),
            ("previous-display", "Previous display"),
        ],
    ),
    (
        "Fourths",
        &[
            ("first-fourth", "First fourth"),
            ("second-fourth", "Second fourth"),
            ("third-fourth", "Third fourth"),
            ("last-fourth", "Last fourth"),
            ("first-three-fourths", "First three fourths"),
            ("center-three-fourths", "Center three fourths"),
            ("last-three-fourths", "Last three fourths"),
        ],
    ),
    (
        "Sixths",
        &[
            ("top-left-sixth", "Top left sixth"),
            ("top-center-sixth", "Top center sixth"),
            ("top-right-sixth", "Top right sixth"),
            ("bottom-left-sixth", "Bottom left sixth"),
            ("bottom-center-sixth", "Bottom center sixth"),
            ("bottom-right-sixth", "Bottom right sixth"),
        ],
    ),
    (
        "Move",
        &[
            ("move-left", "Move left"),
            ("move-right", "Move right"),
            ("move-up", "Move up"),
            ("move-down", "Move down"),
        ],
    ),
];

pub const PICTURE_SIZE: (u32, u32) = (44, 32);

/// The menu's small picture of a layout as RGBA: a screen outline with the window's place filled,
/// in a gray that reads on a light and a dark menu.
pub fn layout_picture(name: &str) -> Vec<u8> {
    let (width, height) = (i64::from(PICTURE_SIZE.0), i64::from(PICTURE_SIZE.1));
    let screen = Rect::new(4, 4, width - 8, height - 8);
    let middle = Rect::new(12, 9, width - 24, height - 18);
    let tile = match name {
        "next-display" => Rect::new(screen.x + screen.w / 2 + 2, 4, screen.w / 2 - 2, screen.h),
        "previous-display" => Rect::new(screen.x, 4, screen.w / 2 - 2, screen.h),
        "larger" => Rect::new(8, 7, width - 16, height - 14),
        "smaller" => Rect::new(15, 11, width - 30, height - 22),
        name if name.starts_with("move-") => {
            let step = |ahead: &str, back: &str, by: i64| {
                by * (i64::from(name.ends_with(ahead)) - i64::from(name.ends_with(back)))
            };
            Rect::new(
                middle.x + step("right", "left", 8),
                middle.y + step("down", "up", 5),
                middle.w,
                middle.h,
            )
        }
        name => layout(name, screen, middle, 0).unwrap_or(middle),
    };
    let displays = name.ends_with("-display");
    let mut pixels = Vec::with_capacity((width * height * 4) as usize);
    for y in 0..height {
        for x in 0..width {
            let edge = x < 2 || y < 2 || x >= width - 2 || y >= height - 2;
            let corner = (x < 2 || x >= width - 2) && (y < 2 || y >= height - 2);
            let between = displays && (x - width / 2).abs() <= 1;
            let filled = x >= tile.x && x < tile.right() && y >= tile.y && y < tile.bottom();
            let alpha = match (filled, (edge && !corner) || between) {
                (true, _) => 255,
                (_, true) => 150,
                _ => 0,
            };
            pixels.extend_from_slice(&[142, 142, 147, alpha]);
        }
    }
    pixels
}

/// Layouts missing here (center half, almost maximize, move) start unassigned.
pub const DEFAULT_SHORTCUTS: &[(&str, u16, u8)] = &[
    ("left-half", 123, 0b0011),
    ("right-half", 124, 0b0011),
    ("top-half", 126, 0b0011),
    ("bottom-half", 125, 0b0011),
    ("top-left", 32, 0b0011),
    ("top-right", 34, 0b0011),
    ("bottom-left", 38, 0b0011),
    ("bottom-right", 40, 0b0011),
    ("maximize", 36, 0b0011),
    ("center", 8, 0b0011),
    ("first-third", 2, 0b0011),
    ("center-third", 3, 0b0011),
    ("last-third", 5, 0b0011),
    ("first-two-thirds", 14, 0b0011),
    ("center-two-thirds", 15, 0b0011),
    ("last-two-thirds", 17, 0b0011),
    ("maximize-height", 126, 0b0111),
    ("larger", 24, 0b0011),
    ("smaller", 27, 0b0011),
    ("restore", 51, 0b0011),
    ("next-display", 124, 0b1011),
    ("previous-display", 123, 0b1011),
];

pub fn action_name(layout: &str) -> String {
    format!("{ACTION_PREFIX}{layout}")
}

pub fn layout_of(action: &str) -> Option<&'static str> {
    let name = action.strip_prefix(ACTION_PREFIX)?;
    LAYOUTS.iter().copied().find(|layout| *layout == name)
}

/// Layouts that tile the screen, so the configured gap applies to them.
fn uses_gap(layout: &str) -> bool {
    !matches!(
        layout,
        "center" | "almost-maximize" | "maximize-height" | "larger" | "smaller" | "restore"
    ) && !layout.starts_with("move-")
        && !layout.ends_with("-display")
}

/// Insets a tile: the full gap against the screen edge and half a gap against a neighbour.
fn apply_gap(tile: Rect, area: Rect, gap: i64) -> Rect {
    if gap <= 0 {
        return tile;
    }
    let inset = |touches_edge: bool| if touches_edge { gap } else { gap / 2 };
    let left = inset(tile.x == area.x);
    let top = inset(tile.y == area.y);
    let right = inset(tile.right() == area.right());
    let bottom = inset(tile.bottom() == area.bottom());
    let width = (tile.w - left - right).max(1);
    let height = (tile.h - top - bottom).max(1);
    Rect::new(tile.x + left, tile.y + top, width, height)
}

fn centered(width: i64, height: i64, area: Rect) -> Rect {
    Rect::new(
        area.x + (area.w - width) / 2,
        area.y + (area.h - height) / 2,
        width,
        height,
    )
}

/// The frame a layout gives `current` inside `area`; None for non-layout actions (restore, displays).
pub fn layout(name: &str, area: Rect, current: Rect, gap: i64) -> Option<Rect> {
    let part = |from: i64, to: i64, of: i64| {
        let left = area.x + area.w * from / of;
        Rect::new(left, area.y, area.x + area.w * to / of - left, area.h)
    };
    let col = |from: i64, to: i64| part(from, to, 6);
    let half_w = area.w / 2;
    let half_h = area.h / 2;
    let sixth = |column: i64, bottom: bool| {
        let tile = col(column * 2, column * 2 + 2);
        if bottom {
            Rect::new(tile.x, area.y + half_h, tile.w, area.h - half_h)
        } else {
            Rect::new(tile.x, area.y, tile.w, half_h)
        }
    };
    let tile = match name {
        "left-half" => Rect::new(area.x, area.y, half_w, area.h),
        "right-half" => Rect::new(area.x + half_w, area.y, area.w - half_w, area.h),
        "top-half" => Rect::new(area.x, area.y, area.w, half_h),
        "bottom-half" => Rect::new(area.x, area.y + half_h, area.w, area.h - half_h),
        "top-left" => Rect::new(area.x, area.y, half_w, half_h),
        "top-right" => Rect::new(area.x + half_w, area.y, area.w - half_w, half_h),
        "bottom-left" => Rect::new(area.x, area.y + half_h, half_w, area.h - half_h),
        "bottom-right" => Rect::new(
            area.x + half_w,
            area.y + half_h,
            area.w - half_w,
            area.h - half_h,
        ),
        "maximize" => area,
        "first-third" => col(0, 2),
        "center-third" => col(2, 4),
        "last-third" => col(4, 6),
        "first-two-thirds" => col(0, 4),
        "center-two-thirds" => col(1, 5),
        "last-two-thirds" => col(2, 6),
        "first-fourth" => part(0, 1, 4),
        "second-fourth" => part(1, 2, 4),
        "third-fourth" => part(2, 3, 4),
        "last-fourth" => part(3, 4, 4),
        "first-three-fourths" => part(0, 3, 4),
        "center-three-fourths" => part(1, 7, 8),
        "last-three-fourths" => part(1, 4, 4),
        "top-left-sixth" => sixth(0, false),
        "top-center-sixth" => sixth(1, false),
        "top-right-sixth" => sixth(2, false),
        "bottom-left-sixth" => sixth(0, true),
        "bottom-center-sixth" => sixth(1, true),
        "bottom-right-sixth" => sixth(2, true),
        "center-half" => Rect::new(area.x + (area.w - half_w) / 2, area.y, half_w, area.h),
        "center" => {
            let width = current.w.min(area.w);
            let height = current.h.min(area.h);
            return Some(centered(width, height, area));
        }
        "almost-maximize" => {
            return Some(centered(area.w * 9 / 10, area.h * 9 / 10, area));
        }
        "maximize-height" => {
            return Some(Rect::new(current.x, area.y, current.w, area.h));
        }
        "larger" | "smaller" => {
            let step = if name == "larger" {
                RESIZE_STEP_PERCENT
            } else {
                -RESIZE_STEP_PERCENT
            };
            let min_w = area.w * MIN_WINDOW_PERCENT / 100;
            let min_h = area.h * MIN_WINDOW_PERCENT / 100;
            let width = (current.w + area.w * step * 2 / 100).clamp(min_w.min(current.w), area.w);
            let height = (current.h + area.h * step * 2 / 100).clamp(min_h.min(current.h), area.h);
            let x = (current.x - (width - current.w) / 2).clamp(area.x, area.right() - width);
            let y = (current.y - (height - current.h) / 2).clamp(area.y, area.bottom() - height);
            return Some(Rect::new(x, y, width, height));
        }
        "move-left" => return Some(Rect::new(area.x, current.y, current.w, current.h)),
        "move-right" => {
            return Some(Rect::new(
                area.right() - current.w,
                current.y,
                current.w,
                current.h,
            ));
        }
        "move-up" => return Some(Rect::new(current.x, area.y, current.w, current.h)),
        "move-down" => {
            return Some(Rect::new(
                current.x,
                area.bottom() - current.h,
                current.w,
                current.h,
            ));
        }
        _ => return None,
    };
    Some(if uses_gap(name) {
        apply_gap(tile, area, gap)
    } else {
        tile
    })
}

/// What pressing the same half's shortcut again does.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Repeat {
    #[default]
    Nothing,
    NextDisplay,
    CycleSize,
}

fn is_half(name: &str) -> bool {
    matches!(
        name,
        "left-half" | "right-half" | "top-half" | "bottom-half"
    )
}

/// A half at the size its `step`th repeat gives: a half, two thirds, then a third.
fn cycled_half(name: &str, step: u8, area: Rect, gap: i64) -> Rect {
    let (parts, of) = [(1, 2), (2, 3), (1, 3)][usize::from(step % 3)];
    let (w, h) = (area.w * parts / of, area.h * parts / of);
    let tile = match name {
        "right-half" => Rect::new(area.right() - w, area.y, w, area.h),
        "top-half" => Rect::new(area.x, area.y, area.w, h),
        "bottom-half" => Rect::new(area.x, area.bottom() - h, area.w, h),
        _ => Rect::new(area.x, area.y, w, area.h),
    };
    apply_gap(tile, area, gap)
}

/// Slides a window that would not shrink enough back onto its screen.
fn kept_on_screen(window: Rect, area: Rect) -> Rect {
    Rect::new(
        window.x.min(area.right() - window.w).max(area.x),
        window.y.min(area.bottom() - window.h).max(area.y),
        window.w,
        window.h,
    )
}

/// Screens ordered left to right, then top to bottom, like Rectangle's display cycling.
pub fn sort_screens(screens: &[Rect]) -> Vec<Rect> {
    let mut sorted: Vec<Rect> = screens.iter().copied().take(MAX_SCREENS).collect();
    sorted.sort_by_key(|screen| (screen.x, screen.y));
    sorted
}

/// Index of the screen holding most of the window, or the nearest one when it is off every screen.
pub fn screen_index(window: Rect, screens: &[Rect]) -> Option<usize> {
    let most_overlap = screens
        .iter()
        .enumerate()
        .map(|(index, screen)| (index, window.overlap_area(*screen)))
        .filter(|(_, overlap)| *overlap > 0)
        .max_by_key(|(_, overlap)| *overlap);
    if let Some((index, _)) = most_overlap {
        return Some(index);
    }
    let (cx, cy) = window.center();
    screens
        .iter()
        .enumerate()
        .min_by_key(|(_, screen)| {
            let (sx, sy) = screen.center();
            (cx - sx).abs() + (cy - sy).abs()
        })
        .map(|(index, _)| index)
}

/// Moves a window to another screen, keeping its position and size relative to the screen.
pub fn move_between_screens(window: Rect, from: Rect, to: Rect) -> Rect {
    let scale = |value: i64, source: i64, target: i64| {
        if source <= 0 {
            0
        } else {
            value * target / source
        }
    };
    let width = scale(window.w, from.w, to.w).clamp(1, to.w.max(1));
    let height = scale(window.h, from.h, to.h).clamp(1, to.h.max(1));
    let x = to.x + scale(window.x - from.x, from.w, to.w);
    let y = to.y + scale(window.y - from.y, from.h, to.h);
    Rect::new(
        x.clamp(to.x, (to.right() - width).max(to.x)),
        y.clamp(to.y, (to.bottom() - height).max(to.y)),
        width,
        height,
    )
}

/// The parts of a screen's edge a window can be dropped on, clockwise from the top left.
pub const SNAP_AREAS: &[&str] = &[
    "top-left",
    "top",
    "top-right",
    "right",
    "bottom-right",
    "bottom",
    "bottom-left",
    "left",
];
/// An area that snaps nothing.
pub const SNAP_NONE: &str = "none";
/// Top or bottom edge: the third under the cursor.
pub const SNAP_THIRDS: &str = "thirds";
/// Left or right edge: that half, or the top or bottom half near the edge's ends.
pub const SNAP_SIDE: &str = "side";

pub fn default_snap_areas() -> BTreeMap<String, String> {
    [
        ("top-left", "top-left"),
        ("top", "maximize"),
        ("top-right", "top-right"),
        ("right", SNAP_SIDE),
        ("bottom-right", "bottom-right"),
        ("bottom", SNAP_THIRDS),
        ("bottom-left", "bottom-left"),
        ("left", SNAP_SIDE),
    ]
    .into_iter()
    .map(|(area, layout)| (area.to_string(), layout.to_string()))
    .collect()
}

/// Whether an area may hold this choice. Moves, resizes and display jumps make no sense as a drop.
pub fn valid_snap_choice(area: &str, choice: &str) -> bool {
    match choice {
        SNAP_NONE => true,
        SNAP_THIRDS => matches!(area, "top" | "bottom"),
        SNAP_SIDE => matches!(area, "left" | "right"),
        layout => {
            LAYOUTS.contains(&layout)
                && (uses_gap(layout) || matches!(layout, "center" | "almost-maximize"))
        }
    }
}

/// The edge or corner of `screen` the cursor has reached.
pub fn snap_area(cursor: (i64, i64), screen: Rect, edge: i64, corner: i64) -> Option<&'static str> {
    let (x, y) = cursor;
    if x < screen.x || y < screen.y || x >= screen.right() || y >= screen.bottom() {
        return None;
    }
    let (left, right) = (x - screen.x, screen.right() - 1 - x);
    let (top, bottom) = (y - screen.y, screen.bottom() - 1 - y);
    if left.min(right).min(top).min(bottom) >= edge {
        return None;
    }
    Some(
        match (left < corner, right < corner, top < corner, bottom < corner) {
            (true, _, true, _) => "top-left",
            (_, true, true, _) => "top-right",
            (true, _, _, true) => "bottom-left",
            (_, true, _, true) => "bottom-right",
            _ if left < edge => "left",
            _ if right < edge => "right",
            _ if top < edge => "top",
            _ => "bottom",
        },
    )
}

/// The layout a dragged window snaps to with the cursor here, from the user's snap areas.
pub fn cursor_snap_layout(
    cursor: (i64, i64),
    screen: Rect,
    edge: i64,
    corner: i64,
    areas: &BTreeMap<String, String>,
) -> Option<&'static str> {
    let area = snap_area(cursor, screen, edge, corner)?;
    match areas.get(area)?.as_str() {
        SNAP_NONE => None,
        SNAP_THIRDS => Some(match (cursor.0 - screen.x) * 3 / screen.w.max(1) {
            0 => "first-third",
            1 => "center-third",
            _ => "last-third",
        }),
        SNAP_SIDE => Some(if cursor.1 - screen.y < SIDE_END_ZONE.min(screen.h / 6) {
            "top-half"
        } else if screen.bottom() - 1 - cursor.1 < SIDE_END_ZONE.min(screen.h / 6) {
            "bottom-half"
        } else if area == "left" {
            "left-half"
        } else {
            "right-half"
        }),
        choice => LAYOUTS.iter().copied().find(|layout| *layout == choice),
    }
}

// ---------------------------------------------------------------------------
// Applying layouts to the focused window
// ---------------------------------------------------------------------------

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FocusedWindow {
    pub pid: i32,
    pub bundle_id: String,
    pub frame: Rect,
    /// Visible area of each display (no menu bar or Dock).
    pub screens: Vec<Rect>,
    /// Full frame of each display, in the same order as `screens`.
    pub frames: Vec<Rect>,
    pub resizable: bool,
    pub fullscreen: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum WindowError {
    NoAccessibility,
    NoWindow,
    Failed,
}

pub trait WindowBackend {
    fn focused(&mut self) -> Result<FocusedWindow, WindowError>;
    /// Moves the window and returns the frame it really took: apps may refuse or round a size.
    fn set_frame(&mut self, pid: i32, frame: Rect) -> Result<Rect, WindowError>;
    fn move_pointer(&mut self, _to: (i64, i64)) {}
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct WindowOptions {
    pub gap: i64,
    pub skip_apps: Vec<String>,
    pub repeat: Repeat,
    /// The pointer goes along when a window moves to another display.
    pub move_pointer: bool,
    /// Dragging a snapped window away gives it back the size it had before.
    pub restore_on_drag: bool,
    pub snap_areas: BTreeMap<String, String>,
}

impl Default for WindowOptions {
    fn default() -> Self {
        Self {
            gap: 0,
            skip_apps: Vec::new(),
            repeat: Repeat::Nothing,
            move_pointer: false,
            restore_on_drag: true,
            snap_areas: default_snap_areas(),
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Outcome {
    Applied(Rect),
    Unchanged,
    Skipped,
    Refused(&'static str),
}

#[derive(Clone, Debug)]
struct Placed {
    original: Rect,
    applied: Rect,
    layout: String,
    step: u8,
}

/// Remembers each window's frame from before our last move so Restore can undo it, and what that
/// move was so the same shortcut pressed again can be told apart.
#[derive(Default)]
pub struct History {
    entries: HashMap<i32, Placed>,
    order: Vec<i32>,
}

impl History {
    fn remember(&mut self, pid: i32, placed: Placed) {
        if self.entries.insert(pid, placed).is_none() {
            self.order.push(pid);
            if self.order.len() > MAX_RESTORE_ENTRIES {
                let oldest = self.order.remove(0);
                self.entries.remove(&oldest);
            }
        }
    }

    /// The last move, if the window still is where that move left it.
    fn placed(&self, pid: i32, frame: Rect) -> Option<&Placed> {
        self.entries
            .get(&pid)
            .filter(|placed| placed.applied.near(frame))
    }

    fn forget(&mut self, pid: i32) {
        self.entries.remove(&pid);
        self.order.retain(|known| *known != pid);
    }
}

/// Gives a snapped window that is being dragged away its earlier size, kept under the cursor.
/// Returns the new frame, or None when it was not snapped by us.
pub fn restore_dragged(
    history: &mut History,
    backend: &mut impl WindowBackend,
    pressed: &FocusedWindow,
    now: Rect,
    cursor: (i64, i64),
) -> Option<Rect> {
    let original = history.placed(pressed.pid, pressed.frame)?.original;
    history.forget(pressed.pid);
    let along = (cursor.0 - now.x).clamp(0, now.w);
    let x = cursor.0 - along * original.w / now.w.max(1);
    backend
        .set_frame(pressed.pid, Rect::new(x, now.y, original.w, original.h))
        .ok()
}

pub fn apply(
    history: &mut History,
    backend: &mut impl WindowBackend,
    layout_name: &str,
    options: &WindowOptions,
) -> Result<Outcome, WindowError> {
    let window = backend.focused()?;
    apply_to_window(history, backend, &window, layout_name, options, None)
}

/// Applies a layout to an already-read window. `area` picks the screen to lay out on (the one
/// under the cursor when dragging); otherwise the screen holding most of the window is used.
pub fn apply_to_window(
    history: &mut History,
    backend: &mut impl WindowBackend,
    window: &FocusedWindow,
    layout_name: &str,
    options: &WindowOptions,
    area: Option<Rect>,
) -> Result<Outcome, WindowError> {
    if options
        .skip_apps
        .iter()
        .any(|skipped| skipped.eq_ignore_ascii_case(&window.bundle_id))
    {
        return Ok(Outcome::Skipped);
    }
    if window.fullscreen {
        return Ok(Outcome::Refused(
            "Full-screen windows can't be moved. Exit full screen first.",
        ));
    }
    if !window.resizable && layout_name != "restore" {
        return Ok(Outcome::Refused(
            "This window can't be resized, so it was left alone.",
        ));
    }
    let screens = sort_screens(&window.screens);
    let preferred = area.and_then(|area| screens.iter().position(|screen| *screen == area));
    let Some(index) = preferred.or_else(|| screen_index(window.frame, &screens)) else {
        return Err(WindowError::NoWindow);
    };
    let before = history.placed(window.pid, window.frame).cloned();
    let repeats = before
        .as_ref()
        .filter(|placed| placed.layout == layout_name && is_half(layout_name));
    let mut destination = index;
    let mut step = 0;
    let target = match layout_name {
        "restore" => match &before {
            Some(placed) => placed.original,
            None => return Ok(Outcome::Unchanged),
        },
        "next-display" | "previous-display" => {
            if screens.len() < 2 {
                return Ok(Outcome::Refused("There is only one display."));
            }
            let count = screens.len();
            destination = if layout_name == "next-display" {
                (index + 1) % count
            } else {
                (index + count - 1) % count
            };
            let maximized = layout("maximize", screens[index], window.frame, options.gap)
                .is_some_and(|full| full.near(window.frame));
            if maximized {
                layout("maximize", screens[destination], window.frame, options.gap)
                    .unwrap_or(screens[destination])
            } else {
                move_between_screens(window.frame, screens[index], screens[destination])
            }
        }
        name => match (repeats, options.repeat) {
            (Some(placed), Repeat::CycleSize) => {
                step = (placed.step + 1) % 3;
                cycled_half(name, step, screens[index], options.gap)
            }
            (Some(_), Repeat::NextDisplay) if screens.len() > 1 => {
                // Left goes on leftwards and arrives on the right half of the next display.
                let count = screens.len();
                let (to, half) = match name {
                    "left-half" => ((index + count - 1) % count, "right-half"),
                    "right-half" => ((index + 1) % count, "left-half"),
                    other => ((index + 1) % count, other),
                };
                destination = to;
                match layout(half, screens[to], window.frame, options.gap) {
                    Some(frame) => frame,
                    None => return Ok(Outcome::Unchanged),
                }
            }
            _ => match layout(name, screens[index], window.frame, options.gap) {
                Some(frame) => frame,
                None => return Ok(Outcome::Unchanged),
            },
        },
    };
    let original = before.map_or(window.frame, |placed| placed.original);
    let placed = |applied| Placed {
        original,
        applied,
        layout: layout_name.to_string(),
        step,
    };
    if target.near(window.frame) {
        if layout_name != "restore" {
            history.remember(window.pid, placed(window.frame));
        }
        return Ok(Outcome::Unchanged);
    }
    let mut landed = backend.set_frame(window.pid, target)?;
    if layout_name == "restore" {
        history.forget(window.pid);
        return Ok(Outcome::Applied(landed));
    }
    let kept = kept_on_screen(landed, screens[destination]);
    if !kept.near(landed) {
        landed = backend.set_frame(window.pid, kept)?;
    }
    if destination != index && options.move_pointer {
        backend.move_pointer(landed.center());
    }
    history.remember(window.pid, placed(landed));
    Ok(Outcome::Applied(landed))
}

// ---------------------------------------------------------------------------
// Drag to edge
// ---------------------------------------------------------------------------

const DRAG_START_DISTANCE: i64 = 4;
const EDGE_ZONE: i64 = 5;
const CORNER_ZONE: i64 = 40;
/// How far from its ends a side edge stands for the top or bottom half.
const SIDE_END_ZONE: i64 = 145;
const SIZE_TOLERANCE: i64 = 2;
/// Drag events to wait for the window to start following the cursor before treating the press as not a title-bar drag.
const DRAG_MOVE_RETRIES: u8 = 12;

/// What the snap preview overlay should do after a mouse event.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Preview {
    Unchanged,
    Show(Rect),
    Hide,
}

/// A layout chosen by a drag, and the display area it is laid out on.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DragDrop {
    pub window: FocusedWindow,
    pub layout: &'static str,
    pub area: Rect,
}

#[derive(Default)]
enum Phase {
    #[default]
    Idle,
    Pressed {
        origin: (i64, i64),
        window: Option<FocusedWindow>,
        attempts: u8,
    },
    Dragging {
        window: FocusedWindow,
        zone: Option<(&'static str, Rect)>,
    },
    Ignored,
}

/// Tells a title-bar drag from other mouse drags and tracks the edge zone under the cursor.
#[derive(Default)]
pub struct DragTracker {
    phase: Phase,
}

impl DragTracker {
    pub fn on_down(&mut self, cursor: (i64, i64), window: Option<FocusedWindow>) {
        self.phase = Phase::Pressed {
            origin: cursor,
            window,
            attempts: 0,
        };
    }

    pub fn on_move(
        &mut self,
        cursor: (i64, i64),
        read_window: &mut dyn FnMut() -> Option<FocusedWindow>,
        options: &WindowOptions,
    ) -> Preview {
        match &self.phase {
            Phase::Idle | Phase::Ignored => Preview::Unchanged,
            Phase::Pressed {
                origin,
                window,
                attempts,
            } => {
                let moved = (cursor.0 - origin.0).abs().max((cursor.1 - origin.1).abs());
                if moved < DRAG_START_DISTANCE {
                    return Preview::Unchanged;
                }
                let (origin, start, attempts) = (*origin, window.clone(), *attempts);
                self.phase = Phase::Ignored;
                let (Some(start), Some(now)) = (start, read_window()) else {
                    return Preview::Unchanged;
                };
                let same_size = (now.frame.w - start.frame.w).abs() <= SIZE_TOLERANCE
                    && (now.frame.h - start.frame.h).abs() <= SIZE_TOLERANCE;
                let not_moved_yet = (now.frame.x, now.frame.y) == (start.frame.x, start.frame.y);
                if now.pid == start.pid
                    && same_size
                    && not_moved_yet
                    && attempts < DRAG_MOVE_RETRIES
                {
                    // The window follows the cursor a moment later; look again on the next event.
                    self.phase = Phase::Pressed {
                        origin,
                        window: Some(start),
                        attempts: attempts + 1,
                    };
                    return Preview::Unchanged;
                }
                let dragged_by_title_bar = now.pid == start.pid && !not_moved_yet && same_size;
                let skipped = options
                    .skip_apps
                    .iter()
                    .any(|app| app.eq_ignore_ascii_case(&now.bundle_id));
                if !dragged_by_title_bar || skipped || !now.resizable || now.fullscreen {
                    return Preview::Unchanged;
                }
                self.phase = Phase::Dragging {
                    window: now,
                    zone: None,
                };
                self.on_move(cursor, read_window, options)
            }
            Phase::Dragging { window, zone } => {
                let next = Self::zone_at(cursor, window, &options.snap_areas);
                if next == *zone {
                    return Preview::Unchanged;
                }
                let preview = match next {
                    Some((layout_name, area)) => {
                        match layout(layout_name, area, window.frame, options.gap) {
                            Some(target) => Preview::Show(target),
                            None => Preview::Hide,
                        }
                    }
                    None => Preview::Hide,
                };
                if let Phase::Dragging { zone, .. } = &mut self.phase {
                    *zone = next;
                }
                preview
            }
        }
    }

    fn zone_at(
        cursor: (i64, i64),
        window: &FocusedWindow,
        areas: &BTreeMap<String, String>,
    ) -> Option<(&'static str, Rect)> {
        if window.frames.len() != window.screens.len() {
            return None;
        }
        let index = window.frames.iter().position(|frame| {
            cursor.0 >= frame.x
                && cursor.0 < frame.right()
                && cursor.1 >= frame.y
                && cursor.1 < frame.bottom()
        })?;
        let frame = window.frames[index];
        let corner = CORNER_ZONE.min(frame.w / 6).min(frame.h / 6);
        cursor_snap_layout(cursor, frame, EDGE_ZONE, corner, areas)
            .map(|name| (name, window.screens[index]))
    }

    /// The window as it was when pressed, just as a title-bar drag of it begins.
    pub fn pressed(&self) -> Option<&FocusedWindow> {
        match &self.phase {
            Phase::Pressed { window, .. } => window.as_ref(),
            _ => None,
        }
    }

    /// The dragged window, once the press has become a title-bar drag.
    pub fn dragging(&mut self) -> Option<&mut FocusedWindow> {
        match &mut self.phase {
            Phase::Dragging { window, .. } => Some(window),
            _ => None,
        }
    }

    /// Ends the drag; returns the layout to apply when the button was released in an edge zone.
    pub fn on_up(&mut self) -> Option<DragDrop> {
        match std::mem::take(&mut self.phase) {
            Phase::Dragging {
                window,
                zone: Some((layout, area)),
            } => Some(DragDrop {
                window,
                layout,
                area,
            }),
            _ => None,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SCREEN: Rect = Rect::new(0, 25, 1200, 775);

    struct Fake {
        window: FocusedWindow,
        moves: Vec<(i32, Rect)>,
        fail: Option<WindowError>,
        /// The app rounds sizes down to this many points, as Terminal does.
        grid: i64,
        smallest: i64,
        pointer: Option<(i64, i64)>,
    }

    impl Fake {
        fn new(frame: Rect) -> Self {
            Self {
                window: FocusedWindow {
                    pid: 7,
                    bundle_id: "com.apple.Safari".into(),
                    frame,
                    screens: vec![SCREEN],
                    frames: vec![],
                    resizable: true,
                    fullscreen: false,
                },
                moves: Vec::new(),
                fail: None,
                grid: 1,
                smallest: 1,
                pointer: None,
            }
        }
    }

    impl WindowBackend for Fake {
        fn focused(&mut self) -> Result<FocusedWindow, WindowError> {
            match self.fail {
                Some(error) => Err(error),
                None => Ok(self.window.clone()),
            }
        }
        fn set_frame(&mut self, pid: i32, frame: Rect) -> Result<Rect, WindowError> {
            self.moves.push((pid, frame));
            let frame = Rect::new(
                frame.x,
                frame.y,
                frame.w.max(self.smallest) / self.grid * self.grid,
                frame.h / self.grid * self.grid,
            );
            self.window.frame = frame;
            Ok(frame)
        }
        fn move_pointer(&mut self, to: (i64, i64)) {
            self.pointer = Some(to);
        }
    }

    fn run(fake: &mut Fake, history: &mut History, name: &str) -> Outcome {
        apply(history, fake, name, &WindowOptions::default()).unwrap()
    }

    #[test]
    fn halves_quarters_and_maximize_tile_the_visible_area() {
        let cur = Rect::new(100, 100, 400, 300);
        assert_eq!(
            layout("left-half", SCREEN, cur, 0),
            Some(Rect::new(0, 25, 600, 775))
        );
        assert_eq!(
            layout("right-half", SCREEN, cur, 0),
            Some(Rect::new(600, 25, 600, 775))
        );
        assert_eq!(
            layout("top-half", SCREEN, cur, 0),
            Some(Rect::new(0, 25, 1200, 387))
        );
        assert_eq!(
            layout("bottom-half", SCREEN, cur, 0),
            Some(Rect::new(0, 412, 1200, 388))
        );
        assert_eq!(
            layout("top-left", SCREEN, cur, 0),
            Some(Rect::new(0, 25, 600, 387))
        );
        assert_eq!(
            layout("bottom-right", SCREEN, cur, 0),
            Some(Rect::new(600, 412, 600, 388))
        );
        assert_eq!(layout("maximize", SCREEN, cur, 0), Some(SCREEN));
        assert_eq!(layout("restore", SCREEN, cur, 0), None);
        assert_eq!(layout("unknown", SCREEN, cur, 0), None);
    }

    #[test]
    fn thirds_cover_the_width_without_gaps_or_overlap() {
        let cur = Rect::new(0, 0, 10, 10);
        let area = Rect::new(10, 0, 1000, 600);
        let first = layout("first-third", area, cur, 0).unwrap();
        let center = layout("center-third", area, cur, 0).unwrap();
        let last = layout("last-third", area, cur, 0).unwrap();
        assert_eq!((first.x, center.x, last.x), (10, 343, 676));
        assert_eq!(first.x + first.w, center.x);
        assert_eq!(center.x + center.w, last.x);
        assert_eq!(last.x + last.w, 1010);
        let two_first = layout("first-two-thirds", area, cur, 0).unwrap();
        let two_last = layout("last-two-thirds", area, cur, 0).unwrap();
        assert_eq!((two_first.x, two_first.x + two_first.w), (10, 676));
        assert_eq!((two_last.x, two_last.x + two_last.w), (343, 1010));
    }

    #[test]
    fn center_keeps_size_and_oversized_windows_are_shrunk_to_fit() {
        assert_eq!(
            layout("center", SCREEN, Rect::new(0, 0, 400, 300), 0),
            Some(Rect::new(400, 262, 400, 300))
        );
        assert_eq!(
            layout("center", SCREEN, Rect::new(0, 0, 5000, 5000), 0),
            Some(SCREEN)
        );
        assert_eq!(
            layout("center-half", SCREEN, Rect::new(0, 0, 1, 1), 0),
            Some(Rect::new(300, 25, 600, 775))
        );
        assert_eq!(
            layout("almost-maximize", SCREEN, Rect::new(0, 0, 1, 1), 0),
            Some(Rect::new(60, 64, 1080, 697))
        );
        assert_eq!(
            layout("maximize-height", SCREEN, Rect::new(50, 100, 400, 300), 0),
            Some(Rect::new(50, 25, 400, 775))
        );
    }

    #[test]
    fn larger_and_smaller_resize_around_the_center_within_bounds() {
        let cur = Rect::new(300, 200, 600, 400);
        let larger = layout("larger", SCREEN, cur, 0).unwrap();
        assert_eq!((larger.w, larger.h), (720, 477));
        assert_eq!((larger.x, larger.y), (240, 162));
        let smaller = layout("smaller", SCREEN, cur, 0).unwrap();
        assert_eq!((smaller.w, smaller.h), (480, 323));
        let huge = layout("larger", SCREEN, SCREEN, 0).unwrap();
        assert_eq!(huge, SCREEN);
        let tiny = Rect::new(500, 300, 100, 100);
        let shrunk = layout("smaller", SCREEN, tiny, 0).unwrap();
        assert!(shrunk.w <= tiny.w && shrunk.w >= 1);
        let edge = layout("larger", SCREEN, Rect::new(0, 25, 600, 400), 0).unwrap();
        assert!(edge.x >= SCREEN.x && edge.x + edge.w <= SCREEN.x + SCREEN.w);
    }

    #[test]
    fn move_layouts_push_the_window_to_an_edge_keeping_its_size() {
        let cur = Rect::new(300, 200, 600, 400);
        assert_eq!(
            layout("move-left", SCREEN, cur, 0),
            Some(Rect::new(0, 200, 600, 400))
        );
        assert_eq!(
            layout("move-right", SCREEN, cur, 0),
            Some(Rect::new(600, 200, 600, 400))
        );
        assert_eq!(
            layout("move-up", SCREEN, cur, 0),
            Some(Rect::new(300, 25, 600, 400))
        );
        assert_eq!(
            layout("move-down", SCREEN, cur, 0),
            Some(Rect::new(300, 400, 600, 400))
        );
    }

    #[test]
    fn gap_insets_screen_edges_fully_and_shared_edges_by_half() {
        let cur = Rect::new(0, 0, 10, 10);
        assert_eq!(
            layout("left-half", SCREEN, cur, 10),
            Some(Rect::new(10, 35, 585, 755))
        );
        assert_eq!(
            layout("right-half", SCREEN, cur, 10),
            Some(Rect::new(605, 35, 585, 755))
        );
        assert_eq!(
            layout("maximize", SCREEN, cur, 10),
            Some(Rect::new(10, 35, 1180, 755))
        );
        assert_eq!(
            layout("center", SCREEN, Rect::new(0, 0, 400, 300), 10),
            Some(Rect::new(400, 262, 400, 300))
        );
        assert_eq!(
            layout("left-half", SCREEN, cur, -5),
            layout("left-half", SCREEN, cur, 0)
        );
        let tiny = layout("left-half", Rect::new(0, 0, 4, 4), cur, 50).unwrap();
        assert!(tiny.w >= 1 && tiny.h >= 1);
    }

    #[test]
    fn screens_sort_left_to_right_and_the_window_picks_the_screen_it_mostly_covers() {
        let left = Rect::new(0, 0, 1000, 800);
        let right = Rect::new(1000, 0, 1400, 900);
        let sorted = sort_screens(&[right, left]);
        assert_eq!(sorted, vec![left, right]);
        assert_eq!(
            screen_index(Rect::new(900, 100, 400, 300), &sorted),
            Some(1)
        );
        assert_eq!(
            screen_index(Rect::new(100, 100, 400, 300), &sorted),
            Some(0)
        );
        assert_eq!(
            screen_index(Rect::new(5000, 100, 400, 300), &sorted),
            Some(1)
        );
        assert_eq!(screen_index(Rect::new(0, 0, 1, 1), &[]), None);
        let many: Vec<Rect> = (0..40).map(|n| Rect::new(n * 10, 0, 10, 10)).collect();
        assert_eq!(sort_screens(&many).len(), MAX_SCREENS);
    }

    #[test]
    fn moving_between_screens_keeps_relative_position_and_fits_the_target() {
        let from = Rect::new(0, 0, 1000, 800);
        let to = Rect::new(1000, 0, 2000, 1600);
        assert_eq!(move_between_screens(from, from, to), to);
        let half = Rect::new(0, 0, 500, 800);
        assert_eq!(
            move_between_screens(half, from, to),
            Rect::new(1000, 0, 1000, 1600)
        );
        let small = Rect::new(1000, 100, 300, 200);
        let back = move_between_screens(small, to, from);
        assert_eq!(back, Rect::new(0, 50, 150, 100));
        assert_eq!(move_between_screens(half, Rect::new(0, 0, 0, 0), to).w, 1);
        let beyond = move_between_screens(Rect::new(-500, -500, 400, 300), from, to);
        assert!(beyond.x >= to.x && beyond.y >= to.y);
    }

    #[test]
    fn dragging_to_an_edge_or_corner_picks_a_snap_layout() {
        let screen = Rect::new(0, 0, 1000, 800);
        let zone = |x, y| cursor_snap_layout((x, y), screen, 5, 40, &default_snap_areas());
        assert_eq!(zone(0, 400), Some("left-half"));
        assert_eq!(zone(999, 400), Some("right-half"));
        assert_eq!(zone(500, 0), Some("maximize"));
        assert_eq!(zone(100, 799), Some("first-third"));
        assert_eq!(zone(500, 799), Some("center-third"));
        assert_eq!(zone(900, 799), Some("last-third"));
        assert_eq!(zone(0, 60), Some("top-half"));
        assert_eq!(zone(999, 720), Some("bottom-half"));
        assert_eq!(zone(10, 0), Some("top-left"));
        assert_eq!(zone(990, 2), Some("top-right"));
        assert_eq!(zone(2, 790), Some("bottom-left"));
        assert_eq!(zone(997, 797), Some("bottom-right"));
        assert_eq!(zone(500, 400), None);
        assert_eq!(zone(6, 400), None);
        assert_eq!(zone(-1, 400), None);
        assert_eq!(zone(1000, 400), None);
    }

    #[test]
    fn names_map_to_actions_defaults_are_unique_and_known() {
        assert_eq!(action_name("left-half"), "window.left-half");
        assert_eq!(layout_of("window.left-half"), Some("left-half"));
        assert_eq!(layout_of("window.nope"), None);
        assert_eq!(layout_of("clipboard.history"), None);
        let mut seen = std::collections::HashSet::new();
        for (name, key, mask) in DEFAULT_SHORTCUTS {
            assert!(LAYOUTS.contains(name), "{name}");
            assert!(seen.insert((*key, *mask)), "duplicate default for {name}");
            assert!(*mask != 0 && *mask <= 0b1111);
        }
        let mut layouts = std::collections::HashSet::new();
        assert!(LAYOUTS.iter().all(|name| layouts.insert(*name)));
    }

    #[test]
    fn apply_moves_the_focused_window_and_restore_returns_it() {
        let original = Rect::new(100, 100, 400, 300);
        let mut fake = Fake::new(original);
        let mut history = History::default();
        assert_eq!(
            run(&mut fake, &mut history, "left-half"),
            Outcome::Applied(Rect::new(0, 25, 600, 775))
        );
        assert_eq!(
            run(&mut fake, &mut history, "left-half"),
            Outcome::Unchanged
        );
        assert_eq!(
            run(&mut fake, &mut history, "top-half"),
            Outcome::Applied(Rect::new(0, 25, 1200, 387))
        );
        assert_eq!(
            run(&mut fake, &mut history, "restore"),
            Outcome::Applied(original)
        );
        assert_eq!(fake.window.frame, original);
        assert_eq!(run(&mut fake, &mut history, "restore"), Outcome::Unchanged);
        assert_eq!(fake.moves.len(), 3);
    }

    #[test]
    fn restore_is_ignored_when_the_window_was_moved_by_someone_else() {
        let mut fake = Fake::new(Rect::new(100, 100, 400, 300));
        let mut history = History::default();
        run(&mut fake, &mut history, "left-half");
        fake.window.frame = Rect::new(5, 5, 300, 300);
        assert_eq!(run(&mut fake, &mut history, "restore"), Outcome::Unchanged);
        assert_eq!(fake.window.frame, Rect::new(5, 5, 300, 300));
    }

    #[test]
    fn display_moves_wrap_and_need_two_displays() {
        let second = Rect::new(1200, 0, 1000, 800);
        let mut fake = Fake::new(Rect::new(0, 25, 600, 775));
        let mut history = History::default();
        assert!(matches!(
            run(&mut fake, &mut history, "next-display"),
            Outcome::Refused(_)
        ));
        fake.window.screens = vec![second, SCREEN];
        assert!(
            matches!(run(&mut fake, &mut history, "next-display"), Outcome::Applied(frame) if frame.x >= 1200)
        );
        assert!(
            matches!(run(&mut fake, &mut history, "next-display"), Outcome::Applied(frame) if frame.x < 1200)
        );
        assert!(
            matches!(run(&mut fake, &mut history, "previous-display"), Outcome::Applied(frame) if frame.x >= 1200)
        );
    }

    #[test]
    fn skipped_fullscreen_and_fixed_size_windows_are_left_alone() {
        let mut history = History::default();
        let mut fake = Fake::new(Rect::new(100, 100, 400, 300));
        let skip = WindowOptions {
            skip_apps: vec!["COM.APPLE.SAFARI".into()],
            ..WindowOptions::default()
        };
        assert_eq!(
            apply(&mut history, &mut fake, "left-half", &skip),
            Ok(Outcome::Skipped)
        );
        fake.window.fullscreen = true;
        assert!(matches!(
            run(&mut fake, &mut history, "left-half"),
            Outcome::Refused(_)
        ));
        fake.window.fullscreen = false;
        fake.window.resizable = false;
        assert!(matches!(
            run(&mut fake, &mut history, "left-half"),
            Outcome::Refused(_)
        ));
        assert!(fake.moves.is_empty());
    }

    #[test]
    fn backend_errors_and_missing_screens_are_reported() {
        let mut history = History::default();
        let mut fake = Fake::new(Rect::new(100, 100, 400, 300));
        fake.fail = Some(WindowError::NoAccessibility);
        assert_eq!(
            apply(
                &mut history,
                &mut fake,
                "left-half",
                &WindowOptions::default()
            ),
            Err(WindowError::NoAccessibility)
        );
        fake.fail = None;
        fake.window.screens.clear();
        assert_eq!(
            apply(
                &mut history,
                &mut fake,
                "left-half",
                &WindowOptions::default()
            ),
            Err(WindowError::NoWindow)
        );
    }

    #[test]
    fn history_is_bounded_and_forgets_the_oldest_window() {
        let mut history = History::default();
        for pid in 0..(MAX_RESTORE_ENTRIES as i32 + 5) {
            history.remember(
                pid,
                Placed {
                    original: Rect::new(0, 0, 1, 1),
                    applied: Rect::new(1, 1, 1, 1),
                    layout: "left-half".into(),
                    step: 0,
                },
            );
        }
        assert_eq!(history.entries.len(), MAX_RESTORE_ENTRIES);
        assert!(!history.entries.contains_key(&0));
        assert!(history
            .entries
            .contains_key(&(MAX_RESTORE_ENTRIES as i32 + 4)));
    }

    fn drag_window(frame: Rect) -> FocusedWindow {
        FocusedWindow {
            pid: 7,
            bundle_id: "com.apple.Safari".into(),
            frame,
            screens: vec![Rect::new(0, 25, 1000, 775)],
            frames: vec![Rect::new(0, 0, 1000, 800)],
            resizable: true,
            fullscreen: false,
        }
    }

    #[test]
    fn a_title_bar_drag_to_the_left_edge_previews_then_drops_a_left_half() {
        let options = WindowOptions::default();
        let before = drag_window(Rect::new(300, 200, 400, 300));
        let mut tracker = DragTracker::default();
        tracker.on_down((400, 210), Some(before));
        let moved = drag_window(Rect::new(100, 150, 400, 300));
        assert_eq!(
            tracker.on_move((401, 211), &mut || panic!("too early"), &options),
            Preview::Unchanged
        );
        assert_eq!(
            tracker.on_move((200, 160), &mut || Some(moved.clone()), &options),
            Preview::Unchanged
        );
        assert_eq!(
            tracker.on_move((0, 400), &mut || panic!("window is read once"), &options),
            Preview::Show(Rect::new(0, 25, 500, 775))
        );
        assert_eq!(
            tracker.on_move((0, 410), &mut || panic!(), &options),
            Preview::Unchanged
        );
        assert_eq!(
            tracker.on_move((500, 400), &mut || panic!(), &options),
            Preview::Hide
        );
        assert_eq!(
            tracker.on_move((999, 400), &mut || panic!(), &options),
            Preview::Show(Rect::new(500, 25, 500, 775))
        );
        let drop = tracker.on_up().unwrap();
        assert_eq!(
            (drop.layout, drop.area),
            ("right-half", Rect::new(0, 25, 1000, 775))
        );
        assert_eq!(tracker.on_up(), None);
    }

    #[test]
    fn corners_and_top_edge_pick_quarters_and_maximize() {
        let options = WindowOptions::default();
        let mut tracker = DragTracker::default();
        tracker.on_down((10, 10), Some(drag_window(Rect::new(0, 0, 400, 300))));
        let moved = drag_window(Rect::new(50, 50, 400, 300));
        tracker.on_move((100, 100), &mut || Some(moved.clone()), &options);
        assert!(matches!(
            tracker.on_move((3, 2), &mut || None, &options),
            Preview::Show(_)
        ));
        assert_eq!(tracker.on_up().unwrap().layout, "top-left");
        tracker.on_down((10, 10), Some(drag_window(Rect::new(0, 0, 400, 300))));
        tracker.on_move((100, 100), &mut || Some(moved.clone()), &options);
        tracker.on_move((500, 1), &mut || None, &options);
        assert_eq!(tracker.on_up().unwrap().layout, "maximize");
    }

    #[test]
    fn drags_that_are_not_window_moves_are_ignored() {
        let options = WindowOptions::default();
        let start = drag_window(Rect::new(300, 200, 400, 300));
        let cases = [
            drag_window(Rect::new(100, 200, 600, 300)),
            FocusedWindow {
                pid: 8,
                ..drag_window(Rect::new(100, 150, 400, 300))
            },
            FocusedWindow {
                resizable: false,
                ..drag_window(Rect::new(100, 150, 400, 300))
            },
            FocusedWindow {
                fullscreen: true,
                ..drag_window(Rect::new(100, 150, 400, 300))
            },
        ];
        for now in cases {
            let mut tracker = DragTracker::default();
            tracker.on_down((400, 210), Some(start.clone()));
            assert_eq!(
                tracker.on_move((100, 100), &mut || Some(now.clone()), &options),
                Preview::Unchanged
            );
            assert_eq!(
                tracker.on_move((0, 400), &mut || panic!("ignored"), &options),
                Preview::Unchanged
            );
            assert_eq!(tracker.on_up(), None);
        }
        // A window that has not started to follow the cursor is re-read, then given up on.
        let mut tracker = DragTracker::default();
        tracker.on_down((400, 210), Some(start.clone()));
        for _ in 0..=DRAG_MOVE_RETRIES {
            assert_eq!(
                tracker.on_move((100, 100), &mut || Some(start.clone()), &options),
                Preview::Unchanged
            );
        }
        assert_eq!(
            tracker.on_move((0, 400), &mut || panic!("ignored"), &options),
            Preview::Unchanged
        );
        // ...but one that follows late still gets its preview.
        let mut tracker = DragTracker::default();
        tracker.on_down((400, 210), Some(start.clone()));
        assert_eq!(
            tracker.on_move((100, 100), &mut || Some(start.clone()), &options),
            Preview::Unchanged
        );
        let late = drag_window(Rect::new(100, 150, 400, 300));
        assert!(matches!(
            tracker.on_move((0, 400), &mut || Some(late.clone()), &options),
            Preview::Show(_)
        ));
        let mut tracker = DragTracker::default();
        tracker.on_down((400, 210), None);
        assert_eq!(
            tracker.on_move((100, 100), &mut || Some(start.clone()), &options),
            Preview::Unchanged
        );
        let mut idle = DragTracker::default();
        assert_eq!(
            idle.on_move((0, 0), &mut || panic!(), &options),
            Preview::Unchanged
        );
        let skip = WindowOptions {
            skip_apps: vec!["com.apple.safari".into()],
            ..WindowOptions::default()
        };
        let mut tracker = DragTracker::default();
        tracker.on_down((400, 210), Some(start));
        let moved = drag_window(Rect::new(100, 150, 400, 300));
        assert_eq!(
            tracker.on_move((100, 100), &mut || Some(moved.clone()), &skip),
            Preview::Unchanged
        );
        assert_eq!(tracker.on_up(), None);
    }

    #[test]
    fn releasing_outside_an_edge_zone_or_without_matching_screens_does_nothing() {
        let options = WindowOptions::default();
        let start = drag_window(Rect::new(300, 200, 400, 300));
        let moved = drag_window(Rect::new(100, 150, 400, 300));
        let mut tracker = DragTracker::default();
        tracker.on_down((400, 210), Some(start.clone()));
        tracker.on_move((200, 200), &mut || Some(moved.clone()), &options);
        assert_eq!(tracker.on_up(), None);
        let mismatched = FocusedWindow {
            frames: vec![],
            ..moved
        };
        let mut tracker = DragTracker::default();
        tracker.on_down((400, 210), Some(start));
        tracker.on_move((200, 200), &mut || Some(mismatched.clone()), &options);
        assert_eq!(
            tracker.on_move((0, 400), &mut || None, &options),
            Preview::Unchanged
        );
        assert_eq!(tracker.on_up(), None);
    }

    #[test]
    fn dropping_applies_the_layout_on_the_display_under_the_cursor() {
        let second = Rect::new(1000, 25, 1000, 775);
        let mut fake = Fake::new(Rect::new(1100, 100, 400, 300));
        fake.window.screens = vec![SCREEN, second];
        let window = fake.window.clone();
        let mut history = History::default();
        let outcome = apply_to_window(
            &mut history,
            &mut fake,
            &window,
            "left-half",
            &WindowOptions::default(),
            Some(second),
        );
        assert_eq!(outcome, Ok(Outcome::Applied(Rect::new(1000, 25, 500, 775))));
    }

    #[test]
    fn fourths_and_sixths_tile_the_screen_and_center_two_thirds_is_centred() {
        let cur = Rect::new(0, 0, 10, 10);
        let area = Rect::new(10, 0, 1202, 601);
        let at = |name: &str| layout(name, area, cur, 0).unwrap();
        for row in [
            &[
                "first-fourth",
                "second-fourth",
                "third-fourth",
                "last-fourth",
            ][..],
            &["top-left-sixth", "top-center-sixth", "top-right-sixth"],
            &[
                "bottom-left-sixth",
                "bottom-center-sixth",
                "bottom-right-sixth",
            ],
            &["first-three-fourths", "last-fourth"],
            &["first-fourth", "last-three-fourths"],
        ] {
            assert_eq!(at(row[0]).x, area.x);
            for pair in row.windows(2) {
                assert_eq!(at(pair[0]).right(), at(pair[1]).x, "{pair:?}");
            }
            assert_eq!(at(row[row.len() - 1]).right(), area.right());
        }
        assert_eq!(at("top-left-sixth").bottom(), at("bottom-left-sixth").y);
        assert_eq!(at("bottom-left-sixth").bottom(), area.bottom());
        let (two, three) = (at("center-two-thirds"), at("center-three-fourths"));
        assert!((two.center().0 - area.center().0).abs() <= 1 && two.w == 801);
        assert!((three.center().0 - area.center().0).abs() <= 1 && three.w == 901);
        for name in LAYOUTS {
            let has_frame = !matches!(*name, "restore" | "next-display" | "previous-display");
            assert_eq!(layout(name, area, cur, 0).is_some(), has_frame, "{name}");
        }
    }

    #[test]
    fn an_app_that_rounds_its_size_still_restores_and_repeats() {
        let original = Rect::new(100, 100, 400, 300);
        let mut fake = Fake::new(original);
        fake.grid = 50;
        let mut history = History::default();
        assert_eq!(
            run(&mut fake, &mut history, "bottom-half"),
            Outcome::Applied(Rect::new(0, 412, 1200, 350))
        );
        assert_eq!(
            run(&mut fake, &mut history, "restore"),
            Outcome::Applied(original)
        );
    }

    #[test]
    fn a_window_that_cannot_shrink_enough_stays_on_its_screen() {
        let mut fake = Fake::new(Rect::new(0, 100, 900, 300));
        fake.smallest = 800;
        let mut history = History::default();
        assert_eq!(
            run(&mut fake, &mut history, "right-half"),
            Outcome::Applied(Rect::new(400, 25, 800, 775))
        );
    }

    #[test]
    fn the_same_half_again_does_what_the_user_chose() {
        let mut history = History::default();
        let mut fake = Fake::new(Rect::new(100, 100, 400, 300));
        let cycle = WindowOptions {
            repeat: Repeat::CycleSize,
            ..WindowOptions::default()
        };
        let widths: Vec<i64> = (0..4)
            .map(|_| {
                apply(&mut history, &mut fake, "right-half", &cycle).unwrap();
                assert_eq!(fake.window.frame.right(), SCREEN.right());
                fake.window.frame.w
            })
            .collect();
        assert_eq!(widths, [600, 800, 400, 600]);
        apply(&mut history, &mut fake, "restore", &cycle).unwrap();
        assert_eq!(fake.window.frame, Rect::new(100, 100, 400, 300));

        let second = Rect::new(1200, 0, 1000, 800);
        fake.window.screens = vec![SCREEN, second];
        let onwards = WindowOptions {
            repeat: Repeat::NextDisplay,
            move_pointer: true,
            ..WindowOptions::default()
        };
        apply(&mut history, &mut fake, "right-half", &onwards).unwrap();
        assert_eq!(fake.pointer, None);
        apply(&mut history, &mut fake, "right-half", &onwards).unwrap();
        assert_eq!(fake.window.frame, Rect::new(1200, 0, 500, 800));
        assert_eq!(fake.pointer, Some((1450, 400)));
        // Already there before the first press: that press counts, the second goes on.
        let mut history = History::default();
        fake.window.frame = Rect::new(600, 25, 600, 775);
        assert_eq!(
            apply(&mut history, &mut fake, "right-half", &onwards),
            Ok(Outcome::Unchanged)
        );
        apply(&mut history, &mut fake, "right-half", &onwards).unwrap();
        assert_eq!(fake.window.frame.x, 1200);
    }

    #[test]
    fn a_maximized_window_stays_maximized_on_another_display_with_a_gap() {
        let second = Rect::new(1200, 0, 1000, 800);
        let options = WindowOptions {
            gap: 10,
            ..WindowOptions::default()
        };
        let mut fake = Fake::new(Rect::new(10, 35, 1180, 755));
        fake.window.screens = vec![SCREEN, second];
        let mut history = History::default();
        apply(&mut history, &mut fake, "next-display", &options).unwrap();
        assert_eq!(fake.window.frame, Rect::new(1210, 10, 980, 780));
    }

    #[test]
    fn dragging_a_snapped_window_away_gives_back_its_size_under_the_cursor() {
        let mut fake = Fake::new(Rect::new(100, 100, 400, 300));
        let mut history = History::default();
        run(&mut fake, &mut history, "left-half");
        let pressed = fake.window.clone();
        let now = Rect::new(20, 60, 600, 775);
        let back = restore_dragged(&mut history, &mut fake, &pressed, now, (320, 70)).unwrap();
        assert_eq!(back, Rect::new(120, 60, 400, 300));
        assert_eq!(
            restore_dragged(&mut history, &mut fake, &pressed, now, (320, 70)),
            None
        );
    }

    #[test]
    fn the_menu_lists_every_layout_once_with_the_settings_page_names() {
        let page = include_str!("../../assets/officekit-global-desktop.js");
        let mut listed: Vec<&str> = Vec::new();
        for (layout, name) in MENU_GROUPS.iter().flat_map(|(_, rows)| rows.iter()) {
            assert!(
                page.contains(&format!("['{layout}', '{name}']")),
                "{layout}"
            );
            listed.push(layout);
        }
        listed.sort_unstable();
        let mut all = LAYOUTS.to_vec();
        all.sort_unstable();
        assert_eq!(listed, all);
        for layout in LAYOUTS {
            let picture = layout_picture(layout);
            assert_eq!(picture.len() as u32, PICTURE_SIZE.0 * PICTURE_SIZE.1 * 4);
            assert!(picture.chunks(4).any(|pixel| pixel[3] == 255), "{layout}");
        }
        assert_ne!(layout_picture("left-half"), layout_picture("right-half"));
    }

    #[test]
    fn snap_areas_take_only_choices_that_make_sense() {
        let areas = default_snap_areas();
        assert_eq!(areas.len(), SNAP_AREAS.len());
        for (area, choice) in &areas {
            assert!(SNAP_AREAS.contains(&area.as_str()) && valid_snap_choice(area, choice));
        }
        assert!(valid_snap_choice("left", "first-fourth"));
        assert!(!valid_snap_choice("left", SNAP_THIRDS));
        assert!(!valid_snap_choice("bottom", SNAP_SIDE));
        for bad in ["restore", "next-display", "larger", "move-left", "nope", ""] {
            assert!(!valid_snap_choice("top", bad), "{bad}");
        }
        let mut areas = areas;
        areas.insert("top".into(), SNAP_NONE.into());
        areas.insert("left".into(), "first-third".into());
        let screen = Rect::new(0, 0, 1000, 800);
        assert_eq!(cursor_snap_layout((500, 0), screen, 5, 40, &areas), None);
        assert_eq!(
            cursor_snap_layout((0, 400), screen, 5, 40, &areas),
            Some("first-third")
        );
    }
}
