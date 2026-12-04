import CoreGraphics
import Foundation

// Pure rules for the capture bar card, so the Swift test runner can check them without AppKit windows.

/// Whether a "pointer left" report really means the pointer left the card.
/// While the card animates between its resting and detail sizes, macOS reports the pointer as leaving
/// although it has not moved; obeying that collapsed the card under a still pointer, it grew again, and the
/// card flickered about eight times a second (owner report 2026-12-01). A leave counts only when the pointer is
/// outside the frame the card is settling into. Once a leave has been ignored macOS treats the pointer as
/// outside and sends no second leave, so a hovered card also checks the pointer on a short timer.
let captureBarLeaveCheckSeconds = 0.1

func captureBarPointerLeft(pointer: CGPoint, settlingFrame: CGRect) -> Bool {
    !settlingFrame.contains(pointer)
}

/// Copy used to change nothing on screen, so nobody could tell whether it worked (owner report 2026-12-04).
/// After a copy the button (or, on a resting card, its pill) says what happened for this long.
let captureBarCopyFeedbackSeconds: TimeInterval = 1.5

enum CaptureBarCopyResult: Equatable {
    case copied
    case failed
}

/// What a copy attempt may do. An image that cannot be read leaves the clipboard as it was, instead of
/// clearing it and writing only a file link.
func captureBarCopyResult(imageReadable: Bool) -> CaptureBarCopyResult {
    imageReadable ? .copied : .failed
}

/// The feedback currently showing on one card. A second press replaces it and restarts the timer.
struct CaptureBarCopyFeedback: Equatable {
    let result: CaptureBarCopyResult
    let until: TimeInterval

    init(result: CaptureBarCopyResult, at now: TimeInterval) {
        self.result = result
        self.until = now + captureBarCopyFeedbackSeconds
    }

    func isShowing(at now: TimeInterval) -> Bool { now < until }

    /// Button text: "Copied ✓" or "Copy failed".
    var buttonTitle: String { result == .copied ? "Copied ✓" : "Copy failed" }
    /// Text for the resting card's pill when the copy came from ⌘C or the menu.
    var pillTitle: String { result == .copied ? "Copied" : "Copy failed" }
    /// Green for success, red for failure.
    var fill: UInt32 { result == .copied ? 0x2e9e5b : 0xd64545 }
    /// What VoiceOver announces.
    var announcement: String { result == .copied ? "Copied to clipboard" : "Copy failed" }
}

/// The Copy button's title and fill at a moment: feedback while it lasts, otherwise the plain button.
func captureBarCopyButton(feedback: CaptureBarCopyFeedback?, at now: TimeInterval) -> (title: String, fill: UInt32) {
    if let feedback, feedback.isShowing(at: now) {
        return (feedback.buttonTitle, feedback.fill)
    }
    return ("Copy", 0x4f8cff)
}
