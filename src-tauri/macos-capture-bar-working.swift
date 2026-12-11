import AppKit

/// The dark "Compressing…" / "Masking personal details…" overlay on a screenshot card, with a spinner beside (or, on
/// a narrow card, above) the text so a long job reads as alive, not stuck. The spinner runs only while the overlay is
/// in a window and neither it nor an ancestor is hidden, and starts once per showing, so re-renders do not restart it.
/// Its own file so the AppKit test drives this exact view (tests/macos-capture-bar-logic-tests.swift).
final class CaptureBarWorkingOverlay: NSView {
    private let spinner: NSProgressIndicator
    private let label = NSTextField(labelWithString: "")
    private(set) var isSpinning = false

    var text: String {
        get { label.stringValue }
        set {
            guard newValue != label.stringValue else { return }
            label.stringValue = newValue
            needsLayout = true
        }
    }

    /// `spinner` is a seam for the test, which passes one that counts its start and stop calls.
    init(text: String, cornerRadius: CGFloat = 0, spinner: NSProgressIndicator = NSProgressIndicator()) {
        self.spinner = spinner
        super.init(frame: .zero)
        wantsLayer = true
        layer?.backgroundColor = NSColor(srgbRed: 0x1c / 255, green: 0x1c / 255, blue: 0x22 / 255, alpha: 0.7).cgColor
        layer?.cornerRadius = cornerRadius
        spinner.frame.size = NSSize(width: 16, height: 16)
        spinner.style = .spinning
        spinner.controlSize = .small
        spinner.isIndeterminate = true
        spinner.isDisplayedWhenStopped = false
        // Light on the dark overlay in both system appearances.
        spinner.appearance = NSAppearance(named: .darkAqua)
        spinner.setAccessibilityElement(false)
        label.font = .systemFont(ofSize: 12, weight: .semibold)
        label.textColor = .white
        label.lineBreakMode = .byTruncatingTail
        label.maximumNumberOfLines = 1
        label.isSelectable = false
        label.stringValue = text
        addSubview(spinner)
        addSubview(label)
    }

    required init?(coder: NSCoder) {
        fatalError("CaptureBarWorkingOverlay is created in code only")
    }

    override func viewDidHide() {
        super.viewDidHide()
        syncSpinner()
    }

    override func viewDidUnhide() {
        super.viewDidUnhide()
        syncSpinner()
    }

    override func viewDidMoveToWindow() {
        super.viewDidMoveToWindow()
        syncSpinner()
    }

    private func syncSpinner() {
        let on = window != nil && !isHiddenOrHasHiddenAncestor
        guard on != isSpinning else { return }
        isSpinning = on
        if on {
            spinner.startAnimation(nil)
        } else {
            spinner.stopAnimation(nil)
        }
    }

    override func layout() {
        super.layout()
        label.sizeToFit()
        let placed = captureBarWorkingLayout(size: bounds.size, spinner: spinner.frame.size, text: label.frame.size)
        spinner.frame = placed.spinner
        label.frame = placed.label
    }
}
