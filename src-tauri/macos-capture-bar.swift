import AppKit
import Foundation
import ImageIO
import Quartz
import UniformTypeIdentifiers

// Native floating preview cards for the screenshot capture bar (HLD docs/hld/screenshot-capture-bar.md, §2 and §4).
// Rust owns card state and decides when cards close. This file only draws cards and reports user actions
// back as {"cardId": "...", "action": "..."} through the callback registered with officekit_capture_bar_register.

// MARK: - Wire types

private struct CaptureBarPipeline: Decodable {
    let id: String
    let name: String
}

private struct CaptureBarCard: Decodable {
    let id: String
    let imagePath: String
    let originalPath: String?
    let name: String
    let format: String
    let sizeLabel: String
    let savingLabel: String?
    let detailSize: String
    let dims: String
    let state: String
    let message: String?
    let timerMs: Int
    let closeAfterMs: Int
    let corner: String
    let index: Int
    let currentFormat: String
    /// False for JPEG, AVIF and HEIC originals, which have no pixel-exact re-encode.
    let losslessAvailable: Bool
    let pipelines: [CaptureBarPipeline]
    /// The Privacy row: "off" or "mask". Optional so a card from an older build still decodes.
    let privacy: String?
    /// What the last mask covered, or nil.
    let maskSummary: CaptureBarMaskSummary?
    /// A Mask PII job is running.
    let masking: Bool?

    /// A Mask PII job is running and the card is still showing its progress.
    var isMasking: Bool { masking == true && state == "compressing" }
}

private enum CaptureBarMetrics {
    static let maxJSONBytes = 64 * 1024
    static let inset: CGFloat = 16
    static let stackGap: CGFloat = 8
    static let previewSize = NSSize(width: 220, height: 138)
    static let olderSize = NSSize(width: 176, height: 110)
    // 368 pt: the format, compression and Privacy rows fit between the details and the Copy and Edit buttons
    // (2026-12-05; Privacy row added by the approved Mask PII mock, 2026-12-10).
    static let detailSize = NSSize(width: 300, height: 368)
    static let timerHeight: CGFloat = 3
    static let fadeDuration = 0.2
    static let growDuration = 0.15
}

private let captureBarMarkerType = NSPasteboard.PasteboardType("app.officekit.capture-bar")

private func captureBarColor(_ hex: UInt32, alpha: CGFloat = 1) -> NSColor {
    NSColor(
        srgbRed: CGFloat((hex >> 16) & 0xff) / 255,
        green: CGFloat((hex >> 8) & 0xff) / 255,
        blue: CGFloat(hex & 0xff) / 255,
        alpha: alpha
    )
}

private func captureBarLabel(
    _ text: String = "",
    size: CGFloat = 11,
    weight: NSFont.Weight = .regular,
    color: NSColor = .white
) -> NSTextField {
    let field = NSTextField(labelWithString: text)
    field.font = .systemFont(ofSize: size, weight: weight)
    field.textColor = color
    field.lineBreakMode = .byTruncatingTail
    field.maximumNumberOfLines = 1
    field.isSelectable = false
    return field
}

/// The dark "Compressing…" / "Masking personal details…" overlay, with a spinner beside the text so a long job reads
/// as alive, not stuck. The spinner runs only while the overlay is actually on screen (itself and its ancestors shown).
private final class CaptureBarWorkingOverlay: NSView {
    private let spinner = NSProgressIndicator(frame: NSRect(x: 0, y: 0, width: 16, height: 16))
    private let label = captureBarLabel(size: 12, weight: .semibold)
    private var spinning = false

    var text: String {
        get { label.stringValue }
        set {
            guard newValue != label.stringValue else { return }
            label.stringValue = newValue
            needsLayout = true
        }
    }

    init(text: String, cornerRadius: CGFloat = 0) {
        super.init(frame: .zero)
        wantsLayer = true
        layer?.backgroundColor = captureBarColor(0x1c1c22, alpha: 0.7).cgColor
        layer?.cornerRadius = cornerRadius
        spinner.style = .spinning
        spinner.controlSize = .small
        spinner.isIndeterminate = true
        spinner.isDisplayedWhenStopped = false
        spinner.appearance = NSAppearance(named: .darkAqua)
        spinner.setAccessibilityElement(false)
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

    /// Starts or stops only when visibility changes, so a re-render does not restart the animation.
    private func syncSpinner() {
        let on = window != nil && !isHiddenOrHasHiddenAncestor
        guard on != spinning else { return }
        spinning = on
        if on {
            spinner.startAnimation(nil)
        } else {
            spinner.stopAnimation(nil)
        }
    }

    /// Spinner, 6 pt gap, then the text, centred as one row; the text truncates if the row is too wide.
    override func layout() {
        super.layout()
        let gap: CGFloat = 6
        let spin = spinner.frame.size
        label.sizeToFit()
        let textWidth = min(label.frame.width, max(0, bounds.width - 16 - spin.width - gap))
        let x = (bounds.width - (spin.width + gap + textWidth)) / 2
        spinner.frame.origin = NSPoint(x: x, y: (bounds.height - spin.height) / 2)
        label.frame = NSRect(
            x: x + spin.width + gap,
            y: (bounds.height - label.frame.height) / 2,
            width: textWidth,
            height: label.frame.height
        )
    }
}

/// The detail card's corner radius on glass (12 before the glass refresh).
private let captureBarDetailRadius: CGFloat = 18

/// A borderless capsule button. `ink` may be a dynamic glass colour; it resolves when the title draws.
private func captureBarButton(_ title: String, fill: UInt32?, size: CGFloat, ink: NSColor, weight: NSFont.Weight = .medium) -> NSButton {
    let button = NSButton(title: title, target: nil, action: nil)
    button.isBordered = false
    button.focusRingType = .none
    button.wantsLayer = true
    // Capsules on glass: the 26 pt Copy and Edit buttons round fully.
    button.layer?.cornerRadius = 13
    if let fill {
        button.layer?.backgroundColor = captureBarColor(fill).cgColor
    }
    button.attributedTitle = NSAttributedString(
        string: title,
        attributes: [
            .foregroundColor: ink,
            .font: NSFont.systemFont(ofSize: size, weight: weight),
        ]
    )
    return button
}

private func captureBarThumbnail(path: String) -> CGImage? {
    guard let source = CGImageSourceCreateWithURL(URL(fileURLWithPath: path) as CFURL, nil) else { return nil }
    let options: [CFString: Any] = [
        kCGImageSourceCreateThumbnailFromImageAlways: true,
        kCGImageSourceCreateThumbnailWithTransform: true,
        kCGImageSourceThumbnailMaxPixelSize: 640,
    ]
    return CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary)
}

// MARK: - Actions

/// One menu item or button. Sends its action through the controller, which reports it to Rust.
private final class CaptureBarPick: NSObject {
    var cardId: String
    let action: String

    init(cardId: String, action: String) {
        self.cardId = cardId
        self.action = action
        super.init()
    }

    @objc func runAction() {
        CaptureBarController.shared.perform(cardId: cardId, action: action)
    }
}

/// One segmented control on the card (format or compression). Each segment sends its own action, the same actions the
/// right-click menu sends, so the card and the menu cannot disagree (post-screenshot popup, approved 2026-12-05).
private final class CaptureBarSegmentPick: NSObject {
    var cardId = ""
    let actions: [String]
    var onChoose: ((Int) -> Void)?

    init(actions: [String]) {
        self.actions = actions
        super.init()
    }

    @objc func chose(_ sender: NSSegmentedControl) {
        let index = sender.selectedSegment
        guard index >= 0, index < actions.count else { return }
        onChoose?(index)
        CaptureBarController.shared.perform(cardId: cardId, action: actions[index])
    }
}

private final class CaptureBarContextMenu: NSMenu {
    var cardId = ""
    /// Keeps the actions alive; NSMenuItem.target is weak.
    var picks: [CaptureBarPick] = []
}

private struct CaptureBarMenuBuilder {
    let menu: CaptureBarContextMenu

    func item(_ title: String, _ action: String, key: String = "", enabled: Bool = true, checked: Bool = false) -> NSMenuItem {
        let pick = CaptureBarPick(cardId: menu.cardId, action: action)
        menu.picks.append(pick)
        let item = NSMenuItem(title: title, action: #selector(CaptureBarPick.runAction), keyEquivalent: key)
        item.target = pick
        item.isEnabled = enabled
        item.state = checked ? .on : .off
        if key == " " {
            item.keyEquivalentModifierMask = []
        }
        return item
    }

    func submenu(_ title: String, enabled: Bool, _ children: [NSMenuItem]) -> NSMenuItem {
        let parent = NSMenuItem(title: title, action: nil, keyEquivalent: "")
        let sub = NSMenu(title: title)
        sub.autoenablesItems = false
        for child in children {
            sub.addItem(child)
        }
        parent.submenu = sub
        parent.isEnabled = enabled
        return parent
    }

    func header(_ title: String) -> NSMenuItem {
        if #available(macOS 14.0, *) {
            return NSMenuItem.sectionHeader(title: title)
        }
        let item = NSMenuItem(title: title, action: nil, keyEquivalent: "")
        item.isEnabled = false
        return item
    }
}

// MARK: - Card view

/// Image view that can be dragged out of the app as a file (NSDraggingSource, copy).
private final class CaptureBarDragView: NSView, NSDraggingSource {
    var fileURL: URL?

    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }

    override func mouseDown(with event: NSEvent) {
        // Intentionally empty: a drag starts from mouseDragged; a plain click does nothing.
    }

    override func mouseDragged(with event: NSEvent) {
        guard let url = fileURL else { return }
        let item = NSDraggingItem(pasteboardWriter: url as NSURL)
        item.setDraggingFrame(bounds, contents: NSImage(contentsOf: url))
        beginDraggingSession(with: [item], event: event, source: self)
    }

    func draggingSession(_ session: NSDraggingSession, sourceOperationMaskFor context: NSDraggingContext) -> NSDragOperation {
        .copy
    }
}

private final class CaptureBarContentView: NSView {
    weak var owner: CaptureBarPanel?
    private var card: CaptureBarCard?
    private var hovered = false
    private var loadedPath: String?
    private var trackingArea: NSTrackingArea?

    // Resting preview (not hovered)
    private let restingImage = CaptureBarDragView()
    private let overlay = CaptureBarWorkingOverlay(text: "Compressing…")
    private let pill = NSView()
    private let pillLabel = captureBarLabel()
    private let timerBar = NSView()

    // Detail card (hovered)
    private let detail = NSView()
    /// Liquid Glass behind the detail card (approved 2026-12-11, DESIGN_SYSTEM.md "Native glass overlays").
    private let detailGlass = OfficeKitGlassBackground(cornerRadius: captureBarDetailRadius)
    private let detailImage = CaptureBarDragView()
    /// "Masking personal details…" over the preview while the mask runs.
    private let detailOverlay = CaptureBarWorkingOverlay(text: captureBarWorkingText(masking: true), cornerRadius: 8)
    private let nameLabel = captureBarLabel(size: 12, weight: .semibold, color: OfficeKitGlassInk.primary)
    private let badgeLabel = captureBarLabel(size: 10, weight: .bold, color: OfficeKitGlassInk.secondary)
    private let sizeLabel = captureBarLabel(color: OfficeKitGlassInk.secondary)
    private let dimsLabel = captureBarLabel(color: OfficeKitGlassInk.secondary)
    private let legendLabel = NSTextField(wrappingLabelWithString: "")
    private let divider = NSView()
    private let closeButton = captureBarButton("×", fill: nil, size: 15, ink: OfficeKitGlassInk.secondary)
    private let copyButton = captureBarButton("Copy", fill: 0x4f8cff, size: 12, ink: .white)
    private let editButton = captureBarButton("Edit", fill: nil, size: 12, ink: OfficeKitGlassInk.primary)
    private let formatControl = NSSegmentedControl(labels: ["PNG", "JPEG", "WebP", "AVIF", "HEIC"], trackingMode: .selectOne, target: nil, action: nil)
    private let compressionControl = NSSegmentedControl(labels: ["Lossless", "Balanced", "Smallest"], trackingMode: .selectOne, target: nil, action: nil)
    private let privacyLabel = captureBarLabel("Privacy", color: OfficeKitGlassInk.secondary)
    private let privacyControl = NSSegmentedControl(labels: ["Off", "Mask PII"], trackingMode: .selectOne, target: nil, action: nil)
    private let restoreButton = captureBarButton("Restore original", fill: nil, size: 11, ink: OfficeKitGlassInk.link, weight: .semibold)
    private let formatPick = CaptureBarSegmentPick(actions: ["convert:png", "convert:jpeg", "convert:webp", "convert:avif", "convert:heic"])
    private let compressionPick = CaptureBarSegmentPick(actions: ["compression:lossless", "compression:balanced", "compression:smallest"])
    private let privacyPick = CaptureBarSegmentPick(actions: captureBarPrivacyActions)
    private let pickRestore = CaptureBarPick(cardId: "", action: "restore")
    /// The compression the person last chose; a new card starts with it. It is not stored on disk.
    private var compressionChoice = "balanced"
    private let pickClose = CaptureBarPick(cardId: "", action: "dismiss")
    private let pickCopy = CaptureBarPick(cardId: "", action: "copy")
    private let pickEdit = CaptureBarPick(cardId: "", action: "edit")

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        setUp()
    }

    required init?(coder: NSCoder) {
        fatalError("CaptureBarContentView is created in code only")
    }

    private func setUp() {
        wantsLayer = true
        layer?.masksToBounds = true
        layer?.cornerRadius = 10
        layer?.borderWidth = 1
        layer?.borderColor = captureBarColor(0xffffff, alpha: 0.33).cgColor

        restingImage.wantsLayer = true
        restingImage.layer?.contentsGravity = .resizeAspectFill
        restingImage.layer?.backgroundColor = captureBarColor(0xdfe7f5).cgColor
        addSubview(restingImage)

        addSubview(overlay)

        pill.wantsLayer = true
        pill.layer?.backgroundColor = captureBarColor(0x1c1c22, alpha: 0.85).cgColor
        pill.layer?.cornerRadius = 6
        pill.addSubview(pillLabel)
        addSubview(pill)

        timerBar.wantsLayer = true
        timerBar.layer?.backgroundColor = captureBarColor(0x4f8cff).cgColor
        addSubview(timerBar)

        detail.wantsLayer = true
        detail.layer?.cornerRadius = captureBarDetailRadius
        detail.layer?.borderWidth = 1
        detail.addSubview(detailGlass)
        detailImage.wantsLayer = true
        detailImage.layer?.contentsGravity = .resizeAspectFill
        detailImage.layer?.cornerRadius = 8
        detailImage.layer?.masksToBounds = true
        detailImage.layer?.backgroundColor = captureBarColor(0xdfe7f5).cgColor
        detail.addSubview(detailImage)
        detailOverlay.isHidden = true
        detail.addSubview(detailOverlay)
        detail.addSubview(nameLabel)
        detail.addSubview(closeButton)
        badgeLabel.alignment = .center
        badgeLabel.wantsLayer = true
        badgeLabel.layer?.borderWidth = 1
        badgeLabel.layer?.cornerRadius = 4
        detail.addSubview(badgeLabel)
        detail.addSubview(sizeLabel)
        detail.addSubview(dimsLabel)
        detail.addSubview(copyButton)
        detail.addSubview(editButton)
        detail.addSubview(formatControl)
        detail.addSubview(compressionControl)
        detail.addSubview(privacyLabel)
        detail.addSubview(privacyControl)
        detail.addSubview(restoreButton)
        formatControl.segmentStyle = .rounded
        compressionControl.segmentStyle = .rounded
        privacyControl.segmentStyle = .rounded
        formatControl.controlSize = .small
        compressionControl.controlSize = .small
        privacyControl.controlSize = .small
        privacyControl.target = privacyPick
        privacyControl.action = #selector(CaptureBarSegmentPick.chose(_:))
        formatControl.target = formatPick
        formatControl.action = #selector(CaptureBarSegmentPick.chose(_:))
        compressionControl.target = compressionPick
        compressionControl.action = #selector(CaptureBarSegmentPick.chose(_:))
        compressionPick.onChoose = { [weak self] index in
            self?.compressionChoice = ["lossless", "balanced", "smallest"][index]
        }
        restoreButton.target = pickRestore
        restoreButton.action = #selector(CaptureBarPick.runAction)
        // The rows say what they change, so a VoiceOver user hears a format and a compression, not two bare segments.
        formatControl.setAccessibilityLabel("Format")
        compressionControl.setAccessibilityLabel("Compression")
        privacyControl.setAccessibilityLabel("Privacy")
        divider.wantsLayer = true
        detail.addSubview(divider)
        applyGlassLayerColors()
        legendLabel.attributedStringValue = captureBarLegend()
        legendLabel.maximumNumberOfLines = 2
        legendLabel.isSelectable = false
        detail.addSubview(legendLabel)
        addSubview(detail)

        // VoiceOver: "Dismiss", not "multiplication sign"; each preview names its capture.
        closeButton.setAccessibilityLabel("Dismiss")
        for image in [restingImage, detailImage] {
            image.setAccessibilityElement(true)
            image.setAccessibilityRole(.image)
        }
        closeButton.target = pickClose
        closeButton.action = #selector(CaptureBarPick.runAction)
        copyButton.target = pickCopy
        copyButton.action = #selector(CaptureBarPick.runAction)
        editButton.target = pickEdit
        editButton.action = #selector(CaptureBarPick.runAction)
    }

    /// One line on the card (approved 2026-12-05; ⌘M added with Mask PII, 2026-12-10). The shortcuts still work; the
    /// right-click menu lists them all.
    private func captureBarLegend() -> NSAttributedString {
        return NSAttributedString(
            string: captureBarLegendText,
            attributes: [.font: NSFont.systemFont(ofSize: 11), .foregroundColor: OfficeKitGlassInk.secondary]
        )
    }

    /// Layer colours keep a fixed CGColor, so they are set again whenever the card's appearance changes.
    private func applyGlassLayerColors() {
        let hairline = officeKitGlassCGColor(OfficeKitGlassInk.hairline, in: self)
        detail.layer?.borderColor = hairline
        badgeLabel.layer?.borderColor = hairline
        divider.layer?.backgroundColor = hairline
        editButton.layer?.backgroundColor = officeKitGlassCGColor(OfficeKitGlassInk.clearFill, in: self)
    }

    override func viewDidChangeEffectiveAppearance() {
        super.viewDidChangeEffectiveAppearance()
        applyGlassLayerColors()
    }


    // MARK: Events

    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }

    override func updateTrackingAreas() {
        if let trackingArea {
            removeTrackingArea(trackingArea)
        }
        let area = NSTrackingArea(
            rect: .zero,
            options: [.mouseEnteredAndExited, .activeAlways, .inVisibleRect],
            owner: self,
            userInfo: nil
        )
        addTrackingArea(area)
        trackingArea = area
        super.updateTrackingAreas()
    }

    override func mouseEntered(with event: NSEvent) {
        owner?.setHovered(true)
    }

    override func mouseExited(with event: NSEvent) {
        owner?.pointerMayHaveLeft()
    }

    override func rightMouseDown(with event: NSEvent) {
        owner?.presentMenu(event: event)
    }

    /// Labels would swallow right-clicks and hover; route them to the card instead.
    override func hitTest(_ point: NSPoint) -> NSView? {
        guard let hit = super.hitTest(point) else { return nil }
        return hit is NSTextField ? self : hit
    }

    override func setFrameSize(_ newSize: NSSize) {
        super.setFrameSize(newSize)
        layoutContent()
    }

    // MARK: Rendering

    func render(_ card: CaptureBarCard, hovered: Bool) {
        self.card = card
        self.hovered = hovered
        if loadedPath != card.imagePath {
            loadedPath = card.imagePath
            let image = captureBarThumbnail(path: card.imagePath)
            let url = URL(fileURLWithPath: card.imagePath)
            restingImage.layer?.contents = image
            detailImage.layer?.contents = image
            restingImage.fileURL = url
            detailImage.fileURL = url
        }
        pillLabel.attributedStringValue = pillText(card)
        applyCopyFeedback(relayout: false)
        nameLabel.stringValue = card.name
        badgeLabel.stringValue = card.format.uppercased()
        sizeLabel.attributedStringValue = detailSizeText(card)
        applyControls(card)
        let masking = card.isMasking
        overlay.text = captureBarWorkingText(masking: masking)
        detailOverlay.isHidden = !masking
        // A failed or "Already optimal" card says why on the hover card too. A mask's detail is on the meta line.
        let says = card.state == "failed" || card.state == "optimal" ? card.message : nil
        dimsLabel.stringValue = captureBarDimsText(dims: card.dims, message: says)
        let imageLabel = "Screenshot " + card.name
        restingImage.setAccessibilityLabel(imageLabel)
        detailImage.setAccessibilityLabel(imageLabel)
        pickClose.cardId = card.id
        pickCopy.cardId = card.id
        pickEdit.cardId = card.id
        layoutDetail()
        restartTimer(card)
        layoutContent()
    }

    // MARK: Copy feedback

    private var copyFeedback: CaptureBarCopyFeedback?
    private var copyFeedbackTimer: Timer?

    /// Shows "Copied ✓" or "Copy failed" on the Copy button (and on a resting card's pill) for
    /// captureBarCopyFeedbackSeconds, and tells VoiceOver. A second copy restarts the timer.
    func showCopyFeedback(_ result: CaptureBarCopyResult) {
        let feedback = CaptureBarCopyFeedback(result: result, at: ProcessInfo.processInfo.systemUptime)
        copyFeedback = feedback
        applyCopyFeedback(relayout: true)
        NSAccessibility.post(
            element: copyButton,
            notification: .announcementRequested,
            userInfo: [
                .announcement: feedback.announcement,
                .priority: NSAccessibilityPriorityLevel.high.rawValue,
            ]
        )
        copyFeedbackTimer?.invalidate()
        copyFeedbackTimer = Timer.scheduledTimer(withTimeInterval: captureBarCopyFeedbackSeconds, repeats: false) { [weak self] _ in
            guard let self else { return }
            self.copyFeedback = nil
            self.applyCopyFeedback(relayout: true)
        }
    }

    /// Shows the card's current format, compression and Privacy on the three rows. Busy cards lock every row, and
    /// Lossless is offered only for formats that can be re-encoded exactly.
    private func applyControls(_ card: CaptureBarCard) {
        let formats = ["png", "jpeg", "webp", "avif", "heic"]
        formatPick.cardId = card.id
        compressionPick.cardId = card.id
        pickRestore.cardId = card.id
        formatControl.selectedSegment = formats.firstIndex(of: card.currentFormat.lowercased()) ?? -1
        let compressions = ["lossless", "balanced", "smallest"]
        compressionControl.selectedSegment = compressions.firstIndex(of: compressionChoice) ?? 1
        compressionControl.setEnabled(card.losslessAvailable, forSegment: 0)
        if !card.losslessAvailable && compressionChoice == "lossless" {
            compressionControl.selectedSegment = 1
        }
        privacyPick.cardId = card.id
        privacyControl.selectedSegment = captureBarPrivacySegmentIndex(privacy: card.privacy)
        let busy = card.state == "compressing"
        formatControl.isEnabled = !busy
        compressionControl.isEnabled = !busy
        privacyControl.isEnabled = !busy
        restoreButton.isHidden = card.originalPath == nil
        restoreButton.isEnabled = !busy
    }

    private func applyCopyFeedback(relayout: Bool) {
        let now = ProcessInfo.processInfo.systemUptime
        let state = captureBarCopyButton(feedback: copyFeedback, at: now)
        copyButton.layer?.backgroundColor = captureBarColor(state.fill).cgColor
        copyButton.attributedTitle = NSAttributedString(
            string: state.title,
            attributes: [
                .foregroundColor: captureBarColor(0xffffff),
                .font: NSFont.systemFont(ofSize: 12, weight: .medium),
            ]
        )
        copyButton.setAccessibilityLabel(state.title == "Copy" ? "Copy" : state.title.replacingOccurrences(of: " ✓", with: ""))
        if let card {
            if let feedback = copyFeedback, feedback.isShowing(at: now) {
                pillLabel.attributedStringValue = NSAttributedString(string: feedback.pillTitle, attributes: [
                    .font: NSFont.systemFont(ofSize: 11, weight: .bold),
                    .foregroundColor: feedback.result == .copied ? captureBarColor(0x5fe39a) : captureBarColor(0xff8a80),
                ])
            } else {
                pillLabel.attributedStringValue = pillText(card)
            }
        }
        if relayout { layoutContent() }
    }

    private func pillText(_ card: CaptureBarCard) -> NSAttributedString {
        let base: [NSAttributedString.Key: Any] = [
            .font: NSFont.systemFont(ofSize: 11, weight: .bold),
            .foregroundColor: NSColor.white,
        ]
        if card.state == "failed" || card.state == "optimal" {
            return NSAttributedString(string: card.message ?? "", attributes: base)
        }
        let text = NSMutableAttributedString(string: card.sizeLabel, attributes: base)
        if let summary = card.maskSummary {
            // A masked card says what was covered instead of what was saved.
            text.append(NSAttributedString(string: " " + summary.head, attributes: [
                .font: NSFont.systemFont(ofSize: 11, weight: .bold),
                .foregroundColor: summary.found ? captureBarColor(0x5fe39a) : NSColor.white,
            ]))
        } else if let saving = card.savingLabel {
            text.append(NSAttributedString(string: " " + saving, attributes: [
                .font: NSFont.systemFont(ofSize: 11, weight: .bold),
                .foregroundColor: captureBarColor(0x5fe39a),
            ]))
        }
        return text
    }

    private func detailSizeText(_ card: CaptureBarCard) -> NSAttributedString {
        let plain: [NSAttributedString.Key: Any] = [
            .font: NSFont.systemFont(ofSize: 11),
            .foregroundColor: OfficeKitGlassInk.secondary,
        ]
        if card.isMasking {
            return NSAttributedString(string: captureBarScanningText, attributes: plain)
        }
        if let summary = card.maskSummary {
            // "7 items masked · 1 face, 1 code · 171 KB" (the count in green; the size only when it fits), or
            // "No personal details found" (mock §2).
            let headFont = NSFont.systemFont(ofSize: captureBarDetailTextSize, weight: .semibold)
            badgeLabel.sizeToFit()
            let width = captureBarMetaLineWidth(badgeWidth: badgeLabel.frame.width + 8)
            let tail = captureBarMaskMetaTail(summary: summary, sizeLabel: card.sizeLabel) { line in
                (line as NSString).size(withAttributes: [.font: headFont]).width + captureBarLabelPadding <= width
            }
            let text = NSMutableAttributedString(string: summary.head, attributes: summary.found ? [
                .font: headFont,
                .foregroundColor: OfficeKitGlassInk.good,
            ] : plain)
            text.append(NSAttributedString(string: tail, attributes: plain))
            return text
        }
        let text = NSMutableAttributedString(string: card.detailSize, attributes: plain)
        if let saving = card.savingLabel {
            text.append(NSAttributedString(string: "  " + saving, attributes: [
                .font: NSFont.systemFont(ofSize: 11, weight: .semibold),
                .foregroundColor: OfficeKitGlassInk.good,
            ]))
        }
        return text
    }

    /// Runs the countdown bar from timerMs down to zero. No bar when timerMs is 0 or the card is hovered.
    private func restartTimer(_ card: CaptureBarCard) {
        timerBar.layer?.removeAllAnimations()
        guard !hovered, card.timerMs > 0 else {
            timerBar.isHidden = true
            return
        }
        timerBar.isHidden = false
        let total = card.closeAfterMs > 0 ? card.closeAfterMs : card.timerMs
        let fraction = min(1, max(0, CGFloat(card.timerMs) / CGFloat(total)))
        timerBar.frame = NSRect(
            x: 0,
            y: 0,
            width: bounds.width * fraction,
            height: CaptureBarMetrics.timerHeight
        )
        NSAnimationContext.runAnimationGroup({ context in
            context.duration = Double(card.timerMs) / 1000
            context.timingFunction = CAMediaTimingFunction(name: .linear)
            timerBar.animator().setFrameSize(NSSize(width: 0, height: CaptureBarMetrics.timerHeight))
        })
    }

    private func layoutContent() {
        let width = bounds.width
        let height = bounds.height
        let isDetail = hovered
        let compressing = card?.state == "compressing"
        let corner = card?.corner ?? "bottom-right"

        layer?.cornerRadius = isDetail ? captureBarDetailRadius : 10
        layer?.borderWidth = isDetail ? 0 : 1

        restingImage.frame = bounds
        restingImage.isHidden = isDetail

        overlay.frame = bounds
        overlay.isHidden = isDetail || !compressing

        pill.isHidden = isDetail || compressing
        // Never wider than the card: a long message truncates; the hover card shows it in full.
        pillLabel.sizeToFit()
        let labelWidth = min(pillLabel.frame.width, max(0, width - 16 - 12))
        let pillWidth = labelWidth + 12
        let pillHeight = pillLabel.frame.height + 4
        pill.frame = NSRect(x: width - 8 - pillWidth, y: 8, width: pillWidth, height: pillHeight)
        pillLabel.frame = NSRect(x: 6, y: 2, width: labelWidth, height: pillLabel.frame.height)

        // The detail card keeps its size and stays anchored to the card's corner while the panel animates.
        let size = CaptureBarMetrics.detailSize
        let right = corner.hasSuffix("right")
        let bottom = corner.hasPrefix("bottom")
        detail.isHidden = !isDetail
        detail.frame = NSRect(
            x: right ? width - size.width : 0,
            y: bottom ? 0 : height - size.height,
            width: size.width,
            height: size.height
        )
    }

    /// Fixed positions inside the 300 x 368 detail card (top-down offsets, as the approved Mask PII mock).
    private func layoutDetail() {
        let size = CaptureBarMetrics.detailSize
        func place(_ view: NSView, x: CGFloat, top: CGFloat, width: CGFloat, height: CGFloat) {
            view.frame = NSRect(x: x, y: size.height - top - height, width: width, height: height)
        }
        detailGlass.frame = NSRect(origin: .zero, size: size)
        place(detailImage, x: 10, top: 10, width: 280, height: 150)
        place(detailOverlay, x: 10, top: 10, width: 280, height: 150)
        place(nameLabel, x: 10, top: 168, width: 252, height: 16)
        place(closeButton, x: 268, top: 164, width: 22, height: 22)
        badgeLabel.sizeToFit()
        let badgeWidth = badgeLabel.frame.width + 8
        place(badgeLabel, x: 10, top: 188, width: badgeWidth, height: 14)
        place(sizeLabel, x: 10 + badgeWidth + 6, top: 188, width: 280 - badgeWidth - 6, height: 14)
        place(dimsLabel, x: 10, top: 204, width: 176, height: 14)
        place(restoreButton, x: 190, top: 202, width: 100, height: 18)
        place(formatControl, x: 10, top: 224, width: 280, height: 22)
        place(compressionControl, x: 10, top: 252, width: 280, height: 22)
        // The Privacy row: its label takes the first 52 pt of the row, the two segments the rest.
        place(privacyLabel, x: 16, top: 283, width: 46, height: 16)
        place(privacyControl, x: 62, top: 280, width: 228, height: 22)
        place(copyButton, x: 10, top: 310, width: 136, height: 26)
        place(editButton, x: 154, top: 310, width: 136, height: 26)
        place(divider, x: 10, top: 346, width: 280, height: 1)
        place(legendLabel, x: 10, top: 352, width: 280, height: 14)
    }
}

// MARK: - Panel

private final class CaptureBarPanel: NSPanel {
    private(set) var card: CaptureBarCard
    let homeScreen: NSScreen
    private(set) var hovered = false
    /// Only while hovered does the panel accept key presses, so typing in the app underneath is never intercepted.
    private var hoverKeysEnabled = false
    private var menuOpen = false
    /// Runs only while hovered; see captureBarLeaveCheckSeconds.
    private var leaveCheck: Timer?
    private let content = CaptureBarContentView(frame: NSRect(origin: .zero, size: CaptureBarMetrics.previewSize))

    init(card: CaptureBarCard, screen: NSScreen) {
        self.card = card
        self.homeScreen = screen
        super.init(
            contentRect: NSRect(origin: .zero, size: CaptureBarMetrics.previewSize),
            styleMask: [.borderless, .nonactivatingPanel],
            backing: .buffered,
            defer: false
        )
        isFloatingPanel = true
        level = .floating
        sharingType = .none
        collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
        isOpaque = false
        backgroundColor = .clear
        hasShadow = true
        hidesOnDeactivate = false
        isReleasedWhenClosed = false
        animationBehavior = .none
        content.owner = self
        contentView = content
        content.render(card, hovered: false)
        updateOpacity()
    }

    /// Older cards rest at 0.85 opacity, as in the approved mock; a hovered card is opaque.
    private func updateOpacity() {
        alphaValue = card.index > 0 && !hovered ? 0.85 : 1
    }

    /// Gives keyboard focus back. `resignKey()` is only AppKit's notification hook and does
    /// not do this; ordering the panel out and back (it can no longer become key) does.
    private func giveUpKey() {
        guard isKeyWindow else { return }
        orderOut(nil)
        orderFrontRegardless()
    }

    required init?(coder: NSCoder) {
        fatalError("CaptureBarPanel is created in code only")
    }

    override var canBecomeKey: Bool { hoverKeysEnabled }
    override var canBecomeMain: Bool { false }

    func apply(_ card: CaptureBarCard) {
        self.card = card
        content.render(card, hovered: hovered)
        updateOpacity()
    }

    func showCopyFeedback(_ result: CaptureBarCopyResult) {
        content.showCopyFeedback(result)
    }

    func setHovered(_ on: Bool) {
        guard on != hovered else { return }
        hovered = on
        hoverKeysEnabled = on
        content.render(card, hovered: on)
        updateOpacity()
        CaptureBarController.shared.send(card.id, on ? "hover-enter" : "hover-leave")
        if on {
            makeKey()
            startLeaveCheck()
        } else {
            stopLeaveCheck()
            giveUpKey()
        }
        CaptureBarController.shared.relayoutAll()
    }

    /// A leave reported while the card resizes is ignored when the pointer is still on the card.
    func pointerMayHaveLeft() {
        guard hovered, !menuOpen, CaptureBarController.shared.pointerHasLeft(self) else { return }
        setHovered(false)
    }

    private func startLeaveCheck() {
        guard leaveCheck == nil else { return }
        let timer = Timer(timeInterval: captureBarLeaveCheckSeconds, repeats: true) { [weak self] _ in
            self?.pointerMayHaveLeft()
        }
        RunLoop.main.add(timer, forMode: .common)
        leaveCheck = timer
    }

    private func stopLeaveCheck() {
        leaveCheck?.invalidate()
        leaveCheck = nil
    }

    func prepareForClose() {
        stopLeaveCheck()
        hovered = false
        hoverKeysEnabled = false
        giveUpKey()
    }

    func presentMenu(event: NSEvent) {
        let menu = CaptureBarController.shared.buildMenu(card)
        menuOpen = true
        CaptureBarController.shared.send(card.id, "menu-open")
        NSMenu.popUpContextMenu(menu, with: event, for: content)
        endMenu()
    }

    /// Sends menu-close once, whichever of the menu delegate or the popup return runs first.
    func endMenu() {
        guard menuOpen else { return }
        menuOpen = false
        CaptureBarController.shared.send(card.id, "menu-close")
    }

    override func performKeyEquivalent(with event: NSEvent) -> Bool {
        guard hoverKeysEnabled, event.type == .keyDown else {
            return super.performKeyEquivalent(with: event)
        }
        let modifiers = event.modifierFlags.intersection(.deviceIndependentFlagsMask)
        guard modifiers == .command else {
            return super.performKeyEquivalent(with: event)
        }
        let action: String?
        if event.keyCode == 51 {
            action = "dismiss"
        } else {
            switch event.charactersIgnoringModifiers?.lowercased() ?? "" {
            case "c": action = "copy"
            case "s": action = "save"
            case "e": action = "edit"
            case "k": action = "crop"
            case "a": action = "aggressive"
            case "z": action = "restore"
            case "d": action = "compare"
            case "f": action = "finder"
            case "1": action = "convert:jpeg"
            case "2": action = "convert:webp"
            case "3": action = "convert:avif"
            case "m": action = captureBarPrivacyToggleAction(privacy: card.privacy)
            default: action = nil
            }
        }
        guard let action else {
            return super.performKeyEquivalent(with: event)
        }
        CaptureBarController.shared.perform(cardId: card.id, action: action)
        return true
    }

    override func keyDown(with event: NSEvent) {
        guard hoverKeysEnabled else {
            super.keyDown(with: event)
            return
        }
        switch event.keyCode {
        case 49: // space
            CaptureBarController.shared.perform(cardId: card.id, action: "quicklook")
        case 53: // escape
            CaptureBarController.shared.perform(cardId: card.id, action: "dismiss")
        default:
            super.keyDown(with: event)
        }
    }
}

// MARK: - Controller

private final class CaptureBarPreviewSource: NSObject, QLPreviewPanelDataSource {
    var urls: [NSURL] = []

    func numberOfPreviewItems(in panel: QLPreviewPanel!) -> Int {
        urls.count
    }

    func previewPanel(_ panel: QLPreviewPanel!, previewItemAt index: Int) -> QLPreviewItem! {
        urls[index]
    }
}

private final class CaptureBarController: NSObject, NSMenuDelegate {
    static let shared = CaptureBarController()

    /// Set once from the main queue by officekit_capture_bar_register.
    var callback: (@convention(c) (UnsafePointer<CChar>) -> Void)?
    private var panels: [String: CaptureBarPanel] = [:]
    private let previews = CaptureBarPreviewSource()

    private var reduceMotion: Bool {
        NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
    }

    // MARK: Reporting

    func send(_ cardId: String, _ action: String) {
        guard let callback else { return }
        guard let data = try? JSONSerialization.data(withJSONObject: ["cardId": cardId, "action": action]),
              let text = String(data: data, encoding: .utf8) else { return }
        text.withCString { callback($0) }
    }

    // MARK: Cards

    func show(_ card: CaptureBarCard) {
        if let panel = panels[card.id] {
            panel.apply(card)
            relayoutAll()
            return
        }
        guard let screen = screenUnderMouse() else { return }
        let panel = CaptureBarPanel(card: card, screen: screen)
        panels[card.id] = panel
        panel.setFrame(frame(for: panel), display: false)
        panel.orderFrontRegardless()
        relayoutAll()
    }

    func close(_ cardId: String) {
        guard let panel = panels.removeValue(forKey: cardId) else { return }
        panel.prepareForClose()
        relayoutAll()
        if reduceMotion {
            panel.orderOut(nil)
            return
        }
        NSAnimationContext.runAnimationGroup({ context in
            context.duration = CaptureBarMetrics.fadeDuration
            panel.animator().alphaValue = 0
        }, completionHandler: {
            panel.orderOut(nil)
        })
    }

    func relayoutAll() {
        for panel in panels.values {
            let target = frame(for: panel)
            guard panel.frame != target else { continue }
            if reduceMotion {
                panel.setFrame(target, display: true)
            } else {
                NSAnimationContext.runAnimationGroup({ context in
                    context.duration = CaptureBarMetrics.growDuration
                    panel.animator().setFrame(target, display: true)
                })
            }
        }
    }

    /// True when the pointer is outside the frame the card is settling into (see captureBarPointerLeft).
    func pointerHasLeft(_ panel: CaptureBarPanel) -> Bool {
        captureBarPointerLeft(pointer: NSEvent.mouseLocation, settlingFrame: frame(for: panel))
    }

    private func restingSize(index: Int) -> NSSize {
        index == 0 ? CaptureBarMetrics.previewSize : CaptureBarMetrics.olderSize
    }

    /// The corner edge stays fixed; the stack grows away from it, newest (index 0) nearest the corner.
    private func frame(for panel: CaptureBarPanel) -> NSRect {
        let visible = panel.homeScreen.visibleFrame
        let card = panel.card
        let size = panel.hovered ? CaptureBarMetrics.detailSize : restingSize(index: card.index)
        var offset: CGFloat = 0
        for other in panels.values where other !== panel && other.homeScreen === panel.homeScreen && other.card.index < card.index {
            offset += restingSize(index: other.card.index).height + CaptureBarMetrics.stackGap
        }
        let inset = CaptureBarMetrics.inset
        let right = card.corner.hasSuffix("right")
        let bottom = card.corner.hasPrefix("bottom")
        let x = right ? visible.maxX - inset - size.width : visible.minX + inset
        let y = bottom
            ? visible.minY + inset + offset
            : visible.maxY - inset - offset - size.height
        return NSRect(x: x, y: y, width: size.width, height: size.height)
    }

    private func screenUnderMouse() -> NSScreen? {
        let mouse = NSEvent.mouseLocation
        return NSScreen.screens.first { NSMouseInRect(mouse, $0.frame, false) } ?? NSScreen.main
    }

    // MARK: Actions

    func perform(cardId: String, action: String) {
        send(cardId, action)
        guard let card = panels[cardId]?.card else { return }
        switch action {
        case "copy":
            copyImage(card)
        case "save":
            saveCopy(card)
        case "finder":
            NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: card.imagePath)])
        case "quicklook":
            previewFiles([card.imagePath])
        case "compare":
            if let original = card.originalPath {
                previewFiles([original, card.imagePath])
            }
        default:
            break
        }
    }

    private func copyImage(_ card: CaptureBarCard) {
        let result = writeImageToPasteboard(card)
        panels[card.id]?.showCopyFeedback(result)
    }

    /// Puts the image on the clipboard. An image that cannot be read leaves the clipboard untouched.
    private func writeImageToPasteboard(_ card: CaptureBarCard) -> CaptureBarCopyResult {
        let url = URL(fileURLWithPath: card.imagePath)
        let tiff = NSImage(contentsOf: url)?.tiffRepresentation
        let png = tiff.flatMap { NSBitmapImageRep(data: $0)?.representation(using: .png, properties: [:]) }
        guard captureBarCopyResult(imageReadable: tiff != nil) == .copied else { return .failed }
        var types: [NSPasteboard.PasteboardType] = [.fileURL, captureBarMarkerType]
        if png != nil { types.append(.png) }
        if tiff != nil { types.append(.tiff) }
        let pasteboard = NSPasteboard.general
        pasteboard.clearContents()
        pasteboard.declareTypes(types, owner: nil)
        pasteboard.setString(url.absoluteString, forType: .fileURL)
        if let png {
            pasteboard.setData(png, forType: .png)
        }
        if let tiff {
            pasteboard.setData(tiff, forType: .tiff)
        }
        pasteboard.setData(Data("1".utf8), forType: captureBarMarkerType)
        return .copied
    }

    private func saveCopy(_ card: CaptureBarCard) {
        let source = URL(fileURLWithPath: card.imagePath)
        let panel = NSSavePanel()
        panel.nameFieldStringValue = card.name
        if let type = UTType(filenameExtension: (card.name as NSString).pathExtension) {
            panel.allowedContentTypes = [type]
        }
        panel.begin { response in
            guard response == .OK, let destination = panel.url,
                  destination.standardizedFileURL != source.standardizedFileURL else { return }
            // Copy beside the destination first; an existing file (the save panel already asked
            // about overwriting it) is replaced only once the copy is complete, so a failed copy
            // never loses it.
            let fileManager = FileManager.default
            let staged = destination.deletingLastPathComponent()
                .appendingPathComponent(".\(destination.lastPathComponent).\(UUID().uuidString).officekit-tmp")
            do {
                try fileManager.copyItem(at: source, to: staged)
                if fileManager.fileExists(atPath: destination.path) {
                    _ = try fileManager.replaceItemAt(destination, withItemAt: staged)
                } else {
                    try fileManager.moveItem(at: staged, to: destination)
                }
            } catch {
                try? fileManager.removeItem(at: staged)
                NSSound.beep()
            }
        }
    }

    private func previewFiles(_ paths: [String]) {
        previews.urls = paths.map { URL(fileURLWithPath: $0) as NSURL }
        guard let panel = QLPreviewPanel.shared() else { return }
        panel.dataSource = previews
        panel.reloadData()
        panel.currentPreviewItemIndex = 0
        panel.makeKeyAndOrderFront(nil)
    }

    // MARK: Menu

    func buildMenu(_ card: CaptureBarCard) -> CaptureBarContextMenu {
        let menu = CaptureBarContextMenu(title: "")
        menu.autoenablesItems = false
        menu.delegate = self
        menu.cardId = card.id
        let m = CaptureBarMenuBuilder(menu: menu)
        let busy = card.state == "compressing"
        let hasOriginal = card.originalPath != nil

        menu.addItem(m.item("Dismiss", "dismiss", key: "\u{7F}"))
        menu.addItem(m.item("Restore original", "restore", key: "z", enabled: hasOriginal))
        menu.addItem(.separator())
        menu.addItem(m.item("Quick Look", "quicklook", key: " "))
        menu.addItem(m.item("Compare with original", "compare", key: "d", enabled: hasOriginal))
        menu.addItem(.separator())
        menu.addItem(m.header("File"))
        menu.addItem(m.item("Save as…", "save", key: "s"))
        menu.addItem(m.item("Copy to clipboard", "copy", key: "c"))
        menu.addItem(m.item("Show in Finder", "finder", key: "f"))
        menu.addItem(.separator())
        menu.addItem(m.header("Edit"))
        menu.addItem(m.item("Open in Screenshot Editor", "edit", key: "e"))
        menu.addItem(m.item("Crop and resize…", "crop", key: "k"))
        menu.addItem(.separator())
        menu.addItem(m.header("Transform"))
        menu.addItem(m.item("Aggressive optimisation", "aggressive", key: "a", enabled: !busy))

        let downscale: [(String, String)] = [("75 %", "75"), ("50 %", "50"), ("25 %", "25")]
        menu.addItem(m.submenu("Downscale", enabled: !busy, downscale.map { m.item($0.0, "downscale:\($0.1)", enabled: !busy) }))

        let compression: [(String, String)] = (card.losslessAvailable ? [("Lossless", "lossless")] : [])
            + [("Balanced", "balanced"), ("Smallest", "smallest")]
        menu.addItem(m.submenu("Compression", enabled: !busy, compression.map { m.item($0.0, "compression:\($0.1)", enabled: !busy) }))

        let formats: [(title: String, id: String, key: String)] = [
            ("PNG", "png", ""), ("JPEG", "jpeg", "1"), ("WebP", "webp", "2"),
            ("AVIF", "avif", "3"), ("HEIC", "heic", ""), ("PDF", "pdf", ""),
        ]
        let current = card.currentFormat.lowercased()
        let convert = formats.map { format in
            m.item(format.title, "convert:\(format.id)", key: format.key,
                   enabled: !busy && format.id != current, checked: format.id == current)
        }
        menu.addItem(m.submenu("Convert to", enabled: !busy, convert))

        let fit: [(String, String)] = [
            ("500 KB", "500000"), ("1 MB", "1000000"), ("2 MB", "2000000"),
            ("5 MB", "5000000"), ("10 MB", "10000000"),
        ]
        menu.addItem(m.submenu("Fit under size", enabled: !busy, fit.map { m.item($0.0, "fit:\($0.1)", enabled: !busy) }))

        menu.addItem(.separator())
        menu.addItem(m.header("Advanced"))
        menu.addItem(m.item("Strip metadata", "strip", enabled: !busy))
        if !card.pipelines.isEmpty {
            let pipelines = card.pipelines.map { pipeline in
                m.item(pipeline.name, "pipeline:\(pipeline.id)", enabled: !busy)
            }
            menu.addItem(m.submenu("Run pipeline", enabled: !busy, pipelines))
        }
        menu.addItem(.separator())
        menu.addItem(m.item("Capture bar settings…", "settings", key: ","))
        return menu
    }

    func menuDidClose(_ menu: NSMenu) {
        guard let menu = menu as? CaptureBarContextMenu else { return }
        panels[menu.cardId]?.endMenu()
    }
}

// MARK: - C ABI

/// Registers the Rust callback that receives {"cardId", "action"} JSON for every user action.
@_cdecl("officekit_capture_bar_register")
public func officekitCaptureBarRegister(_ callback: @escaping @convention(c) (UnsafePointer<CChar>) -> Void) {
    DispatchQueue.main.async {
        CaptureBarController.shared.callback = callback
    }
}

/// Creates the card with that id, or updates it in place. Oversize or invalid JSON is ignored.
@_cdecl("officekit_capture_bar_show")
public func officekitCaptureBarShow(_ json: UnsafePointer<CChar>) {
    let length = strnlen(json, CaptureBarMetrics.maxJSONBytes + 1)
    guard length <= CaptureBarMetrics.maxJSONBytes else { return }
    let data = Data(bytes: json, count: length)
    guard let card = try? JSONDecoder().decode(CaptureBarCard.self, from: data) else { return }
    DispatchQueue.main.async {
        CaptureBarController.shared.show(card)
    }
}

/// Fades the card out and releases it. Unknown ids are ignored.
@_cdecl("officekit_capture_bar_close")
public func officekitCaptureBarClose(_ id: UnsafePointer<CChar>) {
    let cardId = String(cString: id)
    DispatchQueue.main.async {
        CaptureBarController.shared.close(cardId)
    }
}

/// 1 when `bytes` fully decode: an image through ImageIO (pixels decoded, not only the
/// header), or a PDF with at least one page. A truncated or corrupt result returns 0, so it
/// never replaces the user's screenshot. Safe to call from any thread.
@_cdecl("officekit_capture_bar_output_decodes")
public func officekitCaptureBarOutputDecodes(_ bytes: UnsafePointer<UInt8>, _ length: Int) -> Int32 {
    guard length > 0 else { return 0 }
    let data = Data(bytes: bytes, count: length) as CFData
    if length >= 5, Data(bytes: bytes, count: 5) == Data("%PDF-".utf8) {
        guard let provider = CGDataProvider(data: data), let pdf = CGPDFDocument(provider) else { return 0 }
        return pdf.numberOfPages > 0 ? 1 : 0
    }
    guard let source = CGImageSourceCreateWithData(data, nil), CGImageSourceGetCount(source) > 0 else { return 0 }
    let options = [kCGImageSourceShouldCacheImmediately: true] as CFDictionary
    guard let image = CGImageSourceCreateImageAtIndex(source, 0, options), image.width > 0, image.height > 0 else { return 0 }
    // A truncated file can still yield an image object; the source reports incomplete data.
    return CGImageSourceGetStatus(source) == .statusComplete ? 1 : 0
}
