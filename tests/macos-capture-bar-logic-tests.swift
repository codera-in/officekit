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

        // The summary arrives split, as Rust's card view sends it: the count (green when found), then the detail.
        func summary(_ json: String) -> CaptureBarMaskSummary? {
            try? JSONDecoder().decode(CaptureBarMaskSummary.self, from: Data(json.utf8))
        }
        require(
            summary(#"{"head":"7 items masked","detail":"1 face, 1 code","found":true}"#)
                == CaptureBarMaskSummary(head: "7 items masked", detail: "1 face, 1 code", found: true),
            "A count arrives with its extras and is shown in green")
        require(
            summary(#"{"head":"No personal details found","detail":null,"found":false}"#)
                == CaptureBarMaskSummary(head: "No personal details found", detail: nil, found: false),
            "Nothing found is plain text with no detail")
        require(
            summary(#"{"head":"No details found","detail":"No face or code check","found":false}"#)?.detail
                == "No face or code check",
            "The fallback note arrives as the detail")
        require(summary(#"{"head":"7 items masked"}"#) == nil, "A summary without its flag does not decode")

        // UX-3: the 176 pt dimensions line holds the dimensions only; the mask detail goes on the meta line after the
        // count, and every line fits at 11 pt (measured as the card's labels measure: a sized-to-fit text field).
        func fieldWidth(_ text: String, weight: NSFont.Weight = .regular, size: CGFloat = captureBarDetailTextSize) -> CGFloat {
            let field = NSTextField(labelWithString: text)
            field.font = .systemFont(ofSize: size, weight: weight)
            field.sizeToFit()
            return field.frame.width
        }
        require(captureBarDimsLineWidth == 176, "The dimensions line is 176 pt")
        require(captureBarDimsText(dims: "2880 × 1800", message: nil) == "2880 × 1800", "A masked card's dimensions line is the dimensions only")
        require(captureBarDimsText(dims: "2880 × 1800", message: "Already optimal") == "Already optimal · 2880 × 1800", "An optimal card says why first")
        require(captureBarDimsText(dims: "", message: "Couldn't mask — original kept") == "Couldn't mask — original kept", "A failure with no dimensions says why")
        for dims in ["2880 × 1800", "16384 × 16384"] {
            let width = fieldWidth(captureBarDimsText(dims: dims, message: nil))
            require(width <= captureBarDimsLineWidth, "\(dims) fits the dimensions line (measured \(width))")
        }
        let headFont = NSFont.systemFont(ofSize: captureBarDetailTextSize, weight: .semibold)
        // The longest summaries Rust's mask_summary builds (two-digit counts), with a long size label.
        let longest = [
            CaptureBarMaskSummary(head: "99 items masked", detail: "99 faces, 99 codes", found: true),
            CaptureBarMaskSummary(head: "99 items masked", detail: "No face or code check", found: true),
            CaptureBarMaskSummary(head: "No details found", detail: "No face or code check", found: false),
            CaptureBarMaskSummary(head: "No personal details found", detail: nil, found: false),
            CaptureBarMaskSummary(head: "99 faces, 99 codes masked", detail: nil, found: true),
        ]
        for badge in ["PNG", "JPEG", "WEBP", "HEIC", "TIFF", "GIF"] {
            let metaWidth = captureBarMetaLineWidth(badgeWidth: fieldWidth(badge, weight: .bold, size: 10) + 8)
            for mask in longest {
                let tail = captureBarMaskMetaTail(summary: mask, sizeLabel: "123.4 MB") { line in
                    (line as NSString).size(withAttributes: [.font: headFont]).width + captureBarLabelPadding <= metaWidth
                }
                let line = mask.head + tail
                let width = fieldWidth(line, weight: .semibold)
                require(width <= metaWidth, "\(badge): \"\(line)\" fits the \(metaWidth) pt meta line (measured \(width))")
                if let detail = mask.detail { require(tail.hasPrefix(" · " + detail), "\(badge): the detail follows the count") }
            }
        }
        let roomy = captureBarMaskMetaTail(summary: CaptureBarMaskSummary(head: "7 items masked", detail: "1 face, 1 code", found: true), sizeLabel: "171 KB") { _ in true }
        require(roomy == " · 1 face, 1 code · 171 KB", "With room, the size follows the detail")
        let tight = captureBarMaskMetaTail(summary: CaptureBarMaskSummary(head: "7 items masked", detail: "1 face, 1 code", found: true), sizeLabel: "171 KB") { _ in false }
        require(tight == " · 1 face, 1 code", "Without room, the size gives way to the detail")
        let noDetail = captureBarMaskMetaTail(summary: CaptureBarMaskSummary(head: "7 items masked", detail: nil, found: true), sizeLabel: "171 KB") { _ in false }
        require(noDetail == " · 171 KB", "With no detail the size always shows, as the mock")
        let nothing = captureBarMaskMetaTail(summary: CaptureBarMaskSummary(head: "No personal details found", detail: nil, found: false), sizeLabel: "171 KB") { _ in true }
        require(nothing.isEmpty, "Nothing found shows no size")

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
