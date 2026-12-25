import AppKit
import ApplicationServices
import Foundation
import OSLog

private let windowDiagnosticLogger = Logger(subsystem: "app.officekit.desktop", category: "window-manager")

/// Records a short, content-free state transition (for example "drag started") in the unified log.
@_cdecl("officekit_wm_diag")
public func officekitWindowDiagnostic(_ bytes: UnsafePointer<UInt8>?, _ length: UInt64) {
    guard let bytes, length > 0, length <= 120 else { return }
    let text = String(decoding: UnsafeBufferPointer(start: bytes, count: Int(length)), as: UTF8.self)
    windowDiagnosticLogger.notice("\(text, privacy: .public)")
}

// Native half of the global window manager. Layout math lives in Rust (`window_manager.rs`); this
// file only reads and sets the focused window's frame through Accessibility, reports the visible
// screen areas, watches left-button drags and draws the click-through snap preview.
// All coordinates are Accessibility coordinates: origin at the top left of the primary display.

private func windowOnMainSync<T>(_ operation: () -> T) -> T {
    Thread.isMainThread ? operation() : DispatchQueue.main.sync(execute: operation)
}

private func primaryScreenHeight() -> CGFloat {
    NSScreen.screens.first?.frame.height ?? 0
}

/// A Cocoa rectangle (origin bottom left) as an Accessibility rectangle (origin top left).
private func accessibilityRect(fromCocoa rect: CGRect) -> CGRect {
    CGRect(x: rect.minX, y: primaryScreenHeight() - rect.maxY, width: rect.width, height: rect.height)
}

private func cocoaRect(fromAccessibility rect: CGRect) -> CGRect {
    CGRect(x: rect.minX, y: primaryScreenHeight() - rect.maxY, width: rect.width, height: rect.height)
}

private func axValue<T>(_ element: AXUIElement, _ attribute: String, as type: T.Type) -> T? {
    var value: CFTypeRef?
    guard AXUIElementCopyAttributeValue(element, attribute as CFString, &value) == .success else { return nil }
    return value as? T
}

private func axPoint(_ element: AXUIElement) -> CGPoint? {
    var value: CFTypeRef?
    guard AXUIElementCopyAttributeValue(element, kAXPositionAttribute as CFString, &value) == .success,
          let value, CFGetTypeID(value) == AXValueGetTypeID() else { return nil }
    var point = CGPoint.zero
    return AXValueGetValue(value as! AXValue, .cgPoint, &point) ? point : nil
}

private func axSize(_ element: AXUIElement) -> CGSize? {
    var value: CFTypeRef?
    guard AXUIElementCopyAttributeValue(element, kAXSizeAttribute as CFString, &value) == .success,
          let value, CFGetTypeID(value) == AXValueGetTypeID() else { return nil }
    var size = CGSize.zero
    return AXValueGetValue(value as! AXValue, .cgSize, &size) ? size : nil
}

private func setAXPosition(_ element: AXUIElement, _ point: CGPoint) -> Bool {
    var point = point
    guard let value = AXValueCreate(.cgPoint, &point) else { return false }
    return AXUIElementSetAttributeValue(element, kAXPositionAttribute as CFString, value) == .success
}

private func setAXSize(_ element: AXUIElement, _ size: CGSize) -> Bool {
    var size = size
    guard let value = AXValueCreate(.cgSize, &size) else { return false }
    return AXUIElementSetAttributeValue(element, kAXSizeAttribute as CFString, value) == .success
}

private func focusedWindow(ofPID pid: pid_t) -> AXUIElement? {
    let application = AXUIElementCreateApplication(pid)
    // A hung app must not freeze OfficeKit's main thread for the default multi-second timeout.
    AXUIElementSetMessagingTimeout(application, 0.25)
    for attribute in [kAXFocusedWindowAttribute, kAXMainWindowAttribute] {
        var value: CFTypeRef?
        if AXUIElementCopyAttributeValue(application, attribute as CFString, &value) == .success,
           let value, CFGetTypeID(value) == AXUIElementGetTypeID() {
            return (value as! AXUIElement)
        }
    }
    return nil
}

/// Visible area (no menu bar or Dock) of every screen, in Accessibility coordinates.
private func visibleScreenAreas() -> [[String: Int]] {
    NSScreen.screens.map { screen in
        let rect = accessibilityRect(fromCocoa: screen.visibleFrame)
        return ["x": Int(rect.minX.rounded()), "y": Int(rect.minY.rounded()),
                "w": Int(rect.width.rounded()), "h": Int(rect.height.rounded())]
    }
}

/// Full frame of every screen, in the same order as `visibleScreenAreas`.
private func fullScreenFrames() -> [[String: Int]] {
    NSScreen.screens.map { screen in
        let rect = accessibilityRect(fromCocoa: screen.frame)
        return ["x": Int(rect.minX.rounded()), "y": Int(rect.minY.rounded()),
                "w": Int(rect.width.rounded()), "h": Int(rect.height.rounded())]
    }
}

private func copyOut(_ data: Data, _ output: UnsafeMutablePointer<UInt8>?, _ capacity: UInt64) -> Int64 {
    guard let output, UInt64(data.count) <= capacity else { return -3 }
    data.copyBytes(to: output, count: data.count)
    return Int64(data.count)
}

/// The focused window of the frontmost app as JSON, or a negative code:
/// -1 Accessibility not granted, -2 no usable window, -3 buffer too small.
@_cdecl("officekit_wm_focused")
public func officekitWindowFocused(_ output: UnsafeMutablePointer<UInt8>?, _ capacity: UInt64) -> Int64 {
    return windowOnMainSync {
        guard officekitMayControlFrontmostApp() else { return -1 }
        guard let application = NSWorkspace.shared.frontmostApplication,
              let window = focusedWindow(ofPID: application.processIdentifier),
              let origin = axPoint(window), let size = axSize(window) else { return -2 }
        if axValue(window, kAXMinimizedAttribute, as: Bool.self) == true { return -2 }
        var settable = DarwinBoolean(false)
        AXUIElementIsAttributeSettable(window, kAXSizeAttribute as CFString, &settable)
        let fullscreen = axValue(window, "AXFullScreen", as: Bool.self) ?? false
        let payload: [String: Any] = [
            "pid": Int(application.processIdentifier),
            "bundleId": application.bundleIdentifier ?? "",
            "x": Int(origin.x.rounded()), "y": Int(origin.y.rounded()),
            "w": Int(size.width.rounded()), "h": Int(size.height.rounded()),
            "resizable": settable.boolValue,
            "fullscreen": fullscreen,
            "screens": visibleScreenAreas(),
            "frames": fullScreenFrames(),
        ]
        guard let data = try? JSONSerialization.data(withJSONObject: payload) else { return -2 }
        return copyOut(data, output, capacity)
    }
}

private func framesMatch(_ first: CGRect, _ second: CGRect) -> Bool {
    abs(first.minX - second.minX) <= 2 && abs(first.minY - second.minY) <= 2
        && abs(first.width - second.width) <= 2 && abs(first.height - second.height) <= 2
}

/// OfficeKit's own window: AppKit places it exactly, with no animation. Its smallest size gives way
/// while it is tiled and comes back once the window is that large again.
private var ownMinimumSize = CGSize.zero
private func setOwnFrame(_ target: CGRect) -> CGRect? {
    guard let window = NSApp.keyWindow ?? NSApp.mainWindow else { return nil }
    if window.contentMinSize != .zero { ownMinimumSize = window.contentMinSize }
    let large = target.width >= ownMinimumSize.width && target.height >= ownMinimumSize.height
    window.minSize = .zero
    window.contentMinSize = large ? ownMinimumSize : .zero
    window.setFrame(cocoaRect(fromAccessibility: target), display: true, animate: false)
    return accessibilityRect(fromCocoa: window.frame)
}

/// Moves and resizes the focused window of `pid`, and writes the frame it really took to `landed`
/// (x, y, width, height): apps may round a size or refuse to go below their smallest.
/// 0 done, 1 Accessibility not granted, 2 no window, 3 the app refused.
@_cdecl("officekit_wm_set_frame")
public func officekitWindowSetFrame(_ pid: Int32, _ x: Double, _ y: Double, _ width: Double, _ height: Double,
                                      _ landed: UnsafeMutablePointer<Double>?) -> Int32 {
    guard officekitMayControl(NSRunningApplication(processIdentifier: pid)?.bundleIdentifier) else { return 1 }
    guard width >= 1, height >= 1, width < 100_000, height < 100_000, abs(x) < 1_000_000, abs(y) < 1_000_000 else { return 3 }
    // An AX call against OfficeKit's own window is served in-process by AppKit, which insists on the
    // main thread (NSWindow frame changes off it trap). Other apps' windows keep the caller's thread.
    if pid == ProcessInfo.processInfo.processIdentifier, !Thread.isMainThread {
        return windowOnMainSync { officekitWindowSetFrame(pid, x, y, width, height, landed) }
    }
    let target = CGRect(x: x, y: y, width: width, height: height)
    func report(_ frame: CGRect) {
        for (index, value) in [frame.minX, frame.minY, frame.width, frame.height].enumerated() {
            landed?[index] = Double(value)
        }
    }
    if pid == ProcessInfo.processInfo.processIdentifier {
        guard let frame = setOwnFrame(target) else { return 2 }
        report(frame)
        return 0
    }
    guard let window = focusedWindow(ofPID: pid) else { return 2 }
    // With this on (screen readers and some helpers set it) an app animates every change and the
    // position and size calls overtake each other, so a half can end up as a quarter.
    let application = AXUIElementCreateApplication(pid)
    AXUIElementSetMessagingTimeout(application, 0.25)
    let enhanced = "AXEnhancedUserInterface"
    let wasEnhanced = axValue(application, enhanced, as: Bool.self) == true
    if wasEnhanced { AXUIElementSetAttributeValue(application, enhanced as CFString, kCFBooleanFalse) }
    defer { if wasEnhanced { AXUIElementSetAttributeValue(application, enhanced as CFString, kCFBooleanTrue) } }

    func currentFrame() -> CGRect? {
        guard let origin = axPoint(window), let size = axSize(window) else { return nil }
        return CGRect(origin: origin, size: size)
    }
    let start = currentFrame()
    var seen = start ?? target
    var accepted = false
    for pause in [0.03, 0.06, 0.1] {
        // Size, position, size: a window moved across displays is clamped to the old one's bounds
        // unless it is resized again after it lands.
        let resizedFirst = setAXSize(window, target.size)
        let moved = setAXPosition(window, target.origin)
        let resizedAgain = setAXSize(window, target.size)
        if moved && (resizedFirst || resizedAgain) { accepted = true }
        guard accepted else { return 3 }
        Thread.sleep(forTimeInterval: pause)
        guard let now = currentFrame() else { break }
        let settled = framesMatch(now, seen) && !(start.map { framesMatch(now, $0) } ?? false)
        seen = now
        // It landed, or it answered twice with the size it prefers.
        if framesMatch(now, target) || settled { break }
    }
    report(seen)
    return 0
}

/// Puts the pointer at a point, for when a window moved to another display.
@_cdecl("officekit_wm_move_pointer")
public func officekitWindowMovePointer(_ x: Double, _ y: Double) {
    CGWarpMouseCursorPosition(CGPoint(x: x, y: y))
    CGAssociateMouseAndMouseCursorPosition(1)
}

/// 1 while the Rectangle app is running: it would move the same windows.
@_cdecl("officekit_wm_rectangle_running")
public func officekitWindowRectangleRunning() -> Int32 {
    NSRunningApplication.runningApplications(withBundleIdentifier: "com.knollsoft.Rectangle").isEmpty ? 0 : 1
}

/// The frontmost app as JSON {bundleId, name}, or a negative code as in `officekit_wm_focused`.
@_cdecl("officekit_wm_front_app")
public func officekitWindowFrontApp(_ output: UnsafeMutablePointer<UInt8>?, _ capacity: UInt64) -> Int64 {
    guard let application = NSWorkspace.shared.frontmostApplication, let id = application.bundleIdentifier else { return -2 }
    let payload = ["bundleId": id, "name": String((application.localizedName ?? id).prefix(60))]
    guard let data = try? JSONSerialization.data(withJSONObject: payload) else { return -2 }
    return copyOut(data, output, capacity)
}

/// Calls back on the main thread each time another app comes to the front.
@_cdecl("officekit_wm_front_set_callback")
public func officekitWindowFrontSetCallback(_ callback: @escaping @convention(c) () -> Void) {
    NSWorkspace.shared.notificationCenter.addObserver(
        forName: NSWorkspace.didActivateApplicationNotification, object: nil, queue: .main
    ) { _ in callback() }
}

// MARK: - Drag to edge

private final class OfficeKitDragMonitor {
    static let shared = OfficeKitDragMonitor()
    var callback: (@convention(c) (Int32, Double, Double) -> Void)?
    private var monitors: [Any] = []

    private func report(_ kind: Int32) {
        let location = NSEvent.mouseLocation
        callback?(kind, Double(location.x), Double(primaryScreenHeight() - location.y))
    }

    func configure(enabled: Bool) {
        for monitor in monitors { NSEvent.removeMonitor(monitor) }
        monitors.removeAll()
        guard enabled else { return }
        let mask: NSEvent.EventTypeMask = [.leftMouseDown, .leftMouseDragged, .leftMouseUp]
        let handler: (NSEvent) -> Void = { [weak self] event in
            switch event.type {
            case .leftMouseDown: self?.report(0)
            case .leftMouseDragged: self?.report(1)
            case .leftMouseUp: self?.report(2)
            default: break
            }
        }
        if let global = NSEvent.addGlobalMonitorForEvents(matching: mask, handler: handler) { monitors.append(global) }
        if let local = NSEvent.addLocalMonitorForEvents(matching: mask, handler: { event in handler(event); return event }) {
            monitors.append(local)
        }
    }
}

@_cdecl("officekit_wm_drag_set_callback")
public func officekitWindowDragSetCallback(_ callback: @escaping @convention(c) (Int32, Double, Double) -> Void) {
    OfficeKitDragMonitor.shared.callback = callback
}

@_cdecl("officekit_wm_drag_configure")
public func officekitWindowDragConfigure(_ enabled: Int32) -> Int32 {
    windowOnMainSync { OfficeKitDragMonitor.shared.configure(enabled: enabled != 0) }
    return 0
}

private final class OfficeKitSnapPreview {
    static let shared = OfficeKitSnapPreview()
    var animates = true
    var haptics = false
    private var window: NSWindow?

    private func makeWindow() -> NSWindow {
        let preview = NSWindow(contentRect: .zero, styleMask: .borderless, backing: .buffered, defer: false)
        preview.isOpaque = false
        preview.backgroundColor = .clear
        preview.hasShadow = false
        preview.ignoresMouseEvents = true
        preview.level = .statusBar
        preview.isReleasedWhenClosed = false
        preview.collectionBehavior = [.canJoinAllSpaces, .stationary, .ignoresCycle, .fullScreenAuxiliary]
        let view = NSView(frame: .zero)
        view.wantsLayer = true
        view.layer?.cornerRadius = 10
        view.layer?.backgroundColor = NSColor.controlAccentColor.withAlphaComponent(0.22).cgColor
        view.layer?.borderColor = NSColor.controlAccentColor.withAlphaComponent(0.8).cgColor
        view.layer?.borderWidth = 2
        preview.contentView = view
        return preview
    }

    func show(_ rect: CGRect) {
        let preview = window ?? makeWindow()
        window = preview
        let frame = cocoaRect(fromAccessibility: rect)
        if haptics { NSHapticFeedbackManager.defaultPerformer.perform(.alignment, performanceTime: .now) }
        guard animates, !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion else {
            preview.alphaValue = 1
            preview.setFrame(frame, display: true)
            preview.orderFrontRegardless()
            return
        }
        // It fades in, and glides from one area to the next.
        if !preview.isVisible {
            preview.alphaValue = 0
            preview.setFrame(frame, display: true)
            preview.orderFrontRegardless()
        }
        NSAnimationContext.runAnimationGroup { context in
            context.duration = 0.14
            context.timingFunction = CAMediaTimingFunction(name: .easeOut)
            preview.animator().alphaValue = 1
            preview.animator().setFrame(frame, display: true)
        }
    }

    func hide() {
        window?.orderOut(nil)
    }
}

/// How the snap preview behaves: whether it moves softly, and whether the trackpad taps as it shows.
@_cdecl("officekit_wm_preview_configure")
public func officekitWindowPreviewConfigure(_ animates: Int32, _ haptics: Int32) {
    windowOnMainSync {
        OfficeKitSnapPreview.shared.animates = animates != 0
        OfficeKitSnapPreview.shared.haptics = haptics != 0
    }
}

/// Shows (visible != 0) or hides the translucent snap preview over `rect`.
@_cdecl("officekit_wm_preview")
public func officekitWindowPreview(_ visible: Int32, _ x: Double, _ y: Double, _ width: Double, _ height: Double) {
    windowOnMainSync {
        if visible != 0, width >= 1, height >= 1 {
            OfficeKitSnapPreview.shared.show(CGRect(x: x, y: y, width: width, height: height))
        } else {
            OfficeKitSnapPreview.shared.hide()
        }
    }
}
