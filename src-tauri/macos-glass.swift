import AppKit

// The glass behind OfficeKit's floating overlays and the text colours on it. The rules (levels, veils, ink, frames)
// are in macos-glass-logic.swift. On macOS 26 and later the material is Apple's NSGlassEffectView; earlier systems
// get the standard popover blur. The level comes from Settings (officekit_glass_set_level); Reduce Transparency wins.

extension Notification.Name {
    static let officeKitGlassChanged = Notification.Name("app.officekit.glass-changed")
}

/// Main thread only. Set from the shell at launch and whenever the Glass setting changes.
private var officeKitGlassSetting: OfficeKitGlassLevel = .clear

@_cdecl("officekit_glass_set_level")
public func officekitGlassSetLevel(_ code: Int32) {
    let level = officeKitGlassLevel(code: code)
    DispatchQueue.main.async {
        guard officeKitGlassSetting != level else { return }
        officeKitGlassSetting = level
        NotificationCenter.default.post(name: .officeKitGlassChanged, object: nil)
    }
}

/// The level overlays draw now: the setting, or Solid while Reduce Transparency is on.
func officeKitGlassResolvedLevel() -> OfficeKitGlassLevel {
    officeKitGlassEffectiveLevel(
        officeKitGlassSetting,
        reduceTransparency: NSWorkspace.shared.accessibilityDisplayShouldReduceTransparency
    )
}

func officeKitGlassIsDark(_ appearance: NSAppearance) -> Bool {
    appearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
}

func officeKitGlassColor(_ value: OfficeKitGlassRGBA) -> NSColor {
    NSColor(
        srgbRed: CGFloat((value.hex >> 16) & 0xff) / 255,
        green: CGFloat((value.hex >> 8) & 0xff) / 255,
        blue: CGFloat(value.hex & 0xff) / 255,
        alpha: CGFloat(value.alpha)
    )
}

/// Text colours for glass. Each resolves from the appearance it is drawn in, so the same label reads on dark and
/// light glass. Use these instead of `.linkColor` / `.secondaryLabelColor` on any glass surface.
enum OfficeKitGlassInk {
    private static func dynamic(_ role: OfficeKitGlassInkRole) -> NSColor {
        NSColor(name: nil) { appearance in
            officeKitGlassColor(officeKitGlassInk(role, dark: officeKitGlassIsDark(appearance)))
        }
    }

    static let primary = dynamic(.primary)
    static let secondary = dynamic(.secondary)
    static let link = dynamic(.link)
    static let captureBadge = dynamic(officeKitCaptureBadgeInk)
    static let good = dynamic(.good)
    static let bad = dynamic(.bad)
    static let warn = dynamic(.warn)
    static let accent = dynamic(.accent)

    /// The fill of a clear-glass button (Edit, Done) and of a hovered row.
    static let clearFill = NSColor(name: nil) { appearance in
        officeKitGlassIsDark(appearance) ? NSColor(white: 1, alpha: 0.13) : NSColor(white: 1, alpha: 0.58)
    }
    static let hoverFill = NSColor(name: nil) { appearance in
        officeKitGlassIsDark(appearance) ? NSColor(white: 1, alpha: 0.12) : NSColor(white: 0, alpha: 0.07)
    }
    /// Dividers and outlines on glass.
    static let hairline = NSColor(name: nil) { appearance in
        officeKitGlassIsDark(appearance) ? NSColor(white: 1, alpha: 0.16) : NSColor(srgbRed: 0.11, green: 0.14, blue: 0.19, alpha: 0.13)
    }
    /// The dictation level meter: light violet on dark glass, a deeper violet on light glass.
    static let meter = NSColor(name: nil) { appearance in
        officeKitGlassColor(officeKitGlassMeter(dark: officeKitGlassIsDark(appearance)))
    }
    /// The redesign accent as a fill or mark (prototype `--accent`).
    static let accentFill = NSColor(name: nil) { appearance in
        officeKitGlassColor(OfficeKitPanelSpec.accent(dark: officeKitGlassIsDark(appearance)))
    }
    /// The accent wash behind a selected row or the current desktop (prototype `--accent-soft`).
    static let accentSoft = NSColor(name: nil) { appearance in
        officeKitGlassColor(OfficeKitPanelSpec.accentSoft(dark: officeKitGlassIsDark(appearance)))
    }
    /// Empty tracks and bars (prototype `--line`).
    static let track = NSColor(name: nil) { appearance in
        officeKitGlassColor(OfficeKitPanelSpec.line(dark: officeKitGlassIsDark(appearance)))
    }
    /// The "Getting mic ready…" amber dot, ring and shimmer; darker on light glass.
    static let amber = NSColor(name: nil) { appearance in
        officeKitGlassColor(officeKitGlassAmber(dark: officeKitGlassIsDark(appearance)))
    }
}

/// A plain container that runs `onAppearanceChange` when its appearance changes, for layer colours that keep a
/// fixed CGColor (dots, bars, fills).
final class OfficeKitAppearanceView: NSView {
    var onAppearanceChange: ((NSView) -> Void)? {
        didSet { onAppearanceChange?(self) }
    }

    override func viewDidChangeEffectiveAppearance() {
        super.viewDidChangeEffectiveAppearance()
        onAppearanceChange?(self)
    }
}

/// Resolves a dynamic colour for a layer property, which keeps a CGColor and does not follow appearance changes.
func officeKitGlassCGColor(_ color: NSColor, in view: NSView) -> CGColor {
    var resolved = CGColor.clear
    view.effectiveAppearance.performAsCurrentDrawingAppearance { resolved = color.cgColor }
    return resolved
}

/// The glass under an overlay's content. Add it as the overlay's first subview; it fills its superview, ignores
/// clicks, and updates itself when the level, Reduce Transparency or the appearance changes.
final class OfficeKitGlassBackground: NSView {
    enum Mode {
        /// Draws the material itself (panels and windows).
        case material
        /// Draws only the veil, over a popover that already draws its own glass.
        case veilOnly
        /// Draws the material behind a whole window whose web page paints its own tint (the main window).
        case window
    }

    private let mode: Mode
    private var material: NSView?
    private let veil = NSView()
    private var level: OfficeKitGlassLevel
    private var observers: [(NotificationCenter, NSObjectProtocol)] = []

    /// Updated in place: the material keeps running, only its corners change.
    var cornerRadius: CGFloat {
        didSet {
            guard cornerRadius != oldValue else { return }
            #if compiler(>=6.2)
            if #available(macOS 26.0, *), let glass = material as? NSGlassEffectView {
                glass.cornerRadius = cornerRadius
            }
            #endif
            if let effect = material as? NSVisualEffectView {
                effect.maskImage = Self.roundedMask(radius: cornerRadius)
            }
            veil.layer?.cornerRadius = cornerRadius
        }
    }

    init(cornerRadius: CGFloat, mode: Mode = .material) {
        self.cornerRadius = cornerRadius
        self.mode = mode
        self.level = officeKitGlassResolvedLevel()
        super.init(frame: .zero)
        wantsLayer = true
        autoresizingMask = [.width, .height]
        veil.wantsLayer = true
        veil.autoresizingMask = [.width, .height]
        veil.layer?.cornerRadius = cornerRadius
        veil.layer?.masksToBounds = true
        if #available(macOS 26.0, *) { veil.layer?.cornerCurve = .continuous }
        addSubview(veil)
        let update: (Notification) -> Void = { [weak self] _ in self?.levelMayHaveChanged() }
        let center = NotificationCenter.default
        observers.append((center, center.addObserver(forName: .officeKitGlassChanged, object: nil, queue: .main, using: update)))
        let workspace = NSWorkspace.shared.notificationCenter
        observers.append((workspace, workspace.addObserver(
            forName: NSWorkspace.accessibilityDisplayOptionsDidChangeNotification, object: nil, queue: .main, using: update)))
        setMaterialShown(mode != .veilOnly && officeKitGlassShowsMaterial(level))
        applyVeil()
    }

    required init?(coder: NSCoder) { nil }

    deinit {
        for (center, token) in observers { center.removeObserver(token) }
    }

    /// Fills the superview it was added to.
    override func viewDidMoveToSuperview() {
        super.viewDidMoveToSuperview()
        if let superview { frame = superview.bounds }
    }

    override func viewDidChangeEffectiveAppearance() {
        super.viewDidChangeEffectiveAppearance()
        applyVeil()
    }

    override func layout() {
        super.layout()
        veil.frame = bounds
        material?.frame = bounds
    }

    /// Clicks go to the content above, or to the window background so a panel can still be dragged.
    override func hitTest(_ point: NSPoint) -> NSView? { nil }

    /// Other accessibility options post the same notification as Reduce Transparency, so nothing is redrawn unless
    /// the level really changed, and the material is rebuilt only when it appears or disappears.
    private func levelMayHaveChanged() {
        let next = officeKitGlassResolvedLevel()
        guard next != level else { return }
        level = next
        setMaterialShown(mode != .veilOnly && officeKitGlassShowsMaterial(level))
        applyVeil()
    }

    private func setMaterialShown(_ shown: Bool) {
        guard shown != (material != nil) else { return }
        material?.removeFromSuperview()
        material = nil
        guard shown else { return }
        let view = makeMaterial()
        view.frame = bounds
        view.autoresizingMask = [.width, .height]
        addSubview(view, positioned: .below, relativeTo: veil)
        material = view
    }

    /// NSGlassEffectView needs the macOS 26 SDK (Xcode 26) to compile; older toolchains build the blur fallback only.
    private func makeMaterial() -> NSView {
        #if compiler(>=6.2)
        if #available(macOS 26.0, *) {
            let glass = NSGlassEffectView()
            glass.cornerRadius = cornerRadius
            return glass
        }
        #endif
        let effect = NSVisualEffectView()
        effect.blendingMode = .behindWindow
        if mode == .window {
            // A window background: the system's own translucent window material, dimmed when the window is inactive.
            effect.material = .underWindowBackground
            effect.state = .followsWindowActiveState
        } else {
            effect.material = .popover
            effect.state = .active
            effect.maskImage = Self.roundedMask(radius: cornerRadius)
        }
        return effect
    }

    /// A window's web page paints its own tint (it follows the app's Light/Dark choice), so the window mode has none.
    private func applyVeil() {
        guard mode != .window else {
            veil.layer?.backgroundColor = CGColor.clear
            return
        }
        let tint = officeKitGlassVeil(level, dark: officeKitGlassIsDark(effectiveAppearance))
        veil.layer?.backgroundColor = officeKitGlassColor(tint).cgColor
    }

    /// A stretchable rounded-rect mask for NSVisualEffectView, which ignores layer corner radii.
    static func roundedMask(radius: CGFloat) -> NSImage {
        let edge = max(radius, 1) * 2 + 1
        let image = NSImage(size: NSSize(width: edge, height: edge), flipped: false) { rect in
            NSColor.black.setFill()
            NSBezierPath(roundedRect: rect, xRadius: radius, yRadius: radius).fill()
            return true
        }
        image.capInsets = NSEdgeInsets(top: radius, left: radius, bottom: radius, right: radius)
        image.resizingMode = .stretch
        return image
    }
}

/// The window that holds a window's page now: its own, except for Quick controls, whose page moves into a panel.
var officeKitHostWindow: (NSWindow) -> NSWindow = { $0 }

private let officeKitWindowGlassIdentifier = NSUserInterfaceItemIdentifier("officekit-window-glass")

/// Puts glass behind a web card in a transparent Tauri window (Quick Access, the Speech Coach workspace). The frame is
/// the card's box in CSS pixels from the top-left of the window. Main thread. Returns the level the glass is drawn at
/// (0 Clear, 1 Tinted, 2 Solid, which Reduce Transparency forces), or -1 when it could not be placed.
@_cdecl("officekit_glass_place")
public func officekitGlassPlace(
    _ window: UnsafeMutableRawPointer?, _ x: Double, _ y: Double, _ width: Double, _ height: Double, _ radius: Double
) -> Int32 {
    guard Thread.isMainThread, let window else { return -1 }
    let nsWindow = officeKitHostWindow(Unmanaged<NSWindow>.fromOpaque(window).takeUnretainedValue())
    guard let container = nsWindow.contentView,
          let frame = officeKitGlassFrame(
            x: x, y: y, width: width, height: height, radius: radius,
            containerHeight: Double(container.bounds.height), flipped: container.isFlipped)
    else { return -1 }
    let glass: OfficeKitGlassBackground
    if let existing = container.subviews.first(where: { $0.identifier == officeKitWindowGlassIdentifier }) as? OfficeKitGlassBackground {
        glass = existing
    } else {
        glass = OfficeKitGlassBackground(cornerRadius: CGFloat(frame.radius))
        glass.identifier = officeKitWindowGlassIdentifier
        container.addSubview(glass, positioned: .below, relativeTo: nil)
    }
    // The card sets the size. It stays the same distance from the window's top when the window grows or shrinks
    // (Quick Access changes height without the card moving), so a bottom-up view pins its top margin.
    glass.autoresizingMask = container.isFlipped ? [] : [.minYMargin]
    glass.frame = NSRect(x: frame.x, y: frame.y, width: frame.width, height: frame.height)
    glass.cornerRadius = CGFloat(frame.radius)
    return officeKitGlassResolvedLevel().rawValue
}

private let officeKitMainWindowGlassIdentifier = NSUserInterfaceItemIdentifier("officekit-main-window-glass")

/// The window's WKWebView (Tauri's subclass of it), found without linking WebKit.
private func officeKitFindWebView(in view: NSView) -> NSView? {
    guard let webViewClass = NSClassFromString("WKWebView") else { return nil }
    var queue = [view]
    while !queue.isEmpty {
        let next = queue.removeFirst()
        if next.isKind(of: webViewClass) { return next }
        queue.append(contentsOf: next.subviews)
    }
    return nil
}

/// Puts glass behind the whole main window (approved 2026-12-11), under its transparent web view, and gives the window
/// the app's own Light or Dark appearance so the material matches the page's theme. Main thread. Returns the level
/// the page should style for (0 Clear, 1 Tinted, 2 Solid, which Reduce Transparency forces), or -1 on failure.
@_cdecl("officekit_window_glass_fill")
public func officekitWindowGlassFill(_ window: UnsafeMutableRawPointer?, _ dark: Int32) -> Int32 {
    guard Thread.isMainThread, let window else { return -1 }
    let nsWindow = Unmanaged<NSWindow>.fromOpaque(window).takeUnretainedValue()
    guard let container = nsWindow.contentView else { return -1 }
    nsWindow.appearance = NSAppearance(named: dark != 0 ? .darkAqua : .aqua)
    if !container.subviews.contains(where: { $0.identifier == officeKitMainWindowGlassIdentifier }) {
        // The web view stops painting its white page so the glass shows through; the page paints its own tint
        // (or today's opaque colour at Solid). The same KVC key wry uses for Tauri's transparent windows.
        guard let webView = officeKitFindWebView(in: container) else { return -1 }
        webView.setValue(false, forKey: "drawsBackground")
        // Behind-window glass samples the desktop only through a non-opaque window with a clear background;
        // an opaque window paints its own window colour and the glass shows as flat grey.
        nsWindow.isOpaque = false
        nsWindow.backgroundColor = .clear
        let glass = OfficeKitGlassBackground(cornerRadius: 0, mode: .window)
        glass.identifier = officeKitMainWindowGlassIdentifier
        glass.frame = container.bounds
        glass.autoresizingMask = [.width, .height]
        container.addSubview(glass, positioned: .below, relativeTo: nil)
    }
    return officeKitGlassResolvedLevel().rawValue
}
