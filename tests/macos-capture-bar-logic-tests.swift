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
        require(captureBarCopyButton(feedback: nil, at: 100) == ("Copy", 0x4f49df), "With no copy the button reads Copy, in the accent")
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

        // Copy text (approved OCR mock, 2026-12-13): File › Copy text, right after Copy to clipboard, on ⌘T.
        let fileActions = captureBarFileMenu.map { $0.action }
        require(fileActions == ["save", "copy", "copy-text", "finder"], "Copy text follows Copy to clipboard in File")
        let copyText = captureBarFileMenu.first { $0.action == "copy-text" }
        require(copyText?.title == "Copy text" && copyText?.key == "t", "Copy text reads Copy text on ⌘T")
        // QA-3: the panel reads this one table, so ⌘T is tested where it is defined.
        require(captureBarHoverKeyAction("t") == "copy-text" && captureBarHoverKeyAction("T") == "copy-text", "⌘T sends Copy text")
        require(captureBarHoverKeyAction("m") == nil, "⌘M is the privacy toggle, handled with the card")
        for item in captureBarFileMenu {
            require(captureBarHoverKeyAction(item.key) == item.action, "File › \(item.title) and ⌘\(item.key.uppercased()) send the same action")
        }
        require(Set(captureBarHoverKeys.values).count == captureBarHoverKeys.count, "No two keys send the same action")
        // P-003: every note Rust's copy_text can send fits the 176 pt line, with the widest dimensions a card shows;
        // when note and dimensions do not fit together, the note is shown on its own.
        let dimsFits: (String) -> Bool = { fieldWidth($0) <= captureBarDimsLineWidth }
        let notes = ["Reading text…", "No text found", "Text reading isn't available", "Couldn't read the text",
                     "Couldn't copy the text", "Wait for masking to finish", "Copied 1 line of text", "Copied 99 lines of text",
                     "Copied 9999 lines of text"]
        for note in notes {
            for dims in ["1440 × 900", "3024 × 1964", "16384 × 16384"] {
                let line = captureBarDimsText(dims: dims, message: note, fits: dimsFits)
                require(fieldWidth(line) <= captureBarDimsLineWidth, "\(line) fits the dimensions line (measured \(fieldWidth(line)))")
                require(line.hasPrefix(note), "\(note) is never cut")
            }
        }
        require(captureBarDimsText(dims: "3024 × 1964", message: "Text reading isn't available", fits: dimsFits) == "Text reading isn't available",
                "A note too long to share the line drops the dimensions")

        workingOverlayLayout()
        workingOverlaySpinner()
        workingOverlayViewLayout()

        print("macOS capture bar logic tests passed: \(passed)")
    }

    /// Owner request 2026-12-11: a spinner beside "Masking personal details…" so a running mask does not look stuck.
    /// Review CR-1/QA-2: the 176 pt older card must not truncate the text.
    static func workingOverlayLayout() {
        let font = NSFont.systemFont(ofSize: 12, weight: .semibold)
        let spinner = CGSize(width: 16, height: 16)
        let sizes = [
            ("newest card", CGSize(width: 220, height: 138)),
            ("older card", CGSize(width: 176, height: 110)),
            ("hover card", CGSize(width: 280, height: 150)),
        ]
        for masking in [true, false] {
            let text = captureBarWorkingText(masking: masking)
            let field = NSTextField(labelWithString: text)
            field.font = font
            field.sizeToFit()
            let fitting = field.frame.size
            for (name, size) in sizes {
                let placed = captureBarWorkingLayout(size: size, spinner: spinner, text: fitting)
                let what = "\(text) on the \(name)"
                require(placed.label.width >= fitting.width, "\(what): the text keeps its full width (\(placed.label.width) < \(fitting.width))")
                require(!placed.spinner.intersects(placed.label), "\(what): spinner and text do not overlap")
                let box = CGRect(origin: .zero, size: size)
                require(box.contains(placed.spinner) && box.contains(placed.label), "\(what): both stay inside the overlay")
                require(abs(placed.spinner.union(placed.label).midX - size.width / 2) < 0.5, "\(what): the group is centred")
            }
        }
        // Side by side where it fits; stacked, spinner on top, where it does not.
        let masking = NSTextField(labelWithString: captureBarWorkingText(masking: true))
        masking.font = font
        masking.sizeToFit()
        let row = captureBarWorkingLayout(size: CGSize(width: 280, height: 150), spinner: spinner, text: masking.frame.size)
        require(row.spinner.maxX <= row.label.minX, "On the hover card the spinner sits left of the text")
        let stacked = captureBarWorkingLayout(size: CGSize(width: 176, height: 110), spinner: spinner, text: masking.frame.size)
        require(stacked.spinner.minY >= stacked.label.maxY, "On the older card the spinner sits above the text")
    }

    /// The real overlay's own layout() places what ships (QA-4): full text, no overlap, inside, stacked only when narrow.
    static func workingOverlayViewLayout() {
        for masking in [true, false] {
            let text = captureBarWorkingText(masking: masking)
            let probe = NSTextField(labelWithString: text)
            probe.font = .systemFont(ofSize: 12, weight: .semibold)
            probe.sizeToFit()
            let fitting = probe.frame.width
            for (name, size) in [("older card", NSSize(width: 176, height: 110)), ("newest card", NSSize(width: 220, height: 138)), ("hover card", NSSize(width: 280, height: 150))] {
                let overlay = CaptureBarWorkingOverlay(text: masking ? captureBarWorkingText(masking: false) : text)
                overlay.frame = NSRect(origin: .zero, size: size)
                overlay.text = text
                overlay.layout()
                guard let label = overlay.subviews.compactMap({ $0 as? NSTextField }).first,
                      let spinner = overlay.subviews.compactMap({ $0 as? NSProgressIndicator }).first else {
                    require(false, "The overlay has a label and a spinner")
                    continue
                }
                let what = "\(text) laid out by the overlay on the \(name)"
                require(label.frame.width >= fitting, "\(what): the text keeps its full width (\(label.frame.width) < \(fitting))")
                require(spinner.frame.width == 16 && spinner.frame.height == 16, "\(what): the spinner is 16 pt")
                require(!spinner.frame.intersects(label.frame), "\(what): spinner and text do not overlap")
                require(overlay.bounds.contains(spinner.frame) && overlay.bounds.contains(label.frame), "\(what): both stay inside")
                require(abs(spinner.frame.union(label.frame).midX - size.width / 2) < 0.5, "\(what): the group is centred")
                let stacked = spinner.frame.minY >= label.frame.maxY
                let beside = spinner.frame.maxX <= label.frame.minX
                if masking && name == "older card" {
                    require(stacked, "\(what): the spinner sits above the text")
                } else {
                    require(beside, "\(what): the spinner sits left of the text")
                }
            }
        }
    }

    /// Drives the real overlay: spins only while shown in a window, starts once per showing (QA-1, pitfall P-002).
    static func workingOverlaySpinner() {
        _ = NSApplication.shared
        let spinner = CountingSpinner()
        let overlay = CaptureBarWorkingOverlay(text: captureBarWorkingText(masking: true), spinner: spinner)
        let parent = NSView(frame: NSRect(x: 0, y: 0, width: 300, height: 200))
        parent.addSubview(overlay)
        require(spinner.starts == 0 && !overlay.isSpinning, "Off-window, the spinner does not run")

        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 300, height: 200), styleMask: [.borderless], backing: .buffered, defer: true)
        window.contentView = parent
        require(spinner.starts == 1 && spinner.running && overlay.isSpinning, "Shown in a window, it spins")

        overlay.text = captureBarWorkingText(masking: false)
        overlay.isHidden = false
        overlay.layout()
        overlay.text = captureBarWorkingText(masking: true)
        require(spinner.starts == 1, "Re-renders while shown do not restart it")

        overlay.isHidden = true
        require(spinner.stops == 1 && !spinner.running, "Hidden when the job ends, it stops")
        // The hover card opening and closing over an idle card must not touch its stopped spinner.
        parent.isHidden = true
        parent.isHidden = false
        window.contentView = NSView()
        window.contentView = parent
        require(spinner.starts == 1 && spinner.stops == 1, "An idle overlay is not restarted or re-stopped by its card re-showing (starts \(spinner.starts), stops \(spinner.stops))")
        overlay.isHidden = false
        require(spinner.starts == 2 && spinner.running, "Shown for the next job, it spins again")

        parent.isHidden = true
        require(!spinner.running && !overlay.isSpinning, "Hidden through an ancestor (the hover card closing), it stops")
        parent.isHidden = false
        require(spinner.running && spinner.starts == 3, "Ancestor shown again, it spins")

        overlay.removeFromSuperview()
        require(!spinner.running, "Removed from the window, it stops")
    }

    static func require(_ condition: Bool, _ message: String) {
        guard condition else { fatalError("Assertion failed: \(message)") }
        passed += 1
    }
}

/// Records the overlay's start and stop calls without animating.
private final class CountingSpinner: NSProgressIndicator {
    private(set) var starts = 0
    private(set) var stops = 0
    var running: Bool { starts > stops }

    override func startAnimation(_ sender: Any?) {
        starts += 1
    }

    override func stopAnimation(_ sender: Any?) {
        stops += 1
    }
}
