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
    // The primary button takes the redesign accent (prototype `.btn.primary`, --accent).
    return ("Copy", 0x4f49df)
}

// MARK: - Right-click menu

/// The File section of the card's right-click menu, in order. Copy text (⌘T) reads the image's text onto the
/// clipboard, right after Copy to clipboard (approved OCR mock, 2026-12-13).
let captureBarFileMenu: [(title: String, action: String, key: String)] = [
    ("Save as…", "save", "s"),
    ("Copy to clipboard", "copy", "c"),
    ("Copy text", "copy-text", "t"),
    ("Show in Finder", "finder", "f"),
]

/// ⌘ + key while a card is hovered: the action it sends. ⌘⌫ (dismiss) and ⌘M (the privacy toggle, which depends on
/// the card) are handled beside it in the panel.
let captureBarHoverKeys: [String: String] = [
    "c": "copy", "t": "copy-text", "s": "save", "e": "edit", "k": "crop", "a": "aggressive", "z": "restore",
    "d": "compare", "f": "finder", "1": "convert:jpeg", "2": "convert:webp", "3": "convert:avif",
]

/// The action a hovered card's ⌘ + key sends, or nil.
func captureBarHoverKeyAction(_ key: String) -> String? {
    captureBarHoverKeys[key.lowercased()]
}

// MARK: - Privacy row (Mask PII, approved mock design/mocks/screenshot-capture-mask-pii.html, 2026-12-10)

/// The one line of shortcuts under the buttons; the right-click menu still lists them all.
let captureBarLegendText = "⌘C copy · ⌘E edit · ⌘M mask · right-click for more"

/// What the Privacy row's segments send, in order: Off, Mask PII.
let captureBarPrivacyActions = ["privacy:off", "privacy:mask"]

/// The selected segment for the card's `privacy` ("off" or "mask"); a card from an older build reads Off.
func captureBarPrivacySegmentIndex(privacy: String?) -> Int {
    privacy == "mask" ? 1 : 0
}

/// ⌘M turns the row to the other choice.
func captureBarPrivacyToggleAction(privacy: String?) -> String {
    privacy == "mask" ? "privacy:off" : "privacy:mask"
}

/// The working overlay's text.
func captureBarWorkingText(masking: Bool) -> String {
    masking ? "Masking personal details…" : "Compressing…"
}

/// Side margin and spinner-to-text gap inside the working overlay.
let captureBarWorkingMargin: CGFloat = 8
let captureBarWorkingGap: CGFloat = 6

/// Where the working overlay puts its spinner and text, in a bottom-left-origin box of `size`. The spinner sits left
/// of the text when both fit on one line; otherwise (the 176 pt older card with "Masking personal details…") it sits
/// above the text, so the text keeps its full width instead of truncating. Both are centred.
func captureBarWorkingLayout(size: CGSize, spinner: CGSize, text: CGSize) -> (spinner: CGRect, label: CGRect) {
    let room = max(0, size.width - 2 * captureBarWorkingMargin)
    let rowWidth = spinner.width + captureBarWorkingGap + text.width
    if rowWidth <= room {
        let x = (size.width - rowWidth) / 2
        return (
            CGRect(x: x, y: (size.height - spinner.height) / 2, width: spinner.width, height: spinner.height),
            CGRect(x: x + spinner.width + captureBarWorkingGap, y: (size.height - text.height) / 2, width: text.width, height: text.height)
        )
    }
    // Stacked, the text may use the full width, as it did before the spinner (162 pt on the 176 pt card).
    let textWidth = min(text.width, size.width)
    let bottom = (size.height - (spinner.height + captureBarWorkingGap + text.height)) / 2
    return (
        CGRect(x: (size.width - spinner.width) / 2, y: bottom + text.height + captureBarWorkingGap, width: spinner.width, height: spinner.height),
        CGRect(x: (size.width - textWidth) / 2, y: bottom, width: textWidth, height: text.height)
    )
}

/// The meta line while the mask runs.
let captureBarScanningText = "Scanning on this Mac…"

/// The card's mask summary as Rust builds it: `head` ("7 items masked", "No personal details found"), in green
/// when something was `found`, then `detail` ("1 face, 1 code", "No face or code check"), both on the meta line.
struct CaptureBarMaskSummary: Decodable, Equatable {
    let head: String
    let detail: String?
    let found: Bool
}

/// The detail card's text lines: 11 pt system font. The dimensions line is 176 pt wide (Restore original sits to
/// its right); the meta line takes the 280 pt row less the format badge and a 6 pt gap.
let captureBarDetailTextSize: CGFloat = 11
let captureBarDimsLineWidth: CGFloat = 176
/// A label's text needs this much more than its measured width (the field's own insets).
let captureBarLabelPadding: CGFloat = 5

func captureBarMetaLineWidth(badgeWidth: CGFloat) -> CGFloat {
    280 - badgeWidth - 6
}

/// The dimensions line: a failed or "Already optimal" card says why first; a masked card's detail never goes here
/// (it cut off "1440 × 900 · Faces and codes not checked", review round 1 UX-3).
/// `fits` measures a candidate line; when the message and the dimensions do not fit together, the message wins.
func captureBarDimsText(dims: String, message: String?, fits: (String) -> Bool = { _ in true }) -> String {
    guard let message, !message.isEmpty else { return dims }
    if dims.isEmpty { return message }
    let both = message + " · " + dims
    return fits(both) ? both : message
}

/// What follows a mask's head on the meta line: " · 1 face, 1 code", then " · 171 KB" when something was masked
/// and the whole line still fits (`fits` measures head + tail).
func captureBarMaskMetaTail(summary: CaptureBarMaskSummary, sizeLabel: String, fits: (String) -> Bool) -> String {
    var tail = summary.detail.map { " · " + $0 } ?? ""
    if summary.found {
        let withSize = tail + " · " + sizeLabel
        if summary.detail == nil || fits(summary.head + withSize) { tail = withSize }
    }
    return tail
}
