import AVFAudio
import AVFoundation
import AppKit
import ApplicationServices
import CoreGraphics
import CoreMedia
import CoreAudio
import Foundation
import OSLog
import ScreenCaptureKit

final class DictationCaptureLifecycleLock {
    private let lock = NSRecursiveLock()

    func withLock<T>(_ operation: () throws -> T) rethrows -> T {
        lock.lock()
        defer { lock.unlock() }
        return try operation()
    }
}

struct DictationCaptureStartGate {
    private(set) var isStarting = false

    mutating func begin() -> Bool {
        guard !isStarting else { return false }
        isStarting = true
        return true
    }

    mutating func finish() {
        isStarting = false
    }
}

func dictationCaptureHasActiveOwner(coachActive: Bool, dictationActive: Bool) -> Bool {
    coachActive || dictationActive
}

/// How long the microphone stays open, idle and unread, after a dictation, so the next key press
/// starts at once and catches the first words. Settings › Dictation › Keep mic ready chooses one of
/// these; 0 is "Close at once" (owner decision 2026-12-10: "keep it configurable. 2 seconds by default").
let dictationWarmMicrophoneChoices: [Int32] = [0, 1, 2, 5, 30]
let dictationDefaultWarmMicrophoneSeconds: Int32 = 2

func dictationWarmMicrophoneSecondsIsValid(_ seconds: Int32) -> Bool {
    dictationWarmMicrophoneChoices.contains(seconds)
}

/// Only an ordinary dictation that heard real sound keeps the microphone warm, and only when a hold is
/// chosen. A meeting, a silent or dead input, and a failed capture release it at once.
func dictationKeepsMicrophoneWarm(holdSeconds: Int32, meetingMode: Bool, heardSignal: Bool, discardingSilentCapture: Bool, failed: Bool) -> Bool {
    holdSeconds > 0 && !meetingMode && heardSignal && !discardingSilentCapture && !failed
}

enum DictationWarmHoldChange: Equatable {
    case nothing
    case releaseNow
    case rearm(seconds: Int32)
}

/// Changing Keep mic ready while the microphone is warm: Close at once releases it now; another
/// hold restarts the warm period from now with the new length.
func dictationWarmHoldChangeAction(warmIdle: Bool, newSeconds: Int32) -> DictationWarmHoldChange {
    guard warmIdle else { return .nothing }
    return newSeconds == 0 ? .releaseNow : .rearm(seconds: newSeconds)
}

/// The optional ready sound: a built-in, short system sound played quietly.
let dictationReadyTickSoundName = "Tink"
let dictationReadyTickVolume: Float = 0.3
/// Audio within this long after the ready tick is ignored for "heard sound" and silence decisions,
/// so the tick picked up by the microphone never counts as the person speaking.
let dictationReadyTickGuardSeconds: Double = 0.12

func dictationReadyTickGuardActive(now: Double, tickPlayedAt: Double?) -> Bool {
    guard let tickPlayedAt, now.isFinite, tickPlayedAt.isFinite else { return false }
    return now >= tickPlayedAt && now - tickPlayedAt < dictationReadyTickGuardSeconds - 1e-9
}

/// Ready sound and Keep mic ready, as last set from Settings (defaults: off, 2 s).
final class DictationMicReadySettings {
    static let shared = DictationMicReadySettings()
    private let lock = NSLock()
    private var readySound = false
    private var holdSeconds = dictationDefaultWarmMicrophoneSeconds

    /// False (and nothing changes) for a hold that is not one of the listed choices.
    func apply(readySound: Bool, holdSeconds: Int32) -> Bool {
        guard dictationWarmMicrophoneSecondsIsValid(holdSeconds) else { return false }
        lock.lock()
        self.readySound = readySound
        self.holdSeconds = holdSeconds
        lock.unlock()
        return true
    }

    var current: (readySound: Bool, holdSeconds: Int32) {
        lock.lock(); defer { lock.unlock() }
        return (readySound, holdSeconds)
    }
}

/// A dictation key press reuses a running engine (Listen In's, or a warm one) instead of starting
/// a new one. A meeting always gets its own engine; a second dictation is "busy".
func dictationCanReuseEngine(engineRunning: Bool, meetingMode: Bool, coachActive: Bool, warmIdle: Bool, dictationActive: Bool) -> Bool {
    engineRunning && !meetingMode && (coachActive || warmIdle) && !dictationActive
}

/// A release closes the warm microphone only while it is still idle and, for a timer, only the warm
/// period that timer belongs to (`token` nil: release whatever is warm).
func dictationWarmReleaseApplies(warmIdle: Bool, token: UInt64?, currentToken: UInt64, dictationActive: Bool, coachActive: Bool) -> Bool {
    warmIdle && (token == nil || token == currentToken) && !dictationActive && !coachActive
}

/// Speech Coach joins a dictation that is already recording; it never opens the microphone itself.
func dictationCoachCanAttach(engineRunning: Bool, dictationActive: Bool, coachActive: Bool) -> Bool {
    engineRunning && dictationActive && !coachActive
}

/// When a dictation stops, coaching that only joined it leaves too; a Listen In session keeps running.
func dictationCoachOwnershipAfterDictationStops(coachActive: Bool, attachedByDictation: Bool) -> (
    coachActive: Bool, attachedByDictation: Bool, releasedAttachedCoach: Bool
) {
    attachedByDictation ? (false, false, true) : (coachActive, false, false)
}

/// A button that shows the pointing hand while the mouse is over it, so it reads as clickable.
/// Lives here (not in macos-drawers.swift) because the hotkey unit-test build compiles this file alone.
final class PointerButton: NSButton {
    override func resetCursorRects() {
        super.resetCursorRects()
        addCursorRect(bounds, cursor: .pointingHand)
    }
}

private let dictationSampleRate = 16_000.0
private let dictationMaxDurationSeconds = 300.0
private let dictationMaxSamples = Int(dictationSampleRate * dictationMaxDurationSeconds)
private let dictationMaxPasteBytes = 262_144
private let dictationMaxClipboardSnapshotBytes = 16 * 1024 * 1024
private let dictationDiagnosticLogger = Logger(subsystem: "app.officekit.desktop", category: "dictation-shortcut")

func dictationMicrophonePermissionCode(for permission: AVAuthorizationStatus) -> Int32 {
    switch permission {
    case .authorized:
        return 0
    case .notDetermined:
        return 1
    case .denied:
        return 2
    case .restricted:
        return 3
    @unknown default:
        return 3
    }
}

func dictationShouldRequestMicrophoneAccess(for permission: AVAuthorizationStatus) -> Bool {
    permission == .notDetermined
}

func dictationAudioInputDeviceIsUsable(status: OSStatus, device: AudioDeviceID) -> Bool {
    status == noErr && device != kAudioObjectUnknown
}

/// The overlay says "Listening — speak now" only once the microphone delivers real sound (or a warm
/// microphone that already did is reused); until then a small, dim pill says it is still getting
/// ready, so the person does not speak into a microphone that is not on yet (P-001).
let dictationOverlayStartingText = "Getting mic ready…"
let dictationOverlayListeningText = "Listening — speak now"

/// The warming pill replaces the full panel only while a dictation waits for its microphone, and
/// never while Speech Coach shares the HUD.
func dictationOverlayShowsWarmingPill(shownText: String, dictationVisible: Bool, coachEnabled: Bool) -> Bool {
    dictationVisible && !coachEnabled && shownText == dictationOverlayStartingText
}

/// The warming pill: a 220 × 40 pt glass capsule, fading in from 92% scale.
let dictationOverlayPillSize = CGSize(width: 220, height: 40)
/// The HUD's corner radius on glass (16 before the glass refresh, approved 2026-12-11).
let dictationOverlayCornerRadius: CGFloat = 22
let dictationOverlayPillStartScale: CGFloat = 0.92
/// The panel grows from the pill to full size with a short spring.
let dictationOverlayReadySpringSeconds: Double = 0.18

/// The warming pill's motion: its fade and scale in, its repeating ring pulse and shimmer, and the
/// spring into the ready panel. Reduce motion turns all of it off, leaving a steady amber dot and
/// text that switch to the ready panel in place (DESIGN_SYSTEM.md: motion honours reduced motion).
struct DictationOverlayMotion: Equatable {
    let pillEntrance: Bool
    let pillLoops: Bool
    let readySpring: Bool
}

func dictationOverlayMotion(reduceMotion: Bool, animated: Bool) -> DictationOverlayMotion {
    DictationOverlayMotion(
        pillEntrance: animated && !reduceMotion, pillLoops: !reduceMotion, readySpring: animated && !reduceMotion)
}

/// The audio tap's "first real sound of this dictation" moment, when the overlay switches to
/// Listening. Meeting recordings and the coach alone never touch the dictation overlay.
func dictationFirstSignal(hasSignal: Bool, alreadyHeard: Bool, dictationActive: Bool, meetingMode: Bool) -> Bool {
    hasSignal && !alreadyHeard && dictationActive && !meetingMode
}

/// What the dictation overlay was last told to show (tests read it; the label follows on main).
func dictationOverlayShownText() -> String { OfficeKitDictationOverlay.shared.shownText() }

/// The overlay's "ready" call, exposed for the native state tests: the audio tap makes it on the
/// first real sound, and the capture makes it when a key press reuses a warm microphone.
func dictationOverlayMicrophoneLive() { OfficeKitDictationOverlay.shared.listening() }

/// How many ready sounds were requested so far (tests read it; the sound itself plays on main).
func dictationOverlayReadyTickCount() -> Int { OfficeKitDictationOverlay.shared.readyTickCount() }

func dictationMicReadyHoldSeconds() -> Int32 { DictationMicReadySettings.shared.current.holdSeconds }
func dictationMicReadySoundOn() -> Bool { DictationMicReadySettings.shared.current.readySound }

/// What the audio tap decides for one buffer: whether it is real sound, whether it is this
/// dictation's first (the overlay switches to ready), and whether it counts as voice activity for the
/// silence checks. Both ignore audio within the ready tick guard.
struct DictationTapDecision: Equatable {
    let hasSignal: Bool
    let firstSignal: Bool
    let countsAsVoice: Bool
    let rms: Float
}

/// Test hooks for the capture's tick guard.
func dictationNoteReadyTick(atUptime uptime: Double) { OfficeKitAudioCapture.shared.noteReadyTick(atUptime: uptime) }
func dictationTapDecision(energy: Float, frameCount: Int, atUptime uptime: Double) -> DictationTapDecision {
    OfficeKitAudioCapture.shared.tapDecision(energy: energy, frameCount: frameCount, atUptime: uptime)
}

/// Test hooks for the warm microphone: put the capture in the warm state with a stand-in engine,
/// read its state back, and release it as a timer (its token) or Settings (nil) would.
@discardableResult
func dictationCaptureWarmForTesting() -> UInt64 { OfficeKitAudioCapture.shared.warmForTesting() }
func dictationCaptureStateForTesting() -> (warmIdle: Bool, holdsEngine: Bool, warmToken: UInt64, dictationActive: Bool) {
    OfficeKitAudioCapture.shared.stateForTesting
}
func dictationReleaseWarmMicrophone(token: UInt64?) { OfficeKitAudioCapture.shared.releaseWarmMicrophone(token: token) }

/// Test hooks for a meeting recording: start one on a stand-in engine, then feed it buffers through the same
/// paths the microphone tap and the system audio stream use.
func meetingCaptureStartForTesting(systemAudio: Bool) { OfficeKitAudioCapture.shared.meetingForTesting(systemAudio: systemAudio) }
func meetingCaptureMicrophoneForTesting(_ samples: [Float]) { OfficeKitAudioCapture.shared.consumeForTesting(samples) }
func meetingCaptureSystemAudioForTesting(_ samples: [Float]) { OfficeKitAudioCapture.shared.appendExternalSamples(samples) }
func meetingCaptureSourceAgeForTesting(_ source: Int32, secondsLater: Double) -> Double {
    OfficeKitAudioCapture.shared.meetingSourceAge(source, atUptime: ProcessInfo.processInfo.systemUptime + secondsLater)
}

/// Test hooks for the overlay's motion (main thread): stand in for Reduce motion, read the stage.
func dictationOverlaySetReduceMotionForTesting(_ reduce: Bool?) { OfficeKitDictationOverlay.shared.reduceMotionForTesting = reduce }
func dictationOverlayStageForTesting() -> (pillShown: Bool, shimmerShown: Bool, animationKeys: [String]) {
    OfficeKitDictationOverlay.shared.stageForTesting()
}
func dictationCaptureCountsAsHeard(hasSignal: Bool, atUptime uptime: Double) -> Bool {
    OfficeKitAudioCapture.shared.countsAsHeard(hasSignal: hasSignal, atUptime: uptime)
}

/// Native code for the Rust mic-start watch (dictation::mic_signal_from_code):
/// -1 not capturing, 0 no buffer yet, 1 only exact-zero samples, 2 real sound.
func dictationCaptureSignalCode(capturing: Bool, receivedBuffer: Bool, heardSignal: Bool) -> Int32 {
    guard capturing else { return -1 }
    if heardSignal { return 2 }
    return receivedBuffer ? 1 : 0
}

/// A muted or dead input still delivers buffers, but of exact zeros; any energy is real sound.
func dictationBufferHasSignal(energy: Float) -> Bool {
    energy.isFinite && energy > 0
}

func dictationCoachWindowShouldDrain(
    sampleCount: Int,
    minimum: Int,
    maximum: Int,
    capacity: Int,
    coachActive: Bool,
    dictationActive: Bool
) -> Bool {
    coachActive && !dictationActive && sampleCount >= minimum && sampleCount <= maximum && sampleCount <= capacity
}

func dictationCoachShouldKeepDictationGeneration(active: Bool, dictationVisible: Bool, cancelled: Bool) -> Bool {
    active && dictationVisible && !cancelled
}

func dictationCoachZoneGeometry(
    pace: Int,
    targetMin: Int,
    targetMax: Int,
    trackWidth: Double
) -> (lowWidth: Double, targetWidth: Double, highWidth: Double, markerX: Double)? {
    guard (60...240).contains(targetMin), (60...240).contains(targetMax),
          targetMin < targetMax, trackWidth.isFinite, trackWidth > 0 else { return nil }
    let low = Double(targetMin - 60) / 180
    let target = Double(targetMax - targetMin) / 180
    return (
        trackWidth * low,
        trackWidth * target,
        trackWidth * (1 - low - target),
        trackWidth * Double(max(60, min(240, pace)) - 60) / 180
    )
}

let dictationCoachMinimumPaceSeconds = 10

func dictationCoachMeasuringText(speechSeconds: Double) -> String? {
    let measured = speechSeconds.isFinite ? max(0, speechSeconds) : 0
    guard measured < Double(dictationCoachMinimumPaceSeconds) else { return nil }
    return "Measuring your pace · \(Int(measured)) of \(dictationCoachMinimumPaceSeconds) s of speech"
}

func dictationCoachLevelBarHeights(rms: Float) -> [Int] {
    let level = rms.isFinite ? min(1, max(0, sqrt(rms) * 4.5)) : 0
    return [0.6, 0.85, 1, 0.75, 0.5].map { 2 + Int((12 * level * Float($0)).rounded()) }
}

func dictationOverlayChrome(coachEnabled: Bool, dictationVisible: Bool) -> (
    levelBars: Bool, closeButton: Bool, legacyMeter: Bool, legacyEscHint: Bool, legacyMicrophone: Bool, cancelInCorner: Bool
) {
    let coachOnly = coachEnabled && !dictationVisible
    let both = coachEnabled && dictationVisible
    // Dictating with coaching on: the pace bar and WPM take the bottom rows, so the meter and microphone go and Stop + Esc move to the top-right corner.
    return (coachOnly, coachOnly, !coachOnly && !both, !coachOnly, !coachOnly && !both, both)
}

/// Where the dictation Stop button and Esc hint sit. In the corner they stay clear of the coach rows below the title.
func dictationCancelLayout(inCorner: Bool) -> (cancel: CGRect, escHint: CGRect, titleWidth: CGFloat) {
    inCorner
        ? (CGRect(x: 326, y: 84, width: 26, height: 26), CGRect(x: 284, y: 88, width: 36, height: 18), 262)
        : (CGRect(x: 8, y: 6, width: 40, height: 40), CGRect(x: 56, y: 14, width: 40, height: 22), 328)
}

/// The HUD's size; a dragged position is kept only while the whole panel fits on a screen.
let dictationOverlaySize = CGSize(width: 360, height: 116)

/// Where the HUD sits: where the person last dragged it, or the Settings placement when it was never
/// dragged or that spot is no longer fully on a display.
func dictationOverlayOrigin(preset: CGPoint, saved: CGPoint?, screens: [CGRect]) -> CGPoint {
    guard let saved else { return preset }
    let rect = CGRect(origin: saved, size: dictationOverlaySize)
    return screens.contains(where: { $0.contains(rect) }) ? saved : preset
}

/// The coach HUD shows while coaching unless Settings hides it or the person closed it this session.
func dictationCoachPanelMayShow(coachEnabled: Bool, overlayVisible: Bool, hiddenByUser: Bool) -> Bool {
    coachEnabled && overlayVisible && !hiddenByUser
}

/// The menu bar row for the coach box, as the code Rust reads: 0 no row (no coach session, or the box is
/// off in Settings), 1 "Hide Speech Coach", 2 "Show Speech Coach".
func dictationCoachMenuRow(coachEnabled: Bool, overlayVisible: Bool, hiddenByUser: Bool) -> Int32 {
    guard coachEnabled && overlayVisible else { return 0 }
    return hiddenByUser ? 2 : 1
}

/// The five level bars sit next to the title; they step left while the close button is shown.
func dictationCoachLevelBarsOriginX(closeButtonVisible: Bool) -> CGFloat {
    closeButtonVisible ? 290 : 313
}

private func dictationDefaultAudioInputDevice() -> AudioDeviceID? {
    var address = AudioObjectPropertyAddress(
        mSelector: kAudioHardwarePropertyDefaultInputDevice,
        mScope: kAudioObjectPropertyScopeGlobal,
        mElement: kAudioObjectPropertyElementMain
    )
    var device = AudioDeviceID(kAudioObjectUnknown)
    var size = UInt32(MemoryLayout<AudioDeviceID>.size)
    let status = AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject), &address, 0, nil, &size, &device)
    return dictationAudioInputDeviceIsUsable(status: status, device: device) ? device : nil
}

private func dictationHasDefaultAudioInput() -> Bool {
    dictationDefaultAudioInputDevice() != nil
}

private func currentDictationMicrophonePermissionCode() -> Int32 {
    dictationMicrophonePermissionCode(for: AVCaptureDevice.authorizationStatus(for: .audio))
}

private final class OfficeKitMicrophonePermissionProbe {
    static let shared = OfficeKitMicrophonePermissionProbe()

    func request() {
        let permission = AVCaptureDevice.authorizationStatus(for: .audio)
        guard dictationShouldRequestMicrophoneAccess(for: permission) else { return }

        // Request TCC directly. Requiring a default AVCaptureDevice first
        // silently skipped the permission prompt on Macs without one.
        let requestAccess = {
            AVCaptureDevice.requestAccess(for: .audio) { _ in }
        }
        if Thread.isMainThread {
            requestAccess()
        } else {
            DispatchQueue.main.async(execute: requestAccess)
        }
    }
}

struct DictationModifierKeyState {
    private(set) var isPressed = false

    mutating func update(eventKeyCode: UInt16, selectedKeyCode: UInt16, keyIsDown: Bool) {
        guard eventKeyCode == selectedKeyCode else { return }
        isPressed = keyIsDown
    }

    mutating func reset() {
        isPressed = false
    }
}

func dictationModifierKeyIsDown(keyCode: UInt16, flags: UInt) -> Bool {
    // Device-specific masks from IOKit/hidsystem/IOLLEvent.h preserve left/right identity.
    let mask: UInt
    switch keyCode {
    case 59: mask = 0x00000001
    case 56: mask = 0x00000002
    case 60: mask = 0x00000004
    case 55: mask = 0x00000008
    case 54: mask = 0x00000010
    case 58: mask = 0x00000020
    case 61: mask = 0x00000040
    case 62: mask = 0x00002000
    case 63: mask = NSEvent.ModifierFlags.function.rawValue
    default: return false
    }
    return flags & mask != 0
}

func dictationPasteTargetMatches(expectedPID: pid_t?, currentPID: pid_t?) -> Bool {
    expectedPID == nil || expectedPID == currentPID
}

private let dictationNonTextRoles: Set<String> = [
    "AXButton", "AXStaticText", "AXImage", "AXList", "AXTable", "AXOutline", "AXRow", "AXCell",
    "AXColumn", "AXToolbar", "AXMenuItem", "AXMenuBarItem", "AXRadioButton", "AXCheckBox",
    "AXPopUpButton", "AXSlider", "AXTabGroup", "AXBrowser", "AXDockItem",
]

/// macOS plays the alert beep when Cmd+V reaches a control that cannot take a paste.
/// Only a focused control with a known non-text role skips the keystroke; unknown or
/// unreadable focus (Electron, custom editors) still pastes.
func dictationFocusClearlyRejectsPaste() -> Bool {
    let system = AXUIElementCreateSystemWide()
    var focused: CFTypeRef?
    guard AXUIElementCopyAttributeValue(system, kAXFocusedUIElementAttribute as CFString, &focused) == .success,
          let focused, CFGetTypeID(focused) == AXUIElementGetTypeID() else { return false }
    let element = focused as! AXUIElement
    var settable: DarwinBoolean = false
    if AXUIElementIsAttributeSettable(element, kAXValueAttribute as CFString, &settable) == .success, settable.boolValue {
        return false
    }
    var role: CFTypeRef?
    guard AXUIElementCopyAttributeValue(element, kAXRoleAttribute as CFString, &role) == .success,
          let role = role as? String else { return false }
    return dictationNonTextRoles.contains(role)
}

final class OfficeKitTranscriptPaster {
    static let shared = OfficeKitTranscriptPaster()

    func paste(_ text: String, expectedPID: pid_t? = nil) -> Int32 {
        guard AXIsProcessTrusted() else { return 1 }
        guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              text.utf8.count <= dictationMaxPasteBytes else { return 2 }

        let pasteboard = NSPasteboard.general
        guard let previousItems = snapshot(pasteboard),
              let source = CGEventSource(stateID: .hidSystemState),
              let keyDown = CGEvent(keyboardEventSource: source, virtualKey: 9, keyDown: true),
              let keyUp = CGEvent(keyboardEventSource: source, virtualKey: 9, keyDown: false) else {
            return 3
        }

        pasteboard.clearContents()
        guard pasteboard.writeObjects([text as NSString]) else {
            restore(previousItems, to: pasteboard)
            return 3
        }
        officekitGlobalMarkOwnPasteboardWrite()
        // Synthetic key events cannot confirm when the target reads the clipboard.
        // Retain the complete transcript instead of racing a 750 ms restoration.
        guard dictationPasteTargetMatches(expectedPID: expectedPID,
            currentPID: NSWorkspace.shared.frontmostApplication?.processIdentifier) else { return 4 }
        // The transcript stays on the clipboard; no keystroke means no system beep.
        guard !dictationFocusClearlyRejectsPaste() else { return 4 }
        keyDown.flags = .maskCommand
        keyUp.flags = .maskCommand
        keyDown.post(tap: .cghidEventTap)
        keyUp.post(tap: .cghidEventTap)

        return 0
    }

    func snapshot(_ pasteboard: NSPasteboard) -> [[(NSPasteboard.PasteboardType, Data)]]? {
        var totalBytes = 0
        var items: [[(NSPasteboard.PasteboardType, Data)]] = []
        for item in pasteboard.pasteboardItems ?? [] {
            var representations: [(NSPasteboard.PasteboardType, Data)] = []
            for type in item.types {
                guard let data = item.data(forType: type) else { return nil }
                let (updatedTotal, overflow) = totalBytes.addingReportingOverflow(data.count)
                guard !overflow, updatedTotal <= dictationMaxClipboardSnapshotBytes else {
                    return nil
                }
                totalBytes = updatedTotal
                representations.append((type, data))
            }
            items.append(representations)
        }
        return items
    }

    func restore(_ items: [[(NSPasteboard.PasteboardType, Data)]], to pasteboard: NSPasteboard) {
        pasteboard.clearContents()
        let restored = items.map { values -> NSPasteboardItem in
            let item = NSPasteboardItem()
            for (type, data) in values {
                item.setData(data, forType: type)
            }
            return item
        }
        if !restored.isEmpty {
            _ = pasteboard.writeObjects(restored)
        }
    }
}

/// A borderless panel that never takes focus. The Desktops banner uses it too.
final class DictationOverlayPanel: NSPanel {
    override var canBecomeKey: Bool { false }
    override var canBecomeMain: Bool { false }
}

func screenshotShortcutMatches(keyCode: UInt16, flags: NSEvent.ModifierFlags, isRepeat: Bool, choice: Int32) -> Bool {
    guard choice == 1 || choice == 2, !isRepeat else { return false }
    let expected: NSEvent.ModifierFlags = choice == 1 ? [.command, .shift] : [.control, .shift]
    return keyCode == (choice == 1 ? 22 : 1) && flags.intersection([.command, .shift, .control, .option]) == expected
}

private final class OfficeKitScreenshotShortcut {
    static let shared = OfficeKitScreenshotShortcut()
    private var global: Any?
    private var local: Any?

    func configure(_ choice: Int32, callback: @escaping @convention(c) () -> Void) -> Int32 {
        let operation = { () -> Int32 in
            if let monitor = self.global { NSEvent.removeMonitor(monitor) }
            if let monitor = self.local { NSEvent.removeMonitor(monitor) }
            self.global = nil; self.local = nil
            if choice == 0 { return 0 }
            guard choice == 1 || choice == 2 else { return 2 }
            guard AXIsProcessTrusted() else { return 1 }
            let observe = { (event: NSEvent) -> Bool in
                guard screenshotShortcutMatches(keyCode: event.keyCode, flags: event.modifierFlags, isRepeat: event.isARepeat, choice: choice) else { return false }
                callback()
                return true
            }
            self.global = NSEvent.addGlobalMonitorForEvents(matching: .keyDown) { event in _ = observe(event) }
            self.local = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { event in observe(event) ? nil : event }
            return self.global != nil && self.local != nil ? 0 : 2
        }
        return Thread.isMainThread ? operation() : DispatchQueue.main.sync(execute: operation)
    }
}

@_cdecl("officekit_screenshot_shortcut_configure")
public func officekitScreenshotShortcutConfigure(_ choice: Int32, _ callback: @escaping @convention(c) () -> Void) -> Int32 {
    OfficeKitScreenshotShortcut.shared.configure(choice, callback: callback)
}

private final class OfficeKitDictationOverlay: NSObject {
    static let shared = OfficeKitDictationOverlay()
    private let lock = NSLock()
    private var generation: UInt64 = 0
    private var active = false
    private var cancelled = false
    private var dictationVisible = false
    /// The last dictation text sent to the label, so a late "Listening — speak now" never replaces a
    /// transcript or a failure, and a rebuilt panel shows the current state.
    private var lastShownText = dictationOverlayStartingText
    private var targetPID: pid_t?
    private var panel: DictationOverlayPanel?
    private var label: NSTextField?
    private var coachLabel: NSTextField?
    private var coachPitchLabel: NSTextField?
    private var coachPaceLabel: NSTextField?
    private var coachZoneTrack: NSView?
    private var coachZoneLow: NSView?
    private var coachZoneTarget: NSView?
    private var coachZoneHigh: NSView?
    private var coachZoneMarker: NSView?
    private var coachPaceValue: NSTextField?
    private var meter: NSTextField?
    private var escHint: NSTextField?
    private var microphoneIcon: NSTextField?
    private var coachLevelBars: [NSView] = []
    private var coachHasPaceReading = false
    private var cancelButton: PointerButton?
    private var coachCloseButton: PointerButton?
    /// The full dark panel (every control above lives in it) and the small warming pill beside it.
    /// Main thread only.
    private var card: NSView?
    private var pill: NSView?
    private var pillRing: CALayer?
    private var pillShimmer: CAGradientLayer?
    private var readyDot: NSView?
    /// Ready sounds requested so far (guarded by `lock`).
    private var readyTicks = 0
    /// Main thread. Native tests set this to stand in for the system Reduce motion setting.
    var reduceMotionForTesting: Bool?
    /// Set by the host: ends the Listen In session when the panel's close button is pressed.
    var coachCloseCallback: (@convention(c) () -> Void)?
    /// Set by the host: told the menu bar row's code (`dictationCoachMenuRow`) whenever it may have changed.
    var coachMenuCallback: (@convention(c) (Int32) -> Void)?
    private var lastMeterUpdate = Date.distantPast
    private var lastLevelLog = Date.distantPast
    private var coachEnabled = false
    private var overlayVisible = true
    private var placementCode: Int32 = 0
    /// The close button hid the coach HUD; it stays hidden until this coach session ends. A meeting keeps recording.
    private var coachHiddenByUser = false
    private var configured = false
    /// True while positionPanel moves the panel, so only a drag by the person is remembered.
    private var movingProgrammatically = false
    private static let savedOriginKey = "OfficeKitDictationOverlayOrigin"

    private var savedOrigin: CGPoint? {
        get {
            guard let values = UserDefaults.standard.array(forKey: Self.savedOriginKey) as? [Double], values.count == 2,
                  values.allSatisfy(\.isFinite) else { return nil }
            return CGPoint(x: values[0], y: values[1])
        }
        set {
            if let newValue { UserDefaults.standard.set([Double(newValue.x), Double(newValue.y)], forKey: Self.savedOriginKey) }
            else { UserDefaults.standard.removeObject(forKey: Self.savedOriginKey) }
        }
    }

    func configure(placement: Int32, visible: Bool) {
        lock.lock()
        let newPlacement = min(5, max(0, placement))
        // Choosing a new placement in Settings (not the first configure at launch) drops the dragged spot.
        let placementChanged = configured && newPlacement != placementCode
        configured = true
        placementCode = newPlacement
        overlayVisible = visible
        let showCoach = dictationCoachPanelMayShow(coachEnabled: coachEnabled, overlayVisible: visible, hiddenByUser: coachHiddenByUser) && !dictationVisible
        let showDictation = visible && dictationVisible
        let value = generation
        let statusText = lastShownText
        lock.unlock()
        notifyCoachMenu()
        DispatchQueue.main.async {
            if placementChanged { self.savedOrigin = nil }
            if !visible { self.panel?.orderOut(nil) }
            else if showCoach { self.showCoachPanel("Speech Coach · Listening", generation: self.current()) }
            else if showDictation {
                if self.panel == nil { self.show(statusText, generation: value) }
                else { self.positionPanel(); self.panel?.orderFrontRegardless() }
            }
        }
    }

    func beginCoach() {
        lock.lock()
        let keepDictation = dictationCoachShouldKeepDictationGeneration(
            active: active,
            dictationVisible: dictationVisible,
            cancelled: cancelled
        )
        if !keepDictation {
            generation &+= 1
            active = false
            cancelled = false
            dictationVisible = false
            targetPID = nil
        }
        coachEnabled = true
        coachHiddenByUser = false
        let value = generation
        lock.unlock()
        notifyCoachMenu()
        DispatchQueue.main.async { self.coachHasPaceReading = false }
        if !keepDictation {
            showCoachPanel("Speech Coach · Listening", generation: value)
        } else {
            DispatchQueue.main.async {
                guard self.isVisible(value) else { return }
                self.coachLabel?.isHidden = false
                self.coachPitchLabel?.isHidden = false
                self.coachPaceLabel?.isHidden = false
                self.coachZoneTrack?.isHidden = false
                self.coachPaceValue?.isHidden = false
                self.coachLabel?.stringValue = Self.coachIdleText
                self.applyChrome()
                self.applyStage(animated: false)
                self.positionPanel()
                self.panel?.orderFrontRegardless()
            }
        }
    }

    func endCoach() {
        lock.lock()
        coachEnabled = false
        coachHiddenByUser = false
        let shouldHide = !dictationVisible
        if shouldHide { active = false }
        lock.unlock()
        notifyCoachMenu()
        DispatchQueue.main.async {
            self.coachHasPaceReading = false
            self.coachLabel?.isHidden = true
            self.coachPitchLabel?.isHidden = true
            self.coachPaceLabel?.isHidden = true
            self.coachZoneTrack?.isHidden = true
            self.coachPaceValue?.isHidden = true
            self.applyChrome()
            self.applyStage(animated: false)
            if shouldHide { self.panel?.orderOut(nil) }
        }
    }

    func level(_ rms: Float) {
        lock.lock()
        guard (dictationVisible || coachEnabled) && !cancelled && Date().timeIntervalSince(lastMeterUpdate) > 0.08 else { lock.unlock(); return }
        lastMeterUpdate = Date()
        let value = generation
        lock.unlock()
        // A level number only (never audio), once a second, so a silent meter can be traced.
        if Date().timeIntervalSince(lastLevelLog) > 1 {
            lastLevelLog = Date()
            dictationDiagnosticLogger.notice("Level meter input rms=\(rms, format: .fixed(precision: 4))")
        }
        let bars = ["▁", "▂", "▃", "▄", "▅", "▆", "▇", "█"]
        let height = min(7, max(0, Int(sqrt(max(0, rms)) * 16)))
        let barHeights = dictationCoachLevelBarHeights(rms: rms)
        DispatchQueue.main.async {
            guard self.isVisible(value) else { return }
            for (bar, barHeight) in zip(self.coachLevelBars, barHeights) {
                bar.frame = NSRect(x: bar.frame.minX, y: 92, width: 3, height: CGFloat(barHeight))
            }
            self.applyChrome()
            self.meter?.stringValue = [max(0, height - 3), max(0, height - 1), height, max(0, height - 2), height, max(0, height - 1), max(0, height - 3)].map { bars[$0] }.joined(separator: " ")
        }
    }

    func begin() -> UInt64 {
        let foregroundPID = Thread.isMainThread
            ? NSWorkspace.shared.frontmostApplication?.processIdentifier
            : DispatchQueue.main.sync { NSWorkspace.shared.frontmostApplication?.processIdentifier }
        lock.lock()
        generation &+= 1
        active = true
        cancelled = false
        dictationVisible = true
        targetPID = foregroundPID
        let value = generation
        lock.unlock()
        show(dictationOverlayStartingText, generation: value)
        return value
    }

    /// Called by the audio tap on the first real sound of a dictation, or by the capture when a key
    /// press reuses a warm microphone that already proved it delivers sound: tell the person to speak
    /// now. Only replaces the warming text, never a preview transcript or a failure.
    func listening() {
        lock.lock()
        guard active, !cancelled, lastShownText == dictationOverlayStartingText else { lock.unlock(); return }
        // Checked and claimed in one lock section, so a transcript or failure shown meanwhile wins.
        lastShownText = dictationOverlayListeningText
        let value = generation
        let playTick = DictationMicReadySettings.shared.current.readySound
        if playTick { readyTicks += 1 }
        lock.unlock()
        // Queued after begin's show, so the panel exists; skipped if newer text was shown meanwhile.
        DispatchQueue.main.async {
            guard self.isVisible(value), self.shownText() == dictationOverlayListeningText else { return }
            self.label?.stringValue = dictationOverlayListeningText
            self.applyChrome()
            self.applyStage(animated: true)
            if playTick { self.playReadyTick() }
        }
    }

    func readyTickCount() -> Int {
        lock.lock(); defer { lock.unlock() }
        return readyTicks
    }

    /// Main thread. The quiet ready tick; the capture ignores the next 120 ms of audio for its
    /// heard-sound and silence checks, so the tick never counts as speech.
    private func playReadyTick() {
        guard let sound = NSSound(named: NSSound.Name(dictationReadyTickSoundName)) else { return }
        OfficeKitAudioCapture.shared.noteReadyTick(atUptime: ProcessInfo.processInfo.systemUptime)
        sound.stop()
        sound.volume = dictationReadyTickVolume
        sound.play()
    }

    /// A scale about the view's centre (a view's backing layer is anchored at its corner).
    private static func scaledAboutCenter(_ scale: CGFloat, size: CGSize) -> CATransform3D {
        let toOrigin = CATransform3DMakeTranslation(-size.width / 2, -size.height / 2, 0)
        let scaled = CATransform3DConcat(toOrigin, CATransform3DMakeScale(scale, scale, 1))
        return CATransform3DConcat(scaled, CATransform3DMakeTranslation(size.width / 2, size.height / 2, 0))
    }

    /// Main thread. System Settings › Accessibility › Display › Reduce motion (tests may override it).
    private var reduceMotion: Bool {
        reduceMotionForTesting ?? NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
    }

    /// Main thread. Shows the warming pill while a dictation waits for its microphone, and the full
    /// panel otherwise; pill → panel grows with a short spring. With Reduce motion, nothing fades,
    /// scales, springs or loops (see dictationOverlayMotion).
    private func applyStage(animated: Bool) {
        lock.lock()
        let wantsPill = dictationOverlayShowsWarmingPill(
            shownText: lastShownText, dictationVisible: dictationVisible, coachEnabled: coachEnabled)
        lock.unlock()
        guard let card, let pill else { return }
        let motion = dictationOverlayMotion(reduceMotion: reduceMotion, animated: animated)
        let pillShown = !pill.isHidden
        if wantsPill {
            guard !pillShown else { return }
            card.isHidden = true
            pill.isHidden = false
            pillShimmer?.isHidden = !motion.pillLoops
            if motion.pillLoops { startPillPulse() }
            if motion.pillEntrance, let layer = pill.layer {
                let fade = CABasicAnimation(keyPath: "opacity")
                fade.fromValue = 0
                fade.toValue = 1
                let grow = CABasicAnimation(keyPath: "transform")
                grow.fromValue = NSValue(caTransform3D: Self.scaledAboutCenter(dictationOverlayPillStartScale, size: pill.bounds.size))
                grow.toValue = NSValue(caTransform3D: CATransform3DIdentity)
                let group = CAAnimationGroup()
                group.animations = [fade, grow]
                group.duration = 0.16
                group.timingFunction = CAMediaTimingFunction(name: .easeOut)
                layer.add(group, forKey: "officekit-pill-in")
            }
        } else {
            guard pillShown || card.isHidden else { return }
            pill.isHidden = true
            pill.layer?.removeAllAnimations()
            pillRing?.removeAllAnimations()
            pillShimmer?.removeAllAnimations()
            card.isHidden = false
            if motion.readySpring && pillShown, let layer = card.layer {
                let spring = CASpringAnimation(keyPath: "transform")
                spring.mass = 1
                spring.stiffness = 1000
                spring.damping = 40
                spring.fromValue = NSValue(caTransform3D: Self.scaledAboutCenter(0.9, size: card.bounds.size))
                spring.toValue = NSValue(caTransform3D: CATransform3DIdentity)
                spring.duration = dictationOverlayReadySpringSeconds
                let fade = CABasicAnimation(keyPath: "opacity")
                fade.fromValue = 0
                fade.toValue = 1
                fade.duration = 0.12
                layer.add(spring, forKey: "officekit-ready-spring")
                layer.add(fade, forKey: "officekit-ready-fade")
            }
        }
        panel?.invalidateShadow()
    }

    /// Main thread, for the native tests (UX-2): whether the pill shows and which animations each
    /// layer runs right now.
    func stageForTesting() -> (pillShown: Bool, shimmerShown: Bool, animationKeys: [String]) {
        let layers: [CALayer?] = [pill?.layer, pillRing, pillShimmer, card?.layer]
        let keys = layers.compactMap { $0?.animationKeys() }.flatMap { $0 }
        return (pill.map { !$0.isHidden } ?? false, pillShimmer.map { !$0.isHidden } ?? false, keys.sorted())
    }

    /// Main thread. The amber dot's ring pulses and the thin bar shimmers while the pill shows.
    private func startPillPulse() {
        if let ring = pillRing {
            let scale = CABasicAnimation(keyPath: "transform.scale")
            scale.fromValue = 0.6
            scale.toValue = 1.5
            let fade = CABasicAnimation(keyPath: "opacity")
            fade.fromValue = 1
            fade.toValue = 0
            let group = CAAnimationGroup()
            group.animations = [scale, fade]
            group.duration = 1.1
            group.repeatCount = .infinity
            group.timingFunction = CAMediaTimingFunction(name: .easeOut)
            ring.add(group, forKey: "officekit-pill-ring")
        }
        if let shimmer = pillShimmer {
            let sweep = CABasicAnimation(keyPath: "locations")
            sweep.fromValue = [-1.0, -0.5, 0.0]
            sweep.toValue = [1.0, 1.5, 2.0]
            sweep.duration = 1.2
            sweep.repeatCount = .infinity
            shimmer.add(sweep, forKey: "officekit-pill-shimmer")
        }
    }

    /// Main thread. Builds the warming pill, centred in the panel and hidden until a dictation starts.
    private func makeWarmingPill(in bounds: NSRect) -> NSView {
        let size = dictationOverlayPillSize
        let pill = OfficeKitAppearanceView(frame: NSRect(
            x: (bounds.width - size.width) / 2, y: (bounds.height - size.height) / 2,
            width: size.width, height: size.height))
        pill.wantsLayer = true
        pill.layer?.cornerRadius = size.height / 2
        // The same capsule glass as the HUD (approved mock 2026-12-11).
        pill.addSubview(OfficeKitGlassBackground(cornerRadius: size.height / 2))
        pill.isHidden = true
        let dotHolder = NSView(frame: NSRect(x: 14, y: (size.height - 12) / 2, width: 12, height: 12))
        dotHolder.wantsLayer = true
        let dot = CALayer()
        dot.frame = CGRect(x: 0, y: 0, width: 12, height: 12)
        dot.cornerRadius = 6
        let ring = CALayer()
        ring.frame = CGRect(x: -5, y: -5, width: 22, height: 22)
        ring.cornerRadius = 11
        ring.borderWidth = 2
        ring.opacity = 0
        dotHolder.layer?.addSublayer(ring)
        dotHolder.layer?.addSublayer(dot)
        dotHolder.layer?.masksToBounds = false
        pill.addSubview(dotHolder)
        let text = NSTextField(labelWithString: dictationOverlayStartingText)
        text.font = .systemFont(ofSize: 13, weight: .medium)
        text.textColor = OfficeKitGlassInk.primary
        text.sizeToFit()
        text.frame.origin = NSPoint(x: 36, y: (size.height - text.frame.height) / 2)
        pill.addSubview(text)
        let shimmerX = min(size.width - 40, text.frame.maxX + 10)
        let shimmerHolder = NSView(frame: NSRect(x: shimmerX, y: (size.height - 3) / 2, width: size.width - 14 - shimmerX, height: 3))
        shimmerHolder.wantsLayer = true
        let shimmer = CAGradientLayer()
        shimmer.frame = shimmerHolder.bounds
        shimmer.cornerRadius = 1.5
        shimmer.startPoint = CGPoint(x: 0, y: 0.5)
        shimmer.endPoint = CGPoint(x: 1, y: 0.5)
        shimmer.locations = [0, 0.5, 1]
        shimmerHolder.layer?.addSublayer(shimmer)
        pill.addSubview(shimmerHolder)
        // The amber is darker on light glass; layers keep a CGColor, so it is set again on appearance changes.
        pill.onAppearanceChange = { view in
            let amber = officeKitGlassCGColor(OfficeKitGlassInk.amber, in: view)
            let track = officeKitGlassCGColor(OfficeKitGlassInk.hairline, in: view)
            dot.backgroundColor = amber
            ring.borderColor = amber.copy(alpha: 0.55)
            shimmer.colors = [track, amber.copy(alpha: 0.8) ?? amber, track]
        }
        pill.setAccessibilityElement(true)
        pill.setAccessibilityRole(.staticText)
        pill.setAccessibilityLabel(dictationOverlayStartingText)
        pillRing = ring
        pillShimmer = shimmer
        return pill
    }

    func shownText() -> String {
        lock.lock(); defer { lock.unlock() }
        return lastShownText
    }

    func showTranscript(_ text: String, generation value: UInt64) {
        let compact = text.split(whereSeparator: \.isWhitespace).joined(separator: " ")
        let display = String(compact.prefix(108)) + (compact.count > 108 ? "…" : "")
        show(display, generation: value)
    }

    func coachCue(_ text: String, generation value: UInt64) {
        guard text.utf8.count <= 512 else { return }
        DispatchQueue.main.async {
            guard self.isVisible(value), self.coachEnabled else { return }
            self.coachLabel?.isHidden = false
            self.coachLabel?.stringValue = text
            DispatchQueue.main.asyncAfter(deadline: .now() + 15) {
                guard self.isVisible(value), self.coachEnabled,
                      self.coachLabel?.stringValue == text else { return }
                self.coachLabel?.stringValue = "Speak naturally · audio stays on this Mac"
            }
        }
    }

    func coachPitchStats(medianHz: UInt16, rangeHz: UInt16, generation value: UInt64) {
        DispatchQueue.main.async {
            guard self.isVisible(value), self.coachEnabled else { return }
            let text = "Pitch median \(medianHz) Hz · variation \(rangeHz) Hz"
            self.coachPitchLabel?.isHidden = false
            self.coachPitchLabel?.stringValue = text
            DispatchQueue.main.asyncAfter(deadline: .now() + 15) {
                guard self.isVisible(value), self.coachEnabled,
                      self.coachPitchLabel?.stringValue == text else { return }
                self.coachPitchLabel?.stringValue = "Pitch variation · descriptive only"
            }
        }
    }

    func coachPace(paceWpm: UInt16, targetMin: UInt16, targetMax: UInt16, generation value: UInt64) {
        DispatchQueue.main.async {
            guard self.isVisible(value), self.coachEnabled,
                  targetMin >= 60, targetMax <= 240, targetMin < targetMax else { return }
            guard let geometry = dictationCoachZoneGeometry(
                pace: Int(paceWpm),
                targetMin: Int(targetMin),
                targetMax: Int(targetMax),
                trackWidth: Double(self.coachZoneTrack?.bounds.width ?? 190)
            ) else { return }
            self.coachZoneLow?.frame = NSRect(x: 0, y: 0, width: geometry.lowWidth, height: 8)
            self.coachZoneTarget?.frame = NSRect(x: geometry.lowWidth, y: 0, width: geometry.targetWidth, height: 8)
            self.coachZoneHigh?.frame = NSRect(x: geometry.lowWidth + geometry.targetWidth, y: 0, width: geometry.highWidth, height: 8)
            self.coachZoneMarker?.frame = NSRect(x: geometry.markerX - 1, y: -4, width: 2, height: 16)
            self.coachZoneMarker?.isHidden = false
            self.coachPaceValue?.stringValue = "\(paceWpm) WPM"
            self.coachHasPaceReading = true
            self.applyChrome()
            DispatchQueue.main.asyncAfter(deadline: .now() + 15) {
                guard self.isVisible(value), self.coachEnabled,
                      self.coachPaceValue?.stringValue == "\(paceWpm) WPM" else { return }
                self.coachZoneMarker?.isHidden = true
                self.coachPaceValue?.stringValue = "— WPM"
                self.coachHasPaceReading = false
                self.applyChrome()
            }
        }
    }

    func current() -> UInt64 {
        lock.lock(); defer { lock.unlock() }
        return generation
    }

    func pasteTarget(_ value: UInt64) -> pid_t? {
        lock.lock(); defer { lock.unlock() }
        return value == generation ? targetPID : nil
    }

    func valid(_ value: UInt64) -> Bool {
        lock.lock(); defer { lock.unlock() }
        return value == generation && active && dictationVisible && !cancelled
    }

    private func isVisible(_ value: UInt64) -> Bool {
        lock.lock(); defer { lock.unlock() }
        return value == generation && (dictationVisible || coachEnabled) && !cancelled
    }

    /// Hides the coach HUD for the rest of this session, then ends Listen In if that is what is running.
    /// During a meeting recording the recording keeps going; the HUD returns with the next session.
    @objc func closeCoachPanel() {
        lock.lock()
        let coachOnly = coachEnabled && !dictationVisible
        if coachOnly { coachHiddenByUser = true }
        lock.unlock()
        if coachOnly { panel?.orderOut(nil) }
        notifyCoachMenu()
        coachCloseCallback?()
    }

    /// The menu bar row: "Hide Speech Coach" does what the box's close button does; "Show Speech Coach"
    /// brings the box back where it was dragged. Main thread only.
    func toggleCoachFromMenu() {
        lock.lock()
        let row = dictationCoachMenuRow(coachEnabled: coachEnabled, overlayVisible: overlayVisible, hiddenByUser: coachHiddenByUser)
        if row == 2 { coachHiddenByUser = false }
        lock.unlock()
        switch row {
        case 1:
            closeCoachPanel()
        case 2:
            showCoachPanel("Speech Coach · Listening", generation: current())
            notifyCoachMenu()
        default:
            break
        }
    }

    private func notifyCoachMenu() {
        lock.lock()
        let row = dictationCoachMenuRow(coachEnabled: coachEnabled, overlayVisible: overlayVisible, hiddenByUser: coachHiddenByUser)
        lock.unlock()
        coachMenuCallback?(row)
    }

    @objc func cancel() {
        lock.lock()
        guard active else { lock.unlock(); return }
        let keepCoachVisible = coachEnabled
        cancelled = !keepCoachVisible
        active = false
        dictationVisible = false
        lock.unlock()
        DispatchQueue.main.async {
            if keepCoachVisible { self.showCoachPanel("Speech Coach · Listening", generation: self.current()) }
            else { self.panel?.orderOut(nil) }
        }
    }

    /// A dictation that could not start says why on the overlay itself, then goes away.
    func fail(_ text: String, generation value: UInt64) {
        show("⚠︎ " + text, generation: value)
        DispatchQueue.main.async {
            guard self.isVisible(value) else { return }
            self.cancelButton?.isHidden = true
            self.meter?.isHidden = true
            self.escHint?.isHidden = true
            self.microphoneIcon?.isHidden = true
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 4) { self.finish(value) }
    }

    func finish(_ value: UInt64) {
        lock.lock()
        guard generation == value else { lock.unlock(); return }
        active = false
        dictationVisible = false
        lock.unlock()
        DispatchQueue.main.async {
            self.lock.lock()
            let shouldHide = self.generation == value && !self.cancelled
            let showCoach = shouldHide && self.coachEnabled
            if showCoach { self.active = false }
            self.lock.unlock()
            if showCoach { self.showCoachPanel("Speech Coach · Listening", generation: value) }
            else if shouldHide { self.panel?.orderOut(nil) }
        }
    }

    func show(_ text: String, generation value: UInt64) {
        lock.lock()
        if value == generation { lastShownText = text }
        lock.unlock()
        DispatchQueue.main.async {
            guard self.isVisible(value) else { return }
            if self.panel == nil {
                let panel = DictationOverlayPanel(
                    contentRect: NSRect(x: 0, y: 0, width: 360, height: 116),
                    styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
                panel.level = .floating
                // The coach HUD is for the speaker only: keep it out of screen shares and recordings.
                panel.sharingType = .none
                panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
                panel.isOpaque = false
                panel.backgroundColor = .clear
                panel.hasShadow = true
                panel.hidesOnDeactivate = false
                // Drag anywhere on the HUD to move it off the controls of the app underneath (e.g. a meeting's toolbar).
                panel.isMovable = true
                panel.isMovableByWindowBackground = true
                NotificationCenter.default.addObserver(
                    self, selector: #selector(self.panelDidMove(_:)), name: NSWindow.didMoveNotification, object: panel)
                let content = OfficeKitAppearanceView(frame: NSRect(x: 0, y: 0, width: 360, height: 116))
                content.wantsLayer = true
                content.layer?.cornerRadius = dictationOverlayCornerRadius
                // Liquid Glass behind the HUD (approved mock 2026-12-11); it follows the Glass setting.
                content.addSubview(OfficeKitGlassBackground(cornerRadius: dictationOverlayCornerRadius))
                let label = NSTextField(labelWithString: dictationOverlayStartingText)
                label.frame = NSRect(x: 16, y: 66, width: 328, height: 42)
                label.textColor = OfficeKitGlassInk.primary
                label.font = .systemFont(ofSize: 14, weight: .medium)
                label.maximumNumberOfLines = 2
                label.cell?.wraps = true
                label.cell?.isScrollable = false
                content.addSubview(label)
                // The green dot beside "Listening — speak now": sound is coming in.
                let readyDot = NSView(frame: NSRect(x: 16, y: 95, width: 10, height: 10))
                readyDot.wantsLayer = true
                readyDot.layer?.backgroundColor = NSColor(calibratedRed: 0.2, green: 0.78, blue: 0.35, alpha: 1).cgColor
                readyDot.layer?.cornerRadius = 5
                readyDot.layer?.shadowColor = NSColor(calibratedRed: 0.2, green: 0.78, blue: 0.35, alpha: 1).cgColor
                readyDot.layer?.shadowRadius = 3
                readyDot.layer?.shadowOpacity = 0.6
                readyDot.layer?.shadowOffset = .zero
                readyDot.isHidden = true
                content.addSubview(readyDot)
                self.readyDot = readyDot
                let coachLabel = NSTextField(labelWithString: "")
                coachLabel.frame = NSRect(x: 16, y: 46, width: 328, height: 16)
                coachLabel.textColor = OfficeKitGlassInk.accent
                coachLabel.font = .systemFont(ofSize: 11, weight: .semibold)
                content.addSubview(coachLabel)
                self.coachLabel = coachLabel
                let coachPitchLabel = NSTextField(labelWithString: "Pitch variation · descriptive only")
                coachPitchLabel.frame = NSRect(x: 16, y: 30, width: 244, height: 14)
                coachPitchLabel.textColor = OfficeKitGlassInk.secondary
                coachPitchLabel.font = .systemFont(ofSize: 10, weight: .medium)
                content.addSubview(coachPitchLabel)
                self.coachPitchLabel = coachPitchLabel
                let coachPaceLabel = NSTextField(labelWithString: "Your pace")
                coachPaceLabel.frame = NSRect(x: 16, y: 13, width: 84, height: 16)
                coachPaceLabel.textColor = OfficeKitGlassInk.primary
                coachPaceLabel.font = .systemFont(ofSize: 10, weight: .medium)
                content.addSubview(coachPaceLabel)
                self.coachPaceLabel = coachPaceLabel
                let track = NSView(frame: NSRect(x: 104, y: 17, width: 190, height: 8))
                track.wantsLayer = true
                track.layer?.cornerRadius = 4
                track.layer?.masksToBounds = true
                content.addSubview(track)
                self.coachZoneTrack = track
                func zoneSegment(color: NSColor) -> NSView {
                    let segment = NSView()
                    segment.wantsLayer = true
                    segment.layer?.backgroundColor = color.cgColor
                    track.addSubview(segment)
                    return segment
                }
                self.coachZoneLow = zoneSegment(color: NSColor(calibratedRed: 0.96, green: 0.62, blue: 0.28, alpha: 1))
                self.coachZoneTarget = zoneSegment(color: NSColor(calibratedRed: 0.22, green: 0.76, blue: 0.56, alpha: 1))
                self.coachZoneHigh = zoneSegment(color: NSColor(calibratedRed: 0.96, green: 0.62, blue: 0.28, alpha: 1))
                self.coachZoneLow?.frame = NSRect(x: 0, y: 0, width: 190 * 50 / 180, height: 8)
                self.coachZoneTarget?.frame = NSRect(x: 190 * 50 / 180, y: 0, width: 190 * 50 / 180, height: 8)
                self.coachZoneHigh?.frame = NSRect(x: 190 * 100 / 180, y: 0, width: 190 * 80 / 180, height: 8)
                let marker = NSView(frame: NSRect(x: 0, y: -4, width: 2, height: 16))
                marker.wantsLayer = true
                marker.layer?.backgroundColor = NSColor.white.cgColor
                marker.layer?.cornerRadius = 1
                marker.layer?.shadowColor = NSColor.white.cgColor
                marker.layer?.shadowRadius = 4
                marker.layer?.shadowOpacity = 0.9
                marker.isHidden = true
                track.addSubview(marker)
                self.coachZoneMarker = marker
                let paceValue = NSTextField(labelWithString: "— WPM")
                paceValue.frame = NSRect(x: 298, y: 13, width: 52, height: 16)
                paceValue.alignment = .right
                paceValue.textColor = OfficeKitGlassInk.primary
                paceValue.font = .monospacedDigitSystemFont(ofSize: 9, weight: .semibold)
                content.addSubview(paceValue)
                self.coachPaceValue = paceValue
                let cancel = PointerButton(title: "■", target: self, action: #selector(self.cancel))
                cancel.frame = NSRect(x: 8, y: 6, width: 40, height: 40)
                cancel.bezelStyle = .circular
                cancel.contentTintColor = .systemPink
                cancel.setAccessibilityLabel("Cancel dictation")
                content.addSubview(cancel)
                self.cancelButton = cancel
                let meter = NSTextField(labelWithString: "▁ ▁ ▁ ▁ ▁ ▁ ▁")
                meter.frame = NSRect(x: 105, y: 16, width: 188, height: 20)
                meter.textColor = OfficeKitGlassInk.meter
                content.addSubview(meter)
                self.meter = meter
                let hint = NSTextField(labelWithString: "Esc")
                hint.frame = NSRect(x: 56, y: 14, width: 40, height: 22)
                hint.textColor = OfficeKitGlassInk.secondary
                hint.font = .systemFont(ofSize: 12)
                content.addSubview(hint)
                self.escHint = hint
                let microphone = NSTextField(labelWithString: "🎙")
                microphone.frame = NSRect(x: 326, y: 14, width: 22, height: 22)
                content.addSubview(microphone)
                self.microphoneIcon = microphone
                self.coachLevelBars = (0..<5).map { index in
                    let bar = NSView(frame: NSRect(x: dictationCoachLevelBarsOriginX(closeButtonVisible: true) + CGFloat(index) * 6, y: 92, width: 3, height: 2))
                    bar.wantsLayer = true
                    bar.layer?.cornerRadius = 1
                    content.addSubview(bar)
                    return bar
                }
                // The level bars keep a CGColor, so they take the meter colour again when the appearance changes.
                let levelBars = self.coachLevelBars
                content.onAppearanceChange = { view in
                    for bar in levelBars {
                        bar.layer?.backgroundColor = officeKitGlassCGColor(OfficeKitGlassInk.meter, in: view)
                    }
                }
                let close = PointerButton(title: "✕", target: self, action: #selector(self.closeCoachPanel))
                close.frame = NSRect(x: 328, y: 85, width: 24, height: 24)
                close.bezelStyle = .circular
                close.contentTintColor = OfficeKitGlassInk.secondary
                close.setAccessibilityLabel("Hide Speech Coach")
                close.toolTip = "Hide · a meeting keeps recording"
                content.addSubview(close)
                self.coachCloseButton = close
                // A clear root holds the full panel and the warming pill; only one shows at a time.
                let root = NSView(frame: content.frame)
                root.wantsLayer = true
                root.addSubview(content)
                let pill = self.makeWarmingPill(in: root.bounds)
                root.addSubview(pill)
                panel.contentView = root
                self.card = content
                self.pill = pill
                self.panel = panel
                self.label = label
            }
            self.label?.stringValue = text
            self.coachLabel?.isHidden = !self.coachEnabled
            self.coachPitchLabel?.isHidden = !self.coachEnabled
            self.coachPaceLabel?.isHidden = !self.coachEnabled
            self.coachZoneTrack?.isHidden = !self.coachEnabled
            self.coachPaceValue?.isHidden = !self.coachEnabled
            if self.coachEnabled { self.coachLabel?.stringValue = Self.coachIdleText }
            self.cancelButton?.isHidden = self.coachEnabled && !self.dictationVisible
            self.applyChrome()
            self.applyStage(animated: true)
            guard self.overlayVisible, !(self.coachHiddenByUser && !self.dictationVisible) else { return }
            self.positionPanel()
            self.panel?.orderFrontRegardless()
        }
    }

    private func showCoachPanel(_ text: String, generation value: UInt64) {
        DispatchQueue.main.async {
            self.lock.lock()
            let shouldShow = dictationCoachPanelMayShow(
                coachEnabled: self.coachEnabled, overlayVisible: self.overlayVisible, hiddenByUser: self.coachHiddenByUser)
            self.lock.unlock()
            guard shouldShow else { return }
            if self.panel == nil { self.show(text, generation: value); return }
            self.label?.stringValue = text
            self.coachLabel?.isHidden = false
            self.coachPitchLabel?.isHidden = false
            self.coachPaceLabel?.isHidden = false
            self.coachZoneTrack?.isHidden = false
            self.coachPaceValue?.isHidden = false
            self.coachLabel?.stringValue = Self.coachIdleText
            self.cancelButton?.isHidden = self.coachEnabled && !self.dictationVisible
            self.applyChrome()
            self.applyStage(animated: false)
            self.positionPanel()
            self.panel?.orderFrontRegardless()
        }
    }

    // Main thread only. Hides the dictation controls that would sit on top of the coach rows.
    private func applyChrome() {
        lock.lock()
        let chrome = dictationOverlayChrome(coachEnabled: coachEnabled, dictationVisible: dictationVisible)
        let ready = dictationVisible && lastShownText == dictationOverlayListeningText
        lock.unlock()
        meter?.isHidden = !chrome.legacyMeter
        escHint?.isHidden = !chrome.legacyEscHint
        microphoneIcon?.isHidden = !chrome.legacyMicrophone
        coachLevelBars.forEach { $0.isHidden = !chrome.levelBars }
        coachCloseButton?.isHidden = !chrome.closeButton
        let layout = dictationCancelLayout(inCorner: chrome.cancelInCorner)
        cancelButton?.frame = layout.cancel
        escHint?.frame = layout.escHint
        escHint?.font = .systemFont(ofSize: chrome.cancelInCorner ? 10 : 12)
        // The ready state puts the green dot before the title.
        readyDot?.isHidden = !ready
        label?.frame.origin.x = ready ? 34 : 16
        label?.frame.size.width = layout.titleWidth - (ready ? 18 : 0)
        coachZoneTrack?.alphaValue = coachHasPaceReading ? 1 : 0.4
        guard chrome.levelBars, !coachHasPaceReading else { return }
        let current = coachLabel?.stringValue ?? ""
        // Only the idle line is replaced; a coaching cue keeps the line until it expires.
        guard current.isEmpty || current == Self.coachIdleText || current.hasPrefix("Measuring your pace") else { return }
        let seconds = OfficeKitAudioCapture.shared.coachSpeechSeconds()
        coachLabel?.stringValue = dictationCoachMeasuringText(speechSeconds: seconds) ?? Self.coachIdleText
    }

    private static let coachIdleText = "Speak naturally · audio stays on this Mac"

    private func positionPanel() {
        lock.lock()
        let position = placementCode
        lock.unlock()
        let screen = NSScreen.screens.first(where: { NSMouseInRect(NSEvent.mouseLocation, $0.frame, false) }) ?? NSScreen.main
        guard let frame = screen?.visibleFrame else { return }
        let x: CGFloat
        switch position {
        case 1, 4: x = frame.minX + 24
        case 2, 5: x = frame.maxX - 384
        default: x = frame.midX - 180
        }
        let y = position >= 3 ? frame.minY + 24 : frame.maxY - 140
        let origin = dictationOverlayOrigin(
            preset: CGPoint(x: x, y: y), saved: savedOrigin, screens: NSScreen.screens.map(\.visibleFrame))
        movingProgrammatically = true
        panel?.setFrameOrigin(origin)
        movingProgrammatically = false
    }

    /// Main thread. The person dragged the HUD: keep it there for this and later sessions.
    @objc private func panelDidMove(_ notification: Notification) {
        guard !movingProgrammatically, let panel else { return }
        savedOrigin = panel.frame.origin
    }
}

@_cdecl("officekit_dictation_overlay_begin")
public func officekitDictationOverlayBegin() -> UInt64 { OfficeKitDictationOverlay.shared.begin() }
@_cdecl("officekit_dictation_overlay_generation")
public func officekitDictationOverlayGeneration() -> UInt64 { OfficeKitDictationOverlay.shared.current() }
@_cdecl("officekit_dictation_overlay_valid")
public func officekitDictationOverlayValid(_ generation: UInt64) -> Int32 { OfficeKitDictationOverlay.shared.valid(generation) ? 1 : 0 }
@_cdecl("officekit_dictation_overlay_processing")
public func officekitDictationOverlayProcessing(_ generation: UInt64) { OfficeKitDictationOverlay.shared.show("Transcribing…", generation: generation) }
@_cdecl("officekit_dictation_overlay_transcript")
public func officekitDictationOverlayTranscript(_ bytes: UnsafePointer<UInt8>?, _ length: UInt64, _ generation: UInt64) {
    guard let bytes, length > 0, length <= 262_144,
          let text = String(bytes: UnsafeBufferPointer(start: bytes, count: Int(length)), encoding: .utf8) else { return }
    OfficeKitDictationOverlay.shared.showTranscript(text, generation: generation)
}
@_cdecl("officekit_dictation_overlay_fail")
public func officekitDictationOverlayFail(_ bytes: UnsafePointer<UInt8>?, _ length: UInt64, _ generation: UInt64) {
    guard let bytes, length > 0, length <= 512,
          let text = String(bytes: UnsafeBufferPointer(start: bytes, count: Int(length)), encoding: .utf8) else {
        OfficeKitDictationOverlay.shared.finish(generation)
        return
    }
    OfficeKitDictationOverlay.shared.fail(text, generation: generation)
}
@_cdecl("officekit_dictation_overlay_finish")
public func officekitDictationOverlayFinish(_ generation: UInt64) { OfficeKitDictationOverlay.shared.finish(generation) }
@_cdecl("officekit_dictation_overlay_cancel")
public func officekitDictationOverlayCancel() { OfficeKitDictationOverlay.shared.cancel() }

private final class OfficeKitFunctionKeyMonitor {
    static let shared = OfficeKitFunctionKeyMonitor()

    private let lock = NSLock()
    private var globalMonitor: Any?
    private var localMonitor: Any?
    private var configuredKeyCode: UInt16?
    private var configuredCustomKey: (keyCode: UInt16, flags: NSEvent.ModifierFlags)?
    private var keyPressed = false
    private var modifierKeyState = DictationModifierKeyState()
    private var starting = false

    func accessibilityStatus() -> Int32 {
        AXIsProcessTrusted() ? 0 : 1
    }

    func requestAccessibility() -> Int32 {
        let promptKey = kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String
        let options = [promptKey: true] as CFDictionary
        return AXIsProcessTrustedWithOptions(options) ? 0 : 1
    }

    func start(keyID: Int32, keyCode: Int32, modifierMask: Int32) -> Int32 {
        guard AXIsProcessTrusted() else { return 2 }
        let keyCodeForModifier = keyID == 9 ? nil : dictationNativeKeyCode(for: keyID)
        let customKey: (keyCode: UInt16, flags: NSEvent.ModifierFlags)?
        if keyID == 9 {
            guard (0...127).contains(keyCode), let flags = Self.modifierFlags(for: modifierMask) else {
                return 4
            }
            customKey = (UInt16(keyCode), flags)
        } else {
            guard keyCodeForModifier != nil else { return 4 }
            customKey = nil
        }
        lock.lock()
        if globalMonitor != nil || localMonitor != nil || starting {
            lock.unlock()
            return 1
        }
        starting = true
        configuredKeyCode = keyCodeForModifier
        configuredCustomKey = customKey
        keyPressed = false
        modifierKeyState.reset()
        lock.unlock()

        let monitors = onMain {
            let eventTypes: NSEvent.EventTypeMask = [.flagsChanged, .keyDown, .keyUp]
            let global = NSEvent.addGlobalMonitorForEvents(matching: eventTypes) { [weak self] event in
                self?.observe(event)
            }
            let local = NSEvent.addLocalMonitorForEvents(matching: eventTypes) { [weak self] event in
                self?.observe(event)
                return event
            }
            return (global, local)
        }

        guard monitors.0 != nil && monitors.1 != nil else {
            onMain {
                if let global = monitors.0 { NSEvent.removeMonitor(global) }
                if let local = monitors.1 { NSEvent.removeMonitor(local) }
            }
            lock.lock()
            starting = false
            configuredKeyCode = nil
            configuredCustomKey = nil
            keyPressed = false
            modifierKeyState.reset()
            lock.unlock()
            return 3
        }

        lock.lock()
        globalMonitor = monitors.0
        localMonitor = monitors.1
        starting = false
        lock.unlock()
        return 0
    }

    func stop() {
        lock.lock()
        let global = globalMonitor
        let local = localMonitor
        globalMonitor = nil
        localMonitor = nil
        keyPressed = false
        modifierKeyState.reset()
        configuredKeyCode = nil
        configuredCustomKey = nil
        lock.unlock()
        onMain {
            if let global { NSEvent.removeMonitor(global) }
            if let local { NSEvent.removeMonitor(local) }
        }
    }

    func isKeyPressed() -> Int32 {
        lock.lock()
        defer { lock.unlock() }
        return keyPressed ? 1 : 0
    }

    private func observe(_ event: NSEvent) {
        if event.type == .keyDown && event.keyCode == 53 {
            OfficeKitDictationOverlay.shared.cancel()
        }
        lock.lock()
        if let configuredKeyCode, event.type == .flagsChanged {
            // Modifier codes only: never log typed text or non-modifier keys.
            dictationDiagnosticLogger.notice("Modifier event code=\(event.keyCode, privacy: .public) selected=\(configuredKeyCode, privacy: .public)")
        }
        if let custom = configuredCustomKey {
            let activeFlags = event.modifierFlags.intersection(.deviceIndependentFlagsMask)
            if event.type == .keyDown && event.keyCode == custom.keyCode {
                keyPressed = activeFlags.intersection(custom.flags) == custom.flags
            } else if event.type == .keyUp && event.keyCode == custom.keyCode {
                keyPressed = false
            } else if event.type == .flagsChanged && activeFlags.intersection(custom.flags) != custom.flags {
                keyPressed = false
            }
            lock.unlock()
            return
        }
        guard let configuredKeyCode, event.type == .flagsChanged, event.keyCode == configuredKeyCode else {
            lock.unlock()
            return
        }
        let physicalKeyIsDown = dictationModifierKeyIsDown(
            keyCode: configuredKeyCode,
            flags: event.modifierFlags.rawValue
        )
        dictationDiagnosticLogger.notice("Selected modifier down=\(physicalKeyIsDown, privacy: .public) flags=\(event.modifierFlags.rawValue, privacy: .public)")
        modifierKeyState.update(
            eventKeyCode: event.keyCode,
            selectedKeyCode: configuredKeyCode,
            keyIsDown: physicalKeyIsDown
        )
        keyPressed = modifierKeyState.isPressed
        lock.unlock()
    }

    private static func modifierFlags(for mask: Int32) -> NSEvent.ModifierFlags? {
        guard (0...15).contains(mask) else { return nil }
        var flags: NSEvent.ModifierFlags = []
        if mask & 0b0001 != 0 { flags.insert(.control) }
        if mask & 0b0010 != 0 { flags.insert(.option) }
        if mask & 0b0100 != 0 { flags.insert(.shift) }
        if mask & 0b1000 != 0 { flags.insert(.command) }
        return flags
    }

    private func onMain<T>(_ operation: () -> T) -> T {
        if Thread.isMainThread { return operation() }
        return DispatchQueue.main.sync(execute: operation)
    }
}

func dictationNativeKeyCode(for keyID: Int32) -> UInt16? {
    return switch keyID {
    case 0: 63
    case 1: 58
    case 2: 61
    case 3: 59
    case 4: 62
    case 5: 55
    case 6: 54
    case 7: 56
    case 8: 60
    default: nil
    }
}

/// The stream settings for a meeting's system audio. ScreenCaptureKit renders video frames even when only
/// audio is read, so the frames are kept 2 × 2 and at most one a second: no full-size frames for nothing.
@available(macOS 13.0, *)
func dictationSystemAudioStreamConfiguration() -> SCStreamConfiguration {
    let config = SCStreamConfiguration()
    config.capturesAudio = true
    config.sampleRate = 16000
    config.channelCount = 1
    config.excludesCurrentProcessAudio = true
    config.width = 2
    config.height = 2
    config.minimumFrameInterval = CMTime(value: 1, timescale: 1)
    return config
}

@available(macOS 13.0, *)
private final class OfficeKitSystemAudioCapture: NSObject, SCStreamOutput, SCStreamDelegate {
    private let lock = NSLock()
    private var stream: SCStream?
    /// Set by stop(): a stream still starting is closed as soon as it has started, and late buffers are dropped.
    private var stopped = false
    private let queue = DispatchQueue(label: "officekit.system-audio-capture", qos: .userInitiated)

    func start() {
        guard CGPreflightScreenCaptureAccess() else { return }
        Task {
            do {
                let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
                guard let display = content.displays.first else { return }
                let filter = SCContentFilter(display: display, excludingWindows: [])
                let config = dictationSystemAudioStreamConfiguration()
                let scStream = SCStream(filter: filter, configuration: config, delegate: self)
                try scStream.addStreamOutput(self, type: .audio, sampleHandlerQueue: self.queue)
                try await scStream.startCapture()
                let unwanted = self.lock.withLock {
                    if !self.stopped { self.stream = scStream }
                    return self.stopped
                }
                if unwanted { try? await scStream.stopCapture() }
            } catch {
                // Without this Mac's audio the microphone goes on; the recorder sees no buffers arrive and says so.
            }
        }
    }

    func stop() {
        let active = lock.withLock {
            stopped = true
            defer { stream = nil }
            return stream
        }
        guard let active else { return }
        Task {
            try? await active.stopCapture()
        }
    }

    /// macOS ended the stream (a display change, the person's Stop in the menu bar): report it at once.
    func stream(_ stream: SCStream, didStopWithError error: Error) {
        guard !lock.withLock({ stopped }) else { return }
        let byPerson = (error as? SCStreamError)?.code == .userStopped
        OfficeKitAudioCapture.shared.systemAudioStopped(byPerson: byPerson)
    }

    func stream(_ stream: SCStream, didOutputSampleBuffer sampleBuffer: CMSampleBuffer, of type: SCStreamOutputType) {
        guard type == .audio, !lock.withLock({ stopped }), let blockBuffer = sampleBuffer.dataBuffer else { return }
        var lengthAtOffsetOut = 0
        var totalLengthOut = 0
        var dataPointerOut: UnsafeMutablePointer<Int8>?
        guard CMBlockBufferGetDataPointer(blockBuffer, atOffset: 0, lengthAtOffsetOut: &lengthAtOffsetOut, totalLengthOut: &totalLengthOut, dataPointerOut: &dataPointerOut) == noErr,
              let dataPointer = dataPointerOut else { return }
        let floatCount = totalLengthOut / MemoryLayout<Float>.size
        guard floatCount > 0 else { return }
        let floats = dataPointer.withMemoryRebound(to: Float.self, capacity: floatCount) { ptr in
            Array(UnsafeBufferPointer(start: ptr, count: floatCount))
        }
        OfficeKitAudioCapture.shared.appendExternalSamples(floats)
    }
}

private final class OfficeKitAudioCapture {
    static let shared = OfficeKitAudioCapture()
    private let voiceActivityRmsThreshold: Float = 0.015

    private let lock = NSLock()
    private let lifecycleLock = DictationCaptureLifecycleLock()
    private var startGate = DictationCaptureStartGate()
    private var engine: AVAudioEngine?
    private var samples: [Float] = []
    /// This Mac's audio for the same moments as `samples`, while a meeting records both. Otherwise empty.
    private var systemSamples: [Float] = []
    private var overflowed = false
    private var conversionFailed = false
    private var isMeetingMode = false
    private var coachActive = false
    private var coachAttachedByDictation = false
    private var dictationActive = false
    private var coachVoiceSeconds: Double = 0
    private var coachWindowSamples: [Float] = []
    private var coachWindowVoiceSeconds: Double = 0
    private let coachWindowLimit = Int(dictationSampleRate * 15.0)
    private let coachWindowMinimum = Int(dictationSampleRate * 10.0)
    private var systemAudioCapture: Any?
    /// Set while a meeting records the microphone and this Mac's audio together.
    private var meetingAligner: MeetingAudioAligner?
    /// When each source of a meeting last delivered a buffer, silence included (system uptime).
    private var lastMicrophoneBufferUptime: Double = 0
    private var lastSystemBufferUptime: Double = 0
    /// Keeps the Mac awake and the app out of App Nap for the length of a meeting recording.
    private var meetingActivity: NSObjectProtocol?
    private static let meetingSampleLimit = Int(dictationSampleRate * 180.0)
    private var receivedBuffer = false
    /// The engine is running with no owner, kept warm after a dictation (Keep mic ready, see dictationWarmMicrophoneChoices).
    private var warmIdle = false
    /// Bumped whenever the warm period starts or ends, so a stale release timer does nothing.
    private var warmToken: UInt64 = 0
    /// A non-zero sample arrived since this dictation started (see dictationCaptureSignalCode).
    private var heardSignal = false
    /// When the last ready tick played (system uptime); audio just after it is not counted as heard.
    private var readyTickUptime: Double?
    private var lastVoiceActivityUptime: Double = 0
    private var configObserver: NSObjectProtocol?
    /// The never-started engine the native tests put in the warm state (`warmForTesting`). It counts as
    /// usable and is dropped, not stopped through its input node, when released. Lifecycle lock only.
    private var standInEngine: AVAudioEngine?

    /// Installs the tap with a converter matching the engine's current input format.
    private func installTap(on input: AVAudioInputNode) -> Bool {
        let inputFormat = input.inputFormat(forBus: 0)
        guard inputFormat.sampleRate > 0,
              inputFormat.channelCount > 0,
              let outputFormat = AVAudioFormat(
                commonFormat: .pcmFormatFloat32,
                sampleRate: dictationSampleRate,
                channels: 1,
                interleaved: false
              ),
              let converter = AVAudioConverter(from: inputFormat, to: outputFormat) else {
            return false
        }
        return OfficeKitInstallAudioTap(input, inputFormat, { [weak self] buffer, _ in
            self?.consume(buffer, converter: converter, outputFormat: outputFormat)
        })
    }

    /// A Bluetooth headset or device switch stops the engine mid-start; rebuild instead of
    /// ending the session with no audio.
    private func handleConfigurationChange(_ candidate: AVAudioEngine) {
        lifecycleLock.withLock { handleConfigurationChangeLocked(candidate) }
    }

    private func handleConfigurationChangeLocked(_ candidate: AVAudioEngine) {
        lock.lock()
        let isActive = engine === candidate
        lock.unlock()
        guard isActive else { return }
        candidate.inputNode.removeTap(onBus: 0)
        guard installTap(on: candidate.inputNode) else { return }
        candidate.prepare()
        do { try candidate.start() } catch {
            dictationDiagnosticLogger.notice("Audio engine restart after route change failed")
        }
    }

    func start(meetingMode: Bool = false, captureSystemAudio: Bool = false) -> Int32 {
        lifecycleLock.withLock {
            startLocked(meetingMode: meetingMode, captureSystemAudio: captureSystemAudio)
        }
    }

    private func startLocked(meetingMode: Bool, captureSystemAudio: Bool) -> Int32 {
        dictationDiagnosticLogger.notice("Audio capture start requested")
        // A meeting needs its own engine (system audio, longer limit): never reuse a warm one. A warm
        // engine that stopped (device change, sleep) is closed so this press starts cold, not silent.
        if meetingMode || !warmEngineStillUsable() { releaseWarmMicrophoneLocked(token: nil) }
        lock.lock()
        if engine != nil {
            if dictationCanReuseEngine(
                engineRunning: true, meetingMode: meetingMode, coachActive: coachActive,
                warmIdle: warmIdle, dictationActive: dictationActive) {
                // A warm microphone already proved it delivers sound and is still running with an
                // input, so this press opens straight in the ready state (P-001 evidence kept).
                let reusedWarm = warmIdle
                defer { if reusedWarm { OfficeKitDictationOverlay.shared.listening() } }
                warmIdle = false
                clearSamplesLocked(keepingCapacity: true)
                overflowed = false
                conversionFailed = false
                receivedBuffer = false
                heardSignal = false
                isMeetingMode = false
                dictationActive = true
                coachVoiceSeconds = 0
                for index in coachWindowSamples.indices { coachWindowSamples[index] = 0.0 }
                coachWindowSamples.removeAll(keepingCapacity: true)
                coachWindowVoiceSeconds = 0
                lock.unlock()
                return 0
            }
            lock.unlock()
            return 1
        }
        guard startGate.begin() else {
            lock.unlock()
            return 1
        }
        defer {
            lock.lock()
            startGate.finish()
            lock.unlock()
        }
        clearSamplesLocked(keepingCapacity: true)
        overflowed = false
        conversionFailed = false
        isMeetingMode = meetingMode
        meetingAligner = meetingMode && captureSystemAudio ? MeetingAudioAligner() : nil
        lastMicrophoneBufferUptime = ProcessInfo.processInfo.systemUptime
        lastSystemBufferUptime = lastMicrophoneBufferUptime
        receivedBuffer = false
        heardSignal = false
        warmIdle = false
        dictationActive = true
        lock.unlock()

        let code = openEngineLocked()
        guard code == 0 else { return code }
        if captureSystemAudio { openSystemAudioLocked() }
        if meetingMode {
            meetingActivity = ProcessInfo.processInfo.beginActivity(
                options: .userInitiated, reason: "Recording a meeting")
        }
        return 0
    }

    /// Opens the microphone and starts delivering its audio (lifecycle lock held).
    private func openEngineLocked() -> Int32 {
        guard #available(macOS 14.0, *),
              currentDictationMicrophonePermissionCode() == 0 else { return 2 }
        guard dictationHasDefaultAudioInput() else { return 4 }

        let candidate = AVAudioEngine()
        let input = candidate.inputNode
        guard installTap(on: input) else { return 3 }
        lock.lock()
        engine = candidate
        lock.unlock()
        configObserver = NotificationCenter.default.addObserver(
            forName: .AVAudioEngineConfigurationChange, object: candidate, queue: .main
        ) { [weak self, weak candidate] _ in
            guard let candidate else { return }
            self?.handleConfigurationChange(candidate)
        }
        candidate.prepare()
        do {
            try candidate.start()
        } catch {
            input.removeTap(onBus: 0)
            if let observer = configObserver { NotificationCenter.default.removeObserver(observer) }
            configObserver = nil
            lock.lock()
            engine = nil
            lock.unlock()
            return 3
        }
        return 0
    }

    private func openSystemAudioLocked() {
        guard #available(macOS 13.0, *) else { return }
        let system = OfficeKitSystemAudioCapture()
        system.start()
        lock.lock()
        systemAudioCapture = system
        lock.unlock()
    }

    /// Restarts one source of the meeting being recorded; the other goes on untouched.
    /// 0 restarted, 1 that source is not being recorded, anything else as `start` (2 no permission, 3 failed, 4 no input).
    func restartMeetingSource(_ source: Int32) -> Int32 {
        lifecycleLock.withLock {
            lock.lock()
            guard dictationActive, isMeetingMode, source == 0 || (source == 1 && meetingAligner != nil) else {
                lock.unlock()
                return 1
            }
            let now = ProcessInfo.processInfo.systemUptime
            if source == 1 {
                lastSystemBufferUptime = now
                let old = systemAudioCapture
                systemAudioCapture = nil
                lock.unlock()
                if #available(macOS 13.0, *), let old = old as? OfficeKitSystemAudioCapture { old.stop() }
                guard CGPreflightScreenCaptureAccess() else { return 2 }
                openSystemAudioLocked()
                return 0
            }
            lastMicrophoneBufferUptime = now
            let old = engine
            engine = nil
            lock.unlock()
            if let observer = configObserver { NotificationCenter.default.removeObserver(observer) }
            configObserver = nil
            shutDown(old)
            return openEngineLocked()
        }
    }

    /// Seconds since a meeting's source last delivered a buffer; -1 when it is not being recorded.
    func meetingSourceAge(_ source: Int32, atUptime uptime: Double) -> Double {
        lock.lock()
        defer { lock.unlock() }
        guard dictationActive, isMeetingMode else { return -1 }
        switch source {
        case 0: return max(0, uptime - lastMicrophoneBufferUptime)
        case 1 where meetingAligner != nil: return max(0, uptime - lastSystemBufferUptime)
        default: return -1
        }
    }

    /// The stream ended: from now on it counts as missing, without waiting for the silence to be noticed. Ended by
    /// the person in the menu bar, its age is infinite: the recorder then leaves starting it again to them.
    func systemAudioStopped(byPerson: Bool) {
        lock.lock()
        lastSystemBufferUptime = byPerson ? -.infinity : 0
        lock.unlock()
    }

    /// Forgets all captured audio, leaving no copy of the speech behind (lock held).
    private func clearSamplesLocked(keepingCapacity: Bool) {
        for index in samples.indices { samples[index] = 0.0 }
        samples.removeAll(keepingCapacity: keepingCapacity)
        for index in systemSamples.indices { systemSamples[index] = 0.0 }
        systemSamples.removeAll(keepingCapacity: keepingCapacity)
    }

    private func appendLocked(_ audio: MeetingAudio) {
        samples.append(contentsOf: audio.microphone)
        systemSamples.append(contentsOf: audio.system)
    }

    /// `waitForFirstBuffer: false` is for a capture already known to be silent: nothing is
    /// coming, so the grace below would only delay telling the person.
    func stop(waitForFirstBuffer: Bool = true) -> Int32 {
        lifecycleLock.withLock { stopLocked(waitForFirstBuffer: waitForFirstBuffer) }
    }

    private func stopLocked(waitForFirstBuffer: Bool) -> Int32 {
        // Releasing the key right after the engine starts can beat the first buffer
        // (slow or Bluetooth inputs); give it a moment before calling it empty.
        if waitForFirstBuffer && !Thread.isMainThread {
            for _ in 0..<25 {
                lock.lock()
                let ready = receivedBuffer || engine == nil
                lock.unlock()
                if ready { break }
                Thread.sleep(forTimeInterval: 0.02)
            }
        }
        lock.lock()
        guard dictationActive else { lock.unlock(); return 1 }
        dictationActive = false
        // The last moments may still be waiting for the other side of the call.
        if let rest = meetingAligner?.finish() { appendLocked(rest) }
        meetingAligner = nil
        if let activity = meetingActivity { ProcessInfo.processInfo.endActivity(activity) }
        meetingActivity = nil
        let ownership = dictationCoachOwnershipAfterDictationStops(
            coachActive: coachActive,
            attachedByDictation: coachAttachedByDictation
        )
        coachActive = ownership.coachActive
        coachAttachedByDictation = ownership.attachedByDictation
        if ownership.releasedAttachedCoach {
            for index in coachWindowSamples.indices { coachWindowSamples[index] = 0.0 }
            coachWindowSamples.removeAll(keepingCapacity: false)
            coachWindowVoiceSeconds = 0
        }
        if ownership.releasedAttachedCoach { OfficeKitDictationOverlay.shared.endCoach() }
        if dictationCaptureHasActiveOwner(coachActive: coachActive, dictationActive: false) {
            let didOverflow = overflowed
            let didFailConversion = conversionFailed
            let hasSamples = !samples.isEmpty
            lock.unlock()
            if didOverflow { return 4 }
            if didFailConversion { return 3 }
            return hasSamples ? 0 : 5
        }
        let holdSeconds = DictationMicReadySettings.shared.current.holdSeconds
        if engine != nil, dictationKeepsMicrophoneWarm(
            holdSeconds: holdSeconds, meetingMode: isMeetingMode, heardSignal: heardSignal,
            discardingSilentCapture: !waitForFirstBuffer, failed: overflowed || conversionFailed) {
            // The samples stay for the caller to copy; the tap stops adding to them now.
            warmIdle = true
            warmToken &+= 1
            let token = warmToken
            let hasSamples = !samples.isEmpty
            lock.unlock()
            scheduleWarmRelease(token: token, seconds: holdSeconds)
            return hasSamples ? 0 : 5
        }
        let activeEngine = engine
        engine = nil
        warmIdle = false
        let activeSystem = systemAudioCapture
        systemAudioCapture = nil
        isMeetingMode = false
        lock.unlock()
        if let observer = configObserver { NotificationCenter.default.removeObserver(observer) }
        configObserver = nil

        if #available(macOS 13.0, *), let system = activeSystem as? OfficeKitSystemAudioCapture {
            system.stop()
        }

        shutDown(activeEngine)

        lock.lock()
        let didOverflow = overflowed
        let didFailConversion = conversionFailed
        let hasSamples = !samples.isEmpty
        lock.unlock()

        if didOverflow { return 4 }
        if didFailConversion { return 3 }
        guard activeEngine != nil else { return 1 }
        return hasSamples ? 0 : 5
    }

    /// Closes a warm, idle microphone. `token` nil closes it whatever started the warm period
    /// (dictation turned off, a meeting starting); a timer passes its own token so a newer warm
    /// period is left alone.
    func releaseWarmMicrophone(token: UInt64?) {
        lifecycleLock.withLock { releaseWarmMicrophoneLocked(token: token) }
    }

    /// Wall-clock deadline: a Mac that sleeps does not stretch the warm period.
    private func scheduleWarmRelease(token: UInt64, seconds: Int32) {
        DispatchQueue.global().asyncAfter(wallDeadline: .now() + Double(seconds)) { [weak self] in
            self?.releaseWarmMicrophone(token: token)
        }
    }

    /// Keep mic ready changed in Settings: Close at once releases a warm microphone now; another
    /// hold restarts the warm period from now (the old timer's token no longer matches).
    func warmHoldChanged(to seconds: Int32) {
        lifecycleLock.withLock {
            lock.lock()
            let action = dictationWarmHoldChangeAction(warmIdle: warmIdle, newSeconds: seconds)
            switch action {
            case .nothing:
                lock.unlock()
            case .releaseNow:
                lock.unlock()
                releaseWarmMicrophoneLocked(token: nil)
            case .rearm(let newSeconds):
                warmToken &+= 1
                let token = warmToken
                lock.unlock()
                scheduleWarmRelease(token: token, seconds: newSeconds)
            }
        }
    }

    /// Main thread, just before the ready tick plays: start the tick guard.
    func noteReadyTick(atUptime uptime: Double) {
        lock.lock()
        readyTickUptime = uptime
        lock.unlock()
    }

    /// Whether a buffer's sound counts for "heard sound" and silence decisions: never within the
    /// tick guard, so the ready tick picked up by the microphone is not taken for speech.
    func countsAsHeard(hasSignal: Bool, atUptime uptime: Double) -> Bool {
        lock.lock()
        defer { lock.unlock() }
        return heardLocked(hasSignal: hasSignal, atUptime: uptime).heard
    }

    /// `countsAsHeard` for a caller already holding `lock`; also says whether the tick guard is on,
    /// which the tap uses for its silence decisions.
    private func heardLocked(hasSignal: Bool, atUptime uptime: Double) -> (heard: Bool, withinTickGuard: Bool) {
        let withinTickGuard = dictationReadyTickGuardActive(now: uptime, tickPlayedAt: readyTickUptime)
        return (hasSignal && !withinTickGuard, withinTickGuard)
    }

    /// The audio tap's per-buffer decision, `lock` held: marks the buffer received and the first real
    /// sound heard. The ready tick is quiet but the microphone can hear it, so within the tick guard
    /// a buffer counts neither as heard sound nor as voice activity.
    private func tapDecisionLocked(energy: Float, frameCount: Int, atUptime uptime: Double) -> DictationTapDecision {
        let (hasSignal, withinTickGuard) = heardLocked(hasSignal: dictationBufferHasSignal(energy: energy), atUptime: uptime)
        receivedBuffer = true
        // The first real sound of a dictation is when the person can start speaking.
        let firstSignal = dictationFirstSignal(
            hasSignal: hasSignal, alreadyHeard: heardSignal, dictationActive: dictationActive, meetingMode: isMeetingMode)
        if hasSignal { heardSignal = true }
        let rms = energy.isFinite && frameCount > 0 ? sqrt(energy / Float(frameCount)) : 0
        return DictationTapDecision(
            hasSignal: hasSignal, firstSignal: firstSignal,
            countsAsVoice: rms >= voiceActivityRmsThreshold && !withinTickGuard, rms: rms)
    }

    /// The tap's decision for one buffer, for the native tests (QA-3); updates state like the tap does.
    func tapDecision(energy: Float, frameCount: Int, atUptime uptime: Double) -> DictationTapDecision {
        lock.lock()
        defer { lock.unlock() }
        return tapDecisionLocked(energy: energy, frameCount: frameCount, atUptime: uptime)
    }

    /// True unless a warm engine exists that can no longer deliver audio.
    private func warmEngineStillUsable() -> Bool {
        lock.lock()
        let warmEngine = warmIdle ? engine : nil
        lock.unlock()
        guard let warmEngine else { return true }
        if warmEngine === standInEngine { return true }
        return warmEngine.isRunning && dictationHasDefaultAudioInput()
    }

    /// Stops an engine this capture no longer holds (lifecycle lock held).
    private func shutDown(_ activeEngine: AVAudioEngine?) {
        guard let activeEngine else { return }
        if activeEngine === standInEngine {
            standInEngine = nil
            return
        }
        activeEngine.inputNode.removeTap(onBus: 0)
        activeEngine.stop()
    }

    /// Test seam (QA-1, QA-2): makes the capture warm and idle with a never-started stand-in engine,
    /// as `stopLocked` leaves it after a dictation that heard sound, so the native tests drive the real
    /// start, hold-change and release paths. Returns the warm period's token.
    @discardableResult
    func warmForTesting() -> UInt64 {
        lifecycleLock.withLock {
            releaseWarmMicrophoneLocked(token: nil)
            lock.lock()
            defer { lock.unlock() }
            guard engine == nil else { return warmToken }
            let standIn = AVAudioEngine()
            standInEngine = standIn
            engine = standIn
            warmIdle = true
            dictationActive = false
            heardSignal = false
            readyTickUptime = nil
            warmToken &+= 1
            return warmToken
        }
    }

    /// Test seam: a meeting recording that is running on a never-started stand-in engine.
    func meetingForTesting(systemAudio: Bool) {
        lifecycleLock.withLock {
            releaseWarmMicrophoneLocked(token: nil)
            lock.lock()
            defer { lock.unlock() }
            let standIn = AVAudioEngine()
            standInEngine = standIn
            engine = standIn
            clearSamplesLocked(keepingCapacity: true)
            overflowed = false
            conversionFailed = false
            receivedBuffer = true
            dictationActive = true
            isMeetingMode = true
            meetingAligner = systemAudio ? MeetingAudioAligner() : nil
            lastMicrophoneBufferUptime = ProcessInfo.processInfo.systemUptime
            lastSystemBufferUptime = lastMicrophoneBufferUptime
        }
    }

    /// Test seam: hands `consume` a buffer that is already 16 kHz mono.
    func consumeForTesting(_ input: [Float]) {
        guard let format = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: dictationSampleRate, channels: 1, interleaved: false),
              let converter = AVAudioConverter(from: format, to: format),
              let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(input.count)),
              let channel = buffer.floatChannelData?[0] else { fatalError("The test buffer could not be made") }
        buffer.frameLength = AVAudioFrameCount(input.count)
        for (index, sample) in input.enumerated() { channel[index] = sample }
        consume(buffer, converter: converter, outputFormat: format)
    }

    /// What the native tests read back after driving the real paths.
    var stateForTesting: (warmIdle: Bool, holdsEngine: Bool, warmToken: UInt64, dictationActive: Bool) {
        lock.lock()
        defer { lock.unlock() }
        return (warmIdle, engine != nil, warmToken, dictationActive)
    }

    private func releaseWarmMicrophoneLocked(token: UInt64?) {
        lock.lock()
        guard dictationWarmReleaseApplies(
            warmIdle: warmIdle, token: token, currentToken: warmToken,
            dictationActive: dictationActive, coachActive: coachActive) else {
            lock.unlock()
            return
        }
        warmIdle = false
        warmToken &+= 1
        let activeEngine = engine
        engine = nil
        lock.unlock()
        if let observer = configObserver { NotificationCenter.default.removeObserver(observer) }
        configObserver = nil
        shutDown(activeEngine)
    }

    private func stopAll() -> Int32 {
        lifecycleLock.withLock {
            lock.lock()
            coachActive = false
            coachAttachedByDictation = false
            for index in coachWindowSamples.indices { coachWindowSamples[index] = 0.0 }
            coachWindowSamples.removeAll(keepingCapacity: false)
            coachWindowVoiceSeconds = 0
            if engine != nil { dictationActive = true }
            lock.unlock()
            return stopLocked(waitForFirstBuffer: true)
        }
    }

    func startCoach() -> Int32 {
        lifecycleLock.withLock { startCoachLocked() }
    }

    private func startCoachLocked() -> Int32 {
        lock.lock()
        if coachActive {
            lock.unlock()
            return 0
        }
        if engine != nil {
            // Listen In takes over a warm microphone; it closes it when it ends.
            warmIdle = false
            coachActive = true
            coachVoiceSeconds = 0
            coachWindowVoiceSeconds = 0
            coachWindowSamples.removeAll(keepingCapacity: true)
            lock.unlock()
            return 0
        }
        lock.unlock()
        let code = start()
        guard code == 0 else { return code }
        lock.lock()
        coachActive = true
        coachVoiceSeconds = 0
        coachWindowVoiceSeconds = 0
        coachWindowSamples.removeAll(keepingCapacity: true)
        dictationActive = false
        clearSamplesLocked(keepingCapacity: true)
        lock.unlock()
        return 0
    }

    /// Coaching for the length of a dictation that is already recording; ends when it ends.
    func startCoachForDictation() -> Int32 {
        lifecycleLock.withLock {
            lock.lock()
            defer { lock.unlock() }
            if coachActive { return 0 }
            guard dictationCoachCanAttach(engineRunning: engine != nil, dictationActive: dictationActive, coachActive: coachActive),
                  !isMeetingMode else { return 1 }
            coachActive = true
            coachAttachedByDictation = true
            coachVoiceSeconds = 0
            coachWindowVoiceSeconds = 0
            coachWindowSamples.removeAll(keepingCapacity: true)
            return 0
        }
    }

    /// Coaching for the length of a meeting recording that is already running. It listens to the
    /// microphone only: system audio reaches the recording through appendExternalSamples and never
    /// the coach window. Ends when the recording ends.
    func startCoachForMeeting() -> Int32 {
        lifecycleLock.withLock {
            lock.lock()
            defer { lock.unlock() }
            // 2: a coach session (Listen In) already owns the window, so this call did not join it.
            if coachActive { return 2 }
            guard dictationCoachCanAttach(engineRunning: engine != nil, dictationActive: dictationActive, coachActive: coachActive),
                  isMeetingMode else { return 1 }
            coachActive = true
            coachAttachedByDictation = true
            coachVoiceSeconds = 0
            coachWindowVoiceSeconds = 0
            coachWindowSamples.removeAll(keepingCapacity: true)
            return 0
        }
    }

    func stopCoach() -> Int32 {
        lifecycleLock.withLock { stopCoachLocked() }
    }

    private func stopCoachLocked() -> Int32 {
        lock.lock()
        guard coachActive else { lock.unlock(); return 1 }
        coachActive = false
        coachAttachedByDictation = false
        for index in coachWindowSamples.indices { coachWindowSamples[index] = 0.0 }
        coachWindowSamples.removeAll(keepingCapacity: false)
        coachWindowVoiceSeconds = 0
        if dictationCaptureHasActiveOwner(coachActive: false, dictationActive: dictationActive) {
            lock.unlock()
            return 0
        }
        let activeEngine = engine
        engine = nil
        warmIdle = false
        let activeSystem = systemAudioCapture
        systemAudioCapture = nil
        isMeetingMode = false
        lock.unlock()
        if let observer = configObserver { NotificationCenter.default.removeObserver(observer) }
        configObserver = nil
        if #available(macOS 13.0, *), let system = activeSystem as? OfficeKitSystemAudioCapture { system.stop() }
        shutDown(activeEngine)
        lock.lock()
        clearSamplesLocked(keepingCapacity: false)
        overflowed = false
        conversionFailed = false
        lock.unlock()
        return 0
    }

    func coachSpeechSeconds() -> Double {
        lock.lock()
        defer { lock.unlock() }
        return coachVoiceSeconds
    }

    func isCoachActive() -> Bool {
        lock.lock()
        defer { lock.unlock() }
        return coachActive
    }

    func drainCoachWindow(
        into destination: UnsafeMutablePointer<Float>?,
        capacity: UInt64,
        speechSeconds: UnsafeMutablePointer<Double>?
    ) -> UInt64 {
        lock.lock()
        defer { lock.unlock() }
        guard let destination, let capacity = Int(exactly: capacity),
              dictationCoachWindowShouldDrain(
                sampleCount: coachWindowSamples.count,
                minimum: coachWindowMinimum,
                maximum: coachWindowLimit,
                capacity: capacity,
                coachActive: coachActive,
                dictationActive: dictationActive
              )
        else { return 0 }
        let count = coachWindowSamples.count
        coachWindowSamples.withUnsafeBufferPointer { source in
            guard let base = source.baseAddress else { return }
            destination.update(from: base, count: count)
        }
        speechSeconds?.pointee = coachWindowVoiceSeconds
        for index in coachWindowSamples.indices { coachWindowSamples[index] = 0.0 }
        coachWindowSamples.removeAll(keepingCapacity: true)
        coachWindowVoiceSeconds = 0
        return UInt64(count)
    }

    func coachWindowSampleCount() -> UInt64 {
        lock.lock()
        defer { lock.unlock() }
        guard dictationCoachWindowShouldDrain(
            sampleCount: coachWindowSamples.count,
            minimum: coachWindowMinimum,
            maximum: coachWindowLimit,
            capacity: coachWindowLimit,
            coachActive: coachActive,
            dictationActive: dictationActive
        ) else { return 0 }
        return UInt64(coachWindowSamples.count)
    }

    func appendExternalSamples(_ external: [Float]) {
        lock.lock()
        defer { lock.unlock() }
        // No aligner means no recording wants this Mac's audio, such as a buffer that lands after Stop.
        guard let waiting = meetingAligner?.waiting(addingSystem: external.count) else { return }
        lastSystemBufferUptime = ProcessInfo.processInfo.systemUptime
        guard samples.count + waiting <= Self.meetingSampleLimit else { return }
        if let ready = meetingAligner?.addSystem(external.map(Self.cleanSample)) { appendLocked(ready) }
    }

    private static func cleanSample(_ sample: Float) -> Float {
        sample.isFinite ? max(-1.0, min(1.0, sample)) : 0
    }

    func copySamples(into destination: UnsafeMutablePointer<Float>?, capacity: UInt64) -> UInt64 {
        guard let destination, capacity > 0 else { return 0 }
        lock.lock()
        defer { lock.unlock() }
        let count = min(samples.count, Int(min(capacity, UInt64(Int.max))))
        samples.withUnsafeBufferPointer { source in
            guard let base = source.baseAddress else { return }
            destination.update(from: base, count: count)
        }
        return UInt64(count)
    }

    func copySamples(from offset: UInt64, into destination: UnsafeMutablePointer<Float>?, capacity: UInt64) -> UInt64 {
        guard let destination, capacity > 0 else { return 0 }
        lock.lock()
        defer { lock.unlock() }
        let start = min(samples.count, Int(min(offset, UInt64(Int.max))))
        let count = min(samples.count - start, Int(min(capacity, UInt64(Int.max))))
        guard count > 0 else { return 0 }
        samples.withUnsafeBufferPointer { source in
            guard let base = source.baseAddress else { return }
            destination.update(from: base.advanced(by: start), count: count)
        }
        return UInt64(count)
    }

    /// Moves the oldest audio of a meeting out, both sides. Without this Mac's audio, `system` gets silence.
    func drainMeeting(
        microphone: UnsafeMutablePointer<Float>?, system: UnsafeMutablePointer<Float>?, capacity: UInt64
    ) -> UInt64 {
        guard let microphone, let system, capacity > 0 else { return 0 }
        lock.lock()
        defer { lock.unlock() }
        let count = min(samples.count, Int(min(capacity, UInt64(Int.max))))
        for index in 0..<count {
            microphone[index] = samples[index]
            samples[index] = 0
        }
        samples.removeFirst(count)
        let paired = min(count, systemSamples.count)
        for index in 0..<count { system[index] = index < paired ? systemSamples[index] : 0 }
        for index in 0..<paired { systemSamples[index] = 0 }
        systemSamples.removeFirst(paired)
        return UInt64(count)
    }

    func sampleCount() -> UInt64 {
        lock.lock()
        defer { lock.unlock() }
        return UInt64(samples.count)
    }

    func clear() {
        lock.lock()
        clearSamplesLocked(keepingCapacity: false)
        overflowed = false
        conversionFailed = false
        lock.unlock()
    }

    private func consume(
        _ inputBuffer: AVAudioPCMBuffer,
        converter: AVAudioConverter,
        outputFormat: AVAudioFormat
    ) {
        // A warm, idle microphone has no owner: its audio is dropped unread, before any conversion,
        // and drives no meter, no voice activity and no samples.
        lock.lock()
        let owned = dictationCaptureHasActiveOwner(coachActive: coachActive, dictationActive: dictationActive)
        lock.unlock()
        guard owned else { return }
        let ratio = outputFormat.sampleRate / inputBuffer.format.sampleRate
        let capacity = AVAudioFrameCount(ceil(Double(inputBuffer.frameLength) * ratio) + 32)
        guard capacity > 0,
              let outputBuffer = AVAudioPCMBuffer(pcmFormat: outputFormat, frameCapacity: capacity) else {
            markConversionFailure()
            return
        }

        var suppliedInput = false
        var conversionError: NSError?
        let status = converter.convert(to: outputBuffer, error: &conversionError) { _, inputStatus in
            guard !suppliedInput else {
                inputStatus.pointee = .noDataNow
                return nil
            }
            suppliedInput = true
            inputStatus.pointee = .haveData
            return inputBuffer
        }
        guard conversionError == nil,
              status != .error,
              let channel = outputBuffer.floatChannelData?[0] else {
            markConversionFailure()
            return
        }

        let frameCount = Int(outputBuffer.frameLength)
        guard frameCount > 0 else { return }
        let energy = UnsafeBufferPointer(start: channel, count: frameCount).reduce(Float(0)) { $0 + $1 * $1 }
        let uptime = ProcessInfo.processInfo.systemUptime
        lock.lock()
        let decision = tapDecisionLocked(energy: energy, frameCount: frameCount, atUptime: uptime)
        lock.unlock()
        if decision.firstSignal { OfficeKitDictationOverlay.shared.listening() }
        let rms = decision.rms
        if energy.isFinite { OfficeKitDictationOverlay.shared.level(rms) }
        lock.lock()
        if decision.countsAsVoice {
            lastVoiceActivityUptime = uptime
            if coachActive { coachVoiceSeconds += Double(frameCount) / dictationSampleRate }
        }
        if coachActive && (!dictationActive || isMeetingMode) {
            if coachWindowSamples.count + frameCount > coachWindowLimit {
                for index in coachWindowSamples.indices { coachWindowSamples[index] = 0.0 }
                coachWindowSamples.removeAll(keepingCapacity: true)
                coachWindowVoiceSeconds = 0
            }
            if rms >= voiceActivityRmsThreshold {
                coachWindowVoiceSeconds += Double(frameCount) / dictationSampleRate
            }
            for sample in UnsafeBufferPointer(start: channel, count: frameCount) {
                coachWindowSamples.append(sample.isFinite ? max(-1.0, min(1.0, sample)) : 0.0)
            }
        }
        guard dictationActive else { lock.unlock(); return }
        if isMeetingMode {
            lastMicrophoneBufferUptime = uptime
            // The recorder empties this several times a second. If it ever stalls for minutes, the newest audio is
            // dropped rather than the recording ended. What the aligner still holds is added at Stop, so it counts.
            if samples.count + (meetingAligner?.waiting(addingMicrophone: frameCount) ?? frameCount) <= Self.meetingSampleLimit {
                let clean = UnsafeBufferPointer(start: channel, count: frameCount).map(Self.cleanSample)
                if let ready = meetingAligner?.addMicrophone(clean) { appendLocked(ready) } else { samples.append(contentsOf: clean) }
            }
            lock.unlock()
            return
        }
        if samples.count + frameCount > dictationMaxSamples {
            overflowed = true
            lock.unlock()
            DispatchQueue.main.async { [weak self] in _ = self?.stop() }
            return
        }
        let microphone = UnsafeBufferPointer(start: channel, count: frameCount)
        guard microphone.allSatisfy(\.isFinite) else {
            conversionFailed = true
            lock.unlock()
            DispatchQueue.main.async { [weak self] in _ = self?.stop() }
            return
        }
        samples.append(contentsOf: microphone.map { max(-1.0, min(1.0, $0)) })
        lock.unlock()
    }

    func signalCode() -> Int32 {
        lock.lock()
        defer { lock.unlock() }
        return dictationCaptureSignalCode(
            capturing: dictationActive && engine != nil,
            receivedBuffer: receivedBuffer,
            heardSignal: heardSignal
        )
    }

    func voiceActivityAgeSeconds() -> Double {
        lock.lock()
        defer { lock.unlock() }
        guard lastVoiceActivityUptime > 0 else { return .infinity }
        return max(0, ProcessInfo.processInfo.systemUptime - lastVoiceActivityUptime)
    }

    private func markConversionFailure() {
        lock.lock()
        // One bad buffer never ends a meeting. If they keep failing, the microphone counts as missing and is restarted.
        if isMeetingMode && dictationActive { lock.unlock(); return }
        conversionFailed = true
        let activeEngine = engine
        lock.unlock()
        DispatchQueue.main.async { [weak self] in
            _ = self?.stopAll()
            activeEngine?.stop()
        }
    }
}

@_cdecl("officekit_dictation_microphone_permission_status")
public func officekitDictationMicrophonePermissionStatus() -> Int32 {
    guard #available(macOS 14.0, *) else { return 3 }
    return currentDictationMicrophonePermissionCode()
}

@_cdecl("officekit_dictation_has_audio_input")
public func officekitDictationHasAudioInput() -> Int32 {
    dictationHasDefaultAudioInput() ? 1 : 0
}

@_cdecl("officekit_dictation_request_microphone_permission")
public func officekitDictationRequestMicrophonePermission() -> Int32 {
    guard #available(macOS 14.0, *) else { return 3 }
    let permissionCode = currentDictationMicrophonePermissionCode()
    guard permissionCode == 1 else { return permissionCode }
    OfficeKitMicrophonePermissionProbe.shared.request()
    return 1
}

@_cdecl("officekit_dictation_start_capture")
public func officekitDictationStartCapture() -> Int32 {
    OfficeKitAudioCapture.shared.start()
}

@_cdecl("officekit_dictation_capture_signal_state")
public func officekitDictationCaptureSignalState() -> Int32 {
    OfficeKitAudioCapture.shared.signalCode()
}

@_cdecl("officekit_dictation_coach_start")
public func officekitDictationCoachStart() -> Int32 {
    guard #available(macOS 14.0, *), currentDictationMicrophonePermissionCode() == 0,
          dictationHasDefaultAudioInput() else { return 2 }
    let result = OfficeKitAudioCapture.shared.startCoach()
    if result == 0 { OfficeKitDictationOverlay.shared.beginCoach() }
    return result
}

@_cdecl("officekit_dictation_coach_start_for_dictation")
public func officekitDictationCoachStartForDictation() -> Int32 {
    let result = OfficeKitAudioCapture.shared.startCoachForDictation()
    if result == 0 { OfficeKitDictationOverlay.shared.beginCoach() }
    return result
}

@_cdecl("officekit_dictation_coach_start_for_meeting")
public func officekitDictationCoachStartForMeeting() -> Int32 {
    let result = OfficeKitAudioCapture.shared.startCoachForMeeting()
    if result == 0 { OfficeKitDictationOverlay.shared.beginCoach() }
    return result
}

@_cdecl("officekit_dictation_coach_set_close_callback")
public func officekitDictationCoachSetCloseCallback(_ callback: @escaping @convention(c) () -> Void) {
    OfficeKitDictationOverlay.shared.coachCloseCallback = callback
}

@_cdecl("officekit_dictation_coach_set_menu_callback")
public func officekitDictationCoachSetMenuCallback(_ callback: @escaping @convention(c) (Int32) -> Void) {
    OfficeKitDictationOverlay.shared.coachMenuCallback = callback
}

/// The menu bar's Show / Hide Speech Coach row was clicked. Runs on the main thread, after the menu closes.
@_cdecl("officekit_dictation_coach_menu_toggle")
public func officekitDictationCoachMenuToggle() {
    DispatchQueue.main.async { OfficeKitDictationOverlay.shared.toggleCoachFromMenu() }
}

@_cdecl("officekit_dictation_coach_stop")
public func officekitDictationCoachStop() -> Int32 {
    let result = OfficeKitAudioCapture.shared.stopCoach()
    if result == 0 || result == 1 { OfficeKitDictationOverlay.shared.endCoach() }
    return result
}

@_cdecl("officekit_dictation_coach_speech_seconds")
public func officekitDictationCoachSpeechSeconds() -> Double {
    OfficeKitAudioCapture.shared.coachSpeechSeconds()
}

@_cdecl("officekit_dictation_coach_is_active")
public func officeKitDictationCoachIsActive() -> Int32 {
    OfficeKitAudioCapture.shared.isCoachActive() ? 1 : 0
}

@_cdecl("officekit_dictation_coach_drain_window")
public func officekitDictationCoachDrainWindow(
    _ destination: UnsafeMutablePointer<Float>?,
    _ capacity: UInt64,
    _ speechSeconds: UnsafeMutablePointer<Double>?
) -> UInt64 {
    OfficeKitAudioCapture.shared.drainCoachWindow(
        into: destination,
        capacity: capacity,
        speechSeconds: speechSeconds
    )
}

@_cdecl("officekit_dictation_coach_window_sample_count")
public func officekitDictationCoachWindowSampleCount() -> UInt64 {
    OfficeKitAudioCapture.shared.coachWindowSampleCount()
}

@_cdecl("officekit_dictation_coach_cue")
public func officekitDictationCoachCue(_ bytes: UnsafePointer<UInt8>?, _ length: UInt64, _ generation: UInt64) {
    guard let bytes, length > 0, length <= 512,
          let text = String(bytes: UnsafeBufferPointer(start: bytes, count: Int(length)), encoding: .utf8) else { return }
    OfficeKitDictationOverlay.shared.coachCue(text, generation: generation)
}

@_cdecl("officekit_dictation_coach_pitch_stats")
public func officekitDictationCoachPitchStats(_ medianHz: UInt16, _ rangeHz: UInt16, _ generation: UInt64) {
    OfficeKitDictationOverlay.shared.coachPitchStats(
        medianHz: medianHz,
        rangeHz: rangeHz,
        generation: generation
    )
}

@_cdecl("officekit_dictation_coach_pace")
public func officekitDictationCoachPace(_ paceWpm: UInt16, _ targetMin: UInt16, _ targetMax: UInt16, _ generation: UInt64) {
    OfficeKitDictationOverlay.shared.coachPace(
        paceWpm: paceWpm,
        targetMin: targetMin,
        targetMax: targetMax,
        generation: generation
    )
}

@_cdecl("officekit_dictation_coach_overlay_configure")
public func officekitDictationCoachOverlayConfigure(_ placement: Int32, _ visible: Int32) {
    OfficeKitDictationOverlay.shared.configure(placement: placement, visible: visible != 0)
}

@_cdecl("officekit_dictation_stop_capture")
public func officekitDictationStopCapture() -> Int32 {
    OfficeKitAudioCapture.shared.stop()
}

/// Settings › Dictation: Ready sound (0 off, 1 on) and Keep mic ready (one of 0, 1, 2, 5, 30 s).
/// Returns 0 when taken, -1 (and nothing changes) for any other value. A warm microphone follows
/// the new hold at once.
@_cdecl("officekit_dictation_set_mic_ready")
public func officekitDictationSetMicReady(_ readySound: Int32, _ keepSeconds: Int32) -> Int32 {
    guard readySound == 0 || readySound == 1,
          DictationMicReadySettings.shared.apply(readySound: readySound == 1, holdSeconds: keepSeconds) else { return -1 }
    OfficeKitAudioCapture.shared.warmHoldChanged(to: keepSeconds)
    return 0
}

/// Closes the microphone kept warm after a dictation, at once (dictation turned off).
@_cdecl("officekit_dictation_release_warm_microphone")
public func officekitDictationReleaseWarmMicrophone() {
    OfficeKitAudioCapture.shared.releaseWarmMicrophone(token: nil)
}

/// Ends a capture known to be silent at once (no first-buffer grace) and drops its samples.
@_cdecl("officekit_dictation_discard_silent_capture")
public func officekitDictationDiscardSilentCapture() {
    _ = OfficeKitAudioCapture.shared.stop(waitForFirstBuffer: false)
    OfficeKitAudioCapture.shared.clear()
}

@_cdecl("officekit_dictation_sample_count")
public func officekitDictationSampleCount() -> UInt64 {
    OfficeKitAudioCapture.shared.sampleCount()
}

/// Writes the bundle ids of the apps that are capturing microphone input right now, one per line.
/// It reads CoreAudio's process list only: no audio is opened and nothing is recorded.
/// Returns the byte count written, or 0 when none is capturing or the system cannot say (before macOS 14.4).
@_cdecl("officekit_call_input_bundles")
public func officekitCallInputBundles(_ buffer: UnsafeMutablePointer<CChar>?, _ capacity: Int32) -> Int32 {
    guard let buffer, capacity > 1 else { return 0 }
    guard #available(macOS 14.4, *) else { return 0 }
    let system = AudioObjectID(kAudioObjectSystemObject)
    var listAddress = AudioObjectPropertyAddress(
        mSelector: kAudioHardwarePropertyProcessObjectList,
        mScope: kAudioObjectPropertyScopeGlobal,
        mElement: kAudioObjectPropertyElementMain)
    var size: UInt32 = 0
    guard AudioObjectGetPropertyDataSize(system, &listAddress, 0, nil, &size) == noErr, size > 0 else { return 0 }
    var processes = [AudioObjectID](repeating: 0, count: Int(size) / MemoryLayout<AudioObjectID>.size)
    guard AudioObjectGetPropertyData(system, &listAddress, 0, nil, &size, &processes) == noErr else { return 0 }
    var bundles: [String] = []
    for process in processes {
        var runningAddress = AudioObjectPropertyAddress(
            mSelector: kAudioProcessPropertyIsRunningInput,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain)
        var running: UInt32 = 0
        var runningSize = UInt32(MemoryLayout<UInt32>.size)
        guard AudioObjectGetPropertyData(process, &runningAddress, 0, nil, &runningSize, &running) == noErr, running != 0 else { continue }
        var bundleAddress = AudioObjectPropertyAddress(
            mSelector: kAudioProcessPropertyBundleID,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain)
        var bundle: Unmanaged<CFString>?
        var bundleSize = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
        if AudioObjectGetPropertyData(process, &bundleAddress, 0, nil, &bundleSize, &bundle) == noErr,
           let name = bundle?.takeRetainedValue() {
            bundles.append(name as String)
        }
    }
    let bytes = Array(bundles.joined(separator: "\n").utf8.prefix(Int(capacity) - 1))
    for (index, byte) in bytes.enumerated() { buffer[index] = CChar(bitPattern: byte) }
    buffer[bytes.count] = 0
    return Int32(bytes.count)
}

/// Writes the UTF-8 name of the Mac's current default input device, with no terminator; a name longer
/// than the buffer is cut (the caller decodes lossily). Returns the byte count, or 0 when there is no
/// input or its name cannot be read.
@_cdecl("officekit_dictation_default_input_name")
public func officekitDictationDefaultInputName(_ buffer: UnsafeMutablePointer<UInt8>?, _ capacity: Int32) -> Int32 {
    guard let buffer, capacity > 0, let device = dictationDefaultAudioInputDevice() else { return 0 }
    var nameAddress = AudioObjectPropertyAddress(
        mSelector: kAudioObjectPropertyName,
        mScope: kAudioObjectPropertyScopeGlobal,
        mElement: kAudioObjectPropertyElementMain)
    var name: Unmanaged<CFString>?
    var nameSize = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
    guard AudioObjectGetPropertyData(device, &nameAddress, 0, nil, &nameSize, &name) == noErr,
          let value = name?.takeRetainedValue() else { return 0 }
    let bytes = Array((value as String).utf8.prefix(Int(capacity)))
    for (index, byte) in bytes.enumerated() { buffer[index] = byte }
    return Int32(bytes.count)
}

@_cdecl("officekit_dictation_voice_activity_age_seconds")
public func officekitDictationVoiceActivityAgeSeconds() -> Double {
    OfficeKitAudioCapture.shared.voiceActivityAgeSeconds()
}

@_cdecl("officekit_dictation_copy_samples")
public func officekitDictationCopySamples(
    _ destination: UnsafeMutablePointer<Float>?,
    _ capacity: UInt64
) -> UInt64 {
    OfficeKitAudioCapture.shared.copySamples(into: destination, capacity: capacity)
}

@_cdecl("officekit_dictation_copy_samples_range")
public func officekitDictationCopySamplesRange(
    _ destination: UnsafeMutablePointer<Float>?,
    _ offset: UInt64,
    _ capacity: UInt64
) -> UInt64 {
    OfficeKitAudioCapture.shared.copySamples(from: offset, into: destination, capacity: capacity)
}

@_cdecl("officekit_dictation_start_meeting_capture")
public func officekitDictationStartMeetingCapture(_ captureSystemAudio: Int32) -> Int32 {
    OfficeKitAudioCapture.shared.start(meetingMode: true, captureSystemAudio: captureSystemAudio != 0)
}

@_cdecl("officekit_dictation_drain_meeting")
public func officekitDictationDrainMeeting(
    _ microphone: UnsafeMutablePointer<Float>?,
    _ system: UnsafeMutablePointer<Float>?,
    _ capacity: UInt64
) -> UInt64 {
    OfficeKitAudioCapture.shared.drainMeeting(microphone: microphone, system: system, capacity: capacity)
}

@_cdecl("officekit_dictation_meeting_source_age")
public func officekitDictationMeetingSourceAge(_ source: Int32) -> Double {
    OfficeKitAudioCapture.shared.meetingSourceAge(source, atUptime: ProcessInfo.processInfo.systemUptime)
}

@_cdecl("officekit_dictation_restart_meeting_source")
public func officekitDictationRestartMeetingSource(_ source: Int32) -> Int32 {
    OfficeKitAudioCapture.shared.restartMeetingSource(source)
}

@_cdecl("officekit_dictation_screen_recording_permission_status")
public func officekitDictationScreenRecordingPermissionStatus() -> Int32 {
    CGPreflightScreenCaptureAccess() ? 0 : 1
}

@_cdecl("officekit_dictation_request_screen_recording_permission")
public func officekitDictationRequestScreenRecordingPermission() -> Int32 {
    CGRequestScreenCaptureAccess() ? 0 : 1
}

@_cdecl("officekit_dictation_clear_samples")
public func officekitDictationClearSamples() {
    OfficeKitAudioCapture.shared.clear()
}

@_cdecl("officekit_dictation_accessibility_status")
public func officekitDictationAccessibilityStatus() -> Int32 {
    OfficeKitFunctionKeyMonitor.shared.accessibilityStatus()
}

@_cdecl("officekit_dictation_request_accessibility_permission")
public func officekitDictationRequestAccessibilityPermission() -> Int32 {
    OfficeKitFunctionKeyMonitor.shared.requestAccessibility()
}

@_cdecl("officekit_dictation_start_hotkey_monitor")
public func officekitDictationStartHotkeyMonitor(
    _ keyID: Int32,
    _ keyCode: Int32,
    _ modifierMask: Int32
) -> Int32 {
    OfficeKitFunctionKeyMonitor.shared.start(keyID: keyID, keyCode: keyCode, modifierMask: modifierMask)
}

@_cdecl("officekit_dictation_stop_hotkey_monitor")
public func officekitDictationStopHotkeyMonitor() {
    OfficeKitFunctionKeyMonitor.shared.stop()
}

@_cdecl("officekit_dictation_hotkey_key_pressed")
public func officekitDictationHotkeyKeyPressed() -> Int32 {
    OfficeKitFunctionKeyMonitor.shared.isKeyPressed()
}

@_cdecl("officekit_dictation_paste_text")
public func officekitDictationPasteText(_ bytes: UnsafePointer<UInt8>?, _ length: UInt64) -> Int32 {
    guard let bytes, length > 0, length <= UInt64(dictationMaxPasteBytes) else { return 2 }
    let textBytes = UnsafeBufferPointer(start: bytes, count: Int(length))
    guard let text = String(bytes: textBytes, encoding: .utf8) else { return 2 }
    let operation = { OfficeKitTranscriptPaster.shared.paste(text) }
    return Thread.isMainThread ? operation() : DispatchQueue.main.sync(execute: operation)
}

@_cdecl("officekit_dictation_paste_session")
public func officekitDictationPasteSession(_ bytes: UnsafePointer<UInt8>?, _ length: UInt64, _ generation: UInt64) -> Int32 {
    guard let bytes, length > 0, length <= UInt64(dictationMaxPasteBytes),
          let text = String(bytes: UnsafeBufferPointer(start: bytes, count: Int(length)), encoding: .utf8) else { return 2 }
    let operation = {
        guard generation == 0 || OfficeKitDictationOverlay.shared.valid(generation) else { return Int32(3) }
        let target = generation == 0 ? nil : OfficeKitDictationOverlay.shared.pasteTarget(generation)
        guard generation == 0 || target != nil else { return Int32(3) }
        let result = OfficeKitTranscriptPaster.shared.paste(text, expectedPID: target)
        if generation != 0 { OfficeKitDictationOverlay.shared.finish(generation) }
        return result
    }
    return Thread.isMainThread ? operation() : DispatchQueue.main.sync(execute: operation)
}
