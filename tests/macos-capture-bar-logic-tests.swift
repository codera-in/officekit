import AppKit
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

        // Privacy row (Mask PII, approved mock 2026-12-10).
        require(captureBarPrivacySegmentIndex(privacy: "mask") == 1, "Mask PII is the second segment")
        require(captureBarPrivacySegmentIndex(privacy: "off") == 0, "Off is the first segment")
        require(captureBarPrivacySegmentIndex(privacy: nil) == 0, "A card from an older build reads Off")
        require(captureBarPrivacySegmentIndex(privacy: "bogus") == 0, "An unknown value reads Off")
        require(captureBarPrivacyActions == ["privacy:off", "privacy:mask"], "Each segment sends its own action")
        require(captureBarPrivacyToggleAction(privacy: "off") == "privacy:mask", "⌘M on an unmasked card masks it")
        require(captureBarPrivacyToggleAction(privacy: nil) == "privacy:mask", "⌘M on an older card masks it")
        require(captureBarPrivacyToggleAction(privacy: "mask") == "privacy:off", "⌘M on a masked card turns it off")
        require(captureBarWorkingText(masking: true) == "Masking personal details…", "Masking says what it is doing")
        require(captureBarWorkingText(masking: false) == "Compressing…", "Other jobs still say Compressing…")
        require(captureBarScanningText == "Scanning on this Mac…", "The meta line says the scan is local")

        // The summary arrives split, as Rust's card view sends it: the count for the meta line, the rest after the size.
        func summary(_ json: String) -> CaptureBarMaskSummary? {
            try? JSONDecoder().decode(CaptureBarMaskSummary.self, from: Data(json.utf8))
        }
        require(
            summary(#"{"head":"7 items masked","detail":"1 face, 1 QR code","found":true}"#)
                == CaptureBarMaskSummary(head: "7 items masked", detail: "1 face, 1 QR code", found: true),
            "A count arrives with its extras and is shown in green")
        require(
            summary(#"{"head":"No personal details found","detail":null,"found":false}"#)
                == CaptureBarMaskSummary(head: "No personal details found", detail: nil, found: false),
            "Nothing found is plain text with no second line")
        require(
            summary(#"{"head":"No personal details found","detail":"Faces and codes not checked","found":false}"#)?.detail
                == "Faces and codes not checked",
            "The fallback note goes to the second line")
        require(summary(#"{"head":"7 items masked"}"#) == nil, "A summary without its flag does not decode")

        // The legend fits the card's 280 pt line at 11 pt.
        require(captureBarLegendText == "⌘C copy · ⌘E edit · ⌘M mask · right-click for more", "The legend names ⌘M")
        let legendWidth = (captureBarLegendText as NSString).size(withAttributes: [.font: NSFont.systemFont(ofSize: 11)]).width
        require(legendWidth <= 280, "The legend fits 280 pt (measured \(legendWidth))")

        print("macOS capture bar logic tests passed: \(passed)")
    }

    static func require(_ condition: Bool, _ message: String) {
        guard condition else { fatalError("Assertion failed: \(message)") }
        passed += 1
    }
}
