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
