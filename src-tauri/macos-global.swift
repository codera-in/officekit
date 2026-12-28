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
    private var change = GlobalPasteboardChange(seen: NSPasteboard.general.changeCount)
    private var ownChangeCount = -1
    private(set) var skipBundleIDs: Set<String> = []

    func start(skipBundleIDs: Set<String>) {
        self.skipBundleIDs = skipBundleIDs
        guard timer == nil else { return }
        change = GlobalPasteboardChange(seen: pasteboard.changeCount)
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
        guard change.isNew(count) else { return }
        guard count != ownChangeCount else {
            change.finishRead(count, foundContent: true)
            return
        }
        let types = pasteboard.types?.map(\.rawValue) ?? []
        let source = change.sourceApp(count) {
            let front = NSWorkspace.shared.frontmostApplication
            return (front?.bundleIdentifier, front?.localizedName)
        }
        guard globalPasteboardShouldCapture(types: types, frontmostBundleID: source.bundleID, skipBundleIDs: skipBundleIDs) else {
            change.finishRead(count, foundContent: true)
            return
        }
        let text = pasteboard.string(forType: .string) ?? ""
        // Announced text that is not there yet counts as empty too, unless an image is.
        let hasImage = pasteboard.availableType(from: [.png, .tiff]) != nil
        let textPending = text.isEmpty && !hasImage && pasteboard.availableType(from: [.string]) != nil
        change.finishRead(count, foundContent: !types.isEmpty && !textPending)
        guard !change.isNew(count) else { return }
        let payload = text.isEmpty ? pngData() : Data(text.utf8)
        // Another app may have written since the types were checked; the next poll reads that change.
        guard let payload, pasteboard.changeCount == count,
              payload.count <= (text.isEmpty ? globalMaxClipImageBytes : globalMaxClipTextBytes) else { return }
        deliver(kind: text.isEmpty ? 1 : 0, payload: payload, bundleID: source.bundleID, name: source.name)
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
    guard officekitMayControlFrontmostApp() else { return 1 }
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
    if enabled != 0 && !triggers.isEmpty && !officekitMayControl() { return 1 }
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
        guard officekitMayControlFrontmostApp() else { return Int32(1) }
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
private final class GlobalPickerPanel: NSPanel {
    var onCommandKey: ((String) -> Bool)?
    /// Called with the key code and the control/option/shift/command mask of every key press.
    var onChipKey: ((Int, Int) -> Bool)?
    /// A bare Space: true when it toggled the larger image view, false to let it type into the search field.
    var onSpace: (() -> Bool)?
    /// True while ⌘ alone is held: the launcher shows which number opens what.
    var onCommandHeld: ((Bool) -> Void)?

    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { false }

    override func sendEvent(_ event: NSEvent) {
        if event.type == .flagsChanged { onCommandHeld?(event.modifierFlags.intersection(.deviceIndependentFlagsMask) == .command) }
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
            if event.charactersIgnoringModifiers == ",", onCommandKey?("widgets") == true { return true }
            if let key = event.charactersIgnoringModifiers, onCommandKey?("quick:\(key)") == true { return true }
        }
        return super.performKeyEquivalent(with: event)
    }
}

final class GlobalPickerController: NSObject, NSTextFieldDelegate, NSWindowDelegate {
    static let shared = GlobalPickerController()

    /// Selected item id and action: 0 paste, 1 paste plain, 2 pin or unpin, 3 delete, 5 send this image row's PNG.
    var callback: (@convention(c) (UnsafePointer<UInt8>?, UInt64, Int32) -> Void)?
    private(set) var targetPID: pid_t = 0

    private var panel: GlobalPickerPanel?
    // The look of every panel (macos-launcher.swift).
    private let backdrop = LauncherBackdrop()
    private let field = NSTextField()
    private let listScroll = NSScrollView()
    let launcherList = LauncherList()
    private var tabs: [LauncherTab] = []
    /// Clipboard and Snippets have a row of tabs under the search field, as many as there are folders.
    private let tabScroll = NSScrollView()
    private var chosenTab = 0
    private var content = GlobalPickerContent(style: "", title: "", placeholder: "", chips: [], items: [])
    private var visible: [GlobalPickerItem] = []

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
    let previewPane = LauncherPreview()
    private let largeView = NSView()
    private let largeImage = NSImageView()
    private let largeHint = NSTextField(labelWithString: "space or esc closes   ↵ pastes")
    private var largeViewOpen: Bool { !largeView.isHidden }

    var selectedItem: GlobalPickerItem? {
        visible.indices.contains(launcherList.selection) ? visible[launcherList.selection] : nil
    }
    private func select(_ row: Int) {
        launcherList.selection = row
        launcherList.reveal()
    }

    // MARK: Tools for the files selected in Finder (approved mock 2026-12-07)

    /// The launcher as it was before the Finder selection row was chosen: Esc and Clear go back to it.
    private var launcherBeforeDrop: GlobalPickerContent?
    private let dropLine = LauncherStrip()
    private let dropNames = NSTextField(labelWithString: "")
    private let dropMeta = NSTextField(labelWithString: "")
    private let dropClear = NSButton(title: "Clear", target: nil, action: nil)
    /// The message for a selection it cannot take, over the normal launcher until the next key.
    private let dropNotice = NSTextField(labelWithString: "")

    private var isDropList: Bool { content.drop != nil }
    private var showsDropNotice: Bool { !dropNotice.isHidden }

    // MARK: Widgets (owner approval, 2026-12-23; macos-launcher-widgets.swift)

    private enum WidgetPage { case none, choosing, city }
    let widgetsView = LauncherWidgets()
    private var widgets: LauncherWidgetSet?
    /// Choosing the widgets, or typing the city for the weather; `none` is the launcher itself.
    private var widgetPage = WidgetPage.none
    private var cityReturn = WidgetPage.none
    /// The city lookup that is on its way. One typed after it, or the page being left, makes its answer unwanted.
    private var citySearch = LatestRequest()
    /// Asks macOS where a typed city is; the answer comes on the main thread.
    var cityLookup: (String, @escaping (Result<Data, LauncherCityError>) -> Void) -> Void = launcherFindCity
    private var widgetTimer: Timer?
    /// The two cards show on the opened launcher and go as soon as something is typed.
    private var showsCards: Bool {
        widgetPage == .none && isLauncher && !isDropList && selectedChip == "all" && field.stringValue.isEmpty && widgets?.shownCards.isEmpty == false
    }
    private var focusedCard: LauncherCard? { widgetsView.selection.flatMap { widgetsView.cards.indices.contains($0) ? widgetsView.cards[$0] : nil } }

    private var isLauncher: Bool { content.style == "launcher" }
    private var panelWidth: CGFloat {
        let width = CGFloat(isLauncher ? OfficeKitPanelSpec.Launcher.width : OfficeKitPanelSpec.Picker.width)
        return min(width, area?.width ?? width)
    }
    /// The visible part (no menu bar, no Dock) of the screen the pointer is on; the panel opens there.
    var screenArea: () -> CGRect? = {
        (NSScreen.screens.first(where: { NSMouseInRect(NSEvent.mouseLocation, $0.frame, false) }) ?? NSScreen.main)?.visibleFrame
    }
    /// The visible part of the screen this opening is on: the panel is sized and placed inside it.
    private var area: CGRect?

    private var isSnippets: Bool { content.style == "snippets" }
    private var selectedChip: String { content.chips.indices.contains(chosenTab) ? content.chips[chosenTab].id : "all" }
    /// The search hint follows the chosen tab: the Dictation tab says "Search dictation".
    private var searchHint: String { globalPickerPlaceholder(chip: selectedChip, placeholder: content.placeholder) }

    func show(_ newContent: GlobalPickerContent) {
        targetPID = NSWorkspace.shared.frontmostApplication?.processIdentifier ?? 0
        prepare(newContent)
        panel?.makeKeyAndOrderFront(nil)
        panel?.makeFirstResponder(field)
        guard isLauncher else { return }
        // Rust has just begun to read them; while the launcher stays open they are read again.
        widgetTimer = Timer.scheduledTimer(withTimeInterval: 5, repeats: true) { [weak self] _ in self?.readWidgets() }
    }

    /// Fills and places the panel without showing it.
    func prepare(_ newContent: GlobalPickerContent) {
        buildPanelIfNeeded()
        launcherBeforeDrop = nil
        dropNotice.isHidden = true
        // Each opening may retry images that failed or never answered last time; loaded thumbnails stay cached.
        pendingImages.removeAll()
        failedImages.removeAll()
        widgetTimer?.invalidate()
        citySearch.drop()
        (widgets, widgetPage) = (newContent.widgets, .none)
        if let set = newContent.widgets { launcherFahrenheit = set.fahrenheit }
        // Chosen before the rows are laid out: `layoutPanel` sizes and places the panel inside it.
        area = screenArea()
        apply(newContent, keepState: false)
    }

    /// Replaces the rows while keeping the search text, chip and selected position.
    func update(_ newContent: GlobalPickerContent) {
        // A drop list on screen is not replaced by a late launcher refresh (the Finder selection row).
        guard panel?.isVisible == true, launcherBeforeDrop == nil, widgetPage == .none else { return }
        apply(newContent, keepState: true)
    }

    func hide() {
        launcherList.showsKeys = false
        widgetTimer?.invalidate()
        // A city still being looked up is not saved once the launcher is closed.
        citySearch.drop()
        setLargeView(open: false)
        panel?.orderOut(nil)
    }

    /// Rust's answer to the Finder selection row: the tools for these files.
    func showDrop(_ newContent: GlobalPickerContent) {
        guard panel?.isVisible == true, launcherBeforeDrop != nil else { return }
        dropNotice.isHidden = true
        apply(newContent, keepState: false)
        panel?.makeFirstResponder(field)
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
        panel?.makeFirstResponder(field)
    }

    private func apply(_ newContent: GlobalPickerContent, keepState: Bool) {
        let previousRow = launcherList.selection, previousItem = selectedItem, previousTab = chosenTab
        content = newContent
        if !keepState { field.stringValue = "" }
        widgetsView.message = nil
        tabs.forEach { $0.removeFromSuperview() }
        tabs = newContent.chips.enumerated().map { index, chip in
            let key = chip.keyCode.flatMap { code in chip.modifierMask.map { globalShortcutLabel(keyCode: code, modifierMask: $0) } }
            return LauncherTab.make(chip.label, tip: key ?? "", tag: index, target: self, action: #selector(tabPressed(_:)))
        }
        tabs.forEach { (isLauncher ? panel?.contentView : tabScroll.documentView)?.addSubview($0) }
        tabScroll.isHidden = isLauncher
        launcherList.style = isLauncher ? "launcher" : isSnippets ? "snippets" : "clipboard"
        dropLine.isHidden = newContent.drop == nil
        dropNames.stringValue = newContent.drop?.names ?? ""
        dropMeta.stringValue = newContent.drop?.meta ?? ""
        // A fresh panel opens on the chip the user chose in Settings ("Panel opens on"), when it has one.
        let startTab = newContent.chips.firstIndex { $0.id == newContent.initialChip } ?? 0
        chosenTab = keepState && newContent.chips.indices.contains(previousTab) ? previousTab : startTab
        // After the tab is known: the hint follows it.
        setPlaceholder(searchHint)
        applyFilter()
        if keepState, !visible.isEmpty {
            // A row that arrives late (the Finder selection) goes first; past the first row, the choice stays on its item.
            let same = !isLauncher || previousRow > 0 ? visible.firstIndex { $0.id == previousItem?.id } : nil
            select(same ?? min(max(previousRow, 0), visible.count - 1))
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
        panel.onCommandHeld = { [weak self] held in self?.launcherList.showsKeys = held }
        panel.acceptsMouseMovedEvents = true

        let effect = NSVisualEffectView(frame: NSRect(origin: .zero, size: size))
        effect.material = .hudWindow
        effect.blendingMode = .behindWindow
        effect.state = .active
        effect.wantsLayer = true
        let radius = CGFloat(OfficeKitPanelSpec.Launcher.radius)
        effect.layer?.cornerRadius = radius
        effect.layer?.masksToBounds = true
        // The window's shadow follows this mask; from the layer's corners alone it is cut out as a square.
        effect.maskImage = OfficeKitGlassBackground.roundedMask(radius: radius)

        effect.addSubview(backdrop)
        field.delegate = self
        field.isBordered = false
        field.drawsBackground = false
        field.focusRingType = .none
        field.font = .systemFont(ofSize: CGFloat(OfficeKitPanelSpec.Launcher.searchFont), weight: .medium)
        field.textColor = LauncherInk.text
        field.cell?.isScrollable = true
        field.cell?.wraps = false
        field.setAccessibilityLabel("Search")
        effect.addSubview(field)
        listScroll.documentView = launcherList
        listScroll.drawsBackground = false
        listScroll.hasVerticalScroller = true
        listScroll.scrollerStyle = .overlay
        listScroll.automaticallyAdjustsContentInsets = false
        launcherList.onSelect = { [weak self] in self?.selectionChanged() }
        launcherList.onOpen = { [weak self] in self?.activateSelection() }
        launcherList.onChip = { [weak self] chip in self?.selectChip(chip) }
        launcherList.thumbnail = { [weak self] item in self?.rowThumbnail(item) }
        launcherList.pixels = { [weak self] item in self?.imageMeta[item.id].map { globalPickerPixelLabel(width: $0.width, height: $0.height) } ?? "" }
        launcherList.canPin = { [weak self] item in self?.canPin(item) ?? false }
        launcherList.onPin = { [weak self] in self?.deliver(action: 2, hide: false) }
        effect.addSubview(listScroll)
        widgetsView.onSelect = { [weak self] index in self?.focusCard(index) }
        widgetsView.onPress = { [weak self] index in self?.pressCard(index) }
        effect.addSubview(widgetsView)
        backdrop.links = ["⌘,": { [weak self] in self?.showWidgetPage(.choosing) }, "⌘, ": { [weak self] in self?.showWidgetPage(.none) }]
        tabScroll.documentView = NSView()
        tabScroll.drawsBackground = false
        tabScroll.horizontalScrollElasticity = .none
        effect.addSubview(tabScroll)
        effect.addSubview(previewPane)

        // The drop line: names on the left, type · count · size and a Clear text link on the right.
        dropNames.font = .systemFont(ofSize: 13)
        dropNames.textColor = LauncherInk.text
        dropNames.lineBreakMode = .byTruncatingTail
        dropMeta.font = .systemFont(ofSize: 12)
        dropMeta.textColor = LauncherInk.second
        dropMeta.alignment = .right
        dropClear.isBordered = false
        dropClear.attributedTitle = NSAttributedString(string: "Clear", attributes: [
            .foregroundColor: LauncherInk.accent, .font: NSFont.systemFont(ofSize: 12.5, weight: .semibold),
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

        // The larger view: Space shows the selected image over the panel; Space or Esc closes it.
        largeView.wantsLayer = true
        largeView.layer?.backgroundColor = NSColor.windowBackgroundColor.withAlphaComponent(0.96).cgColor
        largeView.layer?.cornerRadius = 14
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
        let cards = showsCards ? launcherCardsHeight(count: widgetsView.cards.count, picking: false) : 0
        let height = widgetPage == .choosing
            ? CGFloat(launcherSearchHeight + launcherCardsHeight(count: widgetsView.cards.count, picking: true) + launcherFooterHeight)
            : widgetPage == .city ? CGFloat(launcherSearchHeight + 140 + launcherFooterHeight)
            : isLauncher
            ? CGFloat(launcherPanelHeight(bodyHeight: launcherList.places.height, extra: Double(extra) + (extra > 0 ? launcherBodyPadding : 0) + cards))
            : CGFloat(OfficeKitPanelSpec.Picker.height)
        let wanted = NSSize(width: panelWidth, height: height)
        // Every panel (launcher, clipboard, snippets) hangs from 70% of the screen height and stays inside the screen;
        // before the first opening there is no screen yet and it only keeps its top edge.
        var frame = panel.frame
        frame.origin.y = frame.maxY - wanted.height
        frame.size = wanted
        if let area { frame = globalPanelFrame(size: wanted, visible: area) }
        let size = frame.size
        if panel.frame != frame { panel.setFrame(frame, display: true) }
        panel.contentView?.frame = NSRect(origin: .zero, size: size)
        backdrop.frame = NSRect(origin: .zero, size: size)
        if isLauncher { layoutLauncher(size) } else { layoutPicker(size) }
        panel.invalidateShadow()
    }

    /// Clipboard and Snippets: search, tabs, then the list with the chosen item shown whole beside it.
    private func layoutPicker(_ size: NSSize) {
        let rowTop = size.height - CGFloat(launcherSearchHeight), bottom = CGFloat(launcherFooterHeight)
        field.frame = NSRect(x: 54, y: rowTop + CGFloat(launcherSearchHeight) / 2 - 17, width: size.width - 74, height: 30)
        tabScroll.frame = NSRect(x: 12, y: rowTop - 10 - 28, width: size.width - 24, height: 28)
        var x: CGFloat = 0
        for tab in tabs { tab.setFrameOrigin(NSPoint(x: x, y: 0)); x = tab.frame.maxX + 2 }
        tabScroll.documentView?.setFrameSize(NSSize(width: max(x, tabScroll.frame.width), height: 28))
        if tabs.indices.contains(chosenTab) { tabs[chosenTab].scrollToVisible(tabs[chosenTab].bounds) }
        let height = tabScroll.frame.minY - 2 - bottom, hasRows = !visible.isEmpty
        let list = hasRows ? CGFloat(OfficeKitPanelSpec.Picker.list) : size.width
        listScroll.frame = NSRect(x: 0, y: bottom, width: list, height: height)
        previewPane.isHidden = !hasRows
        widgetsView.isHidden = true
        listScroll.isHidden = false
        previewPane.frame = NSRect(x: list, y: bottom + 12, width: size.width - list - 14, height: height - 18)
        largeView.frame = NSRect(x: 12, y: bottom + 10, width: size.width - 24, height: height - 14)
        largeHint.frame = NSRect(x: 8, y: 8, width: largeView.frame.width - 16, height: 16)
        largeImage.frame = NSRect(x: 12, y: 32, width: largeView.frame.width - 24, height: max(0, largeView.frame.height - 44))
    }

    private func layoutLauncher(_ size: NSSize) {
        previewPane.isHidden = true
        let rowTop = size.height - CGFloat(launcherSearchHeight), rowMid = rowTop + CGFloat(launcherSearchHeight) / 2
        var right = size.width - 20
        for tab in tabs { tab.isHidden = widgetPage != .none }
        for tab in (widgetPage == .none ? tabs : []).reversed() {
            tab.setFrameOrigin(NSPoint(x: right - tab.frame.width, y: rowMid - tab.frame.height / 2))
            right = tab.frame.minX - 2
        }
        field.frame = NSRect(x: 54, y: rowMid - 17, width: right - 54 - 12, height: 30)
        var listTop = rowTop
        if isDropList || showsDropNotice {
            let line = NSRect(x: 10, y: rowTop - 10 - CGFloat(globalPickerDropLineHeight), width: size.width - 20, height: CGFloat(globalPickerDropLineHeight))
            listTop = line.minY
            if isDropList {
                dropLine.frame = line
                dropClear.sizeToFit()
                dropClear.frame.origin = NSPoint(x: line.width - dropClear.frame.width - 8, y: (line.height - dropClear.frame.height) / 2)
                dropMeta.sizeToFit()
                dropMeta.frame = NSRect(x: dropClear.frame.minX - dropMeta.frame.width - 10, y: (line.height - 16) / 2, width: dropMeta.frame.width, height: 16)
                dropNames.frame = NSRect(x: 10, y: (line.height - 17) / 2, width: max(0, dropMeta.frame.minX - 20), height: 17)
            } else {
                dropNotice.frame = NSRect(x: 20, y: line.midY - 9, width: size.width - 40, height: 18)
            }
        }
        widgetsView.isHidden = widgetPage == .none && !showsCards
        listScroll.isHidden = widgetPage != .none
        if widgetPage != .none {
            widgetsView.frame = NSRect(x: 0, y: CGFloat(launcherFooterHeight), width: size.width, height: rowTop - CGFloat(launcherFooterHeight))
        } else if showsCards {
            let height = CGFloat(launcherCardsHeight(count: widgetsView.cards.count, picking: false))
            widgetsView.frame = NSRect(x: 0, y: listTop - height, width: size.width, height: height)
            listTop -= height
        }
        listScroll.frame = NSRect(x: 0, y: CGFloat(launcherFooterHeight), width: size.width, height: listTop - CGFloat(launcherFooterHeight))
    }

    private func applyFilter() {
        var first = 0, width = Double(OfficeKitPanelSpec.Picker.list)
        let sections: [LauncherSection]
        if isLauncher {
            width = Double(panelWidth)
            let quick = isDropList || selectedChip != "all" ? [] : globalQuickResults(query: field.stringValue, random: secureRandomBytes, switches: content.quickResults)
            sections = launcherSections(items: content.items, query: field.stringValue, chip: selectedChip, start: content.start, quick: quick, drop: isDropList)
        } else {
            sections = pickerSections(items: content.items, query: field.stringValue, chip: selectedChip, snippets: isSnippets)
            first = pickerFirst(sections)
            if sections.isEmpty { width = Double(panelWidth) }
        }
        let layout = launcherLayout(sections, width: width - launcherBodyPadding * 2)
        visible = layout.items
        for tab in tabs { tab.chosen = tab.tag == chosenTab }
        widgetsView.selection = nil
        if isLauncher { showCards() }
        launcherList.show(layout, query: field.stringValue, chip: selectedChip, drop: isDropList, width: width, first: first)
        layoutPanel()
        launcherList.reveal()
        selectionChanged()
    }

    private func showCards() {
        let choosing = widgetPage == .choosing
        widgetsView.show((choosing ? widgets?.cards : widgets?.shownCards) ?? [], shown: widgets?.shown ?? [], picking: choosing)
    }

    /// A card was read: it is drawn where it stands, whatever is on screen.
    func receiveWidget(_ card: LauncherCard) {
        widgets?.take(card)
        guard isLauncher, !isDropList else { return }
        showCards()
        if widgetsView.selection != nil { updateFooter() }
    }

    private func sendWidget(_ id: String, _ action: Int32) {
        let identifier = Array(id.utf8)
        identifier.withUnsafeBufferPointer { buffer in callback?(buffer.baseAddress, UInt64(buffer.count), action) }
    }

    private func readWidgets() {
        guard isLauncher, panel?.isVisible == true, widgetPage == .choosing || showsCards else { return }
        sendWidget(widgetPage == .choosing ? "all" : "shown", globalPickerActionWidgetsRead)
    }

    /// Moves the choice to a card; the list keeps its place for the way back.
    private func focusCard(_ index: Int) {
        widgetsView.selection = index
        if widgetPage == .none { launcherList.selection = -1 }
        updateFooter()
        if NSWorkspace.shared.isVoiceOverEnabled, let card = focusedCard { announce(widgetsView.spoken(card)) }
    }

    private func showWidgetPage(_ page: WidgetPage) {
        guard isLauncher, !isDropList, widgets != nil else { return }
        dropNotice.isHidden = true
        let cameFrom = widgetPage
        widgetPage = page
        citySearch.drop()
        field.stringValue = ""
        let hint = page == .choosing ? "Choose two widgets" : page == .city ? "Type your city" : searchHint
        setPlaceholder(hint)
        widgetsView.message = page == .city ? ("Weather for which city?", "macOS looks it up, and MET Norway gets its rough position for the forecast.") : nil
        if page == .none { applyFilter() } else {
            launcherList.selection = -1
            showCards()
            // Back from the city question, the choice is still on Weather.
            widgetsView.selection = page == .choosing ? (cameFrom == .city ? widgetsView.cards.firstIndex { $0.asksCity } : nil) ?? 0 : nil
            layoutPanel()
            updateFooter()
        }
        if page == .choosing { readWidgets() }
        panel?.makeFirstResponder(field)
    }

    /// A press on a link in the footer.
    func backdropLink(_ key: String) { backdrop.links[key]?() }

    private func pressCard(_ index: Int) {
        guard widgetsView.cards.indices.contains(index) else { return }
        let card = widgetsView.cards[index]
        if widgetPage == .choosing {
            widgets?.toggle(card.id)
            showCards()
            updateFooter()
            sendWidget(card.id, globalPickerActionWidgetToggle)
            // Weather needs its city before it can show anything.
            if card.asksCity, card.celsius == nil, widgets?.shown.contains(card.id) == true { askCity() }
        } else if card.asksCity {
            askCity()
        } else {
            if !card.stay { hide() }
            sendWidget(card.id, globalPickerActionWidget)
        }
    }

    private func askCity() {
        cityReturn = widgetPage
        showWidgetPage(.city)
    }

    private func findCity() {
        let typed = field.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !typed.isEmpty, typed.count <= 80, !citySearch.waiting else { return }
        let asked = citySearch.ask()
        widgetsView.message = ("Looking for “\(typed)”…", "")
        cityLookup(typed) { [weak self] answer in
            // Closed, gone back or typed on in the meantime: the late answer is dropped, also when a newer lookup is
            // on its way by then (its number is not this one's).
            guard let self, self.widgetPage == .city, self.citySearch.take(asked) else { return }
            switch answer {
            case .success(let city):
                city.withUnsafeBytes { bytes in
                    self.callback?(bytes.bindMemory(to: UInt8.self).baseAddress, UInt64(bytes.count), globalPickerActionCity)
                }
                if self.widgets?.shown.contains("weather") == false { self.widgets?.toggle("weather") }
                self.widgets?.take(LauncherCard(id: "weather", name: "Weather", asksCity: true))
                self.showWidgetPage(self.cityReturn)
            case .failure(let reason):
                self.widgetsView.message = reason == .offline ? ("No internet connection", "Weather needs one. Try again once this Mac is online.") : ("No city called “\(typed)”", "Check the spelling, or add the country.")
            }
        }
    }

    /// The keys while the widgets are chosen, a city is typed or a card has the choice; nil passes the key on.
    private func widgetKey(_ selector: Selector) -> Bool? {
        let step: (Int, Int)
        switch selector {
        case #selector(NSResponder.moveUp(_:)): step = (0, -1)
        case #selector(NSResponder.moveDown(_:)): step = (0, 1)
        case #selector(NSResponder.moveLeft(_:)): step = (-1, 0)
        case #selector(NSResponder.moveRight(_:)): step = (1, 0)
        default: step = (0, 0)
        }
        let enter = selector == #selector(NSResponder.insertNewline(_:)), leave = selector == #selector(NSResponder.cancelOperation(_:))
        let tab = selector == #selector(NSResponder.insertTab(_:)) || selector == #selector(NSResponder.insertBacktab(_:))
        switch widgetPage {
        case .city:
            if enter { findCity() } else if leave { showWidgetPage(cityReturn) } else { return tab || step.1 != 0 ? true : false }
            return true
        case .choosing:
            if leave { showWidgetPage(.none) } else if enter { pressCard(widgetsView.selection ?? 0) } else if step != (0, 0) {
                focusCard(launcherCardMove(from: widgetsView.selection ?? 0, dx: step.0, dy: step.1, count: widgetsView.cards.count))
            } else { return tab ? true : nil }
            return true
        case .none:
            guard let index = widgetsView.selection else { return nil }
            if enter { pressCard(index) } else if step.1 > 0 { widgetsView.selection = nil; select(0) } else if step.0 != 0 {
                focusCard(min(widgetsView.cards.count - 1, max(0, index + step.0)))
            } else if step.1 == 0 { return nil }
            return true
        }
    }

    private func announce(_ text: String) {
        guard let panel else { return }
        NSAccessibility.post(element: panel, notification: .announcementRequested, userInfo: [.announcement: text, .priority: NSAccessibilityPriorityLevel.high.rawValue])
    }

    private func setPlaceholder(_ text: String) {
        field.placeholderAttributedString = NSAttributedString(string: text, attributes: [
            .font: NSFont.systemFont(ofSize: CGFloat(OfficeKitPanelSpec.Launcher.searchFont)), .foregroundColor: LauncherInk.faint,
        ])
        refreshHint()
    }

    /// An open field keeps drawing the hint it was opened with. Only while it is empty, so no letter being composed is lost.
    private func refreshHint() {
        if field.stringValue.isEmpty, field.currentEditor() != nil { panel?.makeFirstResponder(field) }
    }

    private func selectionChanged() {
        if selectedItem != nil { widgetsView.selection = nil }
        if largeViewOpen, selectedItem?.preview != true { setLargeView(open: false) }
        updatePreview()
        updateFooter()
    }

    /// The footer says what Return does to the chosen item, in words.
    private func updateFooter() {
        if widgetPage == .city {
            backdrop.verb = "Find the city"
            backdrop.hints = [("esc", "Back")]
        } else if widgetPage == .choosing {
            let on = focusedCard.map { widgets?.shown.contains($0.id) == true } ?? false
            backdrop.verb = on ? "Take out" : "Show"
            backdrop.hints = [("", "Two show at a time"), ("⌘, ", "Done")]
        } else if isLauncher {
            backdrop.verb = focusedCard.map(launcherCardVerb) ?? selectedItem.map(launcherVerb) ?? ""
            backdrop.hints = (selectedItem?.kind == "quick" ? [("⇧↵", "Copy")] : [])
                + (content.chips.count > 1 ? [("⇥", "Next tab")] : [])
                + (visible.count > 1 ? [("⌘1–9", "Open")] : [])
                + (widgets != nil && !isDropList && field.stringValue.isEmpty ? [("⌘,", "Change widgets")] : [])
                + [("esc", isDropList ? "Clear files" : "Close")]
        } else {
            let app = NSRunningApplication(processIdentifier: targetPID)?.localizedName ?? ""
            backdrop.verb = selectedItem == nil ? "" : app.isEmpty ? "Paste" : "Paste into \(app)"
            backdrop.hints = (selectedItem.map { item in
                (item.preview ? [("space", "Larger")] : isSnippets ? [] : [("⇧↵", "Plain text")])
                    + (canPin(item) ? [("⌘P", item.pinned ? "Unpin" : "Pin")] : [])
                    + (readOnlySelected ? [] : [("⌘⌫", "Delete")])
            } ?? []) + (content.chips.count > 1 ? [("⇥", "Next tab")] : []) + [("esc", "Close")]
        }
        if widgetPage == .none, NSWorkspace.shared.isVoiceOverEnabled, let item = selectedItem { announce(launcherList.spoken(item)) }
    }

    private func chooseTab(_ index: Int) {
        chosenTab = index
        if field.placeholderAttributedString?.string != searchHint { setPlaceholder(searchHint) }
        applyFilter()
    }

    @objc private func tabPressed(_ sender: LauncherTab) { chooseTab(sender.tag) }

    private func selectChip(_ id: String) {
        if let index = content.chips.firstIndex(where: { $0.id == id }) { chooseTab(index) }
    }

    /// Rows of a read-only tab (Dictation) can only be pasted.
    private var readOnlySelected: Bool { content.readOnlyChips.contains(selectedChip) }
    /// Copied text and links can be pinned; images, snippets, launcher rows and transcripts cannot.
    private func canPin(_ item: GlobalPickerItem) -> Bool { !isLauncher && !isSnippets && !readOnlySelected && globalPickerCanPin(kind: item.kind) }

    /// Chip bound to this key press: switch the filter and report it handled.
    private func handleChipKey(keyCode: Int, modifierMask: Int) -> Bool {
        guard widgetPage == .none, let index = globalPickerChipIndex(forKeyCode: keyCode, modifierMask: modifierMask, chips: content.chips) else { return false }
        chooseTab(index)
        return true
    }

    @objc private func activateSelection() {
        deliver(action: 0, hide: true)
    }

    private func handleCommandKey(_ key: String) -> Bool {
        switch key {
        case "widgets":
            guard isLauncher, !isDropList, widgets != nil else { return false }
            showWidgetPage(widgetPage == .none ? .choosing : .none)
        case "pin": if let item = selectedItem, canPin(item) { deliver(action: 2, hide: false) }
        case "delete": if !readOnlySelected { deliver(action: 3, hide: false) }
        default:
            guard key.hasPrefix("quick:"), widgetPage == .none,
                  let row = globalPickerQuickRow(forKey: String(key.dropFirst("quick:".count)), count: visible.count) else { return false }
            select(row)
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
        let row = launcherList.selection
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
        if widgetPage == .city {
            // Typing on after a miss brings the question back.
            citySearch.drop()
            widgetsView.message = ("Weather for which city?", "macOS looks it up, and MET Norway gets its rough position for the forecast.")
            return
        }
        // Typing while choosing widgets is a search.
        if widgetPage == .choosing { widgetPage = .none; setPlaceholder(searchHint) }
        refreshHint()
        applyFilter()
    }

    func control(_ control: NSControl, textView: NSTextView, doCommandBy selector: Selector) -> Bool {
        if let handled = widgetKey(selector) { return handled }
        switch selector {
        case #selector(NSResponder.moveUp(_:)), #selector(NSResponder.moveDown(_:)):
            let delta = selector == #selector(NSResponder.moveUp(_:)) ? -1 : 1
            if let next = launcherMove(launcherList.places, from: launcherList.selection, dx: 0, dy: delta) {
                // Up from the first row goes to the card above it.
                if delta < 0, next == launcherList.selection, showsCards {
                    let middle = launcherList.places.cell(forItem: next)?.frame.midX ?? 0
                    focusCard(min(widgetsView.cards.count - 1, Int(middle / max(1, Double(panelWidth)) * Double(widgetsView.cards.count))))
                } else { select(next) }
            }
            return true
        case #selector(NSResponder.insertNewline(_:)):
            let plain = NSApp.currentEvent?.modifierFlags.contains(.shift) == true
            deliver(action: plain ? 1 : 0, hide: true)
            return true
        case #selector(NSResponder.insertTab(_:)), #selector(NSResponder.insertBacktab(_:)):
            guard !content.chips.isEmpty else { return true }
            let backwards = selector == #selector(NSResponder.insertBacktab(_:))
            chooseTab(globalPickerNextChip(current: chosenTab, count: content.chips.count, backwards: backwards))
            return true
        case #selector(NSResponder.moveLeft(_:)), #selector(NSResponder.moveRight(_:)):
            if isLauncher {
                let dx = selector == #selector(NSResponder.moveLeft(_:)) ? -1 : 1
                guard field.stringValue.isEmpty, let next = launcherMove(launcherList.places, from: launcherList.selection, dx: dx, dy: 0) else { return false }
                select(next)
                return true
            }
            // With nothing typed there is no caret to move, so the arrows step through the filter chips.
            guard field.stringValue.isEmpty, !content.chips.isEmpty else { return false }
            let backwards = selector == #selector(NSResponder.moveLeft(_:))
            chooseTab(globalPickerNextChip(current: chosenTab, count: content.chips.count, backwards: backwards))
            return true
        case #selector(NSResponder.cancelOperation(_:)):
            // Esc closes the larger image view first. In a drop list Esc goes back to the launcher first; the next Esc closes it.
            if largeViewOpen { setLargeView(open: false) } else if launcherBeforeDrop != nil { clearDrop() } else { hide() }
            return true
        default:
            return false
        }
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
            updatePreview()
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
        launcherList.needsDisplay = true
        updatePreview()
    }

    /// An 80 × 60 pixel thumbnail (40 × 30 points at 2x), cropped to fill so every row lines up. It is drawn into
    /// its own small bitmap, so the full image is not kept alive by the thumbnail.
    private func thumbnail(of bitmap: NSBitmapImageRep, width: Int, height: Int) -> NSImage? {
        let pixels = (width: 80, height: 60)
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
        let image = NSImage(size: NSSize(width: 40, height: 30))
        image.addRepresentation(small)
        return image
    }

    /// A row's small picture; its PNG is asked for the first time the row is drawn.
    private func rowThumbnail(_ item: GlobalPickerItem) -> NSImage? {
        guard item.preview, !isLauncher else { return nil }
        if thumbnails[item.id] == nil { requestImage(item.id) }
        return thumbnails[item.id]
    }

    /// Fills the preview pane (and the larger view, when open) for the selected row.
    private func updatePreview() {
        guard !isLauncher, let item = selectedItem else { largeImage.image = nil; return }
        guard item.preview else {
            previewPane.show(text: item.full.isEmpty ? item.title : item.full, link: item.kind == "link", query: field.stringValue, note: pickerCaption(item, snippets: isSnippets))
            return
        }
        let full = fullImages[item.id]
        if full == nil { requestImage(item.id) } else { _ = fullImageOrder.touch(item.id) }
        let shown = full ?? thumbnails[item.id]
        largeImage.image = shown
        previewPane.show(image: shown, note: imageMeta[item.id].map {
            globalPickerImageCaption(width: $0.width, height: $0.height, byteCount: $0.bytes, app: item.subtitle, age: item.badge)
        } ?? (failedImages.contains(item.id) ? "This image could not be shown." : "Loading image…"))
    }

    private func setLargeView(open: Bool) {
        guard largeView.isHidden == open else { return }
        largeView.isHidden = !open
        if open { updatePreview() }
    }

    /// Space opens or closes the larger view of the selected image; otherwise it types a space.
    private func handleSpace() -> Bool {
        guard !isLauncher, panel?.isVisible == true else { return false }
        let toggles = globalPickerSpaceTogglesLargeView(isOpen: largeViewOpen, searchText: field.stringValue, selectedIsImage: selectedItem?.preview == true)
        if toggles { setLargeView(open: !largeViewOpen) }
        return toggles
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
