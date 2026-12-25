import AppKit
import ApplicationServices

// Desktops in the menu bar. Reads macOS's Spaces list through private CoreGraphics calls resolved
// with dlsym (any failure means "unavailable", never a crash), shows the current desktop in a status
// item and lists the desktops in a drawer. Names, colours and the switch live in Rust: this file
// draws the model Rust pushes and reports the user's edits back through callbacks. Nothing here runs
// unless Rust starts it, which happens only while the switch is on and the licence is Active.

public typealias DesktopsChangeCallback = @convention(c) (UnsafePointer<UInt8>?, UInt64) -> Void
/// Rename and colour callbacks answer 0 when Rust saved the change and 1 when it refused it.
public typealias DesktopsRenameCallback = @convention(c) (UnsafePointer<UInt8>?, UInt64, UnsafePointer<UInt8>?, UInt64) -> Int32
public typealias DesktopsColorCallback = @convention(c) (UnsafePointer<UInt8>?, UInt64, UnsafePointer<UInt8>?, UInt64) -> Int32
/// Returns 0 when the choice was saved and 1 when it was not.
public typealias DesktopsBannerCallback = @convention(c) (Int32) -> Int32
public typealias DesktopsReportCallback = @convention(c) () -> Void
/// Returns 0 while the licence is Active and 1 when it is not; Rust then stops the item.
public typealias DesktopsLicensedCallback = @convention(c) () -> Int32

private let desktopsDrawerWidth = CGFloat(OfficeKitPanelSpec.Desktops.drawerWidth)

/// Decodes the model Rust pushes. Only `officekit_desktops_update` uses it, on the main thread.
private let desktopsDecoder = JSONDecoder()

/// Sends two UTF-8 strings to a rename or colour callback as a pair of byte buffers. Returns Rust's answer.
private func sendUTF8Pair(_ first: String, _ second: String, to callback: DesktopsRenameCallback) -> Int32 {
    let firstBytes = Array(first.utf8)
    let secondBytes = Array(second.utf8)
    return firstBytes.withUnsafeBufferPointer { firstBuffer in
        secondBytes.withUnsafeBufferPointer { secondBuffer in
            callback(firstBuffer.baseAddress, UInt64(firstBuffer.count), secondBuffer.baseAddress, UInt64(secondBuffer.count))
        }
    }
}

// MARK: - Private space reader

private typealias CGSMainConnectionIDFunction = @convention(c) () -> Int32
private typealias CGSCopyManagedDisplaySpacesFunction = @convention(c) (Int32) -> UnsafeRawPointer?
private typealias CGSGetActiveSpaceFunction = @convention(c) (Int32) -> UInt64

/// The three CoreGraphics symbols the space list needs. Resolved once; a missing one means unavailable.
private struct DesktopsPrivateAPI {
    let mainConnection: CGSMainConnectionIDFunction
    let copyManagedDisplaySpaces: CGSCopyManagedDisplaySpacesFunction
    let activeSpace: CGSGetActiveSpaceFunction

    static let resolved: DesktopsPrivateAPI? = {
        guard let mainConnection = desktopsSymbol("CGSMainConnectionID", as: CGSMainConnectionIDFunction.self),
              let copy = desktopsSymbol("CGSCopyManagedDisplaySpaces", as: CGSCopyManagedDisplaySpacesFunction.self),
              let activeSpace = desktopsSymbol("CGSGetActiveSpace", as: CGSGetActiveSpaceFunction.self) else { return nil }
        return DesktopsPrivateAPI(mainConnection: mainConnection, copyManagedDisplaySpaces: copy, activeSpace: activeSpace)
    }()
}

/// Looks a symbol up in the framework that owns it, opened only if it is already loaded (RTLD_NOLOAD),
/// so a same-named symbol in another image cannot be picked up. Every loaded image is searched only
/// when neither framework has it.
private func desktopsSymbol<T>(_ name: String, as type: T.Type) -> T? {
    let owners = [
        "/System/Library/PrivateFrameworks/SkyLight.framework/SkyLight",
        "/System/Library/Frameworks/ApplicationServices.framework/Frameworks/CoreGraphics.framework/CoreGraphics",
    ]
    for owner in owners {
        if let handle = dlopen(owner, RTLD_LAZY | RTLD_NOLOAD), let pointer = dlsym(handle, name) {
            return unsafeBitCast(pointer, to: type)
        }
    }
    // RTLD_DEFAULT is (void *)-2 on Darwin.
    guard let pointer = dlsym(UnsafeMutableRawPointer(bitPattern: -2), name) else { return nil }
    return unsafeBitCast(pointer, to: type)
}

private enum DesktopsReader {
    /// Reads the space list now. Nil when a symbol is missing, the result is not an array, or the list
    /// has an unexpected shape.
    static func snapshot() -> DesktopSnapshot? {
        guard let api = DesktopsPrivateAPI.resolved else { return nil }
        let connection = api.mainConnection()
        guard let pointer = api.copyManagedDisplaySpaces(connection) else { return nil }
        // The result is read as an array only after its type is checked; any other type is unavailable.
        let value = Unmanaged<CFTypeRef>.fromOpaque(pointer).takeRetainedValue()
        guard CFGetTypeID(value) == CFArrayGetTypeID() else { return nil }
        let raw = value as! NSArray
        let active = Int(truncatingIfNeeded: api.activeSpace(connection))
        return parseManagedDisplaySpaces(raw as Any, activeSpaceID: active)
    }

    static func hotkeys() -> Any? {
        UserDefaults(suiteName: "com.apple.symbolichotkeys")?.dictionary(forKey: "AppleSymbolicHotKeys")
    }

    /// The space list with the settings the caller has read. Reading the list is cheap; the settings are not.
    static func report(accessibility: Bool, shortcuts: [DesktopShortcutState]) -> DesktopReport {
        guard let snapshot = snapshot() else {
            return DesktopReport(available: false, accessibility: accessibility, shortcuts: shortcuts, displays: [], complete: false)
        }
        return DesktopReport(available: true, accessibility: accessibility, shortcuts: shortcuts, displays: snapshot.displays, complete: snapshot.complete)
    }
}

/// The app names of full-screen spaces, by process ID. An entry lasts until that process terminates.
private enum DesktopsAppNames {
    private static var names: [Int: String] = [:]
    private static var terminationObserver: NSObjectProtocol?

    static func name(for processID: Int) -> String? {
        if let cached = names[processID] { return cached }
        guard let pid = desktopsOwnerPID(processID),
              let resolved = NSRunningApplication(processIdentifier: pid)?.localizedName else { return nil }
        names[processID] = resolved
        return resolved
    }

    /// Called with the observer on; main thread only, like every other entry point here.
    static func observeTerminations() {
        guard terminationObserver == nil else { return }
        terminationObserver = NSWorkspace.shared.notificationCenter.addObserver(
            forName: NSWorkspace.didTerminateApplicationNotification,
            object: nil,
            queue: .main
        ) { notification in
            guard let app = notification.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication else { return }
            names[Int(app.processIdentifier)] = nil
        }
    }

    static func stopObserving() {
        if let terminationObserver {
            NSWorkspace.shared.notificationCenter.removeObserver(terminationObserver)
        }
        terminationObserver = nil
        names = [:]
    }
}

// MARK: - Model pushed by Rust

/// The merged status Rust pushes (`DesktopsStatus` in desktops.rs, camelCase).
struct DesktopsModel: Decodable {
    let enabled: Bool
    let banner: Bool
    let available: Bool
    let accessibility: Bool
    let displays: [Display]
    let shortcuts: [String]

    struct Display: Decodable {
        let id: String
        let name: String
        let spaces: [Space]

        /// The user desktops on this display ("Desktop N" of M).
        var userCount: Int { spaces.filter { $0.kind == .user }.count }
        var fullscreenCount: Int { spaces.filter { $0.kind == .fullscreen }.count }
        /// "1 desktop · 1 full-screen app".
        var countSubtitle: String { desktopsCountSubtitle(userCount: userCount, fullscreenCount: fullscreenCount) }
    }

    struct Space: Decodable {
        let uuid: String
        /// "Desktop N" on its own display; the drawer's own name for it.
        let index: Int
        /// The number macOS uses for ⌃N and Go to, counted across displays.
        let globalIndex: Int
        let kind: DesktopSpaceKind
        let current: Bool
        let name: String
        /// "none" for a desktop nobody has coloured yet, otherwise one of the eight colour ids.
        let color: String
    }

    var shortcutStates: [DesktopShortcutState] {
        shortcuts.map { DesktopShortcutState(rawValue: $0) ?? .off }
    }

    /// The desktops that can be numbered with ⌃N, counted across displays, so the notices name only desktops that exist.
    var userDesktopCount: Int {
        displays.reduce(0) { $0 + $1.userCount }
    }
}

/// The current desktop of the display at `index` in the model, if it has one.
private func desktopsCurrentSpace(in model: DesktopsModel, displayIndex index: Int?) -> (display: DesktopsModel.Display, space: DesktopsModel.Space)? {
    guard let index, index < model.displays.count else { return nil }
    let display = model.displays[index]
    guard let space = display.spaces.first(where: \.current) else { return nil }
    return (display, space)
}

/// The UUID string of a screen's display, the value CGS lists as its "Display Identifier".
private func desktopsScreenUUID(_ screen: NSScreen?) -> String? {
    guard let number = screen?.deviceDescription[NSDeviceDescriptionKey(rawValue: "NSScreenNumber")] as? NSNumber,
          let uuid = CGDisplayCreateUUIDFromDisplayID(CGDirectDisplayID(number.uint32Value))?.takeRetainedValue() else { return nil }
    return CFUUIDCreateString(nil, uuid) as String?
}

// MARK: - Colours

/// The eight desktop colours. The stored id for the mock's violet token is "violet".
private let desktopsPalette: [String: (light: UInt32, dark: UInt32)] = [
    "blue": (0x2f7fc1, 0x5aa6e6),
    "teal": (0x2a958a, 0x4cc0b2),
    "green": (0x3d9a4f, 0x6cc47c),
    "yellow": (0xc29a1c, 0xe6c24a),
    "orange": (0xd0702e, 0xf0934f),
    "red": (0xc9474f, 0xf07a80),
    "pink": (0xc4528f, 0xea7fb8),
    "violet": (0x7d5cc4, 0xa98cf0),
]

/// The colour a dot shows. "none" (and any id not in the palette) is the grey of the mock's unnamed
/// desktops, drawn in the secondary label colour.
private func desktopsColor(_ id: String) -> NSColor {
    guard let pair = desktopsPalette[id] else { return .secondaryLabelColor }
    return NSColor(name: nil) { appearance in
        let isDark = appearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
        let hex = isDark ? pair.dark : pair.light
        return NSColor(
            srgbRed: CGFloat((hex >> 16) & 0xff) / 255,
            green: CGFloat((hex >> 8) & 0xff) / 255,
            blue: CGFloat(hex & 0xff) / 255,
            alpha: 1
        )
    }
}

private let desktopsColorNames: [(id: String, title: String)] = [
    ("blue", "Blue"), ("teal", "Teal"), ("green", "Green"), ("yellow", "Yellow"),
    ("orange", "Orange"), ("red", "Red"), ("pink", "Pink"), ("violet", "Violet"),
]

// MARK: - Small views

/// A coloured dot, or a hollow ring for a full-screen space.
private final class DesktopDotView: NSView {
    var fill: NSColor?
    private let dotSize: CGFloat

    init(size: CGFloat) {
        dotSize = size
        super.init(frame: .zero)
    }

    required init?(coder: NSCoder) {
        fatalError("DesktopDotView is built in code only")
    }

    override var intrinsicContentSize: NSSize { NSSize(width: dotSize, height: dotSize) }

    override func draw(_ dirtyRect: NSRect) {
        let path = NSBezierPath(ovalIn: bounds.insetBy(dx: 1, dy: 1))
        if let fill {
            fill.setFill()
            path.fill()
        } else {
            NSColor.secondaryLabelColor.setStroke()
            path.lineWidth = 1.5
            path.stroke()
        }
    }
}

/// A button that runs a closure. Its target is itself, so no controller method is needed per control.
/// Space and VoiceOver's press reach it as an ordinary button action.
private class ClosureButton: NSButton {
    var handler: (() -> Void)?

    init(title: String, handler: (() -> Void)?) {
        self.handler = handler
        super.init(frame: .zero)
        self.title = title
        target = self
        action = #selector(fire)
    }

    required init?(coder: NSCoder) {
        fatalError("ClosureButton is built in code only")
    }

    @objc private func fire() {
        handler?()
    }
}

/// A desktop's name. A single click goes to the desktop (after the double-click interval, so a
/// double-click can rename instead). A double-click, or Return on the focused name, renames it.
private final class DesktopNameButton: ClosureButton {
    var onRename: (() -> Void)?
    private var pendingGo: DispatchWorkItem?

    override func mouseDown(with event: NSEvent) {
        guard isEnabled else { return }
        if event.clickCount >= 2 {
            // The second click of a double-click renames, and the first click's switch is dropped.
            pendingGo?.cancel()
            pendingGo = nil
            onRename?()
            return
        }
        let work = DispatchWorkItem { [weak self] in
            self?.pendingGo = nil
            self?.handler?()
        }
        pendingGo = work
        DispatchQueue.main.asyncAfter(deadline: .now() + NSEvent.doubleClickInterval, execute: work)
    }

    override func keyDown(with event: NSEvent) {
        // Return (36) and Enter on the keypad (76) rename. Space goes to the desktop, as on any button.
        if event.keyCode == 36 || event.keyCode == 76 {
            onRename?()
            return
        }
        super.keyDown(with: event)
    }
}

/// A part of a desktop's row that is not a button (the dot, the ⌃N hint). A click on it goes to the name
/// button, as a click on the name does, so the whole name area behaves the same.
private final class DesktopRowAreaView: NSView {
    weak var forwardTo: NSButton?

    override func mouseDown(with event: NSEvent) {
        guard let forwardTo else {
            super.mouseDown(with: event)
            return
        }
        forwardTo.mouseDown(with: event)
    }
}

/// A colour circle for a swatch (prototype `.mb-cols`: 16 pt). The chosen one has a ring 2 pt outside it.
private func swatchImage(color: NSColor, chosen: Bool) -> NSImage {
    let swatch = CGFloat(OfficeKitPanelSpec.Desktops.swatch)
    return NSImage(size: NSSize(width: swatch + 6, height: swatch + 6), flipped: false) { rect in
        color.setFill()
        NSBezierPath(ovalIn: rect.insetBy(dx: 3, dy: 3)).fill()
        if chosen {
            NSColor.secondaryLabelColor.setStroke()
            let ring = NSBezierPath(ovalIn: rect.insetBy(dx: 0.75, dy: 0.75))
            ring.lineWidth = 1.5
            ring.stroke()
        }
        return true
    }
}

// MARK: - Switch banner

private let desktopsBannerFade: TimeInterval = 0.1
private let desktopsBannerHold: TimeInterval = 0.3

/// What the banner shows for one switch.
private struct DesktopBannerItem {
    /// The CGS identifier of the display that switched; it picks the screen the banner is centred on.
    let displayIdentifier: String
    let name: String
    let color: String
    let isFullscreen: Bool
    let subtitle: String
}

/// Shows one name banner at a time. A switch during a banner replaces it at once.
private final class DesktopBannerController {
    static let shared = DesktopBannerController()

    /// A `DictationOverlayPanel`: borderless, never key or main, so a switch cannot take focus.
    private var panel: DictationOverlayPanel?
    /// Bumped on every step, so a timer or animation from an earlier banner does nothing.
    private var generation: UInt64 = 0

    func show(_ item: DesktopBannerItem) {
        present(item)
    }

    func stop() {
        generation &+= 1
        panel?.orderOut(nil)
        panel = nil
    }

    private func present(_ item: DesktopBannerItem) {
        generation &+= 1
        let token = generation
        let reduceMotion = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
        let panel = self.panel ?? makePanel()
        self.panel = panel
        let content = bannerContent(item)
        panel.contentView = content
        panel.setFrame(bannerFrame(identifier: item.displayIdentifier, size: content.fittingSize), display: true)
        panel.alphaValue = reduceMotion ? 1 : 0
        panel.orderFrontRegardless()
        announce(item)
        setAlpha(1, animated: !reduceMotion, duration: desktopsBannerFade) { [weak self] in
            DispatchQueue.main.asyncAfter(deadline: .now() + desktopsBannerHold) {
                guard let self, self.generation == token else { return }
                self.setAlpha(0, animated: !reduceMotion, duration: desktopsBannerFade) {
                    guard self.generation == token else { return }
                    self.panel?.orderOut(nil)
                }
            }
        }
    }

    private func setAlpha(_ alpha: CGFloat, animated: Bool, duration: TimeInterval, then: @escaping () -> Void) {
        guard let panel else { return then() }
        guard animated else {
            panel.alphaValue = alpha
            return then()
        }
        NSAnimationContext.runAnimationGroup({ context in
            context.duration = duration
            panel.animator().alphaValue = alpha
        }, completionHandler: then)
    }

    private func makePanel() -> DictationOverlayPanel {
        let panel = DictationOverlayPanel(
            contentRect: .zero,
            styleMask: [.borderless, .nonactivatingPanel],
            backing: .buffered,
            defer: false
        )
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = true
        panel.hidesOnDeactivate = false
        panel.isReleasedWhenClosed = false
        panel.ignoresMouseEvents = true
        // Kept out of screen shares and recordings, like the dictation coach HUD.
        panel.sharingType = .none
        panel.level = .statusBar
        panel.collectionBehavior = [.canJoinAllSpaces, .stationary, .fullScreenAuxiliary, .ignoresCycle]
        return panel
    }

    private func bannerContent(_ item: DesktopBannerItem) -> NSView {
        let dot = DesktopDotView(size: CGFloat(OfficeKitPanelSpec.Desktops.bannerDot))
        dot.fill = item.isFullscreen ? nil : desktopsColor(item.color)

        let name = NSTextField(labelWithString: item.name)
        // Prototype `#mb-banner`: 22 pt semibold, a 12 pt subtitle in the faint ink, 14 × 22 pt padding.
        name.font = .systemFont(ofSize: CGFloat(OfficeKitPanelSpec.Desktops.bannerFont), weight: .semibold)
        name.lineBreakMode = .byTruncatingTail
        name.maximumNumberOfLines = 1
        let subtitle = NSTextField(labelWithString: item.subtitle)
        subtitle.font = .systemFont(ofSize: 12)
        subtitle.textColor = .secondaryLabelColor
        let text = NSStackView(views: [name, subtitle])
        text.orientation = .vertical
        text.alignment = .leading
        text.spacing = 2

        let row = NSStackView(views: [dot, text])
        row.orientation = .horizontal
        row.alignment = .centerY
        row.spacing = 10
        row.edgeInsets = NSEdgeInsets(top: 14, left: 22, bottom: 14, right: 22)
        row.translatesAutoresizingMaskIntoConstraints = false

        let card = NSVisualEffectView()
        card.material = .hudWindow
        card.blendingMode = .behindWindow
        card.state = .active
        card.wantsLayer = true
        card.layer?.cornerRadius = CGFloat(OfficeKitPanelSpec.Desktops.bannerRadius)
        card.layer?.masksToBounds = true
        card.maskImage = OfficeKitGlassBackground.roundedMask(radius: CGFloat(OfficeKitPanelSpec.Desktops.bannerRadius))
        card.addSubview(row)
        NSLayoutConstraint.activate([
            row.leadingAnchor.constraint(equalTo: card.leadingAnchor),
            row.trailingAnchor.constraint(equalTo: card.trailingAnchor),
            row.topAnchor.constraint(equalTo: card.topAnchor),
            row.bottomAnchor.constraint(equalTo: card.bottomAnchor),
        ])
        card.layoutSubtreeIfNeeded()
        return card
    }

    /// Centred across the display that switched (the main screen when its identifier has no screen match),
    /// with the centre 52% down from the top, as in the approved mock.
    private func bannerFrame(identifier: String, size: NSSize) -> NSRect {
        let screen = NSScreen.screens.first { desktopsScreenUUID($0)?.caseInsensitiveCompare(identifier) == .orderedSame }
            ?? NSScreen.main ?? NSScreen.screens.first
        let frame = screen?.frame ?? NSRect(origin: .zero, size: size)
        let centreY = frame.maxY - frame.height * 0.52
        return NSRect(x: frame.midX - size.width / 2, y: centreY - size.height / 2, width: size.width, height: size.height)
    }

    private func announce(_ item: DesktopBannerItem) {
        NSAccessibility.post(
            element: NSApp as Any,
            notification: .announcementRequested,
            userInfo: [.announcement: "Switched to \(item.name)"]
        )
    }
}

// MARK: - Controller

private final class DesktopsController: NSObject, NSPopoverDelegate, NSTextFieldDelegate {
    static let shared = DesktopsController()

    var changeCallback: DesktopsChangeCallback?
    var renameCallback: DesktopsRenameCallback?
    var colorCallback: DesktopsColorCallback?
    var bannerCallback: DesktopsBannerCallback?
    var reportCallback: DesktopsReportCallback?
    var licensedCallback: DesktopsLicensedCallback?

    private var item: NSStatusItem?
    /// True from `start` until `stop`. A delayed re-read checks it, so nothing is read or pushed after stop.
    private var running = false
    /// The CGS display identifiers from the last read, in the order Rust's model lists the displays.
    private var displayIdentifiers: [String] = []
    /// The current space's UUID per display identifier at the last read. A change between reads is a switch.
    private var lastCurrentSpaces: [String: String] = [:]
    /// Accessibility and the shortcut states, read when the drawer opens, when the launcher asks and at start.
    private var accessibility = false
    private var shortcuts = [DesktopShortcutState](repeating: .off, count: desktopsShortcutCount)
    /// The bytes of the last report sent to Rust. A re-read that gives the same bytes sends nothing.
    private var lastReport: Data?
    private var spaceObserver: NSObjectProtocol?
    private var model: DesktopsModel?
    private var popover: NSPopover?
    private let outsideClicks = OutsideClicks()
    private var drawerController: NSViewController?
    /// The desktop whose name is being edited, if any. A model push does not rebuild the drawer meanwhile.
    private var editingUUID: String?
    private weak var editingField: NSTextField?
    private weak var editingHint: NSTextField?
    private weak var editingLength: NSTextField?
    /// The text in the rename field when a colour pick rebuilds the drawer. The rebuilt field starts with it.
    private var carriedName: String?
    /// Colour picks made while editing, shown before Rust's next push confirms them.
    private var pendingColors: [String: String] = [:]
    /// Shown under the list when Rust refuses a rename or colour. Cleared by the next model or action.
    private var drawerError: String?
    /// The desktop New desktop just added: outlined, with a hint to name it, until the drawer closes.
    private var newDesktopUUID: String?
    /// True while New desktop is pressing Mission Control's +, so a second click waits for the first.
    private var addingDesktop = false

    // MARK: Lifecycle

    func start() {
        running = true
        if item == nil {
            let created = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
            created.button?.target = self
            created.button?.action = #selector(toggle(_:))
            item = created
        }
        if spaceObserver == nil {
            spaceObserver = NSWorkspace.shared.notificationCenter.addObserver(
                forName: NSWorkspace.activeSpaceDidChangeNotification,
                object: nil,
                queue: .main
            ) { [weak self] _ in
                self?.spaceDidChange()
            }
        }
        DesktopsAppNames.observeTerminations()
        readSettings()
        sendReport()
    }

    func stop() {
        running = false
        closePopover()
        if let spaceObserver {
            NSWorkspace.shared.notificationCenter.removeObserver(spaceObserver)
        }
        spaceObserver = nil
        if let item {
            NSStatusBar.system.removeStatusItem(item)
        }
        item = nil
        model = nil
        pendingColors = [:]
        drawerError = nil
        newDesktopUUID = nil
        displayIdentifiers = []
        lastCurrentSpaces = [:]
        lastReport = nil
        DesktopsAppNames.stopObserving()
        DesktopBannerController.shared.stop()
    }

    /// Reads Accessibility and the shortcut states. They change rarely, so they are not read on each space change.
    func readSettings() {
        accessibility = officekitMayControl()
        shortcuts = symbolicHotkeyStates(DesktopsReader.hotkeys())
    }

    /// Called from Rust before the launcher lists its Go to rows: fresh settings, then the space list.
    func refreshFromLauncher() {
        // Nothing is shown while stopped, so there is nothing to refresh.
        guard item != nil else { return }
        readSettings()
        sendReport()
    }

    func update(_ next: DesktopsModel) {
        model = next
        pendingColors = [:]
        drawerError = nil
        refreshTitle()
        // Without a readable list there is no desktop to rename, so an open rename ends and the notice replaces it.
        // An ordinary update keeps the rename and its draft text.
        if !next.available {
            editingUUID = nil
            carriedName = nil
        }
        if editingUUID == nil {
            rebuildDrawer()
        }
    }

    // MARK: Reading

    private func spaceDidChange() {
        sendReport()
        // macOS can report the new space late, so a second read follows shortly after.
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) { [weak self] in
            guard let self = self, self.running else { return }
            self.sendReport()
        }
    }

    /// Reads the spaces and passes the report to Rust, which stores it and pushes the model back.
    /// Rust pushes synchronously on the main thread, so the model is current when the banners are decided.
    /// Nothing is read or sent once the item has been stopped.
    private func sendReport() {
        guard running, item != nil, let changeCallback else { return }
        let report = DesktopsReader.report(accessibility: accessibility, shortcuts: shortcuts)
        let displays = report.available ? report.displays : []
        displayIdentifiers = displays.map(\.identifier)
        let current = desktopsCurrentSpaces(displays)
        let switched = desktopsSwitchedDisplays(previous: lastCurrentSpaces, current: current)
        lastCurrentSpaces = current
        guard let data = desktopReportJSON(report, appName: { DesktopsAppNames.name(for: $0) }) else { return }
        // A re-read with the same bytes changed nothing, so Rust is not called and no banner is due.
        guard data != lastReport else { return }
        lastReport = data
        data.withUnsafeBytes { raw in
            changeCallback(raw.baseAddress?.assumingMemoryBound(to: UInt8.self), UInt64(raw.count))
        }
        refreshTitle()
        showBanners(for: switched)
    }

    /// One banner per display that switched, shown only when Desktops and the banner are on.
    private func showBanners(for identifiers: [String]) {
        guard let model, model.enabled, model.banner, model.available else { return }
        for identifier in identifiers {
            guard let index = displayIdentifiers.firstIndex(of: identifier),
                  let current = desktopsCurrentSpace(in: model, displayIndex: index) else { continue }
            let subtitle: String
            if current.space.kind == .user {
                subtitle = "Desktop \(current.space.index) of \(current.display.userCount)"
            } else {
                subtitle = "Full-screen app"
            }
            DesktopBannerController.shared.show(DesktopBannerItem(
                displayIdentifier: identifier,
                name: current.space.name,
                color: current.space.color,
                isFullscreen: current.space.kind == .fullscreen,
                subtitle: subtitle
            ))
        }
    }

    // MARK: Status item

    private func refreshTitle() {
        guard let button = item?.button else { return }
        let font = NSFont.menuBarFont(ofSize: 0)
        let title = NSMutableAttributedString()
        guard let model, model.available else {
            title.append(NSAttributedString(string: "○ ", attributes: [.font: font, .foregroundColor: NSColor.secondaryLabelColor]))
            title.append(NSAttributedString(string: "Desktops", attributes: [.font: font]))
            button.attributedTitle = title
            button.toolTip = "Desktops are not available on this Mac"
            button.setAccessibilityLabel("Desktops: not available")
            return
        }
        // The display that holds the menu-bar item: the screen of its window, matched by its UUID.
        // NSScreen.main follows keyboard focus, so it is only the fallback.
        let displayIndex = desktopsDisplayIndex(identifiers: displayIdentifiers, screenUUID: desktopsScreenUUID(item?.button?.window?.screen ?? NSScreen.main))
        guard let current = desktopsCurrentSpace(in: model, displayIndex: displayIndex) else {
            button.attributedTitle = NSAttributedString(string: "Desktops", attributes: [.font: font])
            button.toolTip = nil
            return
        }
        let (display, space) = current
        let dot: NSAttributedString
        if space.kind == .fullscreen {
            dot = NSAttributedString(string: "○ ", attributes: [.font: font, .foregroundColor: NSColor.secondaryLabelColor])
        } else {
            dot = NSAttributedString(string: "● ", attributes: [.font: font, .foregroundColor: desktopsColor(colorID(for: space))])
        }
        title.append(dot)
        title.append(NSAttributedString(string: desktopsMenuBarName(space.name), attributes: [.font: font]))
        button.attributedTitle = title
        button.toolTip = space.name
        if space.kind == .user {
            button.setAccessibilityLabel("Desktop: \(space.name), \(space.index) of \(display.userCount)")
        } else {
            button.setAccessibilityLabel("Full-screen app: \(space.name)")
        }
    }

    // MARK: Drawer

    @objc private func toggle(_ sender: Any?) {
        if popover?.isShown == true {
            closePopover()
            return
        }
        guard let button = item?.button else { return }
        // A stats drawer or Quick controls may be open: a press on this item is not a press outside them.
        MenuBarPanels.shared.opening("desktops") { [weak self] in self?.closePopover() }
        // A fresh read on open picks up accessibility and shortcut changes made outside OfficeKit.
        readSettings()
        sendReport()
        let view = drawerView()
        let controller = NSViewController()
        controller.view = view
        let popover = NSPopover()
        popover.behavior = .transient
        popover.delegate = self
        popover.contentViewController = controller
        popover.contentSize = NSSize(width: desktopsDrawerWidth, height: drawerHeight(for: view))
        popover.showUnderMenuBar(button)
        self.popover = popover
        drawerController = controller
        outsideClicks.watch(anchor: button.window?.frame) { [weak self] in self?.closePopover() }
    }

    private func closePopover() {
        // performClose reaches popoverDidClose, which clears the drawer's state.
        popover?.performClose(nil)
    }

    func popoverWillClose(_ notification: Notification) {
        // A name typed before Tab moved focus to the swatches is saved, as a click away would save it.
        // Not while Desktops is being turned off (`stop` clears `running` before it closes the drawer).
        if running, editingUUID != nil, let field = editingField, desktopsNameIsValid(field.stringValue) {
            finishRename(save: true)
        }
    }

    func popoverDidClose(_ notification: Notification) {
        // A close reported after the drawer was opened again is the old popover's: the new one stays as it is.
        if let closed = notification.object as? NSPopover, let current = popover, closed !== current { return }
        outsideClicks.stop()
        MenuBarPanels.shared.closed("desktops")
        popover = nil
        drawerController = nil
        editingUUID = nil
        carriedName = nil
        // Mission Control can close the drawer while New desktop runs; the outline is kept for its reopen.
        if !addingDesktop { newDesktopUUID = nil }
    }

    /// The colour a desktop shows: a pick made while editing, until Rust's next push confirms it.
    private func colorID(for space: DesktopsModel.Space) -> String {
        pendingColors[space.uuid] ?? space.color
    }

    private func rebuildDrawer() {
        guard let popover, popover.isShown, let controller = drawerController else { return }
        let view = drawerView()
        controller.view = view
        popover.contentSize = NSSize(width: desktopsDrawerWidth, height: drawerHeight(for: view))
    }

    /// The popover height for a drawer: the list's full height, capped to the visible area of the screen
    /// the menu bar item is on. Past the cap the drawer scrolls (see `wrapDrawer`).
    private func drawerHeight(for view: NSView) -> CGFloat {
        view.fittingSize.height
    }

    private func drawerView() -> NSView {
        let stack = NSStackView()
        stack.orientation = .vertical
        stack.alignment = .width
        stack.spacing = 8
        stack.translatesAutoresizingMaskIntoConstraints = false
        guard let model else {
            stack.addArrangedSubview(label("Desktops", size: 13, weight: .semibold))
            return wrapDrawer(stack)
        }

        let subtitle: String
        if !model.available {
            subtitle = "Not available"
        } else if model.displays.count == 1 {
            subtitle = model.displays[0].countSubtitle
        } else {
            subtitle = "\(model.displays.count) displays"
        }
        stack.addArrangedSubview(headerRow(title: "Desktops", subtitle: subtitle))

        if !model.available {
            stack.addArrangedSubview(wrapped(
                "This version of macOS is not sharing its desktop list with OfficeKit, so naming and Go to are off. The rest of OfficeKit works as usual.",
                color: .secondaryLabelColor
            ))
            // The in-text "Report this" link: opens Help & feedback with the macOS version filled in.
            let report = ClosureButton(title: "Report this", handler: { [weak self] in self?.reportCallback?() })
            report.isBordered = false
            report.font = .systemFont(ofSize: 12)
            report.contentTintColor = OfficeKitGlassInk.link
            report.setAccessibilityLabel("Report this to OfficeKit support")
            stack.addArrangedSubview(report)
        } else {
            if let notice = noticeView(for: model) {
                stack.addArrangedSubview(notice)
            }
            for display in model.displays {
                if model.displays.count > 1 {
                    stack.addArrangedSubview(label("\(display.name) · \(display.countSubtitle)", size: 11, color: .secondaryLabelColor))
                }
                for space in display.spaces {
                    let row = editingUUID == space.uuid
                        ? editingRow(for: space, model: model)
                        : deskRow(for: space, model: model)
                    stack.addArrangedSubview(row)
                }
            }
            stack.addArrangedSubview(newDesktopLink(enabled: model.accessibility))
            if let drawerError {
                stack.addArrangedSubview(wrapped(drawerError, color: .systemRed))
            }
        }
        stack.addArrangedSubview(bannerRow(model))
        if model.available {
            stack.addArrangedSubview(separator())
            // Wraps instead of cutting off "rename it." at the drawer's width.
            let footer = wrapped("Names and colours stay on this Mac. Double-click a name to rename it.", color: .secondaryLabelColor)
            footer.font = .systemFont(ofSize: CGFloat(OfficeKitPanelSpec.Desktops.captionFont))
            stack.addArrangedSubview(footer)
        }
        return wrapDrawer(stack)
    }

    /// The drawer's content in a scroll view, so a list taller than the screen can still be reached.
    /// The scroll view takes the popover's size; the content keeps its own full height.
    private func wrapDrawer(_ stack: NSStackView) -> NSView {
        stack.edgeInsets = NSEdgeInsets(top: 12, left: 14, bottom: 12, right: 14)
        desktopsFillWidth(stack)
        let visible = (item?.button?.window?.screen ?? NSScreen.main)?.visibleFrame.height ?? .greatestFiniteMagnitude
        return desktopsWrapDrawer(stack, width: desktopsDrawerWidth, visibleScreenHeight: visible)
    }

    private func headerRow(title: String, subtitle: String) -> NSView {
        let row = desktopsRow([label(title, size: 13, weight: .semibold)], trailing: [label(subtitle, size: 11, color: .secondaryLabelColor)])
        row.alignment = .firstBaseline
        return row
    }

    /// One desktop: dot, name (a click goes to it, a double-click renames it), the ⌃N hint, then Go to,
    /// "✓ Here" or the shortcut state. The current desktop has a tinted row.
    private func deskRow(for space: DesktopsModel.Space, model: DesktopsModel) -> NSView {
        let dot = DesktopDotView(size: 9)
        dot.fill = space.kind == .fullscreen ? nil : desktopsColor(colorID(for: space))

        // ⌃N and Go to use macOS's numbering across displays, so the hint and the switch use the global number.
        let number = space.globalIndex
        let numbered = space.kind == .user && (1...desktopsShortcutCount).contains(number)
        let state = numbered ? model.shortcutStates[number - 1] : .off
        let canGo = numbered && !space.current && state == .on && model.accessibility

        let nameView: NSView
        if space.kind == .user {
            let name = DesktopNameButton(title: space.name, handler: canGo ? { [weak self] in self?.goTo(number) } : nil)
            name.isBordered = false
            name.alignment = .left
            name.font = .systemFont(ofSize: CGFloat(OfficeKitPanelSpec.Desktops.nameFont), weight: space.current ? .semibold : .regular)
            (name.cell as? NSButtonCell)?.lineBreakMode = .byTruncatingTail
            name.setContentHuggingPriority(.defaultLow, for: .horizontal)
            name.onRename = { [weak self] in self?.beginRename(space.uuid) }
            name.setAccessibilityLabel("Desktop name: \(space.name)")
            name.setAccessibilityCustomActions([
                NSAccessibilityCustomAction(name: "Rename") { [weak self] in
                    self?.beginRename(space.uuid)
                    return true
                },
            ])
            nameView = name
        } else {
            // A full-screen app: clicking its name goes there too, when Go to can run.
            let canGoFull = !space.current && model.accessibility
            let uuid = space.uuid
            let name = DesktopNameButton(title: space.name, handler: canGoFull ? { [weak self] in self?.goToFullscreen(uuid) } : nil)
            name.isBordered = false
            name.alignment = .left
            name.font = .systemFont(ofSize: CGFloat(OfficeKitPanelSpec.Desktops.nameFont), weight: space.current ? .semibold : .regular)
            (name.cell as? NSButtonCell)?.lineBreakMode = .byTruncatingTail
            name.setContentHuggingPriority(.defaultLow, for: .horizontal)
            name.setAccessibilityLabel("Full-screen app: \(space.name)")
            nameView = name
        }
        let nameButton = nameView as? NSButton
        let nameStack = NSStackView(views: [nameView])
        nameStack.orientation = .vertical
        nameStack.alignment = .leading
        nameStack.spacing = 0
        let isNew = space.uuid == newDesktopUUID && space.kind == .user
        if space.kind == .fullscreen {
            nameStack.addArrangedSubview(label("Full-screen app", size: CGFloat(OfficeKitPanelSpec.Desktops.captionFont), color: .secondaryLabelColor))
        } else if isNew && !space.current {
            nameStack.addArrangedSubview(label("New · double-click to name it", size: CGFloat(OfficeKitPanelSpec.Desktops.captionFont), color: .secondaryLabelColor))
        } else if space.current {
            nameStack.addArrangedSubview(label("Current desktop", size: CGFloat(OfficeKitPanelSpec.Desktops.captionFont), color: .secondaryLabelColor))
        }

        var trailing: [NSView] = []
        if numbered {
            let shortcut = label("⌃\(number)", size: 11, color: .secondaryLabelColor)
            shortcut.font = .monospacedSystemFont(ofSize: 11, weight: .regular)
            trailing.append(clickForwarding(shortcut, to: nameButton))
        }
        if space.current {
            trailing.append(label("✓ Here", size: 11.5, weight: .semibold))
        } else if space.kind == .fullscreen {
            let uuid = space.uuid
            trailing.append(goToButton(name: space.name, enabled: model.accessibility) { [weak self] in self?.goToFullscreen(uuid) })
        } else if numbered {
            if state == .on {
                trailing.append(goToButton(name: space.name, enabled: model.accessibility) { [weak self] in self?.goTo(number) })
            } else {
                trailing.append(label(state == .changed ? "Shortcut changed" : "Shortcut off", size: 11, color: .secondaryLabelColor))
            }
        }
        let row = desktopsRow([clickForwarding(dot, to: nameButton), nameStack], trailing: trailing)
        // Prototype `.mb-desk`: rows at least 32 pt tall.
        row.heightAnchor.constraint(greaterThanOrEqualToConstant: CGFloat(OfficeKitPanelSpec.Desktops.rowHeight)).isActive = true
        if isNew && !space.current {
            let outlined = DesktopNewOutlineView()
            pin(row, to: outlined)
            return outlined
        }
        guard space.current else { return row }
        let tinted = NSView()
        tinted.wantsLayer = true
        // Prototype `.mb-desk.cur`: the accent wash, 7 pt corners.
        tinted.layer?.cornerRadius = CGFloat(OfficeKitPanelSpec.Desktops.rowRadius)
        tinted.layer?.backgroundColor = officeKitGlassCGColor(OfficeKitGlassInk.accentSoft, in: tinted)
        pin(row, to: tinted)
        return tinted
    }

    /// Wraps a non-button part of a row so a click on it goes to the name button (see `DesktopRowAreaView`).
    private func clickForwarding(_ view: NSView, to button: NSButton?) -> NSView {
        let area = DesktopRowAreaView()
        area.forwardTo = button
        area.addSubview(view)
        pin(view, to: area)
        return area
    }

    /// Go to for a desktop. Without Accessibility access it is greyed out and says why.
    private func goToButton(name: String, enabled: Bool, action: @escaping () -> Void) -> NSView {
        let button = ClosureButton(title: "Go to", handler: action)
        button.isBordered = false
        button.font = .systemFont(ofSize: 12, weight: .medium)
        button.contentTintColor = enabled ? OfficeKitGlassInk.link : .tertiaryLabelColor
        button.isEnabled = enabled
        button.toolTip = enabled ? nil : "Needs App control"
        button.setAccessibilityLabel("Go to \(name)")
        return button
    }

    /// Goes to desktop `number` and closes the drawer. A refused switch keeps the drawer open; its notice already says what is missing.
    private func goTo(_ number: Int) {
        guard model?.available == true else { return }
        // The drawer posts ⌃N itself, so it asks Rust for the licence first, as the launcher's path does.
        guard licensedCallback?() == 0 else { return }
        if officekitDesktopsGoTo(Int32(number)) == 0 {
            closePopover()
        } else {
            // A refused switch can mean the shortcut was turned off since the last read. The settings are read
            // again, so the notice shows what is missing now.
            refreshFromLauncher()
            rebuildDrawer()
        }
    }

    /// Goes to a full-screen app by raising its full-screen window. If the window is gone (the app left
    /// full screen or quit), the drawer stays open, says so in red and reads the list again.
    private func goToFullscreen(_ uuid: String) {
        guard model?.available == true else { return }
        guard licensedCallback?() == 0 else { return }
        let code = desktopsGoToFullscreen(uuid)
        if code == 0 {
            closePopover()
        } else {
            // The list is read first: a new model clears drawerError, so the line is set after it.
            refreshFromLauncher()
            drawerError = code == 7
                ? "Turn on Move left/right a space (⌃← ⌃→) in Keyboard Shortcuts › Mission Control to reach this app."
                : "Couldn't find that app's full-screen window. The list has been refreshed."
            rebuildDrawer()
        }
    }

    /// The "+ New desktop" text link under the list. Without Accessibility it is greyed out and says why.
    private func newDesktopLink(enabled: Bool) -> NSView {
        let link = ClosureButton(title: addingDesktop ? "Adding a desktop…" : "New desktop", handler: { [weak self] in self?.addDesktop() })
        link.isBordered = false
        link.font = .systemFont(ofSize: 12.5)
        link.image = NSImage(systemSymbolName: "plus", accessibilityDescription: nil)
        link.imagePosition = .imageLeading
        link.alignment = .left
        link.contentTintColor = enabled ? OfficeKitGlassInk.link : .tertiaryLabelColor
        link.isEnabled = enabled && !addingDesktop
        link.toolTip = enabled ? "Adds a desktop through Mission Control" : "Needs App control"
        link.setAccessibilityLabel("New desktop")
        return desktopsRow([link])
    }

    /// New desktop: presses Mission Control's +, then reads the list again and outlines the desktop that
    /// appeared. Mission Control can close the drawer, so it is opened again on the result.
    private func addDesktop() {
        guard model?.available == true, !addingDesktop else { return }
        guard licensedCallback?() == 0 else { return }
        let before = Set((DesktopsReader.snapshot()?.displays ?? []).flatMap { $0.spaces.map(\.uuid) })
        addingDesktop = true
        drawerError = nil
        rebuildDrawer()
        desktopsPressAddDesktop { [weak self] pressed in
            // The new Space reaches the space list a moment after Mission Control closes.
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) {
                guard let self, self.running else { return }
                self.addingDesktop = false
                let spaces = (DesktopsReader.snapshot()?.displays ?? []).flatMap(\.spaces)
                let added = pressed ? desktopsNewSpaceUUID(before: before, after: spaces) : nil
                // The list is read first: a new model clears drawerError, so the line is set after it.
                self.refreshFromLauncher()
                self.newDesktopUUID = added
                if added == nil {
                    self.drawerError = "Couldn't add a desktop. Open Mission Control and press + at the top right."
                }
                if self.popover?.isShown == true {
                    self.rebuildDrawer()
                } else {
                    self.toggle(nil)
                }
            }
        }
    }

    /// The row being renamed: the field, the eight colour circles, a hint and a length count.
    private func editingRow(for space: DesktopsModel.Space, model: DesktopsModel) -> NSView {
        let text = carriedName ?? space.name
        carriedName = nil
        let field = NSTextField(string: text)
        field.font = .systemFont(ofSize: 12)
        field.delegate = self
        field.placeholderString = "Name"
        field.setAccessibilityLabel("Name for \(space.name)")
        editingField = field
        let length = label("\(desktopsNameLength(text))/\(desktopsMaxNameCharacters)", size: 10, color: .secondaryLabelColor)
        editingLength = length
        let dot = DesktopDotView(size: 9)
        dot.fill = desktopsColor(colorID(for: space))
        let nameRow = NSStackView(views: [dot, field, length])
        nameRow.orientation = .horizontal
        nameRow.alignment = .centerY
        nameRow.spacing = 6

        // The eight colours are a radio group: Tab reaches them, Space picks one, and the chosen one is
        // exposed as selected. A desktop nobody has coloured has no swatch selected.
        let swatches = NSStackView()
        swatches.orientation = .horizontal
        swatches.spacing = 6
        swatches.setAccessibilityRole(.radioGroup)
        swatches.setAccessibilityLabel("Colour")
        let chosen = colorID(for: space)
        let uuid = space.uuid
        for color in desktopsColorNames {
            let swatch = ClosureButton(title: "", handler: { [weak self] in self?.pickColor(color.id, for: uuid) })
            swatch.setButtonType(.pushOnPushOff)
            swatch.isBordered = false
            swatch.imagePosition = .imageOnly
            swatch.image = swatchImage(color: desktopsColor(color.id), chosen: false)
            swatch.alternateImage = swatchImage(color: desktopsColor(color.id), chosen: true)
            swatch.state = color.id == chosen ? .on : .off
            swatch.toolTip = color.title
            swatch.setAccessibilityRole(.radioButton)
            swatch.setAccessibilityLabel(color.title)
            swatch.setAccessibilitySelected(color.id == chosen)
            swatches.addArrangedSubview(swatch)
        }

        let hintField = hint(editingHintText)
        editingHint = hintField
        let stack = NSStackView(views: [nameRow, swatches, hintField])
        stack.orientation = .vertical
        stack.alignment = .leading
        stack.spacing = 6
        DispatchQueue.main.async { [weak self, weak field] in
            guard let self, let field, self.editingField === field else { return }
            field.window?.makeFirstResponder(field)
        }
        return stack
    }

    /// The one notice the drawer shows at most (see `desktopsNotice`). Each has one button, so the
    /// drawer stays within the 3-button limit in every state.
    private func noticeView(for model: DesktopsModel) -> NSView? {
        switch desktopsNotice(accessibility: model.accessibility, userCount: model.userDesktopCount, shortcuts: model.shortcutStates) {
        case .none:
            return nil
        case .accessibility:
            return card([
                label("Allow App control to use Go to", size: 12, weight: .semibold),
                wrapped("OfficeKit goes to a desktop by pressing ⌃1–⌃9 for you. macOS asks for your permission first."),
                wrapped("Naming, colours and the banner work without it. OfficeKit checks again when you come back.", color: .secondaryLabelColor),
                settingsButton(title: "Open System Settings", pane: "accessibility"),
            ])
        case let .shortcuts(off, changed):
            var views: [NSView] = []
            if !off.isEmpty {
                views.append(wrappedTitle("Turn on the Switch to Desktop shortcuts"))
                views.append(wrapped("1. Open Keyboard settings, then Keyboard Shortcuts…"))
                views.append(wrapped("2. Choose Mission Control."))
                views.append(wrapped("3. Tick \(joinedList(off.map { "Switch to Desktop \($0)" }))."))
            }
            if !changed.isEmpty {
                views.append(wrapped("Set \(joinedList(changed.map { "Desktop \($0) to ⌃\($0)" })) back in Keyboard settings. Go to cannot use a changed shortcut.", color: .secondaryLabelColor))
            }
            views.append(settingsButton(title: "Open Keyboard settings", pane: "keyboard"))
            return card(views)
        }
    }

    private func bannerRow(_ model: DesktopsModel) -> NSView {
        let toggle = NSSwitch()
        toggle.state = model.banner && model.available ? .on : .off
        toggle.isEnabled = model.available
        toggle.target = self
        toggle.action = #selector(bannerChanged(_:))
        toggle.setAccessibilityLabel("Name banner when switching")
        let text = NSStackView(views: [
            label("Name banner when switching", size: 12),
            label(model.available ? "Shows the name for half a second" : "Off while desktops cannot be read", size: 10, color: .secondaryLabelColor),
        ])
        text.orientation = .vertical
        text.alignment = .leading
        text.spacing = 0
        return desktopsRow([text], trailing: [toggle])
    }

    // MARK: Rename

    private func beginRename(_ uuid: String) {
        guard model?.available == true else { return }
        drawerError = nil
        // Another desktop's rename can still be open after Tab moved focus to its swatches. Its valid draft is
        // saved first, as a click away would save it; a refusal shows in the drawer's error line.
        if let current = editingUUID, current != uuid, let field = editingField, desktopsNameIsValid(field.stringValue) {
            finishRename(save: true)
        }
        carriedName = nil
        editingUUID = uuid
        rebuildDrawer()
    }

    /// Saves the name when it is valid. Esc and a refused name leave the field as it is or cancel.
    private func finishRename(save: Bool) {
        guard let uuid = editingUUID, let field = editingField else { return }
        if !save {
            editingUUID = nil
            DispatchQueue.main.async { [weak self] in self?.rebuildDrawer() }
            return
        }
        let name = field.stringValue
        guard desktopsNameIsValid(name) else {
            editingHint?.stringValue = "Use 1–\(desktopsMaxNameCharacters) letters, numbers or symbols."
            return
        }
        editingUUID = nil
        if let renameCallback, sendUTF8Pair(uuid, desktopsTrimmedName(name), to: renameCallback) != 0 {
            drawerError = "Could not save that name. Try again."
        }
        DispatchQueue.main.async { [weak self] in self?.rebuildDrawer() }
    }

    func controlTextDidChange(_ notification: Notification) {
        guard let field = notification.object as? NSTextField, field === editingField else { return }
        editingLength?.stringValue = "\(desktopsNameLength(field.stringValue))/\(desktopsMaxNameCharacters)"
        editingHint?.stringValue = editingHintText
    }

    /// The hint under the rename field while it is open.
    private var editingHintText: String {
        "Return saves · Esc cancels"
    }

    func controlTextDidEndEditing(_ notification: Notification) {
        // Focus left the field. Tab and Shift-Tab move within the editing row, to its colour swatches, so the
        // rename stays open: saving here would rebuild the drawer and take the swatches away mid-Tab.
        // A click away saves a valid name and cancels anything else; closing the drawer saves (popoverWillClose).
        guard let field = notification.object as? NSTextField, field === editingField, editingUUID != nil else { return }
        let movement = (notification.userInfo?["NSTextMovement"] as? Int).flatMap(NSTextMovement.init(rawValue:))
        if movement == .tab || movement == .backtab { return }
        finishRename(save: desktopsNameIsValid(field.stringValue))
    }

    func control(_ control: NSControl, textView: NSTextView, doCommandBy selector: Selector) -> Bool {
        if selector == #selector(NSResponder.insertNewline(_:)) {
            finishRename(save: true)
            return true
        }
        if selector == #selector(NSResponder.cancelOperation(_:)) {
            finishRename(save: false)
            return true
        }
        return false
    }

    private func pickColor(_ id: String, for uuid: String) {
        guard let colorCallback else { return }
        // Picking a colour mid-rename rebuilds the drawer: the field keeps what was typed, and focus returns to it.
        if editingUUID == uuid {
            carriedName = editingField?.stringValue
        }
        pendingColors[uuid] = id
        if sendUTF8Pair(uuid, id, to: colorCallback) != 0 {
            pendingColors[uuid] = nil
            drawerError = "Could not save that colour. Try again."
        }
        rebuildDrawer()
    }

    // MARK: Actions

    @objc private func bannerChanged(_ sender: NSSwitch) {
        let saved = bannerCallback?(sender.state == .on ? 1 : 0) == 0
        // A refused save leaves the previous choice in effect, so the switch goes back to it.
        if !saved {
            sender.state = (model?.banner ?? false) && (model?.available ?? false) ? .on : .off
        }
    }

    /// Opens the System Settings pane named by the button's identifier (a key of `menuDrawerSettingsPanes`).
    @objc private func openSettingsPane(_ sender: NSButton) {
        guard let key = sender.identifier?.rawValue else { return }
        openMenuDrawerSettingsPane(key)
    }

    private func settingsButton(title: String, pane: String) -> NSButton {
        let button = NSButton(title: title, target: self, action: #selector(openSettingsPane(_:)))
        button.identifier = NSUserInterfaceItemIdentifier(pane)
        button.bezelStyle = .rounded
        return button
    }

    // MARK: View helpers

    private func label(_ text: String, size: CGFloat, weight: NSFont.Weight = .regular, color: NSColor = .labelColor) -> NSTextField {
        let field = NSTextField(labelWithString: text)
        field.font = .systemFont(ofSize: size, weight: weight)
        field.textColor = color
        field.lineBreakMode = .byTruncatingTail
        field.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        return field
    }

    private func wrapped(_ text: String, color: NSColor = .labelColor) -> NSTextField {
        let field = NSTextField(wrappingLabelWithString: text)
        field.font = .systemFont(ofSize: 11)
        field.textColor = color
        field.preferredMaxLayoutWidth = desktopsDrawerWidth - 28
        return field
    }

    /// A wrapping title for a notice: semibold, so it reads as the heading of its steps.
    private func wrappedTitle(_ text: String) -> NSTextField {
        let field = wrapped(text)
        field.font = .systemFont(ofSize: 12, weight: .semibold)
        return field
    }

    private func hint(_ text: String) -> NSTextField {
        label(text, size: 10, color: .secondaryLabelColor)
    }

    private func separator() -> NSView {
        let line = NSBox()
        line.boxType = .separator
        return line
    }

    private func card(_ views: [NSView]) -> NSView {
        let stack = NSStackView(views: views)
        stack.orientation = .vertical
        stack.alignment = .width
        stack.spacing = 6
        stack.edgeInsets = NSEdgeInsets(top: 8, left: 10, bottom: 8, right: 10)
        for case let field as NSTextField in views { field.preferredMaxLayoutWidth = desktopsDrawerWidth - 48 }
        desktopsFillWidth(stack)
        stack.wantsLayer = true
        // Prototype `.mb-dcard`: 10 pt corners.
        stack.layer?.cornerRadius = 10
        stack.layer?.backgroundColor = officeKitGlassCGColor(OfficeKitGlassInk.accentSoft, in: stack)
        return stack
    }

    private func joinedList(_ items: [String]) -> String {
        switch items.count {
        case 0: return ""
        case 1: return items[0]
        default: return items.dropLast().joined(separator: ", ") + " and " + items.last!
        }
    }

    private func pin(_ view: NSView, to container: NSView) {
        desktopsPin(view, to: container)
    }
}

/// Presses ⌃N for desktop `index` (macOS's global number). Returns the code `desktopsGoToOutcome` gives,
/// or 1 when the key event cannot be made. Only the key events are sent; no window is touched.
private func desktopsPressControlDigit(_ index: Int) -> Int32 {
    let outcome = desktopsGoToOutcome(
        index: index,
        trusted: officekitMayControl(),
        shortcutStates: { symbolicHotkeyStates(DesktopsReader.hotkeys()) }
    )
    guard outcome == 0 else { return outcome }
    let keyCode = CGKeyCode(desktopsDigitKeyCodes[index - 1])
    for keyDown in [true, false] {
        guard let event = CGEvent(keyboardEventSource: nil, virtualKey: keyCode, keyDown: keyDown) else { return 1 }
        event.flags = .maskControl
        event.post(tap: .cghidEventTap)
    }
    return 0
}

private func desktopsAXAttribute(_ element: AXUIElement, _ name: String) -> CFTypeRef? {
    var value: CFTypeRef?
    return AXUIElementCopyAttributeValue(element, name as CFString, &value) == .success ? value : nil
}

private func desktopsAXChildren(_ element: AXUIElement) -> [AXUIElement] {
    (desktopsAXAttribute(element, kAXChildrenAttribute) as? [AXUIElement]) ?? []
}

/// Mission Control's + button in the Dock's Accessibility tree, searched breadth first within the limits.
private func desktopsFindAddDesktopButton(in dock: AXUIElement) -> AXUIElement? {
    var queue: [(AXUIElement, Int)] = [(dock, 0)]
    var visited = 0
    while !queue.isEmpty, visited < desktopsAddDesktopMaxNodes {
        let (element, depth) = queue.removeFirst()
        visited += 1
        let role = desktopsAXAttribute(element, kAXRoleAttribute) as? String ?? ""
        let description = desktopsAXAttribute(element, kAXDescriptionAttribute) as? String ?? ""
        if desktopsIsAddDesktopButton(role: role, description: description) { return element }
        if depth < desktopsAddDesktopMaxDepth {
            queue.append(contentsOf: desktopsAXChildren(element).map { ($0, depth + 1) })
        }
    }
    return nil
}

private func desktopsPressEscape() {
    for keyDown in [true, false] {
        CGEvent(keyboardEventSource: nil, virtualKey: 53, keyDown: keyDown)?.post(tap: .cghidEventTap)
    }
}

/// Adds a desktop the way a person does: opens Mission Control, presses its + and closes it again.
/// `done(true)` once + was pressed; `done(false)` when Mission Control or its + did not appear in time.
/// Escape is pressed only while Mission Control is showing, so it never reaches another app.
/// Main thread only.
private func desktopsPressAddDesktop(_ done: @escaping (Bool) -> Void) {
    guard officekitMayControl(),
          let dockApp = NSRunningApplication.runningApplications(withBundleIdentifier: "com.apple.dock").first else {
        done(false)
        return
    }
    let dock = AXUIElementCreateApplication(dockApp.processIdentifier)
    let missionControlOpen = {
        desktopsMissionControlIsOpen(childRoles: desktopsAXChildren(dock).map {
            desktopsAXAttribute($0, kAXRoleAttribute) as? String ?? ""
        })
    }
    NSWorkspace.shared.open(URL(fileURLWithPath: "/System/Applications/Mission Control.app"))
    func attempt(_ triesLeft: Int) {
        if let button = desktopsFindAddDesktopButton(in: dock),
           AXUIElementPerformAction(button, kAXPressAction as CFString) == .success {
            // Mission Control animates the new thumbnail in before it closes cleanly.
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
                if missionControlOpen() { desktopsPressEscape() }
                done(true)
            }
            return
        }
        guard triesLeft > 1 else {
            if missionControlOpen() { desktopsPressEscape() }
            done(false)
            return
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + desktopsAddDesktopPollSeconds) { attempt(triesLeft - 1) }
    }
    DispatchQueue.main.asyncAfter(deadline: .now() + desktopsAddDesktopPollSeconds) { attempt(desktopsAddDesktopTries) }
}

/// Draws the dashed accent outline round the desktop New desktop just added.
private final class DesktopNewOutlineView: NSView {
    override func draw(_ dirtyRect: NSRect) {
        // Prototype `.mb-desk.new`: a 1 pt accent outline, 7 pt corners.
        let radius = CGFloat(OfficeKitPanelSpec.Desktops.rowRadius)
        let path = NSBezierPath(roundedRect: bounds.insetBy(dx: 0.5, dy: 0.5), xRadius: radius, yRadius: radius)
        path.lineWidth = 1
        OfficeKitGlassInk.accentFill.setStroke()
        path.stroke()
    }
}

/// Goes to full-screen space `uuid`: reads the space list again to find its owner, then takes the route
/// `desktopsFullscreenRoute` picks (raise the window, activate the app, or walk there with ⌃←/⌃→).
/// Returns 0 on success, 2 without Accessibility, 6 when the space or app is gone, 7 when the walk needs
/// a Move a space shortcut that is off. Main thread only (AppKit and the space list).
private func desktopsGoToFullscreen(_ uuid: String) -> Int32 {
    let displays = DesktopsReader.snapshot()?.displays ?? []
    guard officekitMayControl() else { return 2 }
    guard let owner = desktopsFullscreenOwner(uuid: uuid, in: displays),
          let display = displays.first(where: { $0.spaces.contains { $0.uuid.caseInsensitiveCompare(uuid) == .orderedSame } }),
          let pid = desktopsOwnerPID(owner), let app = NSRunningApplication(processIdentifier: pid) else { return 6 }
    // Accessibility lists only the windows on the current Space, so from another desktop the full-screen
    // window is usually not in this list. The route falls back to activating the app or walking to its Space.
    let element = AXUIElementCreateApplication(pid)
    var value: CFTypeRef?
    let windows = AXUIElementCopyAttributeValue(element, kAXWindowsAttribute as CFString, &value) == .success
        ? (value as? [AXUIElement]) ?? [] : []
    let flags: [Bool?] = windows.map { window in
        var full: CFTypeRef?
        guard AXUIElementCopyAttributeValue(window, "AXFullScreen" as CFString, &full) == .success else { return nil }
        return (full as? Bool) ?? (full as? NSNumber)?.boolValue
    }
    let route = desktopsFullscreenRoute(
        spaces: display.spaces,
        target: uuid,
        fullscreenWindowIndex: desktopsFullscreenWindowIndex(flags),
        currentSpaceWindowCount: windows.count,
        arrows: desktopsSpaceArrowShortcuts(DesktopsReader.hotkeys())
    )
    switch route {
    case .raise(let index):
        let window = windows[index]
        AXUIElementSetAttributeValue(window, kAXMainAttribute as CFString, kCFBooleanTrue)
        guard AXUIElementPerformAction(window, kAXRaiseAction as CFString) == .success else { return 6 }
        app.activate(options: [])
        return 0
    case .activate:
        return app.activate(options: []) ? 0 : 6
    case .step(let right, let count):
        let keyCode = CGKeyCode(right ? desktopsRightArrowKeyCode : desktopsLeftArrowKeyCode)
        for _ in 0..<count {
            for keyDown in [true, false] {
                guard let event = CGEvent(keyboardEventSource: nil, virtualKey: keyCode, keyDown: keyDown) else { return 6 }
                event.flags = [.maskControl, .maskSecondaryFn]
                event.post(tap: .cghidEventTap)
            }
        }
        return 0
    case .needsArrowKeys:
        return 7
    case .notFound:
        return 6
    }
}

// MARK: - Exports called from Rust

@_cdecl("officekit_desktops_set_report_callback")
public func officekitDesktopsSetReportCallback(_ callback: @escaping DesktopsReportCallback) {
    DesktopsController.shared.reportCallback = callback
}

@_cdecl("officekit_desktops_set_licensed_callback")
public func officekitDesktopsSetLicensedCallback(_ callback: @escaping DesktopsLicensedCallback) {
    DesktopsController.shared.licensedCallback = callback
}

@_cdecl("officekit_desktops_set_change_callback")
public func officekitDesktopsSetChangeCallback(_ callback: @escaping DesktopsChangeCallback) {
    DesktopsController.shared.changeCallback = callback
}

@_cdecl("officekit_desktops_set_rename_callback")
public func officekitDesktopsSetRenameCallback(_ callback: @escaping DesktopsRenameCallback) {
    DesktopsController.shared.renameCallback = callback
}

@_cdecl("officekit_desktops_set_color_callback")
public func officekitDesktopsSetColorCallback(_ callback: @escaping DesktopsColorCallback) {
    DesktopsController.shared.colorCallback = callback
}

@_cdecl("officekit_desktops_set_banner_callback")
public func officekitDesktopsSetBannerCallback(_ callback: @escaping DesktopsBannerCallback) {
    DesktopsController.shared.bannerCallback = callback
}

@_cdecl("officekit_desktops_start")
public func officekitDesktopsStart() {
    onMainSync { DesktopsController.shared.start() }
}

@_cdecl("officekit_desktops_stop")
public func officekitDesktopsStop() {
    onMainSync { DesktopsController.shared.stop() }
}

/// Re-reads Accessibility and the shortcut states and sends the space list again. Rust calls it before
/// it lists the launcher's Go to rows, so their refusal reasons are current. Does nothing while stopped.
@_cdecl("officekit_desktops_refresh")
public func officekitDesktopsRefresh() {
    onMainSync { DesktopsController.shared.refreshFromLauncher() }
}

/// Replaces the model the drawer shows. Returns 4 for invalid content or a model over the 64 KB cap, 0 when accepted.
@_cdecl("officekit_desktops_update")
public func officekitDesktopsUpdate(_ bytes: UnsafePointer<UInt8>?, _ length: UInt64) -> Int32 {
    guard let bytes, length > 0, length <= UInt64(desktopsMaxPayloadBytes) else { return 4 }
    let data = Data(bytes: bytes, count: Int(length))
    // The decoder is shared, so it runs on the main thread only.
    return onMainSync { () -> Int32 in
        guard let model = try? desktopsDecoder.decode(DesktopsModel.self, from: data),
              model.shortcuts.count == desktopsShortcutCount,
              model.displays.count <= desktopsMaxDisplays else { return 4 }
        DesktopsController.shared.update(model)
        return 0
    }
}

/// Goes to desktop `index` (1 to 9) by pressing ⌃N. Returns 0 when sent, 2 without Accessibility access,
/// 3 when out of range, 4 when the macOS shortcut is off, 5 when it is changed, and 1 when the event fails.
/// Runs on the calling thread: CGEvent posting and the trust check do not need the main thread.
@_cdecl("officekit_desktops_go_to")
public func officekitDesktopsGoTo(_ index: Int32) -> Int32 {
    desktopsPressControlDigit(Int(index))
}

/// Goes to the full-screen app that owns space `uuid` (UTF-8, at most 64 bytes). Returns 0 on success,
/// 2 without Accessibility access, 1 for an invalid UUID, 6 when the space or its app is gone and 7 when
/// the Move left/right a space shortcut it needs is off.
@_cdecl("officekit_desktops_go_to_fullscreen")
public func officekitDesktopsGoToFullscreen(_ bytes: UnsafePointer<UInt8>?, _ length: UInt64) -> Int32 {
    guard let bytes, length > 0, length <= 64,
          let uuid = String(bytes: UnsafeBufferPointer(start: bytes, count: Int(length)), encoding: .utf8),
          desktopsIsUUID(uuid) else { return 1 }
    return onMainSync { desktopsGoToFullscreen(uuid) }
}
