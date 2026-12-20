import AppKit
import ApplicationServices
import Carbon.HIToolbox
import Foundation
import OSLog
import ServiceManagement

private let globalDiagnosticLogger = Logger(subsystem: "app.officekit.desktop", category: "global-desktop")

/// Bytes from the system's secure random generator (used for generated passwords and UUIDs).
private func secureRandomBytes(_ count: Int) -> [UInt8] {
    var bytes = [UInt8](repeating: 0, count: count)
    let status = SecRandomCopyBytes(kSecRandomDefault, count, &bytes)
    // A failure is not expected; fall back to the system generator rather than return predictable bytes.
    if status != errSecSuccess { for index in bytes.indices { bytes[index] = UInt8.random(in: 0...255) } }
    return bytes
}

/// Runs `body` with a pointer and length for a string, or nil and 0 when it is absent.
private func withUTF8Bytes(_ text: String?, _ body: (UnsafePointer<UInt8>?, UInt64) -> Void) {
    guard let text else { return body(nil, 0) }
    let bytes = Array(text.utf8)
    bytes.withUnsafeBufferPointer { body($0.baseAddress, UInt64($0.count)) }
}

// MARK: - Global shortcuts (Carbon RegisterEventHotKey: swallows the key, needs no Accessibility)

private final class OfficeKitGlobalHotkeys {
    static let shared = OfficeKitGlobalHotkeys()

    let signature: OSType = 0x4F4B4754 // 'OKGT'
    private var handlerRef: EventHandlerRef?
    private var registered: [UInt32: EventHotKeyRef] = [:]
    var callback: (@convention(c) (Int32) -> Void)?

    private func installHandlerIfNeeded() -> Bool {
        if handlerRef != nil { return true }
        var spec = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
        let status = InstallEventHandler(GetApplicationEventTarget(), { _, event, _ -> OSStatus in
            var identifier = EventHotKeyID()
            let result = GetEventParameter(
                event, EventParamName(kEventParamDirectObject), EventParamType(typeEventHotKeyID),
                nil, MemoryLayout<EventHotKeyID>.size, nil, &identifier
            )
            // Other components (the screenshot shortcut plugin) share this event target; leave their keys to them.
            guard result == noErr, identifier.signature == OfficeKitGlobalHotkeys.shared.signature,
                  identifier.id <= UInt32(Int32.max) else { return OSStatus(eventNotHandledErr) }
            OfficeKitGlobalHotkeys.shared.callback?(Int32(identifier.id))
            return noErr
        }, 1, &spec, nil, &handlerRef)
        return status == noErr
    }

    /// 0 registered, 1 already registered, 3 refused by macOS (for example another app owns it), 4 invalid.
    func register(id: Int32, keyCode: Int32, modifierMask: Int32) -> Int32 {
        guard id >= 0, globalShortcutIsRegistrable(keyCode: keyCode, modifierMask: modifierMask),
              let modifiers = globalCarbonModifiers(forMask: UInt8(modifierMask)) else { return 4 }
        guard installHandlerIfNeeded() else { return 3 }
        let identifier = UInt32(id)
        if registered[identifier] != nil { return 1 }
        var reference: EventHotKeyRef?
        let hotKeyID = EventHotKeyID(signature: signature, id: identifier)
        let status = RegisterEventHotKey(UInt32(keyCode), modifiers, hotKeyID, GetApplicationEventTarget(), 0, &reference)
        guard status == noErr, let reference else {
            globalDiagnosticLogger.notice("Global shortcut registration refused status=\(status, privacy: .public)")
            return 3
        }
        registered[identifier] = reference
        return 0
    }

    func unregisterAll() {
        for reference in registered.values { UnregisterEventHotKey(reference) }
        registered.removeAll()
    }
}

@_cdecl("officekit_global_hotkey_set_callback")
public func officekitGlobalHotkeySetCallback(_ callback: @escaping @convention(c) (Int32) -> Void) {
    OfficeKitGlobalHotkeys.shared.callback = callback
}

@_cdecl("officekit_global_hotkey_register")
public func officekitGlobalHotkeyRegister(_ id: Int32, _ keyCode: Int32, _ modifierMask: Int32) -> Int32 {
    onMainSync { OfficeKitGlobalHotkeys.shared.register(id: id, keyCode: keyCode, modifierMask: modifierMask) }
}

@_cdecl("officekit_global_hotkey_unregister_all")
public func officekitGlobalHotkeyUnregisterAll() {
    onMainSync { OfficeKitGlobalHotkeys.shared.unregisterAll() }
}

// MARK: - Login item

/// 0 off, 1 on, 2 waiting for approval in System Settings, 3 unavailable.
@_cdecl("officekit_global_login_item_status")
public func officekitGlobalLoginItemStatus() -> Int32 {
    switch SMAppService.mainApp.status {
    case .enabled: return 1
    case .notRegistered: return 0
    case .requiresApproval: return 2
    default: return 3
    }
}

/// Returns the resulting status code, or 3 when macOS refused the change.
@_cdecl("officekit_global_login_item_set")
public func officekitGlobalLoginItemSet(_ enabled: Int32) -> Int32 {
    do {
        if enabled != 0 {
            try SMAppService.mainApp.register()
        } else {
            try SMAppService.mainApp.unregister()
        }
    } catch {
        globalDiagnosticLogger.notice("Login item change refused")
        return 3
    }
    return officekitGlobalLoginItemStatus()
}

// MARK: - Pasteboard watcher

private let globalMaxClipTextBytes = 5 * 1024 * 1024
private let globalMaxClipImageBytes = 4 * 1024 * 1024

private final class OfficeKitPasteboardWatcher {
    static let shared = OfficeKitPasteboardWatcher()

    /// kind (0 text, 1 PNG image), payload, frontmost bundle id, frontmost app name.
    var callback: (@convention(c) (Int32, UnsafePointer<UInt8>?, UInt64, UnsafePointer<UInt8>?, UInt64, UnsafePointer<UInt8>?, UInt64) -> Void)?

    private let pasteboard = NSPasteboard.general
    private var timer: Timer?
    private var lastChangeCount = NSPasteboard.general.changeCount
    private var ownChangeCount = -1
    private(set) var skipBundleIDs: Set<String> = []

    func start(skipBundleIDs: Set<String>) {
        self.skipBundleIDs = skipBundleIDs
        guard timer == nil else { return }
        lastChangeCount = pasteboard.changeCount
        let timer = Timer(timeInterval: 0.3, repeats: true) { [weak self] _ in self?.poll() }
        timer.tolerance = 0.1
        RunLoop.main.add(timer, forMode: .common)
        self.timer = timer
    }

    func stop() {
        timer?.invalidate()
        timer = nil
    }

    /// Remembers the pasteboard state after OfficeKit's own write so it is not captured as a new clip.
    func markOwnWrite() {
        ownChangeCount = pasteboard.changeCount
    }

    private func poll() {
        let count = pasteboard.changeCount
        guard count != lastChangeCount else { return }
        lastChangeCount = count
        guard count != ownChangeCount else { return }
        let types = pasteboard.types?.map(\.rawValue) ?? []
        let front = NSWorkspace.shared.frontmostApplication
        guard globalPasteboardShouldCapture(types: types, frontmostBundleID: front?.bundleIdentifier, skipBundleIDs: skipBundleIDs) else { return }
        if let text = pasteboard.string(forType: .string), !text.isEmpty {
            guard text.utf8.count <= globalMaxClipTextBytes else { return }
            deliver(kind: 0, payload: Data(text.utf8), bundleID: front?.bundleIdentifier, name: front?.localizedName)
        } else if let png = pngData(), png.count <= globalMaxClipImageBytes {
            deliver(kind: 1, payload: png, bundleID: front?.bundleIdentifier, name: front?.localizedName)
        }
    }

    private func pngData() -> Data? {
        guard let image = NSImage(pasteboard: pasteboard), let tiff = image.tiffRepresentation,
              let bitmap = NSBitmapImageRep(data: tiff) else { return nil }
        return bitmap.representation(using: .png, properties: [:])
    }

    private func deliver(kind: Int32, payload: Data, bundleID: String?, name: String?) {
        guard let callback else { return }
        payload.withUnsafeBytes { raw in
            let bytes = raw.bindMemory(to: UInt8.self).baseAddress
            withUTF8Bytes(bundleID) { bundleBytes, bundleLength in
                withUTF8Bytes(name) { nameBytes, nameLength in
                    callback(kind, bytes, UInt64(payload.count), bundleBytes, bundleLength, nameBytes, nameLength)
                }
            }
        }
    }
}

/// Called by the dictation paster after it writes the pasteboard, so its text is not recaptured.
func officekitGlobalMarkOwnPasteboardWrite() {
    OfficeKitPasteboardWatcher.shared.markOwnWrite()
}

@_cdecl("officekit_global_clipboard_set_callback")
public func officekitGlobalClipboardSetCallback(
    _ callback: @escaping @convention(c) (Int32, UnsafePointer<UInt8>?, UInt64, UnsafePointer<UInt8>?, UInt64, UnsafePointer<UInt8>?, UInt64) -> Void
) {
    OfficeKitPasteboardWatcher.shared.callback = callback
}

/// Starts background capture. `skip` is a JSON array of bundle identifiers to ignore. 4 on invalid JSON.
@_cdecl("officekit_global_clipboard_start")
public func officekitGlobalClipboardStart(_ bytes: UnsafePointer<UInt8>?, _ length: UInt64) -> Int32 {
    var skip: [String] = []
    if let bytes, length > 0 {
        guard length <= 64 * 1024,
              let decoded = try? JSONSerialization.jsonObject(with: Data(bytes: bytes, count: Int(length))) as? [String] else { return 4 }
        skip = decoded
    }
    onMainSync { OfficeKitPasteboardWatcher.shared.start(skipBundleIDs: Set(skip)) }
    return 0
}

@_cdecl("officekit_global_clipboard_stop")
public func officekitGlobalClipboardStop() {
    onMainSync { OfficeKitPasteboardWatcher.shared.stop() }
}

// MARK: - Pasting into the previous app

private func postCommandV() -> Bool {
    guard let source = CGEventSource(stateID: .hidSystemState),
          let keyDown = CGEvent(keyboardEventSource: source, virtualKey: 9, keyDown: true),
          let keyUp = CGEvent(keyboardEventSource: source, virtualKey: 9, keyDown: false) else { return false }
    keyDown.flags = .maskCommand
    keyUp.flags = .maskCommand
    keyDown.post(tap: .cghidEventTap)
    keyUp.post(tap: .cghidEventTap)
    return true
}

/// Writes text (kind 0) or PNG data (kind 1) to the pasteboard and sends Cmd+V to the target app.
/// 0 requested, 1 Accessibility missing (content stays on the clipboard), 3 failure,
/// 4 target changed or focus cannot take a paste (content stays on the clipboard).
private func pasteIntoTarget(kind: Int32, payload: Data, targetPID: pid_t, restoreAfter: Bool) -> Int32 {
    let pasteboard = NSPasteboard.general
    let previous = restoreAfter ? OfficeKitTranscriptPaster.shared.snapshot(pasteboard) : nil
    if restoreAfter && previous == nil { return 3 }
    pasteboard.clearContents()
    // Marked transient so other clipboard managers do not record text OfficeKit only borrows the clipboard for.
    let transient = NSPasteboard.PasteboardType("org.nspasteboard.TransientType")
    let written: Bool
    if kind == 1 {
        pasteboard.declareTypes([.png, transient], owner: nil)
        written = pasteboard.setData(payload, forType: .png)
    } else if let text = String(data: payload, encoding: .utf8) {
        pasteboard.declareTypes([.string, transient], owner: nil)
        written = pasteboard.setString(text, forType: .string)
    } else {
        written = false
    }
    if written { pasteboard.setData(Data(), forType: transient) }
    guard written else {
        if let previous { OfficeKitTranscriptPaster.shared.restore(previous, to: pasteboard) }
        return 3
    }
    OfficeKitPasteboardWatcher.shared.markOwnWrite()
    let writtenCount = pasteboard.changeCount
    guard AXIsProcessTrusted() else { return 1 }
    guard dictationPasteTargetMatches(
        expectedPID: targetPID == 0 ? nil : targetPID,
        currentPID: NSWorkspace.shared.frontmostApplication?.processIdentifier
    ) else { return 4 }
    guard !dictationFocusClearlyRejectsPaste() else { return 4 }
    guard postCommandV() else { return 3 }
    if let previous {
        // Slow targets (Electron, VMs) read the pasteboard late; restoring too early would paste the old clipboard.
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) {
            guard pasteboard.changeCount == writtenCount else { return }
            OfficeKitTranscriptPaster.shared.restore(previous, to: pasteboard)
            OfficeKitPasteboardWatcher.shared.markOwnWrite()
        }
    }
    return 0
}

@_cdecl("officekit_global_paste")
public func officekitGlobalPaste(_ kind: Int32, _ bytes: UnsafePointer<UInt8>?, _ length: UInt64, _ targetPID: Int32) -> Int32 {
    guard (kind == 0 || kind == 1), let bytes, length > 0,
          length <= UInt64(kind == 1 ? globalMaxClipImageBytes : globalMaxClipTextBytes) else { return 4 }
    let payload = Data(bytes: bytes, count: Int(length))
    return onMainSync { pasteIntoTarget(kind: kind, payload: payload, targetPID: pid_t(targetPID), restoreAfter: false) }
}

/// Copies the current pasteboard text into `output`. Returns the byte count, 0 when there is no text,
/// or -1 when it does not fit.
@_cdecl("officekit_global_clipboard_text")
public func officekitGlobalClipboardText(_ output: UnsafeMutablePointer<UInt8>?, _ capacity: UInt64) -> Int64 {
    guard let output, capacity > 0 else { return -1 }
    let text = onMainSync { NSPasteboard.general.string(forType: .string) } ?? ""
    let bytes = Array(text.utf8)
    guard UInt64(bytes.count) <= capacity else { return -1 }
    bytes.withUnsafeBufferPointer { buffer in
        if let base = buffer.baseAddress { output.update(from: base, count: bytes.count) }
    }
    return Int64(bytes.count)
}

/// Asks for one value per variable name. `names` is a JSON array; the answer is a JSON object written
/// to `output`. Returns its byte count, -1 when cancelled, -2 on invalid input, -3 when it does not fit.
@_cdecl("officekit_global_prompt")
public func officekitGlobalPrompt(_ bytes: UnsafePointer<UInt8>?, _ length: UInt64, _ targetPID: Int32,
                                  _ output: UnsafeMutablePointer<UInt8>?, _ capacity: UInt64) -> Int64 {
    guard let bytes, length > 0, length <= 64 * 1024, let output, capacity > 0,
          let names = (try? JSONSerialization.jsonObject(with: Data(bytes: bytes, count: Int(length)))) as? [String],
          !names.isEmpty, names.count <= 8, names.allSatisfy({ !$0.isEmpty && $0.count <= 64 }) else { return -2 }
    return onMainSync { () -> Int64 in
        let alert = NSAlert()
        alert.messageText = "Fill in snippet values"
        alert.addButton(withTitle: "Insert")
        alert.addButton(withTitle: "Cancel")
        let rowHeight: CGFloat = 32
        let labelWidth: CGFloat = 96
        let container = NSView(frame: NSRect(x: 0, y: 0, width: 320, height: CGFloat(names.count) * rowHeight))
        var fields: [NSTextField] = []
        for (index, name) in names.enumerated() {
            let y = CGFloat(names.count - 1 - index) * rowHeight
            let label = NSTextField(labelWithString: name)
            label.lineBreakMode = .byTruncatingTail
            label.frame = NSRect(x: 0, y: y + 4, width: labelWidth - 8, height: 20)
            let field = NSTextField(frame: NSRect(x: labelWidth, y: y + 2, width: 320 - labelWidth, height: 24))
            container.addSubview(label)
            container.addSubview(field)
            fields.append(field)
        }
        alert.accessoryView = container
        alert.window.initialFirstResponder = fields.first
        NSApp.activate(ignoringOtherApps: true)
        let response = alert.runModal()
        if targetPID > 0 { NSRunningApplication(processIdentifier: pid_t(targetPID))?.activate() }
        guard response == .alertFirstButtonReturn else { return -1 }
        var values: [String: String] = [:]
        for (name, field) in zip(names, fields) { values[name] = field.stringValue }
        guard let data = try? JSONSerialization.data(withJSONObject: values) else { return -2 }
        guard UInt64(data.count) <= capacity else { return -3 }
        data.withUnsafeBytes { raw in
            if let base = raw.bindMemory(to: UInt8.self).baseAddress { output.update(from: base, count: data.count) }
        }
        Thread.sleep(forTimeInterval: 0.2)
        return Int64(data.count)
    }
}

// MARK: - Snippet keyword expansion

private final class OfficeKitKeywordMonitor {
    static let shared = OfficeKitKeywordMonitor()

    var callback: (@convention(c) (UnsafePointer<UInt8>?, UInt64) -> Void)?
    private var monitor: Any?
    private var triggers: Set<String> = []
    private var buffer = GlobalKeywordBuffer()
    private var suppressUntil = Date.distantPast

    var bufferText: String { buffer.text }

    func configure(triggers: Set<String>, enabled: Bool) {
        self.triggers = triggers
        buffer.reset()
        if enabled && !triggers.isEmpty {
            guard monitor == nil else { return }
            monitor = NSEvent.addGlobalMonitorForEvents(matching: [.keyDown, .leftMouseDown]) { [weak self] event in
                self?.handle(event)
            }
        } else if let monitor {
            NSEvent.removeMonitor(monitor)
            self.monitor = nil
        }
    }

    /// Ignores the keystrokes OfficeKit itself sends while expanding.
    func suppress(for seconds: TimeInterval) {
        suppressUntil = Date().addingTimeInterval(seconds)
        buffer.reset()
    }

    func reset() { buffer.reset() }

    private func handle(_ event: NSEvent) {
        guard Date() >= suppressUntil else { return }
        // Keystrokes in skipped apps (password managers, terminals the user listed) are never buffered.
        let front = NSWorkspace.shared.frontmostApplication?.bundleIdentifier
        if event.type == .leftMouseDown || IsSecureEventInputEnabled()
            || front.map({ globalBundleIDIsSkipped($0, skipBundleIDs: OfficeKitPasteboardWatcher.shared.skipBundleIDs) }) == true {
            buffer.reset()
            return
        }
        let modifiers = event.modifierFlags.intersection(.deviceIndependentFlagsMask)
        if !modifiers.isDisjoint(with: [.command, .control, .option]) {
            buffer.reset()
            return
        }
        switch event.keyCode {
        case 51:
            buffer.deleteLast()
            return
        case 36, 48, 53, 76, 117, 123, 124, 125, 126:
            buffer.reset()
            return
        default:
            break
        }
        guard let characters = event.characters, !characters.isEmpty,
              characters.unicodeScalars.allSatisfy({ !CharacterSet.controlCharacters.contains($0) }) else {
            buffer.reset()
            return
        }
        buffer.append(characters, now: Date())
        if let match = globalKeywordMatch(buffer: buffer.text, triggers: triggers), let callback {
            withUTF8Bytes(match) { bytes, length in callback(bytes, length) }
        }
    }
}

@_cdecl("officekit_global_keywords_set_callback")
public func officekitGlobalKeywordsSetCallback(_ callback: @escaping @convention(c) (UnsafePointer<UInt8>?, UInt64) -> Void) {
    OfficeKitKeywordMonitor.shared.callback = callback
}

/// `triggers` is a JSON array of keywords. 1 when Accessibility is missing, 4 on invalid JSON.
@_cdecl("officekit_global_keywords_configure")
public func officekitGlobalKeywordsConfigure(_ bytes: UnsafePointer<UInt8>?, _ length: UInt64, _ enabled: Int32) -> Int32 {
    var triggers: [String] = []
    if let bytes, length > 0 {
        guard length <= 256 * 1024,
              let decoded = try? JSONSerialization.jsonObject(with: Data(bytes: bytes, count: Int(length))) as? [String] else { return 4 }
        triggers = decoded.filter { !$0.isEmpty && $0.count <= 32 }
    }
    if enabled != 0 && !triggers.isEmpty && !AXIsProcessTrusted() { return 1 }
    onMainSync { OfficeKitKeywordMonitor.shared.configure(triggers: Set(triggers), enabled: enabled != 0) }
    return 0
}

/// Replaces the typed keyword with `text`: deletes it with Backspace, pastes, then restores the clipboard.
/// 0 requested, 1 Accessibility missing, 3 failure, 4 the typed text changed or input is secure.
@_cdecl("officekit_global_expand")
public func officekitGlobalExpand(_ triggerBytes: UnsafePointer<UInt8>?, _ triggerLength: UInt64, _ textBytes: UnsafePointer<UInt8>?, _ textLength: UInt64) -> Int32 {
    guard let triggerBytes, triggerLength > 0, triggerLength <= 256,
          let trigger = String(bytes: UnsafeBufferPointer(start: triggerBytes, count: Int(triggerLength)), encoding: .utf8),
          let textBytes, textLength > 0, textLength <= UInt64(globalMaxClipTextBytes) else { return 4 }
    let payload = Data(bytes: textBytes, count: Int(textLength))
    return onMainSync {
        guard AXIsProcessTrusted() else { return Int32(1) }
        let monitor = OfficeKitKeywordMonitor.shared
        guard !IsSecureEventInputEnabled(), monitor.bufferText.hasSuffix(trigger) else { return Int32(4) }
        // Everything the paste needs is checked before the typed keyword is deleted.
        guard OfficeKitTranscriptPaster.shared.snapshot(NSPasteboard.general) != nil,
              !dictationFocusClearlyRejectsPaste() else { return Int32(4) }
        guard let source = CGEventSource(stateID: .hidSystemState) else { return Int32(3) }
        monitor.suppress(for: 1.0)
        for _ in 0..<trigger.count {
            guard let down = CGEvent(keyboardEventSource: source, virtualKey: 51, keyDown: true),
                  let up = CGEvent(keyboardEventSource: source, virtualKey: 51, keyDown: false) else { return Int32(3) }
            down.post(tap: .cghidEventTap)
            up.post(tap: .cghidEventTap)
        }
        return pasteIntoTarget(kind: 0, payload: payload, targetPID: 0, restoreAfter: true)
    }
}

// MARK: - Picker panel (non-activating, key-capable, floating over full-screen apps)

/// Search cell with breathing room: the text starts clear of the magnifier and is centred vertically
/// in the tall field (the stock square cell packs both against the edges).
private final class PickerSearchFieldCell: NSSearchFieldCell {
    override func searchButtonRect(forBounds rect: NSRect) -> NSRect {
        var button = super.searchButtonRect(forBounds: rect)
        button.origin.x += 6
        return button
    }

    override func searchTextRect(forBounds rect: NSRect) -> NSRect {
        var text = super.searchTextRect(forBounds: rect)
        text.origin.x += 12
        text.size.width -= 12
        if let font {
            let line = ceil(font.ascender - font.descender + font.leading)
            if text.height > line {
                text.origin.y += (text.height - line) / 2
                text.size.height = line
            }
        }
        return text
    }

    override func cancelButtonRect(forBounds rect: NSRect) -> NSRect {
        var button = super.cancelButtonRect(forBounds: rect)
        button.origin.x -= 6
        return button
    }
}

private final class PickerSearchField: NSSearchField {
    override class var cellClass: AnyClass? {
        get { PickerSearchFieldCell.self }
        set {}
    }
}

private final class GlobalPickerPanel: NSPanel {
    var onCommandKey: ((String) -> Bool)?
    /// Called with the key code and the control/option/shift/command mask of every key press.
    var onChipKey: ((Int, Int) -> Bool)?
    /// A bare Space: true when it toggled the larger image view, false to let it type into the search field.
    var onSpace: (() -> Bool)?

    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { false }

    override func sendEvent(_ event: NSEvent) {
        if event.type == .keyDown {
            let flags = event.modifierFlags
            var mask = 0
            if flags.contains(.control) { mask |= Int(globalModifierControl) }
            if flags.contains(.option) { mask |= Int(globalModifierOption) }
            if flags.contains(.shift) { mask |= Int(globalModifierShift) }
            if flags.contains(.command) { mask |= Int(globalModifierCommand) }
            if mask != 0, onChipKey?(Int(event.keyCode), mask) == true { return }
            if mask == 0, event.keyCode == 49, onSpace?() == true { return }
        }
        super.sendEvent(event)
    }

    override func performKeyEquivalent(with event: NSEvent) -> Bool {
        let modifiers = event.modifierFlags.intersection(.deviceIndependentFlagsMask)
        if modifiers == .command {
            if event.keyCode == 51, onCommandKey?("delete") == true { return true }
            if event.charactersIgnoringModifiers?.lowercased() == "p", onCommandKey?("pin") == true { return true }
            if let key = event.charactersIgnoringModifiers, onCommandKey?("quick:\(key)") == true { return true }
        }
        return super.performKeyEquivalent(with: event)
    }
}

/// Prototype `.prow2[aria-selected]`: the selected row is a 10 pt rounded accent wash, not the system highlight.
private final class PickerRowView: NSTableRowView {
    override func drawSelection(in dirtyRect: NSRect) {
        guard selectionHighlightStyle != .none else { return }
        let radius = CGFloat(OfficeKitPanelSpec.Picker.rowRadius)
        OfficeKitGlassInk.accentSoft.setFill()
        NSBezierPath(roundedRect: bounds.insetBy(dx: 4, dy: 0), xRadius: radius, yRadius: radius).fill()
    }

    override var interiorBackgroundStyle: NSView.BackgroundStyle { .normal }
}

private final class GlobalPickerController: NSObject, NSSearchFieldDelegate, NSTableViewDataSource, NSTableViewDelegate, NSWindowDelegate {
    static let shared = GlobalPickerController()

    /// Selected item id and action: 0 paste, 1 paste plain, 2 pin or unpin, 3 delete, 5 send this image row's PNG.
    var callback: (@convention(c) (UnsafePointer<UInt8>?, UInt64, Int32) -> Void)?
    private(set) var targetPID: pid_t = 0

    private var panel: GlobalPickerPanel?
    private let search = PickerSearchField()
    private let table = NSTableView()
    private let titleLabel = NSTextField(labelWithString: "")
    private let footer = NSTextField(labelWithString: "")
    private let chipControl = NSSegmentedControl()
    private let appIcon = NSImageView()
    private let brand = NSTextField(labelWithString: "OfficeKit  ·")
    private let scroll = NSScrollView()
    private let column = NSTableColumn(identifier: NSUserInterfaceItemIdentifier("item"))
    private var content = GlobalPickerContent(style: "", title: "", placeholder: "", chips: [], items: [])
    private var visible: [GlobalPickerItem] = []
    private var iconCache: [String: NSImage] = [:]

    // MARK: Image rows (approved mock 2026-12-09)

    /// Small thumbnails and pixel sizes per clip id, loaded one row at a time as rows come into view.
    private var thumbnails: [String: NSImage] = [:]
    private var imageMeta: [String: (width: Int, height: Int, bytes: Int)] = [:]
    private var thumbnailOrder = GlobalPickerLRU(limit: globalPickerThumbnailCacheLimit)
    /// Full images only for the few rows most recently selected.
    private var fullImages: [String: NSImage] = [:]
    private var fullImageOrder = GlobalPickerLRU(limit: globalPickerFullImageCacheLimit)
    /// Ids asked of Rust and not yet answered, so a row is never requested twice at once.
    private var pendingImages = Set<String>()
    /// Ids whose image could not be loaded: not asked again, so a broken image cannot loop on reload.
    private var failedImages = Set<String>()
    private let previewPane = NSView()
    private let previewImage = NSImageView()
    private let previewCaption = NSTextField(wrappingLabelWithString: "")
    private let largeView = NSView()
    private let largeImage = NSImageView()
    private let largeHint = NSTextField(labelWithString: "space or esc closes   ↵ pastes")
    private var largeViewOpen: Bool { !largeView.isHidden }

    private var selectedItem: GlobalPickerItem? {
        visible.indices.contains(table.selectedRow) ? visible[table.selectedRow] : nil
    }
    /// The preview pane shows beside the list only while an image row is selected in the clipboard panel.
    private var showsPreviewPane: Bool { !isLauncher && selectedItem?.preview == true }

    // MARK: Tools for the files selected in Finder (approved mock 2026-12-07)

    /// The launcher as it was before the Finder selection row was chosen: Esc and Clear go back to it.
    private var launcherBeforeDrop: GlobalPickerContent?
    private let dropLine = NSView()
    private let dropNames = NSTextField(labelWithString: "")
    private let dropMeta = NSTextField(labelWithString: "")
    private let dropClear = NSButton(title: "Clear", target: nil, action: nil)
    /// The message for a selection it cannot take, over the normal launcher until the next key.
    private let dropNotice = NSTextField(labelWithString: "")

    private var isDropList: Bool { content.drop != nil }
    private var showsDropNotice: Bool { !dropNotice.isHidden }

    private var isLauncher: Bool { content.style == "launcher" }
    /// Prototype `.panel`: the launcher, Clipboard and Snippets share one width.
    private var panelWidth: CGFloat { CGFloat(OfficeKitPanelSpec.Picker.width) }

    private var selectedChip: String {
        let index = chipControl.selectedSegment
        return content.chips.indices.contains(index) ? content.chips[index].id : "all"
    }

    func show(_ newContent: GlobalPickerContent) {
        targetPID = NSWorkspace.shared.frontmostApplication?.processIdentifier ?? 0
        buildPanelIfNeeded()
        launcherBeforeDrop = nil
        dropNotice.isHidden = true
        // Each opening may retry images that failed or never answered last time; loaded thumbnails stay cached.
        pendingImages.removeAll()
        failedImages.removeAll()
        apply(newContent, keepState: false)
        let screen = NSScreen.screens.first(where: { NSMouseInRect(NSEvent.mouseLocation, $0.frame, false) }) ?? NSScreen.main
        if let frame = screen?.visibleFrame, let panel {
            // The top edge sits where the standard panel's top edge sits, so a growing launcher grows downward.
            // Every panel (launcher, clipboard, snippets) hangs from 70% of the screen height, measured from the bottom.
            let top = frame.minY + frame.height * 0.70
            panel.setFrameOrigin(NSPoint(x: frame.midX - panel.frame.width / 2, y: top - panel.frame.height))
        }
        panel?.makeKeyAndOrderFront(nil)
        panel?.makeFirstResponder(search)
    }

    /// Replaces the rows while keeping the search text, chip and selected position.
    func update(_ newContent: GlobalPickerContent) {
        // A drop list on screen is not replaced by a late launcher refresh (the Finder selection row).
        guard panel?.isVisible == true, launcherBeforeDrop == nil else { return }
        apply(newContent, keepState: true)
    }

    func hide() {
        setLargeView(open: false)
        panel?.orderOut(nil)
    }

    /// Rust's answer to the Finder selection row: the tools for these files.
    func showDrop(_ newContent: GlobalPickerContent) {
        guard panel?.isVisible == true, launcherBeforeDrop != nil else { return }
        dropNotice.isHidden = true
        apply(newContent, keepState: false)
        panel?.makeFirstResponder(search)
    }

    /// Rust's answer to a selection it cannot take (a folder, more than 30 files): the message above the launcher.
    func showDropNotice(_ message: String) {
        guard panel?.isVisible == true else { return }
        if let before = launcherBeforeDrop { launcherBeforeDrop = nil; apply(before, keepState: false) }
        dropNotice.stringValue = message
        dropNotice.isHidden = false
        layoutPanel()
    }

    /// Esc or Clear in the drop list: back to the launcher as it was.
    @objc private func clearDrop() {
        guard let before = launcherBeforeDrop else { return }
        launcherBeforeDrop = nil
        apply(before, keepState: false)
        panel?.makeFirstResponder(search)
    }

    private func apply(_ newContent: GlobalPickerContent, keepState: Bool) {
        let previousRow = table.selectedRow
        let previousChip = chipControl.selectedSegment
        content = newContent
        titleLabel.stringValue = newContent.title
        search.placeholderString = newContent.placeholder
        if !keepState { search.stringValue = "" }
        chipControl.segmentCount = newContent.chips.count
        for (index, chip) in newContent.chips.enumerated() {
            var label = chip.label
            if let keyCode = chip.keyCode, let mask = chip.modifierMask {
                label += "  " + globalShortcutLabel(keyCode: keyCode, modifierMask: mask)
            }
            chipControl.setLabel(label, forSegment: index)
            chipControl.setWidth(0, forSegment: index)
        }
        table.rowHeight = CGFloat(globalLauncherRowHeight)
        // Every panel shares the launcher's large, square search field (prototype `.panel .q input`, 19 pt).
        search.font = .systemFont(ofSize: CGFloat(OfficeKitPanelSpec.Picker.searchFont))
        (search.cell as? NSSearchFieldCell)?.bezelStyle = .squareBezel
        footer.stringValue = newContent.drop != nil
            ? "↵ open in OfficeKit   ⌘1–9 pick row   type to filter   esc clear files"
            : isLauncher
            ? "↵ open or paste   ⌘1–9 pick row   ⇥ filter   esc close"
            : globalPickerFooter(readOnly: false, hasImages: false)
        chipControl.isHidden = newContent.chips.isEmpty
        dropLine.isHidden = newContent.drop == nil
        dropNames.stringValue = newContent.drop?.names ?? ""
        dropMeta.stringValue = newContent.drop?.meta ?? ""
        // A fresh panel opens on the chip the user chose in Settings ("Panel opens on"), when it has one.
        let startChip = newContent.chips.firstIndex { $0.id == newContent.initialChip } ?? 0
        chipControl.selectedSegment = newContent.chips.isEmpty ? -1 : (keepState && previousChip >= 0 && previousChip < newContent.chips.count ? previousChip : startChip)
        applyFilter()
        if keepState, !visible.isEmpty {
            let row = min(max(previousRow, 0), visible.count - 1)
            table.selectRowIndexes(IndexSet(integer: row), byExtendingSelection: false)
        }
    }

    private func buildPanelIfNeeded() {
        guard panel == nil else { return }
        let size = NSSize(width: 520, height: 440)
        let panel = GlobalPickerPanel(
            contentRect: NSRect(origin: .zero, size: size),
            styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        panel.level = .floating
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = true
        panel.hidesOnDeactivate = false
        panel.delegate = self
        panel.onCommandKey = { [weak self] key in self?.handleCommandKey(key) ?? false }
        panel.onChipKey = { [weak self] keyCode, mask in self?.handleChipKey(keyCode: keyCode, modifierMask: mask) ?? false }
        panel.onSpace = { [weak self] in self?.handleSpace() ?? false }

        let effect = NSVisualEffectView(frame: NSRect(origin: .zero, size: size))
        effect.material = .hudWindow
        effect.blendingMode = .behindWindow
        effect.state = .active
        effect.wantsLayer = true
        effect.layer?.cornerRadius = CGFloat(OfficeKitPanelSpec.Picker.radius)
        effect.layer?.masksToBounds = true

        appIcon.image = NSApp.applicationIconImage
        appIcon.imageScaling = .scaleProportionallyUpOrDown
        effect.addSubview(appIcon)
        brand.font = .systemFont(ofSize: 11, weight: .semibold)
        brand.textColor = .labelColor
        effect.addSubview(brand)
        titleLabel.font = .systemFont(ofSize: 11, weight: .semibold)
        titleLabel.textColor = .secondaryLabelColor
        effect.addSubview(titleLabel)

        search.delegate = self
        search.font = .systemFont(ofSize: CGFloat(OfficeKitPanelSpec.Picker.searchFont))
        effect.addSubview(search)

        chipControl.segmentStyle = .rounded
        chipControl.controlSize = .small
        chipControl.trackingMode = .selectOne
        chipControl.target = self
        chipControl.action = #selector(chipChanged)
        effect.addSubview(chipControl)

        table.addTableColumn(column)
        table.headerView = nil
        table.rowHeight = CGFloat(globalLauncherRowHeight)
        table.style = .plain
        table.intercellSpacing = NSSize(width: 0, height: 2)
        table.backgroundColor = .clear
        table.dataSource = self
        table.delegate = self
        table.target = self
        table.doubleAction = #selector(activateSelection)
        scroll.documentView = table
        scroll.drawsBackground = false
        scroll.hasVerticalScroller = true
        effect.addSubview(scroll)

        footer.font = .systemFont(ofSize: CGFloat(OfficeKitPanelSpec.Picker.footerFont))
        footer.textColor = .secondaryLabelColor
        effect.addSubview(footer)

        // The drop line: names on the left, type · count · size and a Clear text link on the right.
        dropLine.wantsLayer = true
        dropLine.layer?.cornerRadius = CGFloat(OfficeKitPanelSpec.Picker.wellRadius)
        dropLine.layer?.backgroundColor = NSColor.labelColor.withAlphaComponent(0.06).cgColor
        dropNames.font = .systemFont(ofSize: 13)
        dropNames.lineBreakMode = .byTruncatingTail
        dropMeta.font = .systemFont(ofSize: 12)
        dropMeta.textColor = .secondaryLabelColor
        dropMeta.alignment = .right
        dropClear.isBordered = false
        dropClear.contentTintColor = OfficeKitGlassInk.link
        dropClear.attributedTitle = NSAttributedString(string: "Clear", attributes: [
            .foregroundColor: OfficeKitGlassInk.link, .font: NSFont.systemFont(ofSize: 12.5),
        ])
        dropClear.target = self
        dropClear.action = #selector(clearDrop)
        dropClear.toolTip = "Back to the launcher (Esc)"
        for view in [dropNames, dropMeta, dropClear] { dropLine.addSubview(view) }
        dropLine.isHidden = true
        effect.addSubview(dropLine)

        dropNotice.font = .systemFont(ofSize: 12)
        dropNotice.textColor = OfficeKitGlassInk.warn
        dropNotice.lineBreakMode = .byTruncatingTail
        dropNotice.isHidden = true
        effect.addSubview(dropNotice)

        // Preview pane beside the list for a selected image row: the image fitted, then its size and source.
        previewPane.wantsLayer = true
        previewPane.layer?.borderWidth = 1
        previewPane.layer?.borderColor = NSColor.separatorColor.cgColor
        previewPane.layer?.cornerRadius = CGFloat(OfficeKitPanelSpec.Picker.wellRadius)
        previewImage.imageScaling = .scaleProportionallyDown
        previewImage.setAccessibilityLabel("Preview of the selected image")
        previewCaption.font = .systemFont(ofSize: 11)
        previewCaption.textColor = .secondaryLabelColor
        previewCaption.maximumNumberOfLines = 3
        previewPane.addSubview(previewImage)
        previewPane.addSubview(previewCaption)
        previewPane.isHidden = true
        effect.addSubview(previewPane)

        // The larger view: Space shows the selected image over the panel; Space or Esc closes it.
        largeView.wantsLayer = true
        largeView.layer?.backgroundColor = NSColor.windowBackgroundColor.withAlphaComponent(0.96).cgColor
        largeView.layer?.cornerRadius = CGFloat(OfficeKitPanelSpec.Picker.radius)
        largeImage.imageScaling = .scaleProportionallyUpOrDown
        largeImage.setAccessibilityLabel("Larger view of the selected image")
        largeHint.font = .systemFont(ofSize: 11)
        largeHint.textColor = .secondaryLabelColor
        largeHint.alignment = .center
        largeView.addSubview(largeImage)
        largeView.addSubview(largeHint)
        largeView.isHidden = true
        effect.addSubview(largeView)

        panel.contentView = effect
        self.panel = panel
        layoutPanel()
    }

    /// Sizes the panel for the current style and row count (keeping its top edge) and places every view.
    private func layoutPanel() {
        guard let panel else { return }
        // A drop line or a drop message sits under the search field and adds its own height.
        let extra = isDropList || showsDropNotice ? CGFloat(globalPickerDropLineHeight) : 0
        let height = CGFloat(globalPickerPanelHeight(style: content.style, rowCount: visible.count)) + extra
        let size = NSSize(width: panelWidth, height: height)
        if panel.frame.size != size {
            var frame = panel.frame
            frame.origin.y = frame.maxY - size.height
            frame.size = size
            panel.setFrame(frame, display: true)
        }
        panel.contentView?.frame = NSRect(origin: .zero, size: size)
        appIcon.frame = NSRect(x: 18, y: size.height - 24, width: 16, height: 16)
        brand.frame = NSRect(x: 40, y: size.height - 25, width: 76, height: 18)
        titleLabel.frame = NSRect(x: 116, y: size.height - 25, width: size.width - 134, height: 18)
        let searchHeight: CGFloat = 50
        let searchTop = size.height - 28
        search.frame = NSRect(x: 14, y: searchTop - searchHeight - 4, width: size.width - 28, height: searchHeight)
        let chipsY = search.frame.minY - 6 - 24
        chipControl.frame = NSRect(x: 14, y: chipsY, width: size.width - 28, height: 24)
        // The drop line replaces the chips (a drop list has none); a drop message sits under the chips.
        var listTop = chipsY
        if isDropList {
            dropLine.frame = NSRect(x: 14, y: search.frame.minY - 6 - CGFloat(globalPickerDropLineHeight), width: size.width - 28, height: CGFloat(globalPickerDropLineHeight))
            let line = dropLine.bounds
            dropClear.sizeToFit()
            dropClear.frame.origin = NSPoint(x: line.width - dropClear.frame.width - 8, y: (line.height - dropClear.frame.height) / 2)
            dropMeta.sizeToFit()
            dropMeta.frame = NSRect(x: dropClear.frame.minX - dropMeta.frame.width - 10, y: (line.height - 16) / 2, width: dropMeta.frame.width, height: 16)
            dropNames.frame = NSRect(x: 10, y: (line.height - 17) / 2, width: max(0, dropMeta.frame.minX - 20), height: 17)
            listTop = dropLine.frame.minY
        } else if showsDropNotice {
            dropNotice.frame = NSRect(x: 18, y: chipsY - CGFloat(globalPickerDropLineHeight) + 4, width: size.width - 36, height: 18)
            listTop = chipsY - CGFloat(globalPickerDropLineHeight) + 4
        }
        let scrollBottom: CGFloat = isLauncher ? 26 : 30
        let listHeight = listTop - (isLauncher ? 6 : 8) - scrollBottom
        // An image row selected: the list keeps 58% of the width and the preview pane takes the rest.
        let previewing = showsPreviewPane
        let listWidth = previewing ? ((size.width - 16) * 0.58).rounded() : size.width - 16
        scroll.frame = NSRect(x: 8, y: scrollBottom, width: listWidth, height: listHeight)
        column.width = listWidth - 12
        previewPane.isHidden = !previewing
        if previewing {
            let pane = NSRect(x: scroll.frame.maxX + 8, y: scrollBottom, width: size.width - scroll.frame.maxX - 16, height: listHeight)
            previewPane.frame = pane
            let captionHeight: CGFloat = 44
            previewCaption.frame = NSRect(x: 8, y: 6, width: pane.width - 16, height: captionHeight)
            previewImage.frame = NSRect(x: 8, y: captionHeight + 10, width: pane.width - 16, height: max(0, pane.height - captionHeight - 18))
        }
        largeView.frame = NSRect(x: 8, y: scrollBottom, width: size.width - 16, height: search.frame.minY - 6 - scrollBottom)
        largeHint.frame = NSRect(x: 8, y: 6, width: largeView.frame.width - 16, height: 16)
        largeImage.frame = NSRect(x: 10, y: 28, width: largeView.frame.width - 20, height: max(0, largeView.frame.height - 38))
        footer.frame = NSRect(x: 18, y: isLauncher ? 5 : 8, width: size.width - 36, height: 16)
    }

    private func applyFilter() {
        visible = globalPickerFilter(content.items, query: search.stringValue, chip: selectedChip, ranked: isLauncher)
        updateChrome()
        if isDropList {
            visible = globalPickerDropOrder(visible)
        } else if isLauncher && selectedChip == "all" {
            visible = globalQuickResults(query: search.stringValue, random: secureRandomBytes, switches: content.quickResults) + visible
        }
        // Reload before resizing: resizing lays the table out, and a table still holding the old row count
        // would ask for rows the shorter list no longer has.
        table.reloadData()
        layoutPanel()
        if !visible.isEmpty { table.selectRowIndexes(IndexSet(integer: 0), byExtendingSelection: false) }
    }

    private var readOnlySelected: Bool { content.readOnlyChips.contains(selectedChip) }
    /// Images cannot be pinned, so Command-P does nothing on an image row.
    private var selectedRowCanPin: Bool {
        visible.indices.contains(table.selectedRow) && globalPickerCanPin(kind: visible[table.selectedRow].kind)
    }

    /// The search hint and key hints follow the selected tab: a read-only tab (Dictation) has no pin or delete.
    private func updateChrome() {
        guard !isLauncher else { return }
        search.placeholderString = selectedChip == "dictation" ? "Search dictation" : content.placeholder
        footer.stringValue = globalPickerFooter(readOnly: readOnlySelected, hasImages: visible.contains { $0.preview })
    }

    /// Chip bound to this key press: switch the filter and report it handled.
    private func handleChipKey(keyCode: Int, modifierMask: Int) -> Bool {
        guard let index = globalPickerChipIndex(forKeyCode: keyCode, modifierMask: modifierMask, chips: content.chips) else { return false }
        chipControl.selectedSegment = index
        applyFilter()
        return true
    }

    @objc private func chipChanged() {
        applyFilter()
    }

    @objc private func activateSelection() {
        deliver(action: 0, hide: true)
    }

    private func handleCommandKey(_ key: String) -> Bool {
        switch key {
        case "pin": if !readOnlySelected && selectedRowCanPin { deliver(action: 2, hide: false) }
        case "delete": if !readOnlySelected { deliver(action: 3, hide: false) }
        default:
            guard key.hasPrefix("quick:"),
                  let row = globalPickerQuickRow(forKey: String(key.dropFirst("quick:".count)), count: visible.count) else { return false }
            table.selectRowIndexes(IndexSet(integer: row), byExtendingSelection: false)
            deliver(action: 0, hide: true)
        }
        return true
    }

    /// A sum, UUID or password row is handled here and never leaves this process: Enter pastes it into the app
    /// the panel opened over (the previous clipboard comes back afterwards), Shift+Enter only copies it.
    private func deliverQuickResult(_ item: GlobalPickerItem, copyOnly: Bool) {
        let value = item.title
        let target = targetPID
        hide()
        if copyOnly {
            let pasteboard = NSPasteboard.general
            pasteboard.clearContents()
            // Marked transient so clipboard managers (including ours) do not keep a generated secret.
            let transient = NSPasteboard.PasteboardType("org.nspasteboard.TransientType")
            pasteboard.declareTypes([.string, transient], owner: nil)
            pasteboard.setString(value, forType: .string)
            pasteboard.setData(Data(), forType: transient)
            OfficeKitPasteboardWatcher.shared.markOwnWrite()
        } else {
            DispatchQueue.main.async { _ = pasteIntoTarget(kind: 0, payload: Data(value.utf8), targetPID: target, restoreAfter: true) }
        }
    }

    private func deliver(action: Int32, hide shouldHide: Bool) {
        let row = table.selectedRow
        guard visible.indices.contains(row) else { return }
        if visible[row].kind == "quick" {
            deliverQuickResult(visible[row], copyOnly: action == 1)
            return
        }
        // A dimmed drop-list row cannot take these files; its second line says why.
        guard globalPickerCanOpen(kind: visible[row].kind) else {
            NSSound.beep()
            return
        }
        // "Use N files selected in Finder" stays in the panel: Rust answers with the tools for those files.
        if visible[row].kind == globalPickerFinderKind {
            if !isDropList { launcherBeforeDrop = content }
            let identifier = Array(visible[row].id.utf8)
            identifier.withUnsafeBufferPointer { buffer in callback?(buffer.baseAddress, UInt64(buffer.count), action) }
            return
        }
        let identifier = Array(visible[row].id.utf8)
        if shouldHide { hide() }
        identifier.withUnsafeBufferPointer { buffer in
            callback?(buffer.baseAddress, UInt64(buffer.count), action)
        }
    }

    // MARK: Search field

    func controlTextDidChange(_ notification: Notification) {
        if showsDropNotice { dropNotice.isHidden = true }
        setLargeView(open: false)
        applyFilter()
    }

    func control(_ control: NSControl, textView: NSTextView, doCommandBy selector: Selector) -> Bool {
        switch selector {
        case #selector(NSResponder.moveUp(_:)), #selector(NSResponder.moveDown(_:)):
            let delta = selector == #selector(NSResponder.moveUp(_:)) ? -1 : 1
            let next = globalPickerMoveSelection(current: table.selectedRow, delta: delta, count: visible.count)
            if visible.indices.contains(next) {
                table.selectRowIndexes(IndexSet(integer: next), byExtendingSelection: false)
                table.scrollRowToVisible(next)
            }
            return true
        case #selector(NSResponder.insertNewline(_:)):
            let plain = NSApp.currentEvent?.modifierFlags.contains(.shift) == true
            deliver(action: plain ? 1 : 0, hide: true)
            return true
        case #selector(NSResponder.insertTab(_:)), #selector(NSResponder.insertBacktab(_:)):
            guard !content.chips.isEmpty else { return true }
            let backwards = selector == #selector(NSResponder.insertBacktab(_:))
            chipControl.selectedSegment = globalPickerNextChip(current: max(chipControl.selectedSegment, 0), count: content.chips.count, backwards: backwards)
            applyFilter()
            return true
        case #selector(NSResponder.moveLeft(_:)), #selector(NSResponder.moveRight(_:)):
            // With nothing typed there is no caret to move, so the arrows step through the filter chips.
            guard search.stringValue.isEmpty, !content.chips.isEmpty else { return false }
            let backwards = selector == #selector(NSResponder.moveLeft(_:))
            chipControl.selectedSegment = globalPickerNextChip(current: max(chipControl.selectedSegment, 0), count: content.chips.count, backwards: backwards)
            applyFilter()
            return true
        case #selector(NSResponder.cancelOperation(_:)):
            // Esc closes the larger image view first. In a drop list Esc goes back to the launcher first; the next Esc closes it.
            if largeViewOpen { setLargeView(open: false) } else if launcherBeforeDrop != nil { clearDrop() } else { hide() }
            return true
        default:
            return false
        }
    }

    // MARK: Table

    func numberOfRows(in tableView: NSTableView) -> Int { visible.count }

    func tableView(_ tableView: NSTableView, rowViewForRow row: Int) -> NSTableRowView? { PickerRowView() }

    /// Rounded colored square with a symbol, used for OfficeKit tools and snippets.
    private func glyphIcon(_ name: String) -> NSImage {
        if let cached = iconCache["glyph:\(name)"] { return cached }
        let symbol: String
        switch name {
        case "snippet": symbol = "text.quote"
        case "quick-calc": symbol = "equal"
        case "quick-uuid": symbol = "number"
        case "quick-password": symbol = "key"
        case "command-open-trash": symbol = "trash"
        case "command-empty-trash": symbol = "trash.slash"
        case "command-desktop": symbol = "display"
        case "finder-selection": symbol = "folder"
        default: symbol = "wrench.and.screwdriver"
        }
        let image = wellIcon(symbol: symbol)
        iconCache["glyph:\(name)"] = image
        return image
    }

    /// OfficeKit tool row icon: the tool's own symbol, as an outline, in a plain well (prototype `.prow2 .well`).
    private func toolIcon(_ icon: String) -> NSImage {
        if let cached = iconCache["tool:\(icon)"] { return cached }
        let glyph = globalToolGlyph(fromIcon: icon)
        var symbol = globalOutlineSymbol(glyph.symbol)
        if NSImage(systemSymbolName: symbol, accessibilityDescription: nil) == nil { symbol = glyph.symbol }
        if NSImage(systemSymbolName: symbol, accessibilityDescription: nil) == nil { symbol = "wrench.and.screwdriver" }
        let image = wellIcon(symbol: symbol)
        iconCache["tool:\(icon)"] = image
        return image
    }

    /// A 30 pt well (8 pt corners, the card colour with a hairline) holding a 16 pt outline glyph in the secondary ink.
    /// Drawn when shown, so it follows the light or dark appearance.
    private func wellIcon(symbol: String) -> NSImage {
        let spec = OfficeKitPanelSpec.Picker.self
        return NSImage(size: NSSize(width: spec.well, height: spec.well), flipped: false) { rect in
            let dark = NSAppearance.currentDrawing().bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
            let well = NSBezierPath(roundedRect: rect.insetBy(dx: 0.5, dy: 0.5), xRadius: CGFloat(spec.wellRadius), yRadius: CGFloat(spec.wellRadius))
            (dark ? NSColor(srgbRed: 0x1C / 255, green: 0x1D / 255, blue: 0x20 / 255, alpha: 1) : NSColor.white).setFill()
            well.fill()
            OfficeKitGlassInk.hairline.setStroke()
            well.lineWidth = 0.5
            well.stroke()
            if let glyph = NSImage(systemSymbolName: symbol, accessibilityDescription: nil)?
                .withSymbolConfiguration(NSImage.SymbolConfiguration(pointSize: CGFloat(spec.wellGlyph) - 2, weight: .regular)) {
                let tinted = glyph.copy() as! NSImage
                tinted.lockFocus()
                OfficeKitGlassInk.secondary.set()
                NSRect(origin: .zero, size: tinted.size).fill(using: .sourceAtop)
                tinted.unlockFocus()
                tinted.draw(in: NSRect(x: (rect.width - tinted.size.width) / 2, y: (rect.height - tinted.size.height) / 2,
                                       width: tinted.size.width, height: tinted.size.height))
            }
            return true
        }
    }

    private func icon(for item: GlobalPickerItem) -> NSImage {
        if let path = globalPickerApplicationPath(fromIcon: item.icon) {
            if let cached = iconCache[path] { return cached }
            let image = NSWorkspace.shared.icon(forFile: path)
            image.size = NSSize(width: 30, height: 30)
            iconCache[path] = image
            return image
        }
        if item.kind == "tool" || item.kind == globalPickerUnavailableKind { return toolIcon(item.icon) }
        return glyphIcon(item.kind == "quick" || item.kind == "command" || item.kind == globalPickerFinderKind || item.icon == "snippet" ? item.icon : "tool")
    }

    private static let kindLabels = ["app": "Application", "command": "Command", "tool": "OfficeKit tool", "snippet": "Snippet", globalPickerFinderKind: "Finder selection"]

    /// Launcher row: icon, name over a small second line, kind label and the Command-number badge.
    private func launcherCell(for item: GlobalPickerItem, row: Int) -> NSView {
        let cell = NSView()
        let iconView = NSImageView()
        iconView.image = icon(for: item)
        iconView.imageScaling = .scaleProportionallyUpOrDown
        let name = NSTextField(labelWithString: item.title)
        name.font = .systemFont(ofSize: CGFloat(OfficeKitPanelSpec.Picker.titleFont), weight: .medium)
        name.lineBreakMode = .byTruncatingTail
        let detail = NSTextField(labelWithString: item.subtitle)
        detail.font = .systemFont(ofSize: CGFloat(OfficeKitPanelSpec.Picker.subtitleFont))
        detail.textColor = .secondaryLabelColor
        detail.lineBreakMode = .byTruncatingMiddle
        let texts = NSStackView(views: [name, detail])
        texts.orientation = .vertical
        texts.alignment = .leading
        texts.spacing = 1
        // A drop-list row shows its catalogue group (PDF, File utilities) where launcher rows show their kind.
        let kind = NSTextField(labelWithString: item.kind == "quick" || isDropList ? item.badge : (Self.kindLabels[item.kind] ?? ""))
        kind.font = .systemFont(ofSize: 12)
        kind.textColor = .secondaryLabelColor
        kind.alignment = .right
        let openable = globalPickerCanOpen(kind: item.kind)
        let badge = NSTextField(labelWithString: row < 9 && openable ? "⌘\(row + 1)" : "")
        if !openable {
            // Dimmed: this tool cannot take these files; the second line says why.
            cell.alphaValue = 0.45
            detail.font = NSFontManager.shared.convert(.systemFont(ofSize: CGFloat(OfficeKitPanelSpec.Picker.subtitleFont)), toHaveTrait: .italicFontMask)
        }
        badge.font = .monospacedSystemFont(ofSize: CGFloat(OfficeKitPanelSpec.Picker.shortcutFont), weight: .regular)
        badge.textColor = .secondaryLabelColor
        badge.alignment = .right
        for view in [iconView, texts, kind, badge] { view.translatesAutoresizingMaskIntoConstraints = false; cell.addSubview(view) }
        texts.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        kind.setContentCompressionResistancePriority(.required, for: .horizontal)
        NSLayoutConstraint.activate([
            iconView.leadingAnchor.constraint(equalTo: cell.leadingAnchor, constant: 8),
            iconView.centerYAnchor.constraint(equalTo: cell.centerYAnchor),
            iconView.widthAnchor.constraint(equalToConstant: 30),
            iconView.heightAnchor.constraint(equalToConstant: 30),
            texts.leadingAnchor.constraint(equalTo: iconView.trailingAnchor, constant: 12),
            texts.centerYAnchor.constraint(equalTo: cell.centerYAnchor),
            texts.trailingAnchor.constraint(lessThanOrEqualTo: kind.leadingAnchor, constant: -10),
            badge.trailingAnchor.constraint(equalTo: cell.trailingAnchor, constant: -8),
            badge.centerYAnchor.constraint(equalTo: cell.centerYAnchor),
            badge.widthAnchor.constraint(equalToConstant: 30),
            kind.trailingAnchor.constraint(equalTo: badge.leadingAnchor, constant: -10),
            kind.centerYAnchor.constraint(equalTo: cell.centerYAnchor),
        ])
        return cell
    }

    func tableView(_ tableView: NSTableView, viewFor tableColumn: NSTableColumn?, row: Int) -> NSView? {
        guard visible.indices.contains(row) else { return nil }
        let item = visible[row]
        if isLauncher { return launcherCell(for: item, row: row) }
        var parts = [item.title]
        // An image row names its pixel size once its PNG has loaded: "Image   1226 × 818   OfficeKit   now".
        if item.preview, let meta = imageMeta[item.id] { parts.append(globalPickerPixelLabel(width: meta.width, height: meta.height)) }
        if !item.subtitle.isEmpty { parts.append(item.subtitle) }
        if !item.badge.isEmpty { parts.append(item.badge) }
        // Prototype `.prow2 .tx`: the clip's text on the first line (14 pt), its size, app and age under it (12.5 pt).
        let title = NSTextField(labelWithString: parts[0])
        title.lineBreakMode = .byTruncatingTail
        title.font = .systemFont(ofSize: CGFloat(OfficeKitPanelSpec.Picker.titleFont))
        let meta = NSTextField(labelWithString: parts.dropFirst().joined(separator: " · "))
        meta.lineBreakMode = .byTruncatingTail
        meta.font = .systemFont(ofSize: CGFloat(OfficeKitPanelSpec.Picker.subtitleFont))
        meta.textColor = .secondaryLabelColor
        meta.isHidden = parts.count < 2
        title.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        meta.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        let label = NSStackView(views: [title, meta])
        label.orientation = .vertical
        label.alignment = .leading
        label.spacing = 1
        label.setAccessibilityElement(true)
        label.setAccessibilityRole(.staticText)
        label.setAccessibilityLabel(parts.joined(separator: ", "))
        let canPin = !readOnlySelected && globalPickerCanPin(kind: item.kind)
        let cell = NSView()
        var views: [NSView] = [label]
        var constraints: [NSLayoutConstraint] = [label.centerYAnchor.constraint(equalTo: cell.centerYAnchor)]
        // Pin toggle at the left edge of text and link rows: faint, bright on the selected row, amber and filled when pinned.
        if canPin {
            let pin = NSButton()
            pin.isBordered = false
            pin.bezelStyle = .regularSquare
            pin.imagePosition = .imageOnly
            pin.setButtonType(.momentaryChange)
            pin.image = NSImage(systemSymbolName: item.pinned ? "pin.fill" : "pin", accessibilityDescription: item.pinned ? "Unpin" : "Pin")
            pin.contentTintColor = item.pinned ? .systemOrange : .labelColor
            pin.alphaValue = item.pinned || row == table.selectedRow ? 1 : 0.35
            pin.toolTip = item.pinned ? "Unpin" : "Pin"
            pin.tag = row
            pin.target = self
            pin.action = #selector(pinRowClicked(_:))
            views.append(pin)
            constraints += [
                pin.leadingAnchor.constraint(equalTo: cell.leadingAnchor, constant: 8),
                pin.centerYAnchor.constraint(equalTo: cell.centerYAnchor),
                pin.widthAnchor.constraint(equalToConstant: 22),
                pin.heightAnchor.constraint(equalToConstant: 22),
                label.leadingAnchor.constraint(equalTo: pin.trailingAnchor, constant: 6),
            ]
        } else if item.preview {
            // Image rows lead with a 34 × 24 thumbnail; its PNG is asked for the first time the row is shown.
            let thumb = NSImageView()
            thumb.imageScaling = .scaleAxesIndependently
            thumb.image = thumbnails[item.id]
            thumb.wantsLayer = true
            thumb.layer?.cornerRadius = 5
            thumb.layer?.masksToBounds = true
            thumb.layer?.borderWidth = 1
            thumb.layer?.borderColor = NSColor.separatorColor.cgColor
            thumb.layer?.backgroundColor = NSColor.labelColor.withAlphaComponent(0.06).cgColor
            thumb.setAccessibilityLabel("Image thumbnail")
            views.append(thumb)
            constraints += [
                thumb.leadingAnchor.constraint(equalTo: cell.leadingAnchor, constant: 10),
                thumb.centerYAnchor.constraint(equalTo: cell.centerYAnchor),
                thumb.widthAnchor.constraint(equalToConstant: 46),
                thumb.heightAnchor.constraint(equalToConstant: 30),
                label.leadingAnchor.constraint(equalTo: thumb.trailingAnchor, constant: 8),
            ]
            if thumbnails[item.id] == nil { requestImage(item.id) }
        } else {
            constraints.append(label.leadingAnchor.constraint(equalTo: cell.leadingAnchor, constant: 14))
        }
        // The first nine rows paste with Command-1 to Command-9, shown at the right edge.
        if row < 9 {
            let badge = NSTextField(labelWithString: "⌘\(row + 1)")
            badge.font = .monospacedSystemFont(ofSize: CGFloat(OfficeKitPanelSpec.Picker.shortcutFont), weight: .regular)
            badge.textColor = .secondaryLabelColor
            badge.alignment = .right
            views.append(badge)
            constraints += [
                badge.trailingAnchor.constraint(equalTo: cell.trailingAnchor, constant: -12),
                badge.centerYAnchor.constraint(equalTo: cell.centerYAnchor),
                badge.widthAnchor.constraint(equalToConstant: 30),
                label.trailingAnchor.constraint(equalTo: badge.leadingAnchor, constant: -8),
            ]
        } else {
            constraints.append(label.trailingAnchor.constraint(equalTo: cell.trailingAnchor, constant: -12))
        }
        for view in views { view.translatesAutoresizingMaskIntoConstraints = false; cell.addSubview(view) }
        label.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        NSLayoutConstraint.activate(constraints)
        return cell
    }

    /// Keep the pin brightness in step with the selection: bright on the selected row, faint elsewhere unless pinned.
    func tableViewSelectionDidChange(_ notification: Notification) {
        for row in 0..<visible.count {
            guard let cell = table.view(atColumn: 0, row: row, makeIfNecessary: false),
                  let pin = cell.subviews.compactMap({ $0 as? NSButton }).first else { continue }
            pin.alphaValue = visible[row].pinned || row == table.selectedRow ? 1 : 0.35
        }
        // The preview pane comes and goes with an image row's selection, and the larger view follows the selection.
        if previewPane.isHidden == showsPreviewPane { layoutPanel() }
        if largeViewOpen, selectedItem?.preview != true { setLargeView(open: false) }
        updatePreview()
    }

    // MARK: Image rows: thumbnail, preview pane and larger view (approved mock 2026-12-09)

    /// Asks Rust for one image row's PNG, at most once at a time per id.
    private func requestImage(_ id: String) {
        guard !pendingImages.contains(id), !failedImages.contains(id), let callback else { return }
        pendingImages.insert(id)
        let identifier = Array(id.utf8)
        identifier.withUnsafeBufferPointer { buffer in
            callback(buffer.baseAddress, UInt64(buffer.count), globalPickerActionImage)
        }
    }

    /// Rust's answer to `requestImage`: an empty payload means the image could not be loaded.
    func receiveImage(id: String, png: Data) {
        pendingImages.remove(id)
        guard !png.isEmpty, let bitmap = NSBitmapImageRep(data: png), bitmap.pixelsWide > 0, bitmap.pixelsHigh > 0,
              let small = thumbnail(of: bitmap, width: bitmap.pixelsWide, height: bitmap.pixelsHigh) else {
            if failedImages.count >= globalPickerThumbnailCacheLimit { failedImages.removeAll() }
            failedImages.insert(id)
            if selectedItem?.id == id { previewCaption.stringValue = "This image could not be shown." }
            return
        }
        let width = bitmap.pixelsWide, height = bitmap.pixelsHigh
        imageMeta[id] = (width, height, png.count)
        thumbnails[id] = small
        for evicted in thumbnailOrder.touch(id) {
            thumbnails.removeValue(forKey: evicted)
            imageMeta.removeValue(forKey: evicted)
        }
        // The full image is kept only for the row on screen in the preview pane, plus a couple just before it.
        if selectedItem?.id == id {
            let image = NSImage(size: NSSize(width: width, height: height))
            image.addRepresentation(bitmap)
            fullImages[id] = image
            for evicted in fullImageOrder.touch(id) { fullImages.removeValue(forKey: evicted) }
        }
        if let row = visible.firstIndex(where: { $0.id == id }) {
            table.reloadData(forRowIndexes: IndexSet(integer: row), columnIndexes: IndexSet(integer: 0))
        }
        updatePreview()
    }

    /// A 68 × 48 pixel thumbnail (34 × 24 points at 2x), cropped to fill so every row lines up. It is drawn into
    /// its own small bitmap, so the full image is not kept alive by the thumbnail.
    private func thumbnail(of bitmap: NSBitmapImageRep, width: Int, height: Int) -> NSImage? {
        let pixels = (width: 68, height: 48)
        guard let small = NSBitmapImageRep(
            bitmapDataPlanes: nil, pixelsWide: pixels.width, pixelsHigh: pixels.height, bitsPerSample: 8,
            samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0),
              let context = NSGraphicsContext(bitmapImageRep: small) else { return nil }
        let scale = max(CGFloat(pixels.width) / CGFloat(width), CGFloat(pixels.height) / CGFloat(height))
        let drawn = NSSize(width: CGFloat(width) * scale, height: CGFloat(height) * scale)
        let target = NSRect(x: (CGFloat(pixels.width) - drawn.width) / 2, y: (CGFloat(pixels.height) - drawn.height) / 2, width: drawn.width, height: drawn.height)
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = context
        context.imageInterpolation = .high
        bitmap.draw(in: target, from: .zero, operation: .copy, fraction: 1, respectFlipped: true, hints: nil)
        context.flushGraphics()
        NSGraphicsContext.restoreGraphicsState()
        let image = NSImage(size: NSSize(width: 34, height: 24))
        image.addRepresentation(small)
        return image
    }

    /// Fills the preview pane (and the larger view, when open) for the selected image row.
    private func updatePreview() {
        guard let item = selectedItem, item.preview, !isLauncher else {
            previewImage.image = nil
            largeImage.image = nil
            return
        }
        let full = fullImages[item.id]
        if full == nil { requestImage(item.id) } else { _ = fullImageOrder.touch(item.id) }
        let shown = full ?? thumbnails[item.id]
        previewImage.image = shown
        largeImage.image = shown
        if let meta = imageMeta[item.id] {
            previewCaption.stringValue = globalPickerImageCaption(width: meta.width, height: meta.height, byteCount: meta.bytes, app: item.subtitle, age: item.badge)
        } else {
            previewCaption.stringValue = failedImages.contains(item.id) ? "This image could not be shown." : "Loading image…"
        }
    }

    private func setLargeView(open: Bool) {
        guard largeView.isHidden == open else { return }
        largeView.isHidden = !open
        if open { updatePreview() }
    }

    /// Space opens or closes the larger view of the selected image; otherwise it types a space.
    private func handleSpace() -> Bool {
        guard !isLauncher, panel?.isVisible == true else { return false }
        let toggles = globalPickerSpaceTogglesLargeView(isOpen: largeViewOpen, searchText: search.stringValue, selectedIsImage: selectedItem?.preview == true)
        if toggles { setLargeView(open: !largeViewOpen) }
        return toggles
    }

    /// Row pin button: select that row, then toggle its pin without closing the panel.
    @objc private func pinRowClicked(_ sender: NSButton) {
        guard visible.indices.contains(sender.tag), globalPickerCanPin(kind: visible[sender.tag].kind) else { return }
        table.selectRowIndexes(IndexSet(integer: sender.tag), byExtendingSelection: false)
        deliver(action: 2, hide: false)
    }

    func windowDidResignKey(_ notification: Notification) {
        hide()
    }
}

@_cdecl("officekit_global_panel_set_callback")
public func officekitGlobalPanelSetCallback(_ callback: @escaping @convention(c) (UnsafePointer<UInt8>?, UInt64, Int32) -> Void) {
    GlobalPickerController.shared.callback = callback
}

/// 1 when the launcher last opened over Finder (a Finder window or the Desktop), else 0. Only then is Finder
/// asked for its selection, so no Apple Event goes to Finder while another app is in front.
@_cdecl("officekit_global_panel_target_is_finder")
public func officekitGlobalPanelTargetIsFinder() -> Int32 {
    let pid = onMainSync { GlobalPickerController.shared.targetPID }
    return NSRunningApplication(processIdentifier: pid)?.bundleIdentifier == "com.apple.finder" ? 1 : 0
}

/// Shows the tools for the files selected in Finder. 0 shown (or nothing to show it on), 4 invalid content.
@_cdecl("officekit_global_panel_show_drop")
public func officekitGlobalPanelShowDrop(_ bytes: UnsafePointer<UInt8>?, _ length: UInt64) -> Int32 {
    guard let bytes, length > 0, length <= 4 * 1024 * 1024,
          let content = globalPickerContent(fromJSON: Data(bytes: bytes, count: Int(length))),
          content.drop != nil else { return 4 }
    DispatchQueue.main.async { GlobalPickerController.shared.showDrop(content) }
    return 0
}

/// Shows why a drop was refused (a folder, more than 30 files) above the launcher.
@_cdecl("officekit_global_panel_drop_notice")
public func officekitGlobalPanelDropNotice(_ bytes: UnsafePointer<UInt8>?, _ length: UInt64) {
    guard let bytes, length > 0, length <= 1024,
          let message = String(bytes: UnsafeBufferPointer(start: bytes, count: Int(length)), encoding: .utf8) else { return }
    DispatchQueue.main.async { GlobalPickerController.shared.showDropNotice(message) }
}

/// 0 shown, 4 invalid content.
@_cdecl("officekit_global_panel_show")
public func officekitGlobalPanelShow(_ bytes: UnsafePointer<UInt8>?, _ length: UInt64) -> Int32 {
    guard let bytes, length > 0, length <= 4 * 1024 * 1024,
          let content = globalPickerContent(fromJSON: Data(bytes: bytes, count: Int(length))) else { return 4 }
    onMainSync { GlobalPickerController.shared.show(content) }
    return 0
}

/// Refreshes the visible panel's rows without resetting the search or selection. 4 invalid content.
@_cdecl("officekit_global_panel_update")
public func officekitGlobalPanelUpdate(_ bytes: UnsafePointer<UInt8>?, _ length: UInt64) -> Int32 {
    guard let bytes, length > 0, length <= 4 * 1024 * 1024,
          let content = globalPickerContent(fromJSON: Data(bytes: bytes, count: Int(length))) else { return 4 }
    onMainSync { GlobalPickerController.shared.update(content) }
    return 0
}

@_cdecl("officekit_global_panel_hide")
public func officekitGlobalPanelHide() {
    onMainSync { GlobalPickerController.shared.hide() }
}

/// One image row's PNG from Rust for its thumbnail, preview pane and larger view. An empty payload means it could
/// not be loaded. The bytes are copied before returning; nothing about the image is logged.
@_cdecl("officekit_global_panel_image")
public func officekitGlobalPanelImage(_ id: UnsafePointer<UInt8>?, _ idLength: UInt64, _ bytes: UnsafePointer<UInt8>?, _ length: UInt64) {
    guard let id, idLength > 0, idLength <= 128,
          let identifier = String(bytes: UnsafeBufferPointer(start: id, count: Int(idLength)), encoding: .utf8) else { return }
    // An oversized payload is answered as "could not load", so the row is not left waiting.
    let png = length <= UInt64(globalPickerMaxImageBytes) ? (bytes.map { Data(bytes: $0, count: Int(length)) } ?? Data()) : Data()
    DispatchQueue.main.async { GlobalPickerController.shared.receiveImage(id: identifier, png: png) }
}

/// Process id of the app that was frontmost when the panel opened, or 0.
@_cdecl("officekit_global_panel_target_pid")
public func officekitGlobalPanelTargetPid() -> Int32 {
    onMainSync { Int32(GlobalPickerController.shared.targetPID) }
}
