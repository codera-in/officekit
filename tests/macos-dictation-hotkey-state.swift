import Foundation
import AVFoundation
import CoreAudio
import AppKit

func officekitDictationOverlayTranscriptText(_ text: String, _ generation: UInt64) {
    let bytes = Array(text.utf8)
    bytes.withUnsafeBufferPointer { officekitDictationOverlayTranscript($0.baseAddress, UInt64($0.count), generation) }
}

func officekitDictationOverlayFailText(_ text: String, _ generation: UInt64) {
    let bytes = Array(text.utf8)
    bytes.withUnsafeBufferPointer { officekitDictationOverlayFail($0.baseAddress, UInt64($0.count), generation) }
}

func captureLifecycleLockSerializesCompetingCallers() -> Bool {
    let lifecycleLock = DictationCaptureLifecycleLock()
    let stateLock = NSLock()
    let firstEntered = DispatchSemaphore(value: 0)
    let contenderAtLock = DispatchSemaphore(value: 0)
    let contenderEntered = DispatchSemaphore(value: 0)
    let releaseFirst = DispatchSemaphore(value: 0)
    let group = DispatchGroup()
    var activeCallers = 0
    var maximumCallers = 0
    var engineExists = false
    var engineConstructions = 0

    group.enter()
    DispatchQueue.global().async {
        lifecycleLock.withLock {
            stateLock.lock()
            activeCallers += 1
            maximumCallers = max(maximumCallers, activeCallers)
            if !engineExists {
                engineExists = true
                engineConstructions += 1
            }
            stateLock.unlock()
            firstEntered.signal()
            _ = releaseFirst.wait(timeout: .now() + 2)
            stateLock.lock()
            activeCallers -= 1
            stateLock.unlock()
        }
        group.leave()
    }

    guard firstEntered.wait(timeout: .now() + 2) == .success else {
        releaseFirst.signal()
        _ = group.wait(timeout: .now() + 2)
        return false
    }

    group.enter()
    DispatchQueue.global().async {
        contenderAtLock.signal()
        lifecycleLock.withLock {
            stateLock.lock()
            activeCallers += 1
            maximumCallers = max(maximumCallers, activeCallers)
            if !engineExists {
                engineExists = true
                engineConstructions += 1
            }
            stateLock.unlock()
            contenderEntered.signal()
            stateLock.lock()
            activeCallers -= 1
            stateLock.unlock()
        }
        group.leave()
    }

    guard contenderAtLock.wait(timeout: .now() + 2) == .success else {
        releaseFirst.signal()
        _ = group.wait(timeout: .now() + 2)
        return false
    }
    let enteredBeforeRelease = contenderEntered.wait(timeout: .now() + 0.1) == .success
    releaseFirst.signal()
    let enteredAfterRelease = enteredBeforeRelease || contenderEntered.wait(timeout: .now() + 2) == .success
    let callsFinished = group.wait(timeout: .now() + 2) == .success
    stateLock.lock()
    let oneEngine = engineConstructions == 1
    let serialized = maximumCallers == 1
    stateLock.unlock()
    return !enteredBeforeRelease && enteredAfterRelease && callsFinished && oneEngine && serialized
}

@main
struct MacOSDictationHotkeyStateTests {
    static func main() {
        require(dictationPasteTargetMatches(expectedPID: 42, currentPID: 42), "Paste may target the captured app")
        require(!dictationPasteTargetMatches(expectedPID: 42, currentPID: 43), "An app switch must suppress paste")
        require(!dictationPasteTargetMatches(expectedPID: 42, currentPID: nil), "Missing foreground target must suppress paste")
        require(dictationPasteTargetMatches(expectedPID: nil, currentPID: 43), "Explicit manual paste targets the current app")
        require(screenshotShortcutMatches(keyCode: 22, flags: [.command, .shift], isRepeat: false, choice: 1), "Command Shift 6 must trigger capture")
        require(screenshotShortcutMatches(keyCode: 1, flags: [.control, .shift], isRepeat: false, choice: 2), "Control Shift S must trigger capture")
        require(!screenshotShortcutMatches(keyCode: 22, flags: [.command], isRepeat: false, choice: 1), "Incomplete shortcut must not capture")
        require(!screenshotShortcutMatches(keyCode: 22, flags: [.command, .shift, .option], isRepeat: false, choice: 1), "Extra modifiers must not capture")
        require(!screenshotShortcutMatches(keyCode: 22, flags: [.command, .shift], isRepeat: true, choice: 1), "Held shortcut must not repeat capture")
        require(!screenshotShortcutMatches(keyCode: 22, flags: [.command, .shift], isRepeat: false, choice: 0), "Disabled shortcut must not capture")
        officekitDictationCoachOverlayConfigure(0, 0) // built, never shown: the tests must not cover the screen
        let first = officekitDictationOverlayBegin()
        require(officekitDictationOverlayValid(first) == 1, "New recording must be active")
        officekitDictationOverlayCancel()
        require(officekitDictationOverlayValid(first) == 0, "Escape must invalidate the recording")
        let second = officekitDictationOverlayBegin()
        require(second != first && officekitDictationOverlayValid(first) == 0, "New recording must never authorize an old result")
        officekitDictationOverlayProcessing(second)
        officekitDictationOverlayCancel()
        require(officekitDictationOverlayValid(second) == 0, "Cancellation during processing must suppress paste")
        let third = officekitDictationOverlayBegin()
        officekitDictationOverlayFinish(second)
        require(officekitDictationOverlayValid(third) == 1, "Old completion must not dismiss a new session")
        officekitDictationOverlayFinish(third)
        require(officekitDictationOverlayValid(third) == 0, "Finished sessions must reject another paste")
        // P-001: key down must not say Listening before the microphone delivers sound.
        require(dictationOverlayStartingText == "Getting mic ready…", "The warming pill says the mic is getting ready")
        require(dictationOverlayListeningText == "Listening — speak now", "The ready state tells the person to speak now")
        require(officekitDictationSetMicReady(0, 2) == 0, "Ready sound off, 2 s hold is accepted")
        let ticksBefore = dictationOverlayReadyTickCount()
        let starting = officekitDictationOverlayBegin()
        require(dictationOverlayShownText() == "Getting mic ready…", "Key down shows the warming pill, not Listening")
        require(dictationCapsuleStage(shownText: dictationOverlayShownText(), processing: false) == .warming, "Key down shows the small warming capsule")
        require(dictationOverlayShownText() != dictationOverlayListeningText, "The overlay never shows ready before the first signal")
        dictationOverlayMicrophoneLive()
        require(dictationOverlayShownText() == "Listening — speak now", "The first real sound switches the overlay to ready")
        require(dictationCapsuleStage(shownText: dictationOverlayShownText(), processing: false) == .listening, "The ready state is the live bars")
        require(dictationOverlayReadyTickCount() == ticksBefore, "The ready sound is off by default")
        officekitDictationOverlayTranscriptText("partial words", starting)
        dictationOverlayMicrophoneLive()
        require(dictationOverlayShownText() == "partial words", "A late Listening must never replace a preview transcript")
        officekitDictationOverlayCancel()
        let next = officekitDictationOverlayBegin()
        require(dictationOverlayShownText() == "Getting mic ready…", "Every new dictation starts by waiting for the microphone")
        officekitDictationOverlayFailText("No sound from the microphone", next)
        dictationOverlayMicrophoneLive()
        require(dictationOverlayShownText() == "⚠︎ No sound from the microphone", "A late first sound must not hide the failure")
        officekitDictationOverlayCancel()
        dictationOverlayMicrophoneLive()
        require(officekitDictationOverlayValid(next) == 0, "A first sound after cancel must not revive the session")
        require(dictationFirstSignal(hasSignal: true, alreadyHeard: false, dictationActive: true, meetingMode: false), "The first real sound of a dictation flips the overlay")
        require(!dictationFirstSignal(hasSignal: true, alreadyHeard: true, dictationActive: true, meetingMode: false), "Only the first sound flips the overlay")
        require(!dictationFirstSignal(hasSignal: true, alreadyHeard: false, dictationActive: false, meetingMode: false), "Coach-only audio never touches the dictation overlay")
        require(!dictationFirstSignal(hasSignal: true, alreadyHeard: false, dictationActive: true, meetingMode: true), "Meeting recordings never touch the dictation overlay")
        require(!dictationFirstSignal(hasSignal: false, alreadyHeard: false, dictationActive: true, meetingMode: false), "Exact zeros do not count as the microphone being live")
        // CR-392 folded into CR-391: the microphone stays warm only after a normal, working dictation.
        // Mic-ready cue (MR-1 … MR-7): the warm hold is configurable, 2 s by default, 0 = close at once.
        require(dictationDefaultWarmMicrophoneSeconds == 2, "The microphone stays warm for 2 s by default (owner, 2026-12-10)")
        require(dictationWarmMicrophoneChoices == [0, 1, 2, 5, 30], "Keep mic ready offers Close at once, 1, 2, 5 and 30 s")
        for seconds: Int32 in [0, 1, 2, 5, 30] { require(dictationWarmMicrophoneSecondsIsValid(seconds), "\(seconds) s is a valid hold") }
        for seconds: Int32 in [-1, 3, 4, 10, 31, 60, Int32.max] { require(!dictationWarmMicrophoneSecondsIsValid(seconds), "\(seconds) s is rejected") }
        require(officekitDictationSetMicReady(0, 3) != 0, "An unlisted hold is refused")
        require(officekitDictationSetMicReady(2, 2) != 0, "A ready-sound flag other than 0 or 1 is refused")
        require(dictationMicReadyHoldSeconds() == 2 && !dictationMicReadySoundOn(), "A refused change keeps the saved settings")
        require(officekitDictationSetMicReady(0, 5) == 0 && dictationMicReadyHoldSeconds() == 5, "A listed hold is taken")
        require(officekitDictationSetMicReady(0, 0) == 0 && dictationMicReadyHoldSeconds() == 0, "Close at once is taken")
        require(!dictationKeepsMicrophoneWarm(holdSeconds: 0, meetingMode: false, heardSignal: true, discardingSilentCapture: false, failed: false), "Close at once never keeps the microphone warm")
        require(dictationKeepsMicrophoneWarm(holdSeconds: 2, meetingMode: false, heardSignal: true, discardingSilentCapture: false, failed: false), "A working dictation keeps the microphone warm for the next key press")
        require(!dictationKeepsMicrophoneWarm(holdSeconds: 2, meetingMode: true, heardSignal: true, discardingSilentCapture: false, failed: false), "A meeting recording never leaves the microphone open")
        require(!dictationKeepsMicrophoneWarm(holdSeconds: 2, meetingMode: false, heardSignal: false, discardingSilentCapture: false, failed: false), "A silent or dead input is released, not kept warm")
        require(!dictationKeepsMicrophoneWarm(holdSeconds: 2, meetingMode: false, heardSignal: true, discardingSilentCapture: true, failed: false), "A capture abandoned at the timeout is released at once")
        require(!dictationKeepsMicrophoneWarm(holdSeconds: 2, meetingMode: false, heardSignal: true, discardingSilentCapture: false, failed: true), "A failed capture is released at once")
        require(dictationWarmHoldChangeAction(warmIdle: true, newSeconds: 0) == .releaseNow, "Choosing Close at once releases a warm microphone at once")
        require(dictationWarmHoldChangeAction(warmIdle: true, newSeconds: 5) == .rearm(seconds: 5), "A new hold re-arms the warm period from now")
        require(dictationWarmHoldChangeAction(warmIdle: false, newSeconds: 0) == .nothing, "Nothing warm, nothing to change")
        // A cold press with Ready sound on: the pill first, then ready on the first sound, one tick.
        require(officekitDictationSetMicReady(1, 2) == 0 && dictationMicReadySoundOn(), "Ready sound can be turned on")
        let coldTicks = dictationOverlayReadyTickCount()
        let coldPress = officekitDictationOverlayBegin()
        require(dictationOverlayShownText() == dictationOverlayStartingText, "A cold press first shows the warming pill")
        dictationOverlayMicrophoneLive()
        require(dictationOverlayShownText() == dictationOverlayListeningText, "A cold press turns ready on the first sound")
        require(dictationOverlayReadyTickCount() == coldTicks + 1, "The ready sound plays when a cold start becomes ready")
        dictationOverlayMicrophoneLive()
        require(dictationOverlayReadyTickCount() == coldTicks + 1, "A second sound does not tick again")
        officekitDictationOverlayTranscriptText("hello there", coldPress)
        dictationOverlayMicrophoneLive()
        require(dictationOverlayShownText() == "hello there", "A late ready never replaces a transcript")
        officekitDictationOverlayCancel()
        // MR-3 through the real start path (QA-1): a press while the microphone is warm opens ready at
        // once, with no first-sound call, and ticks once only when Ready sound is on.
        for soundOn: Int32 in [1, 0] {
            require(officekitDictationSetMicReady(soundOn, 2) == 0, "Ready sound \(soundOn) with a 2 s hold is accepted")
            dictationCaptureWarmForTesting()
            require(dictationCaptureStateForTesting().warmIdle, "The stand-in capture is warm and idle")
            let warmTicks = dictationOverlayReadyTickCount()
            _ = officekitDictationOverlayBegin()
            require(officekitDictationStartCapture() == 0, "A press reuses the warm microphone")
            require(dictationOverlayShownText() == dictationOverlayListeningText, "A press while the microphone is warm opens ready at once (sound \(soundOn))")
            require(dictationCapsuleStage(shownText: dictationOverlayShownText(), processing: false) == .listening, "A warm press opens straight into the bars")
            require(dictationOverlayReadyTickCount() == warmTicks + Int(soundOn), "A warm press ticks once only with Ready sound on (sound \(soundOn))")
            let pressed = dictationCaptureStateForTesting()
            require(pressed.dictationActive && !pressed.warmIdle && pressed.holdsEngine, "The warm engine now records the dictation")
            // QA-3: the tap's own per-buffer decision, 50 ms and 130 ms after the ready tick.
            let loud: Float = 0.1 * 0.1 * 160
            dictationNoteReadyTick(atUptime: 200)
            let inGuard = dictationTapDecision(energy: loud, frameCount: 160, atUptime: 200.05)
            require(!inGuard.hasSignal && !inGuard.firstSignal, "A loud buffer 50 ms after the tick is not the first sound")
            require(!inGuard.countsAsVoice, "A loud buffer 50 ms after the tick is not voice activity")
            let afterGuard = dictationTapDecision(energy: loud, frameCount: 160, atUptime: 200.13)
            require(afterGuard.hasSignal && afterGuard.firstSignal, "A loud buffer 130 ms after the tick is the first sound")
            require(afterGuard.countsAsVoice, "A loud buffer 130 ms after the tick is voice activity")
            let later = dictationTapDecision(energy: loud, frameCount: 160, atUptime: 200.3)
            require(!later.firstSignal && later.countsAsVoice, "Only the first sound is first")
            require(!dictationTapDecision(energy: 0, frameCount: 160, atUptime: 200.4).hasSignal, "Exact zeros are no sound")
            _ = officekitDictationStopCapture()
            officekitDictationOverlayCancel()
            dictationReleaseWarmMicrophone(token: nil)
            require(!dictationCaptureStateForTesting().holdsEngine, "The stand-in engine is released after the test press")
        }
        // MR-5 through officekitDictationSetMicReady (QA-2): Close at once releases a warm microphone
        // now; another hold re-arms it, so only the new period's release closes it.
        dictationCaptureWarmForTesting()
        require(officekitDictationSetMicReady(0, 0) == 0, "Close at once is taken while warm")
        require(!dictationCaptureStateForTesting().warmIdle && !dictationCaptureStateForTesting().holdsEngine, "Close at once releases the warm microphone at once")
        let oldToken = dictationCaptureWarmForTesting()
        require(officekitDictationSetMicReady(0, 5) == 0, "A 5 s hold is taken while warm")
        let rearmed = dictationCaptureStateForTesting()
        require(rearmed.warmIdle && rearmed.warmToken != oldToken, "A new hold re-arms the warm period")
        dictationReleaseWarmMicrophone(token: oldToken)
        require(dictationCaptureStateForTesting().warmIdle, "The old timer's release does nothing after a re-arm")
        dictationReleaseWarmMicrophone(token: rearmed.warmToken)
        require(!dictationCaptureStateForTesting().warmIdle && !dictationCaptureStateForTesting().holdsEngine, "The new period's release closes the microphone")
        require(officekitDictationSetMicReady(0, 2) == 0, "Settings go back to their defaults")
        // The tick never counts as heard speech: audio within 120 ms of it is ignored for signal and silence checks.
        require(dictationReadyTickGuardSeconds == 0.12, "The tick guard is 120 ms")
        require(dictationReadyTickGuardActive(now: 10.05, tickPlayedAt: 10.0), "Audio 50 ms after the tick is ignored")
        require(dictationReadyTickGuardActive(now: 10.0, tickPlayedAt: 10.0), "Audio at the tick is ignored")
        require(!dictationReadyTickGuardActive(now: 10.12, tickPlayedAt: 10.0), "Audio 120 ms after the tick counts again")
        require(!dictationReadyTickGuardActive(now: 9.99, tickPlayedAt: 10.0), "Audio before the tick counts")
        require(!dictationReadyTickGuardActive(now: 10.05, tickPlayedAt: nil), "No tick, no guard")
        dictationNoteReadyTick(atUptime: 50)
        require(!dictationCaptureCountsAsHeard(hasSignal: true, atUptime: 50.1), "The tick alone never counts as heard sound")
        require(dictationCaptureCountsAsHeard(hasSignal: true, atUptime: 50.2), "Real sound outside the guard counts")
        require(!dictationCaptureCountsAsHeard(hasSignal: false, atUptime: 50.2), "Exact zeros never count")
        require(!dictationCaptureCountsAsHeard(hasSignal: false, atUptime: 50.1), "Exact zeros within the guard never count")
        checkCapsule()
        require(dictationCanReuseEngine(engineRunning: true, meetingMode: false, coachActive: false, warmIdle: true, dictationActive: false), "A key press within the warm period starts at once")
        require(dictationCanReuseEngine(engineRunning: true, meetingMode: false, coachActive: true, warmIdle: false, dictationActive: false), "A key press joins Listen In's running engine")
        require(!dictationCanReuseEngine(engineRunning: true, meetingMode: false, coachActive: false, warmIdle: false, dictationActive: false), "An engine nobody owns or keeps warm is not reused")
        require(!dictationCanReuseEngine(engineRunning: true, meetingMode: true, coachActive: false, warmIdle: true, dictationActive: false), "A meeting never reuses a warm dictation engine")
        require(!dictationCanReuseEngine(engineRunning: true, meetingMode: false, coachActive: false, warmIdle: true, dictationActive: true), "A second dictation while one records is busy")
        require(!dictationCanReuseEngine(engineRunning: false, meetingMode: false, coachActive: false, warmIdle: true, dictationActive: false), "No engine, nothing to reuse")
        require(dictationWarmReleaseApplies(warmIdle: true, token: 4, currentToken: 4, dictationActive: false, coachActive: false), "Its own timer closes an idle warm microphone")
        require(dictationWarmReleaseApplies(warmIdle: true, token: nil, currentToken: 4, dictationActive: false, coachActive: false), "Turning dictation off closes whatever is warm")
        require(!dictationWarmReleaseApplies(warmIdle: true, token: 3, currentToken: 4, dictationActive: false, coachActive: false), "A stale timer never closes a newer warm period")
        require(!dictationWarmReleaseApplies(warmIdle: true, token: 4, currentToken: 4, dictationActive: true, coachActive: false), "A release never closes a microphone a dictation is using")
        require(!dictationWarmReleaseApplies(warmIdle: true, token: nil, currentToken: 4, dictationActive: false, coachActive: true), "A release never closes Listen In's microphone")
        require(!dictationWarmReleaseApplies(warmIdle: false, token: nil, currentToken: 4, dictationActive: false, coachActive: false), "Nothing warm, nothing to release")
        require(dictationCaptureSignalCode(capturing: false, receivedBuffer: true, heardSignal: true) == -1, "An ended capture reports not capturing")
        require(dictationCaptureSignalCode(capturing: true, receivedBuffer: false, heardSignal: false) == 0, "A starting engine reports no buffer yet")
        require(dictationCaptureSignalCode(capturing: true, receivedBuffer: true, heardSignal: false) == 1, "Only-zero buffers report digital silence")
        require(dictationCaptureSignalCode(capturing: true, receivedBuffer: true, heardSignal: true) == 2, "A non-zero sample reports a live microphone")
        require(!dictationBufferHasSignal(energy: 0), "A muted input's exact zeros are not sound")
        require(!dictationBufferHasSignal(energy: .nan) && !dictationBufferHasSignal(energy: .infinity), "Non-finite energy is not sound")
        require(dictationBufferHasSignal(energy: 1e-9), "Room noise from a live microphone counts as sound")
        require(!dictationAudioInputDeviceIsUsable(status: noErr, device: kAudioObjectUnknown), "No default microphone must be rejected before constructing an audio engine")
        require(!dictationAudioInputDeviceIsUsable(status: -1, device: 72), "A failed hardware lookup must not claim a usable microphone")
        require(dictationAudioInputDeviceIsUsable(status: noErr, device: 72), "A successfully discovered input may start capture")
        require(!dictationCoachWindowShouldDrain(sampleCount: 159_999, minimum: 160_000, maximum: 240_000, capacity: 240_000, coachActive: true, dictationActive: false), "Coach analysis waits for a full ten-second window")
        require(dictationCoachWindowShouldDrain(sampleCount: 160_000, minimum: 160_000, maximum: 240_000, capacity: 240_000, coachActive: true, dictationActive: false), "A bounded speech window is eligible for local recognition")
        require(!dictationCoachWindowShouldDrain(sampleCount: 160_000, minimum: 160_000, maximum: 240_000, capacity: 240_000, coachActive: true, dictationActive: true), "Standalone coach analysis yields while STT owns capture")
        require(!dictationCoachWindowShouldDrain(sampleCount: 240_001, minimum: 160_000, maximum: 240_000, capacity: 250_000, coachActive: true, dictationActive: false), "Oversized coach audio is never drained to recognition")
        require(!dictationCoachWindowShouldDrain(sampleCount: 200_000, minimum: 160_000, maximum: 240_000, capacity: 180_000, coachActive: true, dictationActive: false), "Native copy never exceeds the Rust destination buffer")
        require(dictationCoachShouldKeepDictationGeneration(active: true, dictationVisible: true, cancelled: false), "Enabling Speech Coach during STT preserves its active overlay generation")
        require(!dictationCoachShouldKeepDictationGeneration(active: true, dictationVisible: true, cancelled: true), "A cancelled STT session cannot be revived by enabling Speech Coach")
        var startGate = DictationCaptureStartGate()
        var tapInstallations = 0
        require(startGate.begin(), "The first capture owner reserves shared engine construction")
        tapInstallations += 1
        require(!startGate.begin(), "An overlapping coach or dictation start cannot construct a second engine")
        require(tapInstallations == 1, "Concurrent coach and dictation starts share one engine and input tap")
        startGate.finish()
        require(!startGate.isStarting, "The construction gate releases after the shared engine starts")
        let lifecycleLock = DictationCaptureLifecycleLock()
        var nestedLifecycleCompleted = false
        lifecycleLock.withLock {
            lifecycleLock.withLock { nestedLifecycleCompleted = true }
        }
        require(nestedLifecycleCompleted, "Coach start can safely call the shared start operation under the lifecycle lock")
        require(captureLifecycleLockSerializesCompetingCallers(), "Competing coach and dictation lifecycle callers serialize around shared engine construction")
        require(dictationCaptureHasActiveOwner(coachActive: true, dictationActive: true), "Stopping one capture owner keeps the shared engine for the other")
        require(dictationCaptureHasActiveOwner(coachActive: false, dictationActive: true), "Stopping coaching leaves active dictation capture running")
        require(!dictationCaptureHasActiveOwner(coachActive: false, dictationActive: false), "The shared engine can stop after its final owner releases it")
        require(dictationCoachCanAttach(engineRunning: true, dictationActive: true, coachActive: false), "Coaching can join a dictation that is already recording")
        require(!dictationCoachCanAttach(engineRunning: false, dictationActive: true, coachActive: false), "Coaching never opens the microphone by itself")
        require(!dictationCoachCanAttach(engineRunning: true, dictationActive: false, coachActive: false), "Coaching does not attach when no dictation is recording")
        require(!dictationCoachCanAttach(engineRunning: true, dictationActive: true, coachActive: true), "A coach already listening keeps its own ownership")
        let attachedRelease = dictationCoachOwnershipAfterDictationStops(coachActive: true, attachedByDictation: true)
        require(!attachedRelease.coachActive && !attachedRelease.attachedByDictation && attachedRelease.releasedAttachedCoach, "Coaching that joined a dictation leaves with it so the microphone is released")
        let soloKeeps = dictationCoachOwnershipAfterDictationStops(coachActive: true, attachedByDictation: false)
        require(soloKeeps.coachActive && !soloKeeps.releasedAttachedCoach, "A Listen In session keeps running after a dictation ends")
        let neither = dictationCoachOwnershipAfterDictationStops(coachActive: false, attachedByDictation: false)
        require(!neither.coachActive && !neither.releasedAttachedCoach, "Nothing changes when the coach was not involved")
        let zone = dictationCoachZoneGeometry(pace: 120, targetMin: 110, targetMax: 160, trackWidth: 190)
        require(zone != nil && abs(zone!.markerX - 63.3333) < 0.01 && abs(zone!.targetWidth - 52.7777) < 0.01, "The pace marker and target zone use the same WPM scale")
        let cappedZone = dictationCoachZoneGeometry(pace: 300, targetMin: 110, targetMax: 160, trackWidth: 190)
        require(cappedZone != nil && cappedZone!.markerX == 190, "Out-of-range pace remains visibly beyond the target and is bounded to the track")
        require(dictationCoachMeasuringText(speechSeconds: 0) == "Measuring your pace · 0 of 10 s of speech", "A silent coach shows zero measured seconds")
        require(dictationCoachMeasuringText(speechSeconds: 4.9) == "Measuring your pace · 4 of 10 s of speech", "Measured seconds count whole seconds of speech")
        require(dictationCoachMeasuringText(speechSeconds: 10) == nil, "The measuring line ends once a pace reading is possible")
        require(dictationCoachMeasuringText(speechSeconds: .nan) == "Measuring your pace · 0 of 10 s of speech" && dictationCoachMeasuringText(speechSeconds: -3) == "Measuring your pace · 0 of 10 s of speech", "Invalid speech seconds never produce a bad count")
        require(dictationCoachLevelBarHeights(rms: 0) == [2, 2, 2, 2, 2], "Silence leaves the level bars flat")
        let loud = dictationCoachLevelBarHeights(rms: 1)
        require(loud.count == 5 && loud.max() == 14 && loud.min()! >= 2 && loud[2] == 14, "Loud speech peaks in the middle bar and stays inside the panel")
        let talking = dictationCoachLevelBarHeights(rms: 0.03)
        require(talking[2] >= 10 && talking[2] <= 14 && talking[0] < talking[2], "Normal speaking volume lifts the middle bar clearly above the flat baseline")
        let quiet = dictationCoachLevelBarHeights(rms: 0.003)
        require(quiet[2] >= 4 && quiet[2] < talking[2], "Quiet speech still moves the bars, less than normal speech")
        require(dictationCoachLevelBarHeights(rms: .nan) == [2, 2, 2, 2, 2] && dictationCoachLevelBarHeights(rms: -1) == [2, 2, 2, 2, 2], "Invalid levels keep the bars flat")
        let coachOnly = dictationOverlayChrome(coachEnabled: true, dictationVisible: false)
        require(coachOnly.levelBars && !coachOnly.escHint, "Coach-only mode hides the dictation controls that overlap the coach rows and shows no Esc hint (Esc cannot stop the coach)")
        let both = dictationOverlayChrome(coachEnabled: true, dictationVisible: true)
        require(coachOnly.closeButton, "The Listen In panel has a close button")
        require(!both.closeButton && !dictationOverlayChrome(coachEnabled: false, dictationVisible: true).closeButton && !dictationOverlayChrome(coachEnabled: false, dictationVisible: false).closeButton, "Dictation, dictation with coaching and a hidden panel never show the coach close button")
        require(dictationCoachLevelBarsOriginX(closeButtonVisible: true) < dictationCoachLevelBarsOriginX(closeButtonVisible: false), "The level bars move left to make room for the close button")
        require(dictationCoachLevelBarsOriginX(closeButtonVisible: true) + 24 + 4 <= 328, "The level bars end before the close button starts")
        require(!both.levelBars && both.escHint && both.cancelInCorner, "Dictation with coaching moves Stop and Esc to the corner")
        require(!coachOnly.cancelInCorner && !dictationOverlayChrome(coachEnabled: false, dictationVisible: true).cancelInCorner, "Only dictation with coaching uses the corner")
        let screen = CGRect(x: 0, y: 0, width: 1440, height: 875)
        let preset = CGPoint(x: 540, y: 24)
        require(dictationOverlayOrigin(preset: preset, saved: nil, screens: [screen]) == preset, "With no dragged position the HUD uses the Settings placement")
        require(dictationOverlayOrigin(preset: preset, saved: CGPoint(x: 900, y: 600), screens: [screen]) == CGPoint(x: 900, y: 600), "A dragged position wins over the placement, so the HUD does not snap back")
        require(dictationOverlayOrigin(preset: preset, saved: CGPoint(x: 1400, y: 600), screens: [screen]) == preset, "A dragged position partly off every screen falls back to the placement")
        require(dictationOverlayOrigin(preset: preset, saved: CGPoint(x: 2000, y: 100), screens: [screen, CGRect(x: 1440, y: 0, width: 1920, height: 1080)]) == CGPoint(x: 2000, y: 100), "A position on a second display is kept")
        require(dictationOverlayOrigin(preset: preset, saved: CGPoint(x: 900, y: 600), screens: []) == preset, "No screens: the placement is used")
        require(!dictationCoachPanelMayShow(coachEnabled: true, overlayVisible: true, hiddenByUser: true), "After the close button the coach HUD stays hidden for the rest of the session (a meeting keeps recording)")
        require(dictationCoachPanelMayShow(coachEnabled: true, overlayVisible: true, hiddenByUser: false), "The coach HUD shows while coaching")
        require(!dictationCoachPanelMayShow(coachEnabled: true, overlayVisible: false, hiddenByUser: false) && !dictationCoachPanelMayShow(coachEnabled: false, overlayVisible: true, hiddenByUser: false), "Turned off in Settings or not coaching: no HUD")
        // The menu bar row that hides or shows the coach box (approved 2026-12-07).
        require(dictationCoachMenuRow(coachEnabled: false, overlayVisible: true, hiddenByUser: false) == 0, "No coach session: no menu row")
        require(dictationCoachMenuRow(coachEnabled: true, overlayVisible: true, hiddenByUser: false) == 1, "The box is showing: the row hides it")
        require(dictationCoachMenuRow(coachEnabled: true, overlayVisible: true, hiddenByUser: true) == 2, "The box was hidden: the row shows it again")
        require(dictationCoachMenuRow(coachEnabled: true, overlayVisible: false, hiddenByUser: false) == 0, "The box is off in Settings: the menu offers nothing it cannot show")
        require(dictationCoachMenuRow(coachEnabled: false, overlayVisible: true, hiddenByUser: true) == 0, "A hidden flag left from a session that ended shows no row")
        if #available(macOS 13.0, *) {
            // System audio for a meeting: the stream must not render full-size screen frames it never uses.
            let audioOnly = dictationSystemAudioStreamConfiguration()
            require(audioOnly.capturesAudio && audioOnly.sampleRate == 16000 && audioOnly.channelCount == 1 && audioOnly.excludesCurrentProcessAudio, "Meeting capture still takes 16 kHz mono system audio without OfficeKit's own sounds")
            require(audioOnly.width <= 2 && audioOnly.height <= 2, "The unused video frames are tiny, not the display's size")
            require(audioOnly.minimumFrameInterval.seconds >= 1, "At most one unused video frame a second")
        }
        let corner = dictationCancelLayout(inCorner: true)
        let coachRows = CGRect(x: 16, y: 13, width: 336, height: 49)
        require(!corner.cancel.intersects(coachRows) && !corner.escHint.intersects(coachRows), "Stop and Esc in the corner stay clear of the pitch, pace and WPM rows")
        require(!corner.cancel.intersects(corner.escHint) && corner.escHint.maxX <= corner.cancel.minX && 16 + corner.titleWidth <= corner.escHint.minX, "Stop, Esc and the title text do not overlap each other")
        require(corner.cancel.maxX <= 360 && corner.cancel.maxY <= 116, "The corner Stop button stays inside the 360 x 116 panel")
        require(dictationModifierKeyIsDown(keyCode: 60, flags: 131332), "Recorded Right Shift down event must start recording even when CGEventSource reports false")
        require(!dictationModifierKeyIsDown(keyCode: 60, flags: 256), "Recorded Right Shift release must stop recording")
        require(!dictationModifierKeyIsDown(keyCode: 60, flags: 0x20002), "Left Shift must not activate Right Shift")
        require(dictationModifierKeyIsDown(keyCode: 60, flags: 0x20006), "Right Shift remains pressed while both Shift keys are held")
        require(!dictationModifierKeyIsDown(keyCode: 60, flags: 0x20002), "Right Shift release must stop even if Left Shift remains down")
        require(OfficeKitAudioTapTestResult(0), "Successful tap installation must remain successful")
        require(!OfficeKitAudioTapTestResult(1), "Tap setup NSError must be a recoverable failure")
        require(!OfficeKitAudioTapTestResult(2), "AVFAudio Objective-C exception must not abort OfficeKit")
        require(dictationMicrophonePermissionCode(for: .authorized) == 0, "Authorized media capture must allow access")
        require(dictationMicrophonePermissionCode(for: .notDetermined) == 1, "Undetermined media capture must remain requestable")
        require(dictationMicrophonePermissionCode(for: .denied) == 2, "Denied media capture must remain denied")
        require(dictationMicrophonePermissionCode(for: .restricted) == 3, "Restricted media capture must remain unavailable")
        require(dictationShouldRequestMicrophoneAccess(for: .notDetermined), "An undetermined permission must call macOS directly, without a discovered device")
        require(!dictationShouldRequestMicrophoneAccess(for: .authorized), "Do not request permission after it has been granted")
        require(!dictationShouldRequestMicrophoneAccess(for: .denied), "A denied permission must be changed in System Settings")

        require(dictationNativeKeyCode(for: 0) == 63, "Fn must map to macOS virtual key code 63")
        require(
            [Int32(1), 2, 3, 4, 5, 6, 7, 8].compactMap({ dictationNativeKeyCode(for: $0) }) == [58, 61, 59, 62, 55, 54, 56, 60],
            "Every physical modifier selection must map to its macOS virtual key code"
        )
        require(dictationNativeKeyCode(for: 9) == nil, "Custom chords use their recorded key code")

        var state = DictationModifierKeyState()
        state.update(eventKeyCode: 58, selectedKeyCode: 58, keyIsDown: true)
        require(state.isPressed, "Selected left Option press must begin dictation")

        // Releasing right Option must not keep left Option logically pressed.
        state.update(eventKeyCode: 61, selectedKeyCode: 58, keyIsDown: false)
        require(state.isPressed, "An unrelated right Option event must not alter left Option state")

        // The flagsChanged event for left Option reports aggregate Option state,
        // which may remain set because right Option is still physically down.
        state.update(eventKeyCode: 58, selectedKeyCode: 58, keyIsDown: false)
        require(!state.isPressed, "Releasing the selected physical key must stop dictation")

        state.update(eventKeyCode: 58, selectedKeyCode: 58, keyIsDown: true)
        state.reset()
        require(!state.isPressed, "Reset must clear held-key state")
        meetingAudioIsAligned()
        print("macOS dictation, screenshot shortcut, cancellation and audio exception, mic-ready cue and warm hold state: all checks passed")
    }

    /// The capsule from key down to gone, stepped by hand: nothing is put on the screen.
    private static func checkCapsule() {
        require(dictationCapsuleStage(shownText: "⚠︎ No sound", processing: true) == .failed, "A failure wins over writing")
        require(dictationCapsuleStage(shownText: "hello", processing: true) == .transcribing, "The final words show while they are being pasted")
        require(dictationCapsuleStage(shownText: "hello", processing: false) == .listening, "Live words keep the bars")
        let long = (1...60).map { "word\($0)" }.joined(separator: " ")
        require(dictationOverlayWords(long).hasPrefix("…word") && dictationOverlayWords(long).hasSuffix("word59 word60") && dictationOverlayWords(long).count <= 109, "The newest words stay, cut at a word")
        require(dictationOverlayWords(" one \n two ") == "one two" && dictationOverlayWords(String(repeating: "x", count: 300)).count == 109, "Spaces fold and one endless word still fits")
        require(dictationCapsuleNewWords(from: "one two", to: "one two three") == " three", "Only added words fade in")
        require(dictationCapsuleNewWords(from: "one two", to: "One, too") == "One, too", "Rewritten words fade in whole")
        let before = dictationOverlayWords(long), after = dictationOverlayWords(long + " more")
        require(dictationCapsuleNewWords(from: before, to: after) == " more", "A line cut at its start still knows what is new")
        require(dictationCapsuleLoudness(.nan) == 0 && dictationCapsuleLoudness(0) == 0 && dictationCapsuleLoudness(-1) == 0 && dictationCapsuleLoudness(4) == 1, "Bad levels keep the bars flat")
        require(dictationCapsuleLoudness(0.0009) == 0 && dictationCapsuleLoudness(0.008) > 0.45, "Room noise is still; a quiet laptop microphone moves the bars")
        for index in 0..<dictationCapsuleBarCount {
            require((3...24).contains(dictationCapsuleBarHeight(index, loudness: 9, time: 1.7)) && dictationCapsuleBarHeight(index, loudness: 0, time: 3) == 3, "Bars stay between 3 and 24 pt")
        }
        var spring = DictationSpring(0, response: 0.3, damping: 0.8)
        spring.target = 100
        for _ in 0..<12 { spring.step(1.0 / 60) }
        let (speed, value) = (spring.speed, spring.value)
        spring.target = 0
        require(spring.speed == speed && spring.value == value, "Turning round keeps the speed: no jump")
        spring.step(5)
        for _ in 0..<120 { spring.step(1.0 / 60) }
        require(spring.value == 0 && spring.speed == 0, "A spring comes to rest, also after a very slow frame")
        for screen in [CGRect(x: 0, y: 0, width: 3440, height: 1415), CGRect(x: -1512, y: 200, width: 1512, height: 944)] {
            for size in [CGSize(width: 170, height: 44), CGSize(width: 520, height: 44), CGSize(width: 460, height: 60)] {
                for part in [CGPoint(x: 0, y: 0), CGPoint(x: 0.5, y: 0.02), CGPoint(x: 1, y: 1)] {
                    let box = CGPoint(x: screen.minX + part.x * (screen.width - 360), y: screen.minY + part.y * (screen.height - 116))
                    let spot = CGRect(origin: dictationCapsuleOrigin(box: box, size: size, screen: screen), size: size)
                    require(screen.insetBy(dx: -0.01, dy: -0.01).contains(spot), "Every size stays on the screen, got \(spot) in \(screen)")
                    let back = dictationCapsuleBox(capsule: spot, screen: screen)
                    require(abs(back.x - box.x) < 0.5 && abs(back.y - box.y) < 0.5, "A dropped capsule comes back where it was dropped")
                }
            }
        }

        for reduce in [true, false] {
            dictationOverlaySetReduceMotionForTesting(reduce)
            let session = officekitDictationOverlayBegin()
            drainMainQueue()
            guard let capsule = dictationOverlayCapsuleForTesting() else { fatalError("No capsule") }
            func run(_ seconds: Double) { for _ in 0..<Int(seconds * 60) { capsule.step(1.0 / 60) } }
            require(capsule.stage == .warming && !capsule.moving, "Key down: the small capsule; nothing runs while it is off the screen")
            require(reduce == (capsule.body.frame.width == capsule.restingSize.width), "Reduce motion: in place at once (\(reduce))")
            run(0.6)
            let small = capsule.body.frame.width
            dictationOverlayMicrophoneLive()
            drainMainQueue()
            require(capsule.stage == .listening && capsule.restingSize.width > small + 100, "The first sound widens it for the bars")
            require(reduce == (capsule.body.frame.width == capsule.restingSize.width), "It grows there, or is there at once with Reduce motion (\(reduce))")
            run(0.6)
            officekitDictationOverlayTranscriptText("Remind the team the review moved", session)
            drainMainQueue()
            run(0.6)
            let wide = capsule.restingSize.width
            officekitDictationOverlayTranscriptText("Remind", session)
            drainMainQueue()
            require(capsule.restingSize.width == wide, "A correction does not make it twitch")
            officekitDictationOverlayProcessing(session)
            drainMainQueue()
            require(capsule.stage == .transcribing, "Letting go: the wave")
            officekitDictationOverlayTranscriptText("Remind the team.", session)
            drainMainQueue()
            require(capsule.stage == .transcribing, "The final words keep the wave until they are pasted")
            officekitDictationOverlayFinish(session)
            drainMainQueue()
            require(capsule.stage == .hidden, "Finished without a paste: it leaves")
            let failed = officekitDictationOverlayBegin()
            officekitDictationOverlayFailText("No sound from “MacBook Pro Microphone” · check System Settings › Sound › Input, then hold the key again", failed)
            drainMainQueue()
            require(capsule.stage == .failed && capsule.restingSize.height > 44 && capsule.restingSize.width <= 460, "A long reason wraps instead of being cut")
            officekitDictationOverlayCancel()
            drainMainQueue()
            require(capsule.stage == .hidden, "Esc takes it away")
        }
        dictationOverlaySetReduceMotionForTesting(nil)
        if CommandLine.arguments.count > 1 { drawCapsule(into: CommandLine.arguments[1]) }
    }

    /// Pictures of every state and of the frames between them, drawn off the screen.
    private static func drawCapsule(into folder: String) {
        officekitGlassSetLevel(2) // the live material cannot be drawn into a picture
        drainMainQueue()
        for (name, look) in [("dark", NSAppearance.Name.darkAqua), ("light", .aqua)] {
            let size = NSSize(width: 580, height: 116)
            let backdrop = NSView(frame: NSRect(origin: .zero, size: size))
            backdrop.appearance = NSAppearance(named: look)
            backdrop.wantsLayer = true
            let wall = CAGradientLayer()
            wall.frame = backdrop.bounds
            wall.colors = name == "dark"
                ? [NSColor(srgbRed: 0.20, green: 0.22, blue: 0.30, alpha: 1).cgColor, NSColor(srgbRed: 0.33, green: 0.25, blue: 0.36, alpha: 1).cgColor]
                : [NSColor(srgbRed: 0.80, green: 0.85, blue: 0.93, alpha: 1).cgColor, NSColor(srgbRed: 0.93, green: 0.86, blue: 0.84, alpha: 1).cgColor]
            wall.endPoint = CGPoint(x: 1, y: 0)
            backdrop.layer?.addSublayer(wall)
            // A window that is never ordered in: views get their layers, nothing shows.
            let window = NSWindow(contentRect: backdrop.frame, styleMask: .borderless, backing: .buffered, defer: true)
            window.isReleasedWhenClosed = false
            window.appearance = backdrop.appearance
            window.contentView = backdrop
            let capsule = DictationCapsuleView(frame: backdrop.bounds)
            capsule.place = { CGPoint(x: (size.width - $0.width) / 2, y: (size.height - $0.height) / 2) }
            capsule.onFrame = { [weak capsule] in capsule?.alphaValue = $0 }
            backdrop.addSubview(capsule)
            capsule.steppedByHand = true
            var frame = 0
            func shot(_ label: String) {
                let scale = 2
                backdrop.layoutSubtreeIfNeeded()
                backdrop.displayIfNeeded()
                CATransaction.flush()
                guard let context = CGContext(data: nil, width: Int(size.width) * scale, height: Int(size.height) * scale, bitsPerComponent: 8,
                                              bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return }
                context.scaleBy(x: CGFloat(scale), y: CGFloat(scale))
                backdrop.layer?.render(in: context)
                guard let image = context.makeImage(), let png = NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:]) else { return }
                try? png.write(to: URL(fileURLWithPath: folder).appendingPathComponent(String(format: "%@-%02d-%@.png", name, frame, label)))
                frame += 1
            }
            func run(_ seconds: Double, level: Float? = nil) {
                for tick in 0..<Int(seconds * 60) {
                    if let level, tick % 5 == 0 { capsule.level(level * (0.6 + 0.4 * Float(sin(Double(tick) * 0.5)))) }
                    capsule.step(1.0 / 60)
                }
            }
            func frames(_ label: String, _ times: [Double], level: Float? = nil) { for time in times { run(time, level: level); shot(label) } }
            capsule.show(.warming, title: dictationOverlayStartingText)
            frames("appear", [0.034, 0.067, 0.1])
            run(0.7); shot("warming")
            capsule.show(.listening, title: dictationOverlayListeningText)
            frames("widen", [0.05, 0.05, 0.08, 0.1], level: 0.03)
            run(0.8, level: 0.03); shot("listening")
            run(1.2); shot("silence")
            capsule.show(.listening, title: dictationOverlayListeningText, words: "Remind the team")
            frames("first-words", [0.05, 0.08, 0.12], level: 0.02)
            run(0.6, level: 0.02)
            let more = "Remind the team the review moved to Thursday at two, and ask Priya to bring the new numbers"
            capsule.show(.listening, title: dictationOverlayListeningText, words: more)
            frames("more-words", [0.05, 0.1, 0.15], level: 0.05)
            run(0.8, level: 0.05); shot("words")
            capsule.show(.transcribing, title: dictationOverlayTranscribingText, words: more + ".")
            frames("to-wave", [0.05, 0.1, 0.15])
            run(0.6); shot("transcribing")
            capsule.show(.done, title: "Pasted", hold: 0.8)
            frames("to-done", [0.05, 0.08, 0.1, 0.1])
            run(0.3); shot("done")
            run(0.25); frames("leave", [0.05, 0.05, 0.05])
            run(1)
            capsule.show(.listening, title: dictationOverlayListeningText)
            run(0.6, level: 0.02)
            capsule.show(.failed, title: "No sound from “MacBook Pro Microphone” · check System Settings › Sound › Input, then hold the key again")
            frames("to-failed", [0.05, 0.1])
            run(0.7); shot("failed")
        }
    }

    private static func drainCapture() -> MeetingAudio {
        let count = officekitDictationSampleCount()
        guard count > 0 else { return MeetingAudio() }
        var microphone = [Float](repeating: 9, count: Int(count))
        var system = [Float](repeating: 9, count: Int(count))
        let drained = microphone.withUnsafeMutableBufferPointer { left in
            system.withUnsafeMutableBufferPointer { officekitDictationDrainMeeting(left.baseAddress, $0.baseAddress, count) }
        }
        require(drained == count, "Everything captured is handed over")
        return MeetingAudio(microphone: microphone, system: system)
    }

    private static func isAll(_ samples: some Sequence<Float>, _ value: Float) -> Bool {
        samples.allSatisfy { abs($0 - value) < 0.001 }
    }

    private static func meetingAudioIsAligned() {
        let second = 16_000
        let buffer = second / 10

        // One second of call: both people speak at once. It must stay one second long, each voice on its own side.
        meetingCaptureStartForTesting(systemAudio: true)
        for _ in 0..<10 {
            meetingCaptureMicrophoneForTesting([Float](repeating: 0.25, count: buffer))
            meetingCaptureSystemAudioForTesting([Float](repeating: 0.5, count: buffer))
        }
        _ = officekitDictationStopCapture()
        let both = drainCapture()
        require(both.microphone.count == second, "One second of microphone and Mac audio must record as one second, not \(both.microphone.count) samples")
        require(isAll(both.microphone, 0.25) && isAll(both.system, 0.5), "Each side of the call stays on its own channel")

        // A damaged buffer never ends a meeting; its bad samples become silence.
        meetingCaptureStartForTesting(systemAudio: true)
        meetingCaptureMicrophoneForTesting([Float](repeating: .nan, count: buffer))
        meetingCaptureSystemAudioForTesting([Float](repeating: 7, count: buffer))
        meetingCaptureMicrophoneForTesting([Float](repeating: 0.25, count: buffer))
        drainMainQueue()
        _ = officekitDictationStopCapture()
        let damaged = drainCapture()
        require(damaged.microphone.count == 2 * buffer, "Recording goes on after a damaged buffer")
        require(isAll(Array(damaged.microphone.prefix(buffer)), 0) && isAll(Array(damaged.system.prefix(buffer)), 1), "Samples stay in range")

        // Either side alone still records in full: Mac audio that never starts, or a microphone that stalls.
        for microphoneOnly in [true, false] {
            meetingCaptureStartForTesting(systemAudio: true)
            for _ in 0..<10 {
                let samples = [Float](repeating: 0.25, count: buffer)
                if microphoneOnly { meetingCaptureMicrophoneForTesting(samples) } else { meetingCaptureSystemAudioForTesting(samples) }
            }
            require(officekitDictationSampleCount() >= UInt64(second / 2), "A side with no partner must not wait until Stop")
            _ = officekitDictationStopCapture()
            let alone = drainCapture()
            require(alone.microphone.count == second, "One side alone must record in full")
            require(isAll(alone.microphone, microphoneOnly ? 0.25 : 0) && isAll(alone.system, microphoneOnly ? 0 : 0.25), "The other side is silence")
        }

        // Mac audio that starts late joins the microphone within a quarter of a second, not where the wait ran out.
        var late = MeetingAudioAligner()
        var aligned = MeetingAudio()
        for index in 0..<3 { aligned.append(late.addMicrophone([Float](repeating: Float(index + 1) / 10, count: buffer))) }
        require(aligned.microphone.count == 800 && late.waiting == 4_000, "Only the samples past the wait go through alone")
        aligned.append(late.addSystem([Float](repeating: 0.5, count: buffer)))
        require(aligned.system[799] == 0 && aligned.system[800] == 0.5, "A late side joins the audio still waiting")
        aligned.append(late.finish())
        require(aligned.microphone.count == 3 * buffer && aligned.system.count == 3 * buffer && late.waiting == 0, "Nothing is lost or added")
        require(abs(aligned.microphone[2 * buffer] - 0.3) < 0.001, "The microphone keeps its order")

        // The three-minute limit also counts what the mixer still holds, so Stop never goes past it.
        let limit = 180 * second
        meetingCaptureStartForTesting(systemAudio: true)
        meetingCaptureMicrophoneForTesting([Float](repeating: 0.25, count: limit - 1_600))
        meetingCaptureSystemAudioForTesting([Float](repeating: 0.5, count: limit - 1_600))
        meetingCaptureMicrophoneForTesting([Float](repeating: 0.25, count: buffer))
        meetingCaptureMicrophoneForTesting([Float](repeating: 0.25, count: buffer))
        _ = officekitDictationStopCapture()
        let full = drainCapture()
        require(full.microphone.count == limit && full.system.count == limit, "Stop must not go past the capture limit")

        // Each source says how long ago it last delivered; a stopped or unrecorded one says so.
        meetingCaptureStartForTesting(systemAudio: true)
        let ages = { (0..<2).map { meetingCaptureSourceAgeForTesting($0, secondsLater: 6) } }
        require(ages().allSatisfy { $0 >= 6 && $0 < 7 }, "A source that never started ages from the start")
        meetingCaptureSystemAudioForTesting([Float](repeating: 0, count: buffer))
        require(meetingCaptureSourceAgeForTesting(1, secondsLater: 0) < 1, "Silence still counts as delivering")
        require(meetingCaptureSourceAgeForTesting(2, secondsLater: 0) == -1 && officekitDictationRestartMeetingSource(2) == 1, "Only two sources exist")
        _ = officekitDictationStopCapture()
        officekitDictationClearSamples()
        require(ages() == [-1, -1], "Nothing is measured after Stop")
        require(officekitDictationRestartMeetingSource(0) == 1, "Try again after Stop must not open the microphone")

        // At the limit, the other side of audio that is still waiting adds no length, so it is kept.
        for microphoneFirst in [true, false] {
            meetingCaptureStartForTesting(systemAudio: true)
            for _ in 0..<(limit / buffer - 1) {
                meetingCaptureMicrophoneForTesting([Float](repeating: 0.25, count: buffer))
                meetingCaptureSystemAudioForTesting([Float](repeating: 0.5, count: buffer))
            }
            if microphoneFirst { meetingCaptureMicrophoneForTesting([Float](repeating: 0.25, count: buffer)) }
            meetingCaptureSystemAudioForTesting([Float](repeating: 0.5, count: buffer))
            if !microphoneFirst { meetingCaptureMicrophoneForTesting([Float](repeating: 0.25, count: buffer)) }
            _ = officekitDictationStopCapture()
            let last = drainCapture()
            require(last.microphone.count == limit && isAll(last.microphone.suffix(buffer), 0.25) && isAll(last.system.suffix(buffer), 0.5), "Both sides of the last moment must be kept at the limit")
        }

        // Stop keeps the last moments that were still waiting for the other side.
        meetingCaptureStartForTesting(systemAudio: true)
        meetingCaptureMicrophoneForTesting([Float](repeating: 0.25, count: buffer))
        _ = officekitDictationStopCapture()
        require(drainCapture().microphone.count == buffer, "Stop must keep audio still waiting for the other side")

        // A system audio buffer that lands after Stop belongs to no recording.
        meetingCaptureSystemAudioForTesting([Float](repeating: 0.5, count: buffer))
        require(officekitDictationSampleCount() == 0, "Mac audio after Stop must be dropped")

        // Microphone only is untouched.
        meetingCaptureStartForTesting(systemAudio: false)
        meetingCaptureMicrophoneForTesting([Float](repeating: 0.25, count: buffer))
        require(officekitDictationSampleCount() == UInt64(buffer), "A microphone-only meeting records at once")
        require(meetingCaptureSourceAgeForTesting(1, secondsLater: 0) == -1, "Mac audio that is not recorded is never missing")
        require(officekitDictationRestartMeetingSource(1) == 1, "Mac audio that was not chosen is not started")
        _ = officekitDictationStopCapture()
        let single = drainCapture()
        require(isAll(single.microphone, 0.25) && isAll(single.system, 0), "Mac audio is silence when it is not recorded")
    }

    /// Runs the blocks the overlay queued on the main thread (panel build, stage changes).
    private static func drainMainQueue() {
        RunLoop.main.run(until: Date().addingTimeInterval(0.05))
    }

    private static func require(_ condition: @autoclosure () -> Bool, _ message: String) {
        guard condition() else { fatalError(message) }
    }
}
