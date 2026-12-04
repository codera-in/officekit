import Foundation

@main
struct MacOSCaptureBarLogicTests {
    static var passed = 0

    static func main() {
        // Detail card 300 x 310 in the bottom-right corner; the resting preview (220 x 138) shares that corner.
        let detail = CGRect(x: 1400, y: 16, width: 300, height: 310)
        let restingCentre = CGPoint(x: 1590, y: 85)

        require(!captureBarPointerLeft(pointer: restingCentre, settlingFrame: detail), "A still pointer on the card mid-animation has not left it")
        require(!captureBarPointerLeft(pointer: CGPoint(x: 1410, y: 300), settlingFrame: detail), "A pointer anywhere on the detail card has not left it")
        require(captureBarPointerLeft(pointer: CGPoint(x: 1390, y: 300), settlingFrame: detail), "A pointer left of the card has left it")
        require(captureBarPointerLeft(pointer: CGPoint(x: 1500, y: 400), settlingFrame: detail), "A pointer above the card has left it")
        require(captureBarPointerLeft(pointer: CGPoint(x: 1700, y: 100), settlingFrame: detail), "A pointer on the far edge counts as outside")

        // Copy feedback (owner report 2026-12-04: Copy changed nothing on screen).
        require(captureBarCopyResult(imageReadable: true) == .copied, "A readable image is copied")
        require(captureBarCopyResult(imageReadable: false) == .failed, "An unreadable image is a failed copy")

        let copied = CaptureBarCopyFeedback(result: .copied, at: 100)
        require(captureBarCopyButton(feedback: nil, at: 100) == ("Copy", 0x4f8cff), "With no copy the button reads Copy")
        require(captureBarCopyButton(feedback: copied, at: 100.2) == ("Copied ✓", 0x2e9e5b), "Right after a copy the button reads Copied ✓ in green")
        require(captureBarCopyButton(feedback: copied, at: 101.49).title == "Copied ✓", "Feedback lasts about 1.5 seconds")
        require(captureBarCopyButton(feedback: copied, at: 101.5).title == "Copy", "After 1.5 seconds the button reads Copy again")
        require(copied.pillTitle == "Copied", "A resting card's pill reads Copied")
        require(copied.announcement == "Copied to clipboard", "VoiceOver hears Copied to clipboard")

        let failed = CaptureBarCopyFeedback(result: .failed, at: 100)
        require(captureBarCopyButton(feedback: failed, at: 100.5) == ("Copy failed", 0xd64545), "A failed copy reads Copy failed in red")
        require(failed.announcement == "Copy failed", "VoiceOver hears Copy failed")

        // A second press while Copied ✓ shows copies again and restarts the timer.
        let again = CaptureBarCopyFeedback(result: .copied, at: 101.2)
        require(captureBarCopyButton(feedback: again, at: 102.5).title == "Copied ✓", "A repeat press restarts the 1.5 second timer")
        require(captureBarCopyButton(feedback: again, at: 102.7).title == "Copy", "The restarted timer still ends")

        print("macOS capture bar logic tests passed: \(passed)")
    }

    static func require(_ condition: Bool, _ message: String) {
        guard condition else { fatalError("Assertion failed: \(message)") }
        passed += 1
    }
}
