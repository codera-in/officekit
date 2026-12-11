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

/// Text colours on glass (approved 2026-12-11 after the owner's Network drawer report: `.linkColor` stayed dark blue on
/// dark glass). Values are primary; colour is kept for meaning only.
func officeKitGlassInk(_ role: OfficeKitGlassInkRole, dark: Bool) -> OfficeKitGlassRGBA {
    switch (role, dark) {
    case (.primary, true): return OfficeKitGlassRGBA(hex: 0xFFFFFF, alpha: 1)
    case (.primary, false): return OfficeKitGlassRGBA(hex: 0x10161F, alpha: 1)
    case (.secondary, true): return OfficeKitGlassRGBA(hex: 0xFFFFFF, alpha: 0.78)
    case (.secondary, false): return OfficeKitGlassRGBA(hex: 0x10161F, alpha: 0.74)
    case (.link, true): return OfficeKitGlassRGBA(hex: 0x8EC5FF, alpha: 1)
    case (.link, false): return OfficeKitGlassRGBA(hex: 0x0A52B5, alpha: 1)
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

/// The dictation level meter (text): light violet on dark glass, a deeper violet on light glass.
func officeKitGlassMeter(dark: Bool) -> OfficeKitGlassRGBA {
    OfficeKitGlassRGBA(hex: dark ? 0xB8A8FF : 0x5B3CC4, alpha: 1)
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
