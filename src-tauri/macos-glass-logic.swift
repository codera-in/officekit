import Foundation

// Liquid Glass for OfficeKit's floating overlays (approved mocks 2026-12-11: capture bar, dictation HUD, Quick Access,
// Stats drawers, Speech Coach workspace). The pure rules live here so the tests can check them without AppKit:
// which level shows, the veil laid under text, and the text colours for dark and light glass.

/// How see-through the overlays are: Settings › General › Appearance › Glass. Clear is the default.
enum OfficeKitGlassLevel: Int32, CaseIterable {
    case clear = 0
    case tinted = 1
    case solid = 2

    /// The name the settings file and the web layer use.
    var name: String {
        switch self {
        case .clear: return "clear"
        case .tinted: return "tinted"
        case .solid: return "solid"
        }
    }
}

/// An unknown code from the shell reads as the default, Clear.
func officeKitGlassLevel(code: Int32) -> OfficeKitGlassLevel {
    OfficeKitGlassLevel(rawValue: code) ?? .clear
}

/// Reduce Transparency in macOS settings always wins over the OfficeKit setting.
func officeKitGlassEffectiveLevel(_ level: OfficeKitGlassLevel, reduceTransparency: Bool) -> OfficeKitGlassLevel {
    reduceTransparency ? .solid : level
}

/// Whether a level draws the live material at all. Solid is an opaque fill.
func officeKitGlassShowsMaterial(_ level: OfficeKitGlassLevel) -> Bool {
    level != .solid
}

/// An sRGB colour as the logic layer names it: 0xRRGGBB plus alpha.
struct OfficeKitGlassRGBA: Equatable {
    let hex: UInt32
    let alpha: Double
}

/// The layer between the material and the text. Clear gets a light dim, so text keeps its contrast over a busy
/// wallpaper (as macOS 26 does for its own glass); Tinted is frosted; Solid is opaque.
func officeKitGlassVeil(_ level: OfficeKitGlassLevel, dark: Bool) -> OfficeKitGlassRGBA {
    switch (level, dark) {
    case (.clear, true): return OfficeKitGlassRGBA(hex: 0x12141C, alpha: 0.34)
    case (.clear, false): return OfficeKitGlassRGBA(hex: 0xFFFFFF, alpha: 0.34)
    case (.tinted, true): return OfficeKitGlassRGBA(hex: 0x181A22, alpha: 0.68)
    case (.tinted, false): return OfficeKitGlassRGBA(hex: 0xF6F8FC, alpha: 0.72)
    case (.solid, true): return OfficeKitGlassRGBA(hex: 0x1C1E26, alpha: 1)
    case (.solid, false): return OfficeKitGlassRGBA(hex: 0xF6F8FB, alpha: 1)
    }
}

/// What a piece of text on glass is for. Each role has one colour on dark glass and one on light glass.
enum OfficeKitGlassInkRole: CaseIterable {
    /// Titles, values and numbers.
    case primary
    /// Labels, subtitles and hints.
    case secondary
    /// Text links and link-style buttons.
    case link
    /// Status words that mean "fine": Fast, Copied, Saved.
    case good
    /// Status words that mean "failed".
    case bad
    /// Upload speed, warnings, the warming amber.
    case warn
    /// The Speech Coach accent (the coach line, the state line).
    case accent
}

/// The capture card's format badge text, on its soft accent chip: the accent ink there fell to 4.08:1 on the worst
/// clear glass, so the badge keeps the chip and reads in primary ink.
let officeKitCaptureBadgeInk: OfficeKitGlassInkRole = .primary

/// Text colours on glass (approved 2026-12-11 after the owner's Network drawer report: `.linkColor` stayed dark blue on
/// dark glass). Values are primary; colour is kept for meaning only.
func officeKitGlassInk(_ role: OfficeKitGlassInkRole, dark: Bool) -> OfficeKitGlassRGBA {
    switch (role, dark) {
    case (.primary, true): return OfficeKitGlassRGBA(hex: 0xFFFFFF, alpha: 1)
    case (.primary, false): return OfficeKitGlassRGBA(hex: 0x10161F, alpha: 1)
    case (.secondary, true): return OfficeKitGlassRGBA(hex: 0xFFFFFF, alpha: 0.78)
    case (.secondary, false): return OfficeKitGlassRGBA(hex: 0x10161F, alpha: 0.74)
    // Links take the redesign's accent ink (prototype --accent-ink, oklch 47% .21 277 / 78% .13 277).
    case (.link, true): return OfficeKitGlassRGBA(hex: 0xA3AFFF, alpha: 1)
    case (.link, false): return OfficeKitGlassRGBA(hex: 0x463ECC, alpha: 1)
    case (.good, true): return OfficeKitGlassRGBA(hex: 0x6EE7A8, alpha: 1)
    case (.good, false): return OfficeKitGlassRGBA(hex: 0x0C6331, alpha: 1)
    case (.bad, true): return OfficeKitGlassRGBA(hex: 0xFF9C94, alpha: 1)
    case (.bad, false): return OfficeKitGlassRGBA(hex: 0xA61D13, alpha: 1)
    case (.warn, true): return OfficeKitGlassRGBA(hex: 0xFFB340, alpha: 1)
    case (.warn, false): return OfficeKitGlassRGBA(hex: 0x7C4000, alpha: 1)
    case (.accent, true): return OfficeKitGlassRGBA(hex: 0x9FD6F2, alpha: 1)
    case (.accent, false): return OfficeKitGlassRGBA(hex: 0x0D5878, alpha: 1)
    }
}

/// The material text has to read on at worst, before the veil: dark glass over a bright part of the desktop, and
/// light glass over a dark part. Assumed from the approved mocks; the veil is laid over these.
let officeKitGlassDarkBackdrop: UInt32 = 0x4F5563
let officeKitGlassLightBackdrop: UInt32 = 0xB3BCCA

/// The surface text sits on at worst for a level: its veil over the worst backdrop.
func officeKitGlassWorstSurface(_ level: OfficeKitGlassLevel, dark: Bool) -> UInt32 {
    officeKitGlassComposite(officeKitGlassVeil(level, dark: dark), over: dark ? officeKitGlassDarkBackdrop : officeKitGlassLightBackdrop)
}

/// The lightest dark glass and the darkest light glass of all levels (Clear, the thinnest veil). The approved mocks
/// were checked on #3A3F4B and #CDD3DC; a thinner veil must not make these worse.
var officeKitGlassWorstDarkSurface: UInt32 { officeKitGlassWorstSurface(.clear, dark: true) }
var officeKitGlassWorstLightSurface: UInt32 { officeKitGlassWorstSurface(.clear, dark: false) }

/// The dictation level meter (text and bars): the prototype's HUD bars (oklch 80% .12 277) on dark glass, the accent
/// ink on light glass.
func officeKitGlassMeter(dark: Bool) -> OfficeKitGlassRGBA {
    OfficeKitGlassRGBA(hex: dark ? 0xAAB6FF : 0x463ECC, alpha: 1)
}

/// The "Getting mic ready…" amber dot and ring (an indicator, so 3:1): darker on light glass.
func officeKitGlassAmber(dark: Bool) -> OfficeKitGlassRGBA {
    OfficeKitGlassRGBA(hex: dark ? 0xFFB021 : 0x9A5B00, alpha: 1)
}

/// WCAG relative luminance of an opaque sRGB colour.
func officeKitGlassLuminance(_ hex: UInt32) -> Double {
    func channel(_ value: UInt32) -> Double {
        let c = Double(value) / 255
        return c <= 0.03928 ? c / 12.92 : pow((c + 0.055) / 1.055, 2.4)
    }
    return 0.2126 * channel((hex >> 16) & 0xff) + 0.7152 * channel((hex >> 8) & 0xff) + 0.0722 * channel(hex & 0xff)
}

/// A translucent colour flattened onto an opaque one.
func officeKitGlassComposite(_ top: OfficeKitGlassRGBA, over bottom: UInt32) -> UInt32 {
    func mix(_ shift: UInt32) -> UInt32 {
        let a = Double((top.hex >> shift) & 0xff)
        let b = Double((bottom >> shift) & 0xff)
        return UInt32((a * top.alpha + b * (1 - top.alpha)).rounded()) & 0xff
    }
    return (mix(16) << 16) | (mix(8) << 8) | mix(0)
}

/// WCAG contrast ratio of text (possibly translucent) on an opaque surface.
func officeKitGlassContrast(_ text: OfficeKitGlassRGBA, on surface: UInt32) -> Double {
    let a = officeKitGlassLuminance(officeKitGlassComposite(text, over: surface))
    let b = officeKitGlassLuminance(surface)
    return (max(a, b) + 0.05) / (min(a, b) + 0.05)
}

/// The smallest contrast each role must keep on the worst surface: 7:1 for values, 4.5:1 for the rest of the text.
func officeKitGlassMinimumContrast(_ role: OfficeKitGlassInkRole) -> Double {
    role == .primary ? 7 : 4.5
}

/// A card's frame from the web layer (CSS pixels, top-left origin) in AppKit coordinates inside a view of the given
/// height. Nil when the frame is not usable: not finite, empty, or far outside the window.
func officeKitGlassFrame(x: Double, y: Double, width: Double, height: Double, radius: Double, containerHeight: Double, flipped: Bool)
    -> (x: Double, y: Double, width: Double, height: Double, radius: Double)?
{
    let values = [x, y, width, height, radius, containerHeight]
    guard values.allSatisfy({ $0.isFinite }), width >= 1, height >= 1, containerHeight >= 1,
          width <= 8192, height <= 8192, abs(x) <= 8192, abs(y) <= 8192 else { return nil }
    let corner = min(max(radius, 0), min(width, height) / 2)
    return (x, flipped ? y : containerHeight - y - height, width, height, corner)
}

// MARK: - Redesign panel spec (prototype 2026-12-19)

/// Values the native panels take from the redesign prototype (`design/prototype-src/proto/base.css`, `parity-menubar.css`,
/// `parity-overlays.css`); the plan `docs/superpowers/plans/2026-12-20-redesign-phase-i-native-panels.md` has the table.
/// Sizes are points; colours are sRGB from the prototype's oklch tokens.
enum OfficeKitPanelSpec {
    /// The accent as a fill or mark (selected marks, meters, the calculator well): `--accent`. On dark glass a touch
    /// lighter than the prototype's #737AFC so a mark keeps 3:1 on the worst glass.
    static func accent(dark: Bool) -> OfficeKitGlassRGBA { OfficeKitGlassRGBA(hex: dark ? 0x7E85FD : 0x4F49DF, alpha: 1) }
    /// The accent wash behind a selected row or the current desktop: `--accent-soft`.
    static func accentSoft(dark: Bool) -> OfficeKitGlassRGBA { OfficeKitGlassRGBA(hex: dark ? 0x737AFC : 0x4F49DF, alpha: dark ? 0.2 : 0.12) }
    /// A hovered row: `--hover`.
    static func hover(dark: Bool) -> OfficeKitGlassRGBA { OfficeKitGlassRGBA(hex: dark ? 0xEDEEF1 : 0x16181D, alpha: dark ? 0.05 : 0.045) }
    /// Tracks, hairlines and empty bars: `--line`.
    static func line(dark: Bool) -> OfficeKitGlassRGBA { OfficeKitGlassRGBA(hex: dark ? 0xEDEEF1 : 0x16181D, alpha: 0.08) }

    /// The launcher (approved mock 2026-12-22); its rows and tiles are placed in macos-launcher-logic.swift.
    enum Launcher {
        static let width = 720.0
        static let radius = 20.0
        static let searchFont = 22.0
    }

    /// Clipboard and Snippets (`.panel`, `.prow2`, `.calcrow`).
    enum Picker {
        static let width = 680.0
        static let radius = 18.0
        static let searchHeight = 58.0
        static let searchFont = 19.0
        static let glyph = 20.0
        static let chipHeight = 26.0
        static let chipFont = 12.5
        static let rowHeight = 46.0
        static let rowRadius = 10.0
        static let well = 30.0
        static let wellRadius = 8.0
        static let wellGlyph = 16.0
        static let titleFont = 14.0
        static let subtitleFont = 12.5
        static let shortcutFont = 11.0
        static let footerFont = 12.0
        static let calcRadius = 12.0
        static let calcAnswerFont = 24.0
    }

    /// The menu-bar drawers (`.drawer`, `.mb-*`).
    enum Drawer {
        static let radius = 14.0
        static let titleFont = 13.0
        static let bigFont = 20.0
        static let unitFont = 12.0
        static let meterFont = 12.0
        static let trackHeight = 4.0
        static let rowRadius = 6.0
        static let rowFont = 12.5
        static let headingFont = 11.0
        static let linkFont = 12.0
        static let tabHeight = 22.0
        static let tabRadius = 5.0
        static let tabTrackRadius = 7.0
    }

    /// The Desktops drawer and switch banner (`.mb-desk`, `#mb-banner`).
    enum Desktops {
        static let drawerWidth = 320.0
        static let rowHeight = 32.0
        static let rowRadius = 7.0
        static let nameFont = 12.5
        static let captionFont = 10.5
        static let swatch = 16.0
        static let bannerRadius = 16.0
        static let bannerFont = 22.0
        static let bannerDot = 12.0
    }

    /// The capture bar's cards (`.pcc`, `.pshot`, `.ppill`).
    enum Capture {
        static let width = 220.0
        static let olderWidth = 176.0
        static let hoverWidth = 300.0
        static let padding = 6.0
        static let radius = 14.0
        static let shotHeight = 126.0
        static let olderShotHeight = 98.0
        static let hoverShotHeight = 150.0
        static let shotRadius = 9.0
        static let pillFont = 11.0
        static let pillRadius = 6.0
        static let nameFont = 12.0
        static let detailFont = 11.5
        static let buttonHeight = 28.0
        static let buttonFont = 13.0
        static let timerHeight = 3.0
        static let timer = OfficeKitGlassRGBA(hex: 0x4F8CFF, alpha: 1)
    }

    /// The Speech to text HUD and the Speech Coach HUD (`.hud`, `.po*`, `.pocoachhud`).
    enum HUD {
        static let height = 44.0
        static let radius = 22.0
        static let failureRadius = 16.0
        static let failureMaxWidth = 460.0
        static let font = 13.5
        static let subFont = 11.5
        static let dot = 8.0
        static let live = OfficeKitGlassRGBA(hex: 0x33C759, alpha: 1)
        static let failed = OfficeKitGlassRGBA(hex: 0xFF6961, alpha: 1)
        static let barWidth = 3.0
        static let barMaxHeight = 20.0
        static let coachWidth = 300.0
        static let coachRadius = 16.0
        static let coachTitleFont = 13.0
        static let coachFont = 12.5
        static let coachBigFont = 20.0
        static let coachProgress = OfficeKitGlassRGBA(hex: 0x38C28F, alpha: 1)
    }
}
