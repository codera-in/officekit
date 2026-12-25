import AppKit
import IOKit.ps

// Menu-bar drawers: one status item per metric (CPU, RAM, SSD, ...) with a popover under it.
// The web layer owns the data and sends already-formatted text plus bounded history and detail
// values; this file only draws them. Process quit confirmation stays in this drawer, and confirmed
// actions go to the shell. Activity Monitor opens through a fixed system command; the Storage
// analyser asks the shell to open its tool.
//
// Compact layout (UI item 10, approved 2026-12-04): 300 pt wide and at most about 540 pt tall (redesign prototype, Phase I) (taller content
// scrolls inside); the header carries the headline number; one row of up to three small labelled meters; a 34 pt
// history strip where history matters; 26 pt list rows with Quit only on the hovered or selected row; footer links
// instead of buttons; rows that only say "Unavailable" are hidden. The pure rules live in macos-drawers-logic.swift.

/// Opens one of the fixed System Settings panes in `menuDrawerSettingsPanes`; unknown keys do nothing.
func openMenuDrawerSettingsPane(_ key: String) {
    guard let address = menuDrawerSettingsPanes[key]?.url, let url = URL(string: address) else { return }
    NSWorkspace.shared.open(url)
}

private let drawerContentWidth = CGFloat(menuDrawerContentWidthValue)
private let drawerInset = CGFloat(menuDrawerInset)

/// A status word in a tone's meaning, in a glass ink that keeps its contrast (system yellow is unreadable on light glass).
private func drawerTextInk(_ tone: String?) -> NSColor {
    switch tone {
    case "green", "teal": return OfficeKitGlassInk.good
    case "yellow", "orange": return OfficeKitGlassInk.warn
    case "red": return OfficeKitGlassInk.bad
    default: return OfficeKitGlassInk.primary
    }
}

/// A drawn view that takes the next refresh's values in place, so the drawer updates without being rebuilt.
private protocol DrawerAdoptable: NSView {
    /// Copies the values of an equivalent freshly built view; false when it is not equivalent and must be replaced.
    func adopt(_ other: NSView) -> Bool
}

/// Flexible empty space in a row; always equivalent to the next one.
private final class DrawerSpacer: NSView, DrawerAdoptable {
    init() {
        super.init(frame: .zero)
        setContentHuggingPriority(.defaultLow, for: .horizontal)
        setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
    }

    required init?(coder: NSCoder) { nil }

    func adopt(_ other: NSView) -> Bool { other is DrawerSpacer }
}

/// One small labelled meter: caption, value with units, and a 4 pt track filled to its percentage.
private final class DrawerMeterView: NSView, DrawerAdoptable {
    private var meter: MenuDrawerMeter

    init(_ meter: MenuDrawerMeter) {
        self.meter = meter
        super.init(frame: .zero)
        wantsLayer = true
        layerContentsRedrawPolicy = .onSetNeedsDisplay
        translatesAutoresizingMaskIntoConstraints = false
        heightAnchor.constraint(equalToConstant: 23).isActive = true
        setAccessibilityElement(true)
        setAccessibilityRole(.staticText)
        setAccessibilityLabel("\(meter.label) \(meter.value)")
    }

    required init?(coder: NSCoder) { nil }

    func adopt(_ other: NSView) -> Bool {
        guard let next = other as? DrawerMeterView else { return false }
        if next.meter != meter {
            meter = next.meter
            setAccessibilityLabel("\(meter.label) \(meter.value)")
            needsDisplay = true
        }
        return true
    }

    override var isFlipped: Bool { true }

    override func draw(_ dirtyRect: NSRect) {
        // Prototype `.mb-meter`: label left (12, secondary), value right (12 mono, medium), a 4 pt track under both.
        let spec = OfficeKitPanelSpec.Drawer.self
        let caption: [NSAttributedString.Key: Any] = [.font: NSFont.systemFont(ofSize: spec.meterFont), .foregroundColor: OfficeKitGlassInk.secondary]
        let tint = drawerColor(meter.tone) ?? OfficeKitGlassInk.accentFill
        let value: [NSAttributedString.Key: Any] = [
            .font: NSFont.monospacedDigitSystemFont(ofSize: spec.meterFont, weight: .medium),
            .foregroundColor: meter.tintsValue ? drawerTextInk(meter.tone) : OfficeKitGlassInk.primary,
        ]
        let valueWidth = min(bounds.width, ceil((meter.value as NSString).size(withAttributes: value).width))
        meter.value.draw(with: NSRect(x: bounds.width - valueWidth, y: 0, width: valueWidth, height: 16), options: [.usesLineFragmentOrigin, .truncatesLastVisibleLine], attributes: value)
        meter.label.draw(with: NSRect(x: 0, y: 0, width: max(0, bounds.width - valueWidth - 8), height: 16), options: [.usesLineFragmentOrigin, .truncatesLastVisibleLine], attributes: caption)
        let height = CGFloat(spec.trackHeight)
        let track = NSRect(x: 0, y: 19, width: bounds.width, height: height)
        OfficeKitGlassInk.track.setFill()
        NSBezierPath(roundedRect: track, xRadius: height / 2, yRadius: height / 2).fill()
        let fill = NSRect(x: 0, y: 19, width: bounds.width * CGFloat(meter.percent / 100), height: height)
        if fill.width > 0 {
            tint.setFill()
            NSBezierPath(roundedRect: fill, xRadius: height / 2, yRadius: height / 2).fill()
        }
    }
}

/// The 34 pt usage history strip: one bar per sample, newest on the right.
private final class DrawerHistoryView: NSView, DrawerAdoptable {
    private var fractions: [Double]
    /// How far, in bar slots, the bars still have to slide left after a new sample arrived (1 → 0).
    private var slide: CGFloat = 0
    private var slideTimer: Timer?

    init(values: [Double]) {
        fractions = menuDrawerHistoryFractions(values)
        super.init(frame: .zero)
        // Layer-backed, so a new frame replaces the old one whole instead of clearing and redrawing in view.
        wantsLayer = true
        layerContentsRedrawPolicy = .onSetNeedsDisplay
        translatesAutoresizingMaskIntoConstraints = false
        heightAnchor.constraint(equalToConstant: CGFloat(menuDrawerStripHeight)).isActive = true
        widthAnchor.constraint(equalToConstant: drawerContentWidth).isActive = true
        setAccessibilityElement(true)
        setAccessibilityRole(.image)
        setAccessibilityLabel("Usage history")
    }

    required init?(coder: NSCoder) { nil }

    func adopt(_ other: NSView) -> Bool {
        guard let next = other as? DrawerHistoryView else { return false }
        guard next.fractions != fractions else { return true }
        // One new sample: the bars slide left by a slot and the new one enters on the right, nothing else moves.
        let grown = fractions.count >= menuDrawerMaxHistory ? Array(fractions.dropFirst()) : fractions
        let slides = !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
            && next.fractions.count == grown.count + 1 && Array(next.fractions.dropLast()) == grown
        fractions = next.fractions
        if slides { startSlide() } else { needsDisplay = true }
        return true
    }

    private func startSlide() {
        slideTimer?.invalidate()
        slide = 1
        let began = CACurrentMediaTime()
        let timer = Timer(timeInterval: 1.0 / 60.0, repeats: true) { [weak self] timer in
            guard let self else { timer.invalidate(); return }
            let progress = min(1, (CACurrentMediaTime() - began) / 0.5)
            self.slide = CGFloat(pow(1 - progress, 3))
            self.needsDisplay = true
            if progress >= 1 { timer.invalidate(); self.slideTimer = nil }
        }
        RunLoop.main.add(timer, forMode: .common)
        slideTimer = timer
    }

    override func draw(_ dirtyRect: NSRect) {
        // Every frame starts from a cleared strip, so no earlier frame or backdrop bleeds through.
        NSColor.clear.setFill()
        bounds.fill(using: .copy)
        let slot = bounds.width / CGFloat(menuDrawerMaxHistory)
        let start = fractions.count
        NSGraphicsContext.current?.saveGraphicsState()
        NSBezierPath(rect: bounds).addClip()
        OfficeKitGlassInk.accentFill.withAlphaComponent(0.75).setFill()
        for (index, fraction) in fractions.enumerated() {
            let x = bounds.maxX - CGFloat(start - index) * slot + slide * slot
            let height = max(1, bounds.height * CGFloat(fraction))
            NSRect(x: x + 0.25, y: bounds.minY, width: max(0.75, slot - 0.5), height: height).fill()
        }
        NSGraphicsContext.current?.restoreGraphicsState()
    }
}

/// One bar per CPU core, side by side, each as tall as that core's load.
private final class DrawerCoresView: NSView, DrawerAdoptable {
    private var cores: [(fraction: CGFloat, color: NSColor)]

    init(_ items: [MenuDrawerCore]) {
        cores = items.map { (CGFloat($0.percent / 100), drawerColor($0.tone) ?? .systemTeal) }
        super.init(frame: .zero)
        wantsLayer = true
        layerContentsRedrawPolicy = .onSetNeedsDisplay
        translatesAutoresizingMaskIntoConstraints = false
        heightAnchor.constraint(equalToConstant: 54).isActive = true
        widthAnchor.constraint(equalToConstant: drawerContentWidth).isActive = true
    }

    required init?(coder: NSCoder) { nil }

    func adopt(_ other: NSView) -> Bool {
        guard let next = other as? DrawerCoresView else { return false }
        cores = next.cores
        needsDisplay = true
        return true
    }

    override func draw(_ dirtyRect: NSRect) {
        guard !cores.isEmpty else { return }
        let gap: CGFloat = 3
        let width = (bounds.width - gap * CGFloat(cores.count - 1)) / CGFloat(cores.count)
        for (index, core) in cores.enumerated() {
            let x = bounds.minX + CGFloat(index) * (width + gap)
            let track = NSBezierPath(roundedRect: NSRect(x: x, y: bounds.minY, width: width, height: bounds.height), xRadius: 3, yRadius: 3)
            OfficeKitGlassInk.track.setFill()
            track.fill()
            core.color.setFill()
            NSBezierPath(roundedRect: NSRect(x: x, y: bounds.minY, width: width, height: max(1, bounds.height * core.fraction)), xRadius: 3, yRadius: 3).fill()
        }
    }
}

/// A stacked bar: each segment is a share of the whole, drawn left to right and never past the end.
private final class DrawerSegmentBar: NSView, DrawerAdoptable {
    private var segments: [(fraction: CGFloat, color: NSColor)]

    init(_ items: [MenuDrawerSegment]) {
        segments = items.map { (CGFloat($0.percent / 100), drawerColor($0.tone) ?? .tertiaryLabelColor) }
        super.init(frame: .zero)
        wantsLayer = true
        layerContentsRedrawPolicy = .onSetNeedsDisplay
        translatesAutoresizingMaskIntoConstraints = false
        heightAnchor.constraint(equalToConstant: 8).isActive = true
    }

    required init?(coder: NSCoder) { nil }

    func adopt(_ other: NSView) -> Bool {
        guard let next = other as? DrawerSegmentBar else { return false }
        segments = next.segments
        needsDisplay = true
        return true
    }

    override func draw(_ dirtyRect: NSRect) {
        let track = NSBezierPath(roundedRect: bounds, xRadius: 4, yRadius: 4)
        OfficeKitGlassInk.track.setFill()
        track.fill()
        NSGraphicsContext.current?.saveGraphicsState()
        track.addClip()
        var x = bounds.minX
        for segment in segments {
            let width = min(bounds.maxX - x, bounds.width * max(0, segment.fraction))
            guard width > 0 else { continue }
            segment.color.setFill()
            NSRect(x: x, y: bounds.minY, width: width, height: bounds.height).fill()
            x += width
        }
        NSGraphicsContext.current?.restoreGraphicsState()
    }
}

/// The small usage bar on a list row (46 × 4 pt).
private final class DrawerRowBar: NSView {
    var fraction: CGFloat = 0 { didSet { if fraction != oldValue { needsDisplay = true } } }

    override func draw(_ dirtyRect: NSRect) {
        let track = NSRect(x: 0, y: bounds.midY - 2, width: bounds.width, height: 4)
        OfficeKitGlassInk.track.setFill()
        NSBezierPath(roundedRect: track, xRadius: 2, yRadius: 2).fill()
        guard fraction > 0 else { return }
        OfficeKitGlassInk.accentFill.setFill()
        NSBezierPath(roundedRect: NSRect(x: 0, y: track.minY, width: bounds.width * fraction, height: 4), xRadius: 2, yRadius: 2).fill()
    }
}

/// One 26 pt application row: name, grey process count, small bar and value. Quit replaces the bar only while the
/// row is under the pointer or selected from the keyboard.
private final class DrawerRowView: NSView, DrawerAdoptable {
    let pid: Int
    private var row: MenuDrawerRow
    private let name = NSTextField(labelWithString: "")
    private let value = NSTextField(labelWithString: "")
    private let bar = DrawerRowBar()
    private let quit: PointerButton
    private var hovered = false
    var onHover: ((Int, Bool) -> Void)?
    var selected = false { didSet { if selected != oldValue { refreshState() } } }
    var quitEnabled = true { didSet { quit.isEnabled = quitEnabled } }

    init(_ row: MenuDrawerRow, target: AnyObject, action: Selector) {
        pid = row.pid
        self.row = row
        quit = PointerButton(title: "Quit", target: target, action: action)
        super.init(frame: .zero)
        translatesAutoresizingMaskIntoConstraints = false
        wantsLayer = true
        heightAnchor.constraint(equalToConstant: CGFloat(menuDrawerRowHeight)).isActive = true
        widthAnchor.constraint(equalToConstant: drawerContentWidth).isActive = true

        // The name is an attributed string, which wraps unless the field itself is one line.
        name.usesSingleLineMode = true
        name.maximumNumberOfLines = 1
        name.lineBreakMode = .byTruncatingTail
        name.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        value.font = .monospacedDigitSystemFont(ofSize: 12, weight: .regular)
        value.textColor = OfficeKitGlassInk.secondary
        value.alignment = .right
        quit.tag = row.pid
        quit.identifier = NSUserInterfaceItemIdentifier("drawer-quit-\(row.pid)")
        quit.isBordered = false
        quit.wantsLayer = true
        // Prototype `.mb-prow .row-act`: the word Quit in the failure ink, no fill.
        quit.layer?.cornerRadius = 5
        quit.attributedTitle = NSAttributedString(string: "Quit", attributes: [.font: NSFont.systemFont(ofSize: 12, weight: .medium), .foregroundColor: OfficeKitGlassInk.bad])
        quit.refusesFirstResponder = false
        quit.focusRingType = .default

        for view in [name, value, bar, quit] as [NSView] {
            view.translatesAutoresizingMaskIntoConstraints = false
            addSubview(view)
        }
        NSLayoutConstraint.activate([
            name.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 6),
            name.centerYAnchor.constraint(equalTo: centerYAnchor),
            name.trailingAnchor.constraint(lessThanOrEqualTo: bar.leadingAnchor, constant: -8),
            value.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -6),
            value.centerYAnchor.constraint(equalTo: centerYAnchor),
            value.widthAnchor.constraint(equalToConstant: 56),
            bar.trailingAnchor.constraint(equalTo: value.leadingAnchor, constant: -8),
            bar.centerYAnchor.constraint(equalTo: centerYAnchor),
            bar.widthAnchor.constraint(equalToConstant: 46),
            bar.heightAnchor.constraint(equalToConstant: 8),
            quit.trailingAnchor.constraint(equalTo: value.leadingAnchor, constant: -8),
            quit.centerYAnchor.constraint(equalTo: centerYAnchor),
            quit.widthAnchor.constraint(equalToConstant: 42),
            quit.heightAnchor.constraint(equalToConstant: 18),
        ])
        setAccessibilityElement(true)
        setAccessibilityRole(.row)
        apply(row)
        refreshState()
    }

    required init?(coder: NSCoder) { nil }

    private func apply(_ next: MenuDrawerRow) {
        row = next
        let text = NSMutableAttributedString(string: next.name, attributes: [.font: NSFont.systemFont(ofSize: OfficeKitPanelSpec.Drawer.rowFont, weight: .medium), .foregroundColor: OfficeKitGlassInk.primary])
        if let count = menuDrawerProcessCount(next.count) {
            text.append(NSAttributedString(string: "  \(count)", attributes: [.font: NSFont.monospacedDigitSystemFont(ofSize: 10.5, weight: .medium), .foregroundColor: OfficeKitGlassInk.secondary]))
        }
        // "spotlightknowl…", not a name cut off mid-letter.
        let line = NSMutableParagraphStyle()
        line.lineBreakMode = .byTruncatingTail
        text.addAttribute(.paragraphStyle, value: line, range: NSRange(location: 0, length: text.length))
        if name.attributedStringValue != text { name.attributedStringValue = text }
        if value.stringValue != next.value { value.stringValue = next.value }
        bar.fraction = CGFloat(menuDrawerRowFraction(next.bar))
        name.toolTip = next.detail ?? next.name
        quit.setAccessibilityLabel("Quit \(next.name)")
        let processes = menuDrawerProcessCount(next.count).map { ", \($0) processes" } ?? ""
        setAccessibilityLabel("\(next.name)\(processes), \(next.value)")
        setAccessibilityCustomActions(next.killable ? [NSAccessibilityCustomAction(name: "Quit \(next.name)") { [weak self] in
            guard let self else { return false }
            self.quit.performClick(nil)
            return true
        }] : [])
    }

    private func refreshState() {
        let showsQuit = menuDrawerQuitShown(killable: row.killable, hovered: hovered, selected: selected)
        quit.isHidden = !showsQuit
        bar.isHidden = showsQuit
        // Prototype `.mb-prow`: a 6 pt rounded fill under the hovered or selected row.
        layer?.cornerRadius = CGFloat(OfficeKitPanelSpec.Drawer.rowRadius)
        layer?.backgroundColor = (hovered || selected) ? officeKitGlassCGColor(OfficeKitGlassInk.hoverFill, in: self) : NSColor.clear.cgColor
    }

    override func viewDidChangeEffectiveAppearance() {
        super.viewDidChangeEffectiveAppearance()
        refreshState()
    }

    func adopt(_ other: NSView) -> Bool {
        guard let next = other as? DrawerRowView, next.pid == pid, next.row.killable == row.killable else { return false }
        if next.row != row { apply(next.row) }
        quitEnabled = next.quitEnabled
        refreshState()
        return true
    }

    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        trackingAreas.forEach(removeTrackingArea)
        addTrackingArea(NSTrackingArea(rect: bounds, options: [.mouseEnteredAndExited, .activeAlways, .inVisibleRect], owner: self))
    }

    override func mouseEntered(with event: NSEvent) {
        hovered = true
        refreshState()
        onHover?(pid, true)
    }

    override func mouseExited(with event: NSEvent) {
        hovered = false
        refreshState()
        onHover?(pid, false)
    }
}

/// The drawer's root: it takes keyboard focus so the arrows, Return, ⌘Q and Esc reach the drawer.
private final class DrawerRootStack: NSStackView {
    var onKey: ((NSEvent) -> Bool)?
    override var acceptsFirstResponder: Bool { true }
    override var isFlipped: Bool { true }

    override func keyDown(with event: NSEvent) {
        if onKey?(event) != true { super.keyDown(with: event) }
    }

    /// ⌘Q on a selected row asks to quit that app instead of reaching the app menu.
    override func performKeyEquivalent(with event: NSEvent) -> Bool {
        if event.modifierFlags.contains(.command), event.keyCode == 12, onKey?(event) == true { return true }
        return super.performKeyEquivalent(with: event)
    }
}

private let drawerTabTransitionSeconds = 0.4

/// Stays as the popover's one content controller so a refresh swaps the drawer's content inside it:
/// the popover keeps its place and can animate its height instead of being rebuilt.
private final class DrawerHostController: NSViewController {
    private var content: NSView

    init(content: NSView) {
        self.content = content
        super.init(nibName: nil, bundle: nil)
        let host = NSView(frame: NSRect(origin: .zero, size: content.frame.size))
        host.wantsLayer = true
        host.layer?.masksToBounds = true
        // The popover draws its own glass; the veil under the content follows the Glass setting so text keeps its
        // contrast (approved 2026-12-11).
        host.addSubview(OfficeKitGlassBackground(cornerRadius: 0, mode: .veilOnly))
        place(content, in: host)
        view = host
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    private func place(_ child: NSView, in host: NSView) {
        child.autoresizingMask = [.width, .minYMargin]
        child.frame.origin = NSPoint(x: 0, y: host.bounds.height - child.frame.height)
        host.addSubview(child)
    }

    /// The drawer's stack, whether it is shown directly or inside the scroll view of a tall drawer.
    static func stack(of drawer: NSView) -> NSStackView? {
        (drawer as? NSStackView) ?? ((drawer as? NSScrollView)?.documentView as? NSStackView)
    }

    var root: DrawerRootStack? { Self.stack(of: content) as? DrawerRootStack }

    private var timer: Timer?
    private var leaving: NSView?
    private(set) var isAnimating = false

    /// A routine data refresh: the shown views take the new values in place and only what no longer matches
    /// (a different application row, say) is swapped, so nothing blinks. False when the layout itself changed.
    func update(with next: NSView, in popover: NSPopover?) -> Bool {
        guard !isAnimating, (content is NSScrollView) == (next is NSScrollView),
              let shown = Self.stack(of: content), let fresh = Self.stack(of: next),
              Self.merge(shown, fresh) else { return false }
        let size = shown.fittingSize
        if let scroll = content as? NSScrollView {
            // A tall drawer keeps its height and scrolls; the list inside takes its new length.
            guard menuDrawerScrolls(Double(size.height)) else { return false }
            scroll.documentView?.setFrameSize(size)
            return true
        }
        guard !menuDrawerScrolls(Double(size.height)) else { return false }
        if abs(size.height - shown.frame.height) > 0.5 || abs(size.width - shown.frame.width) > 0.5 {
            fit(shown, to: size, in: popover)
        }
        return true
    }

    /// Resizes the host and the shown content together, content filling the host exactly. Resizing only the
    /// content and then letting the popover resize the host moves the top-pinned content by the growth twice,
    /// which clips the top of the drawer and leaves a blank band at the bottom.
    private func fit(_ shown: NSView, to size: NSSize, in popover: NSPopover?) {
        view.setFrameSize(size)
        shown.frame = NSRect(origin: .zero, size: size)
        popover?.contentSize = size
    }

    private static func merge(_ shown: NSStackView, _ fresh: NSStackView) -> Bool {
        let was = shown.arrangedSubviews
        let now = fresh.arrangedSubviews
        guard was.count == now.count else { return false }
        for (index, pair) in zip(was, now).enumerated() where !adopt(pair.0, pair.1) {
            shown.removeArrangedSubview(pair.0)
            pair.0.removeFromSuperview()
            shown.insertArrangedSubview(pair.1, at: index)
        }
        return true
    }

    private static func adopt(_ was: NSView, _ now: NSView) -> Bool {
        if let drawn = was as? DrawerAdoptable { return drawn.adopt(now) }
        if let was = was as? NSTextField, let now = now as? NSTextField {
            if was.stringValue != now.stringValue { was.stringValue = now.stringValue }
            if was.textColor != now.textColor { was.textColor = now.textColor }
            return true
        }
        if let was = was as? NSSegmentedControl, let now = now as? NSSegmentedControl,
           was.identifier == now.identifier, was.segmentCount == now.segmentCount {
            was.selectedSegment = now.selectedSegment
            return true
        }
        if let was = was as? NSButton, let now = now as? NSButton, type(of: was) == type(of: now),
           was.identifier == now.identifier, was.tag == now.tag, was.action == now.action, was.target === now.target {
            if was.title != now.title { was.title = now.title }
            was.isEnabled = now.isEnabled
            was.isHidden = now.isHidden
            return true
        }
        if was is NSBox, now is NSBox { return true }
        if let was = was as? NSStackView, let now = now as? NSStackView {
            if was.accessibilityLabel() != now.accessibilityLabel() { was.setAccessibilityLabel(now.accessibilityLabel()) }
            return merge(was, now)
        }
        return false
    }

    /// The views under the tab bar; the whole drawer when it has none.
    private static func body(of drawer: NSView) -> [NSView] {
        guard let stack = drawer as? NSStackView,
              let tabs = stack.arrangedSubviews.firstIndex(where: { $0.identifier?.rawValue.hasPrefix("drawer-tabs-") == true })
        else { return [drawer] }
        return Array(stack.arrangedSubviews[(tabs + 1)...])
    }

    private func finishAnimation() {
        timer?.invalidate()
        timer = nil
        leaving?.removeFromSuperview()
        leaving = nil
        content.alphaValue = 1
        Self.stack(of: content)?.arrangedSubviews.forEach { $0.alphaValue = 1 }
        isAnimating = false
    }

    /// NSPopover resizes itself in a couple of frames and ignores a longer curve, so the height is stepped
    /// here on every frame: an ease-out that settles softly, with the old body fading out before the new one fades in.
    func show(_ next: NSView, in popover: NSPopover?, animated: Bool) {
        finishAnimation()
        let previous = content
        content = next
        let end = next.frame.size
        guard animated, let popover else {
            previous.removeFromSuperview()
            view.setFrameSize(end)
            popover?.contentSize = end
            place(next, in: view)
            return
        }
        let start = popover.contentSize
        // Everything down to the tab bar is the same before and after, so it swaps at once and never fades;
        // only the part under the tabs crossfades.
        let oldBody = Self.body(of: previous)
        let newBody = Self.body(of: next)
        if let old = previous as? NSStackView {
            old.arrangedSubviews.filter { view in !oldBody.contains(where: { $0 === view }) }.forEach { $0.alphaValue = 0 }
        }
        newBody.forEach { $0.alphaValue = 0 }
        place(next, in: view)
        leaving = previous
        isAnimating = true
        let began = CACurrentMediaTime()
        let timer = Timer(timeInterval: 1.0 / 60.0, repeats: true) { [weak self, weak popover] _ in
            guard let self else { return }
            let progress = min(1, (CACurrentMediaTime() - began) / drawerTabTransitionSeconds)
            let eased = 1 - pow(1 - progress, 4)
            popover?.contentSize = NSSize(
                width: start.width + (end.width - start.width) * eased,
                height: start.height + (end.height - start.height) * eased
            )
            oldBody.forEach { $0.alphaValue = CGFloat(max(0, 1 - progress / 0.25)) }
            newBody.forEach { $0.alphaValue = CGFloat(min(1, max(0, (progress - 0.15) / 0.5))) }
            if progress >= 1 { self.finishAnimation() }
        }
        RunLoop.main.add(timer, forMode: .common)
        self.timer = timer
    }
}

/// Receives keyboard focus while a process quit is in progress, when the dialog has no active action.
private final class DrawerFocusableStackView: NSStackView {
    override var acceptsFirstResponder: Bool { true }
}

/// A small coloured dot used as the key for a line or the network status.
private final class DrawerDotView: NSView, DrawerAdoptable {
    private var color: NSColor
    private let size: CGFloat

    init(_ color: NSColor, size: CGFloat = 8) {
        self.color = color
        self.size = size
        super.init(frame: .zero)
        translatesAutoresizingMaskIntoConstraints = false
        widthAnchor.constraint(equalToConstant: size).isActive = true
        heightAnchor.constraint(equalToConstant: size).isActive = true
    }

    required init?(coder: NSCoder) { nil }

    func adopt(_ other: NSView) -> Bool {
        guard let next = other as? DrawerDotView, next.size == size else { return false }
        if next.color != color {
            color = next.color
            needsDisplay = true
        }
        return true
    }

    override func draw(_ dirtyRect: NSRect) {
        color.setFill()
        NSBezierPath(ovalIn: bounds).fill()
    }
}

/// The battery's face in the drawer's header, standing on the text's line.
private final class DrawerPictureView: NSImageView, DrawerAdoptable {
    init(_ picture: NSImage) {
        super.init(frame: .zero)
        image = picture
        setContentHuggingPriority(.required, for: .horizontal)
        setContentCompressionResistancePriority(.required, for: .horizontal)
    }

    required init?(coder: NSCoder) { nil }

    override var baselineOffsetFromBottom: CGFloat { 4 }
    override var firstBaselineOffsetFromTop: CGFloat { max(0, intrinsicContentSize.height - 4) }

    func adopt(_ other: NSView) -> Bool {
        guard let next = other as? DrawerPictureView, next.image?.size == image?.size else { return false }
        image = next.image
        return true
    }
}

private let menuBarSymbols = ["cpu": "cpu", "gpu": "display", "sensors": "thermometer.medium", "ram": "memorychip", "ssd": "internaldrive",
                              "net": "arrow.up.arrow.down", "battery": "battery.75percent", "bluetooth": "headphones"]

/// One menu-bar item in the look chosen in Settings › Menu bar. Monochrome is a template image, so macOS draws it in the
/// menu bar's own ink; a coloured one draws its text in the label colour of the menu bar it sits in.
private func menuBarItemImage(_ id: String, _ look: MenuBarLook, history: [Double], cores: [Double]) -> NSImage {
    let height: CGFloat = 18
    let ink: NSColor = look.tone == nil ? .black : .labelColor
    let tint: NSColor
    switch look.tone {
    case "accent": tint = OfficeKitGlassInk.accentFill
    case .some(let tone): tint = drawerColor(tone) ?? ink
    case nil: tint = ink
    }
    var width: CGFloat = 0
    var parts: [(CGFloat, () -> Void)] = []
    func add(_ size: CGFloat, _ draw: @escaping (CGFloat) -> Void) {
        let x = width + (parts.isEmpty ? 0 : 4)
        parts.append((x, { draw(x) }))
        width = x + size
    }
    func words(_ text: String, _ size: CGFloat, _ weight: NSFont.Weight, _ color: NSColor) -> NSAttributedString {
        NSAttributedString(string: text, attributes: [.font: NSFont.monospacedDigitSystemFont(ofSize: size, weight: weight), .foregroundColor: color])
    }
    func addWords(_ text: NSAttributedString) {
        let size = text.size()
        add(ceil(size.width)) { x in text.draw(at: NSPoint(x: x, y: (height - size.height) / 2)) }
    }
    func addStack(_ top: NSAttributedString, _ bottom: NSAttributedString) {
        let upper = top.size(), lower = bottom.size()
        add(ceil(max(upper.width, lower.width))) { x in
            bottom.draw(at: NSPoint(x: x, y: -0.5))
            top.draw(at: NSPoint(x: x, y: height - upper.height + 0.5))
        }
    }

    if look.icon, let name = menuBarSymbols[id],
       let symbol = NSImage(systemSymbolName: name, accessibilityDescription: nil)?.withSymbolConfiguration(.init(pointSize: 12, weight: .medium)) {
        add(ceil(symbol.size.width)) { x in
            let box = NSRect(x: x, y: (height - symbol.size.height) / 2, width: symbol.size.width, height: symbol.size.height)
            symbol.draw(in: box)
            ink.set()
            box.fill(using: .sourceAtop)
        }
    }
    let value = words(look.text, 12, .regular, ink)
    if look.style != "mini", look.style != "batt", let label = look.label { addWords(words(label, 12, .medium, ink)) }
    switch look.style {
    case "mini":
        if look.lines.count == 2 {
            addStack(words(look.lines[0], 8.5, .medium, ink), words(look.lines[1], 8.5, .medium, ink))
        } else if let label = look.label {
            addStack(words(label, 7.5, .semibold, ink), words(look.text, 10.5, .semibold, tint))
        } else {
            addWords(words(look.text, 10.5, .semibold, tint))
        }
    case "graph":
        let points = Array(history.suffix(24))
        add(30) { x in
            guard points.count > 1 else { return }
            let top = max(points.max() ?? 1, 1)
            let line = NSBezierPath()
            for (index, point) in points.enumerated() {
                let at = NSPoint(x: x + CGFloat(index) / CGFloat(points.count - 1) * 30, y: 2 + CGFloat(point / top) * 13)
                if index == 0 { line.move(to: at) } else { line.line(to: at) }
            }
            if let area = line.copy() as? NSBezierPath {
                area.line(to: NSPoint(x: x + 30, y: 1))
                area.line(to: NSPoint(x: x, y: 1))
                tint.withAlphaComponent(0.22).setFill()
                area.fill()
            }
            line.lineWidth = 1.2
            line.lineJoinStyle = .round
            tint.setStroke()
            line.stroke()
        }
        addWords(value)
    case "bars":
        let bars = cores.isEmpty ? [look.value] : cores
        add(CGFloat(bars.count) * 3.5 - 1) { x in
            for (index, bar) in bars.enumerated() {
                let box = NSRect(x: x + CGFloat(index) * 3.5, y: 2, width: 2.5, height: 14)
                ink.withAlphaComponent(0.2).setFill()
                NSBezierPath(roundedRect: box, xRadius: 1, yRadius: 1).fill()
                tint.setFill()
                NSBezierPath(roundedRect: NSRect(x: box.minX, y: 2, width: 2.5, height: max(1, 14 * CGFloat(bar) / 100)), xRadius: 1, yRadius: 1).fill()
            }
        }
    case "ring":
        add(13) { x in
            let centre = NSPoint(x: x + 6.5, y: height / 2)
            for (share, color) in [(1.0, ink.withAlphaComponent(0.22)), (look.value / 100, tint)] where share > 0 {
                let arc = NSBezierPath()
                arc.appendArc(withCenter: centre, radius: 5, startAngle: 90, endAngle: 90 - 360 * CGFloat(min(share, 0.9999)), clockwise: true)
                arc.lineWidth = 3
                color.setStroke()
                arc.stroke()
            }
        }
        addWords(value)
    case "pal":
        if let face = look.face {
            let size = menuFaceSize(face)
            add(size.width) { x in drawMenuFace(face, ink: ink, in: NSRect(x: x, y: 1, width: size.width, height: size.height)) }
        }
        addWords(value)
    case "batt":
        add(batteryBuddySize(look.mood).width) { x in
            drawBatteryBuddy(look.value, look.mood, at: NSPoint(x: x, y: 1), ink: ink, tint: look.tone == nil ? nil : tint)
        }
        addWords(value)
    default:
        addWords(value)
    }
    let image = NSImage(size: NSSize(width: max(1, width), height: height), flipped: false) { _ in
        parts.forEach { $0.1() }
        return true
    }
    image.isTemplate = look.tone == nil
    image.cacheMode = .never
    return image
}

/// Says when a click lands outside a panel hung from the menu bar. macOS closes a transient popover by itself only while
/// its app is the active one, and a press in the menu bar does not make OfficeKit active.
final class OutsideClicks {
    private var monitors: [Any] = []

    /// `anchor` is where the menu bar item is: a press there is the item's to answer.
    func watch(anchor: NSRect?, _ outside: @escaping () -> Void) {
        stop()
        let presses: NSEvent.EventTypeMask = [.leftMouseDown, .rightMouseDown, .otherMouseDown]
        // Presses that go to other apps. The panel's own never come here.
        if let monitor = NSEvent.addGlobalMonitorForEvents(matching: presses, handler: { _ in
            if anchor?.contains(NSEvent.mouseLocation) != true { outside() }
        }) { monitors.append(monitor) }
        // Presses in OfficeKit's ordinary windows; a panel is above that level.
        if let monitor = NSEvent.addLocalMonitorForEvents(matching: presses, handler: { event in
            if event.window?.level == .normal { outside() }
            return event
        }) { monitors.append(monitor) }
    }

    func stop() {
        monitors.forEach(NSEvent.removeMonitor)
        monitors = []
    }
}

extension NSPopover {
    /// Hangs the popover from its menu bar item in whatever Space is in front, a full-screen app's too.
    func showUnderMenuBar(_ button: NSStatusBarButton) {
        show(relativeTo: button.bounds, of: button, preferredEdge: .minY)
        guard let window = contentViewController?.view.window else { return }
        window.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
        window.orderFrontRegardless()
    }
}

private final class QuickControlsPanel: NSPanel {
    override var canBecomeKey: Bool { true }
}

/// Quick controls is a page in a window of the app's shell. An ordinary window can only come up by bringing OfficeKit
/// to the front, which a full-screen app never allows, so its page is shown in a panel like the launcher's: over any
/// app, full screen or not, with that app still in front.
private final class QuickControls {
    static let shared = QuickControls()
    private var panel: QuickControlsPanel?
    private let clicks = OutsideClicks()
    private var appChange: NSObjectProtocol?

    var isShown: Bool { panel?.isVisible == true }

    /// Under the menu bar icon that was just pressed, or in the middle of the screen with the pointer.
    func show(_ window: NSWindow, underIcon: Bool, outside: @escaping () -> Void) {
        let panel = panel ?? makePanel(from: window)
        MenuBarPanels.shared.opening("quick-controls") { [weak self] in self?.hide() }
        let pointer = NSEvent.mouseLocation
        guard let screen = NSScreen.screens.first(where: { NSMouseInRect(pointer, $0.frame, false) }) ?? NSScreen.main else { return }
        let icon = NSApp.windows.first { $0.className.contains("StatusBar") && $0.frame.contains(pointer) }?.frame
        // The page is as tall as the panel and scrolls its card when the panel had to be made shorter.
        panel.setFrame(quickControlsFrame(size: window.frame.size, screen: screen.frame, visible: screen.visibleFrame, pointer: pointer, icon: icon,
                                          menuBar: NSStatusBar.system.thickness, underIcon: underIcon), display: true)
        panel.orderFrontRegardless()
        panel.makeKey()
        // Without the icon's place, the spot it was pressed at stands for it.
        clicks.watch(anchor: underIcon ? icon ?? NSRect(x: pointer.x - 14, y: pointer.y - 20, width: 28, height: 40) : nil, outside)
        appChange = appChange ?? NSWorkspace.shared.notificationCenter.addObserver(
            forName: NSWorkspace.didActivateApplicationNotification, object: nil, queue: .main) { _ in outside() }
    }

    func hide() {
        clicks.stop()
        if let appChange { NSWorkspace.shared.notificationCenter.removeObserver(appChange) }
        appChange = nil
        panel?.orderOut(nil)
        MenuBarPanels.shared.closed("quick-controls")
    }

    private func makePanel(from window: NSWindow) -> QuickControlsPanel {
        let panel = QuickControlsPanel(contentRect: window.frame, styleMask: [.borderless, .nonactivatingPanel],
                                       backing: .buffered, defer: false)
        panel.level = .statusBar
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = false // the card is smaller than the window; a shadow would outline the window
        panel.hidesOnDeactivate = false
        panel.isReleasedWhenClosed = false
        panel.title = window.title
        if let page = window.contentView {
            window.contentView = NSView()
            panel.contentView = page
            // Chosen here: were the panel to pick it, WebKit would draw a focus ring round the first link.
            if let web = page.subviews.last { panel.makeFirstResponder(web) }
        }
        officeKitHostWindow = { [weak window, weak panel] asked in asked === window ? panel ?? asked : asked }
        self.panel = panel
        return panel
    }
}

@_cdecl("officekit_quick_controls_show")
public func officekitQuickControlsShow(
    _ window: UnsafeMutableRawPointer?, _ underIcon: Int32, _ outside: @escaping @convention(c) () -> Void
) {
    guard Thread.isMainThread, let window else { return }
    QuickControls.shared.show(Unmanaged<NSWindow>.fromOpaque(window).takeUnretainedValue(), underIcon: underIcon != 0) { outside() }
}

@_cdecl("officekit_quick_controls_hide")
public func officekitQuickControlsHide() { onMainSync { QuickControls.shared.hide() } }

@_cdecl("officekit_quick_controls_shown")
public func officekitQuickControlsShown() -> Int32 { onMainSync { QuickControls.shared.isShown ? 1 : 0 } }

private final class MenuDrawerController: NSObject, NSPopoverDelegate {
    static let shared = MenuDrawerController()

    var quitCallback: (@convention(c) (Int32) -> Void)?
    var quitCancelCallback: (@convention(c) (Int32) -> Void)?
    var storageCallback: (@convention(c) () -> Void)?
    var networkCheckCallback: (@convention(c) () -> Void)?
    var powerCallback: (@convention(c) () -> Void)?
    private var powerSource: CFRunLoopSource?
    private let outsideClicks = OutsideClicks()
    private var order: [String] = []
    private var models: [String: MenuDrawerModel] = [:]
    private var items: [String: NSStatusItem] = [:]
    /// The items as they stand in the menu bar, left to right.
    private var placed: [String] = []
    private var popover: NSPopover?
    private var openID: String?
    private var activityProcess: Process?
    /// CPU and RAM drawers currently on their second tab (Cores, Breakdown); the rest show Apps.
    private var statsHistoryTab = Set<String>()
    private var pendingQuitPid: Int32?
    private var quitInProgress = false
    private var quitError: String?
    private var lastQuitAnnouncement: String?
    /// The row chosen with the arrow keys, and the row under the pointer; Return or ⌘Q acts on the selected one first.
    private var selectedPid: Int?
    private var hoveredPid: Int?

    func update(_ newModels: [MenuDrawerModel]) {
        order = newModels.map(\.id)
        models = Dictionary(uniqueKeysWithValues: newModels.map { ($0.id, $0) })
        if let pendingQuitPid {
            let rowModel = newModels.first { $0.rows.contains(where: { $0.pid == Int(pendingQuitPid) }) }
            if rowModel == nil {
                clearPendingQuit()
            } else if let feedback = rowModel?.quitFeedback, feedback.pid == Int(pendingQuitPid) {
                quitInProgress = feedback.state == "working"
                quitError = feedback.state == "error" ? feedback.message : nil
            }
        }
        for stale in items.keys where models[stale] == nil {
            NSStatusBar.system.removeStatusItem(items[stale]!)
            items[stale] = nil
            if openID == stale { closePopover() }
        }
        placed.removeAll { models[$0] == nil }
        if menuBarNeedsRebuild(shown: placed, wanted: order) {
            closePopover()
            for item in items.values { NSStatusBar.system.removeStatusItem(item) }
            items = [:]
        }
        placed = order
        // Items are created in reverse so the first drawer ends up leftmost.
        for id in order.reversed() where items[id] == nil {
            let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
            item.button?.target = self
            item.button?.action = #selector(toggle(_:))
            item.button?.identifier = NSUserInterfaceItemIdentifier(id)
            items[id] = item
        }
        for (id, model) in models {
            guard let button = items[id]?.button else { continue }
            if let look = model.look, !look.isPlainText {
                button.title = ""
                button.image = menuBarItemImage(id, look, history: model.history, cores: model.cores.map(\.percent))
                button.imagePosition = .imageOnly
                button.setAccessibilityLabel(model.barText)
            } else {
                button.image = nil
                button.imagePosition = .noImage
                button.title = model.look.map { [$0.label, $0.text].compactMap { $0 }.joined(separator: " ") } ?? model.barText
                button.setAccessibilityLabel(nil)
            }
        }
        if openID != nil, popover?.isShown == true {
            refreshOpenPopover()
        }
    }

    /// The cable went in or out, or the charge moved on: macOS says so at once.
    func watchPower() {
        guard powerSource == nil, let source = IOPSNotificationCreateRunLoopSource({ _ in
            MenuDrawerController.shared.powerCallback?()
        }, nil)?.takeRetainedValue() else { return }
        CFRunLoopAddSource(CFRunLoopGetMain(), source, .commonModes)
        powerSource = source
    }

    func remove() {
        closePopover()
        for item in items.values { NSStatusBar.system.removeStatusItem(item) }
        items = [:]
        models = [:]
        order = []
        placed = []
    }

    @objc private func toggle(_ sender: NSStatusBarButton) {
        guard let id = sender.identifier?.rawValue, let model = models[id] else { return }
        if openID == id, popover?.isShown == true {
            closePopover()
            return
        }
        closePopover()
        // Desktops or Quick controls may be open: a press on a menu bar item of ours is not a press outside them.
        MenuBarPanels.shared.opening("drawer") { [weak self] in self?.closePopover() }
        let popover = NSPopover()
        popover.behavior = .transient
        popover.delegate = self
        // Pin the popover to the system appearance so its glass and the text colours on it agree. Without this the
        // glass could darken over a dark menu bar while text resolved for light mode (owner report 2026-12-11).
        popover.appearance = NSAppearance(named: officeKitGlassIsDark(NSApp.effectiveAppearance) ? .darkAqua : .aqua)
        let host = DrawerHostController(content: makeViewController(model).view)
        popover.contentViewController = host
        popover.showUnderMenuBar(sender)
        self.popover = popover
        openID = id
        outsideClicks.watch(anchor: sender.window?.frame) { [weak self] in self?.closePopover() }
        // The drawer takes keyboard focus so the arrows, Return, ⌘Q and Esc work at once.
        DispatchQueue.main.async { [weak host] in
            guard let root = host?.root, let window = root.window else { return }
            window.makeFirstResponder(root)
        }
        // Opening the Network drawer starts the check itself when the last result is old; the web layer decides that.
        if model.networkCheckAction, model.networkCheckAuto, !model.networkCheckBusy {
            networkCheckCallback?()
        }
    }

    private func closePopover() {
        popover?.performClose(nil)
        popover = nil
        openID = nil
        resetDrawerState()
    }

    func popoverDidClose(_ notification: Notification) {
        // Closing one drawer to open another reports the old close late; it must not clear the new drawer.
        if let closed = notification.object as? NSPopover, let current = popover, closed !== current { return }
        popover = nil
        openID = nil
        resetDrawerState()
    }

    private func resetDrawerState() {
        MenuBarPanels.shared.closed("drawer")
        outsideClicks.stop()
        statsHistoryTab.removeAll()
        selectedPid = nil
        hoveredPid = nil
        clearPendingQuit()
    }

    private func clearPendingQuit() {
        pendingQuitPid = nil
        quitInProgress = false
        quitError = nil
        lastQuitAnnouncement = nil
    }

    private func drawerView(with identifier: String, in view: NSView) -> NSView? {
        if view.identifier?.rawValue == identifier { return view }
        for child in view.subviews {
            if let match = drawerView(with: identifier, in: child) { return match }
        }
        return nil
    }

    private func rowViews(in view: NSView) -> [DrawerRowView] {
        if let row = view as? DrawerRowView { return [row] }
        return view.subviews.flatMap { rowViews(in: $0) }
    }

    private func refreshOpenPopover(focusIdentifier: String? = nil, animated: Bool = false) {
        guard let openID, let model = models[openID], popover?.isShown == true else { return }
        // A press in progress would be lost if the buttons under the pointer were rebuilt; the next update applies it.
        if !animated, focusIdentifier == nil, NSEvent.pressedMouseButtons != 0 { return }
        guard let host = popover?.contentViewController as? DrawerHostController else { return }
        // A routine data refresh waits for a running tab transition instead of cutting it short.
        if !animated, focusIdentifier == nil, host.isAnimating { return }
        let oldWindow = host.view.window
        let oldFocus = (oldWindow?.firstResponder as? NSView)?.identifier?.rawValue
        let rootHadFocus = oldWindow?.firstResponder is DrawerRootStack
        let content = makeViewController(model).view
        // A routine data refresh updates the shown views in place; only a changed layout, a tab switch or a
        // quit prompt swaps the content.
        if !animated, focusIdentifier == nil, pendingQuitPid == nil, host.update(with: content, in: popover) {
            return
        }
        // Switching tabs eases the drawer to its new height while the old content fades out and the new fades in;
        // with Reduce Motion on, or for any other refresh, the drawer changes at once.
        let ease = animated && !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
        host.show(content, in: popover, animated: ease)
        let targetIdentifier = focusIdentifier ?? oldFocus
        if let targetIdentifier {
            DispatchQueue.main.async { [weak self, weak content] in
                guard let self, let content, let window = content.window,
                      let target = self.drawerView(with: targetIdentifier, in: content),
                      (target as? NSControl)?.isEnabled ?? true else { return }
                window.makeFirstResponder(target)
            }
        } else if rootHadFocus || pendingQuitPid == nil {
            DispatchQueue.main.async { [weak host] in
                guard let root = host?.root, let window = root.window else { return }
                window.makeFirstResponder(root)
            }
        }
        if pendingQuitPid != nil {
            let announcement = quitError ?? (quitInProgress ? "Closing the selected application." : "Quit confirmation. Unsaved work may be lost.")
            if lastQuitAnnouncement != announcement {
                lastQuitAnnouncement = announcement
                DispatchQueue.main.async { [weak content] in
                    guard let content else { return }
                    NSAccessibility.post(element: content, notification: .announcementRequested,
                                         userInfo: [.announcement: announcement, .priority: NSAccessibilityPriorityLevel.medium.rawValue])
                }
            }
        }
    }

    // MARK: Building the drawer

    private func label(_ text: String, size: CGFloat, weight: NSFont.Weight = .regular, color: NSColor = OfficeKitGlassInk.primary, digits: Bool = false) -> NSTextField {
        let field = NSTextField(labelWithString: text)
        field.font = digits ? .monospacedDigitSystemFont(ofSize: size, weight: weight) : .systemFont(ofSize: size, weight: weight)
        field.textColor = color
        field.lineBreakMode = .byTruncatingTail
        return field
    }

    private func sectionLabel(_ text: String) -> NSTextField {
        // Prototype `.mb-dh`: 11 pt semibold in the secondary ink, sentence case.
        let field = label(text, size: OfficeKitPanelSpec.Drawer.headingFont, weight: .semibold, color: OfficeKitGlassInk.secondary)
        return field
    }

    private func horizontal(_ views: [NSView], spacing: CGFloat = 8, alignment: NSLayoutConstraint.Attribute = .centerY) -> NSStackView {
        let row = NSStackView(views: views)
        row.orientation = .horizontal
        row.alignment = alignment
        row.spacing = spacing
        row.distribution = .fill
        // A spacer is the gap: a full one on each side of it too cut "Check again" and "Connection looks healthy" short.
        for (view, next) in zip(views, views.dropFirst()) where view is DrawerSpacer { row.setCustomSpacing(next is DrawerSpacer ? 0 : 4, after: view) }
        for (view, next) in zip(views, views.dropFirst()) where next is DrawerSpacer { row.setCustomSpacing(0, after: view) }
        row.widthAnchor.constraint(equalToConstant: drawerContentWidth).isActive = true
        return row
    }

    /// The header: name, the headline value (with its unit or the upload speed), and the aside on the right.
    /// VoiceOver reads it as one element, value first after the name.
    private func headerView(_ model: MenuDrawerModel) -> NSStackView {
        let head = model.head ?? (model.big.isEmpty ? nil : MenuDrawerHead(value: model.big))
        var views: [NSView] = [label(model.heading, size: 13, weight: .semibold)]
        if let look = model.look, let mood = look.mood {
            let size = batteryBuddySize(mood), scale: CGFloat = 1.25
            let picture = NSImage(size: NSSize(width: size.width * scale, height: size.height * scale), flipped: false) { _ in
                drawBatteryBuddy(look.value, mood, at: .zero, scale: scale, ink: .labelColor, tint: drawerColor(menuBarMoods[mood] ?? nil))
                return true
            }
            picture.cacheMode = .never
            views.append(DrawerPictureView(picture))
        } else if let face = model.face {
            let size = menuFaceSize(face), scale: CGFloat = 1.25
            let picture = NSImage(size: NSSize(width: size.width * scale, height: size.height * scale), flipped: false) { box in
                drawMenuFace(face, ink: .labelColor, in: box)
                return true
            }
            picture.cacheMode = .never
            views.append(DrawerPictureView(picture))
        }
        if let head, !head.value.isEmpty {
            let large: CGFloat = head.second == nil ? CGFloat(OfficeKitPanelSpec.Drawer.bigFont) : 16
            views.append(label(head.value, size: large, weight: .semibold, digits: true))
            if let unit = head.unit { views.append(label(unit, size: CGFloat(OfficeKitPanelSpec.Drawer.unitFont), weight: .medium, color: OfficeKitGlassInk.secondary)) }
            if let second = head.second { views.append(label(second, size: large, weight: .semibold, color: OfficeKitGlassInk.warn, digits: true)) }
        }
        views.append(DrawerSpacer())
        if let aside = head?.aside {
            let field = label(aside, size: 11.5, color: OfficeKitGlassInk.secondary)
            field.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
            views.append(field)
        }
        let header = horizontal(views, alignment: .firstBaseline)
        header.identifier = NSUserInterfaceItemIdentifier("drawer-header")
        header.setAccessibilityElement(true)
        header.setAccessibilityRole(.staticText)
        header.setAccessibilityLabel(menuDrawerHeaderAnnouncement(heading: model.heading, head: head))
        return header
    }

    /// Prototype `.mb-meters`: one full-width meter per line, 6 pt apart.
    private func metersView(_ meters: [MenuDrawerMeter]) -> NSStackView {
        let column = NSStackView(views: meters.map { DrawerMeterView($0) })
        column.orientation = .vertical
        column.alignment = .width
        column.spacing = 6
        column.widthAnchor.constraint(equalToConstant: drawerContentWidth).isActive = true
        return column
    }

    /// A label and value line. Detail lines keep their colour key as a dot before the label; fact lines put the tone as
    /// a dot before the value, which stays primary and semibold so it reads on glass (thin teal values did not, owner
    /// report 2026-12-11).
    private func lineView(_ line: MenuDrawerLine, dot: Bool) -> NSStackView {
        var views: [NSView] = []
        let tint = drawerColor(line.tone)
        if dot, let tint { views.append(DrawerDotView(tint)) }
        let name = label(line.label, size: 12.5, color: OfficeKitGlassInk.secondary)
        name.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        name.setContentHuggingPriority(.defaultLow, for: .horizontal)
        let value = label(line.value, size: 12.5, weight: .semibold, color: OfficeKitGlassInk.primary, digits: true)
        value.alignment = .right
        value.setContentHuggingPriority(.required, for: .horizontal)
        views.append(name)
        if !dot, let tint { views.append(DrawerDotView(tint)) }
        views.append(value)
        let row = horizontal(views, spacing: 6)
        row.heightAnchor.constraint(equalToConstant: 20).isActive = true
        return row
    }

    private func detailView(_ detail: MenuDrawerDetail) -> NSView {
        switch detail {
        case .line(let line):
            return lineView(line, dot: true)
        case .heading(let text):
            return sectionLabel(text)
        case .bar(let segments):
            return DrawerSegmentBar(segments)
        }
    }

    /// Network health in one line (dot, verdict, check time), the explanation only when something is wrong,
    /// then the router and internet latencies.
    private func networkHealthViews(_ model: MenuDrawerModel) -> [NSView] {
        let health = model.networkHealth
        let tint = drawerColor(health?.tone) ?? .systemGray
        let verdict = label(health?.headline ?? "Not checked yet", size: 12.5, weight: .semibold)
        verdict.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        var line: [NSView] = [DrawerDotView(tint, size: 7), verdict, DrawerSpacer()]
        if let checked = health?.checked, !checked.isEmpty {
            line.append(label("checked \(checked)", size: 11, color: OfficeKitGlassInk.secondary))
        }
        var views: [NSView] = [horizontal(line, spacing: 6)]
        if let health, health.tone == "orange" || health.tone == "red" {
            let detail = NSTextField(wrappingLabelWithString: health.detail)
            detail.font = .systemFont(ofSize: 11.5)
            detail.textColor = OfficeKitGlassInk.secondary
            detail.preferredMaxLayoutWidth = drawerContentWidth
            detail.widthAnchor.constraint(equalToConstant: drawerContentWidth).isActive = true
            views.append(detail)
        }
        if let health {
            let latencies = [
                MenuDrawerLine(label: "Router", value: health.router, tone: health.routerTone),
                MenuDrawerLine(label: "Internet", value: health.internet, tone: health.internetTone),
            ]
            views.append(contentsOf: menuDrawerVisibleLines(latencies).map { lineView($0, dot: false) })
        }
        return views
    }

    /// Two tabs above the list: Apps, and Cores (CPU) or Breakdown (Memory).
    private func statsTabs(for model: MenuDrawerModel, second: String) -> NSSegmentedControl {
        let tabs = NSSegmentedControl(
            labels: ["Apps", second], trackingMode: .selectOne,
            target: self, action: #selector(selectStatsTab(_:))
        )
        tabs.identifier = NSUserInterfaceItemIdentifier("drawer-tabs-\(model.id)")
        tabs.selectedSegment = statsHistoryTab.contains(model.id) ? 1 : 0
        tabs.controlSize = .small
        tabs.selectedSegmentBezelColor = OfficeKitGlassInk.accentFill
        tabs.segmentDistribution = .fillEqually
        tabs.refusesFirstResponder = false
        tabs.focusRingType = .default
        tabs.setAccessibilityLabel("\(model.heading) view")
        tabs.widthAnchor.constraint(equalToConstant: drawerContentWidth).isActive = true
        return tabs
    }

    private func rowView(_ row: MenuDrawerRow) -> DrawerRowView {
        let view = DrawerRowView(row, target: self, action: #selector(quitRow(_:)))
        view.selected = selectedPid == row.pid
        view.quitEnabled = pendingQuitPid != Int32(row.pid)
        view.onHover = { [weak self] pid, inside in
            guard let self else { return }
            if inside { self.hoveredPid = pid } else if self.hoveredPid == pid { self.hoveredPid = nil }
        }
        return view
    }

    private func footerView(_ model: MenuDrawerModel) -> NSView {
        let links = menuDrawerFooterLinks(networkCheck: model.networkCheckAction, networkBusy: model.networkCheckBusy,
                                          hasHealth: model.networkHealth != nil, settingsPane: model.settingsPane, storage: model.storageAction)
        var views: [NSView] = []
        for link in links {
            // Activity Monitor sits on the right when other links lead the footer (Network, Disk).
            if link == .activityMonitor, links.count > 1 { views.append(DrawerSpacer()) }
            views.append(linkButton(link, model: model))
        }
        if let note = model.footNote {
            if links.count == 1 { views.append(DrawerSpacer()) }
            views.append(label(note, size: 11, color: OfficeKitGlassInk.secondary))
        }
        let row = horizontal(views, spacing: 12)
        row.identifier = NSUserInterfaceItemIdentifier("drawer-footer")
        return row
    }

    private func linkButton(_ link: MenuDrawerLink, model: MenuDrawerModel) -> NSButton {
        let action: Selector
        var identifier: String
        var accessibility = menuDrawerLinkTitle(link).replacingOccurrences(of: " ↗", with: "")
        switch link {
        case .checkNetwork:
            action = #selector(runNetworkCheck(_:))
            identifier = "drawer-link-check"
            accessibility = model.networkCheckBusy ? "Network check running" : "Check the network again"
        case .settings(let pane):
            action = #selector(openSettingsPane(_:))
            identifier = pane
            accessibility = menuDrawerSettingsPanes[pane]?.title ?? "Open settings"
        case .storage:
            action = #selector(openStorage(_:))
            identifier = "drawer-link-storage"
            accessibility = "Open Storage analyser"
        case .activityMonitor:
            action = #selector(openActivityMonitor(_:))
            identifier = "drawer-activity-monitor"
            accessibility = "Open Activity Monitor"
        }
        let button = PointerButton(title: menuDrawerLinkTitle(link), target: self, action: action)
        button.identifier = NSUserInterfaceItemIdentifier(identifier)
        button.isBordered = false
        // A glass link colour, not `.linkColor`: that stayed light-mode dark blue on dark glass (owner report 2026-12-11).
        button.font = .systemFont(ofSize: CGFloat(OfficeKitPanelSpec.Drawer.linkFont), weight: .medium)
        button.contentTintColor = OfficeKitGlassInk.link
        button.setContentHuggingPriority(.required, for: .horizontal)
        button.refusesFirstResponder = false
        button.focusRingType = .default
        button.isEnabled = !(link == .checkNetwork("Checking…"))
        button.setAccessibilityLabel(accessibility)
        return button
    }

    private func separator() -> NSBox {
        let line = NSBox()
        line.boxType = .separator
        line.widthAnchor.constraint(equalToConstant: drawerContentWidth).isActive = true
        return line
    }

    private func makeViewController(_ model: MenuDrawerModel) -> NSViewController {
        let stack = DrawerRootStack()
        stack.orientation = .vertical
        stack.alignment = .leading
        stack.spacing = 8
        stack.edgeInsets = NSEdgeInsets(top: drawerInset, left: drawerInset, bottom: drawerInset, right: drawerInset)
        stack.onKey = { [weak self] event in self?.handleKey(event) ?? false }
        let activeQuitRow = pendingQuitPid.flatMap { pid in model.rows.first(where: { $0.pid == Int(pid) }) }

        stack.addArrangedSubview(headerView(model))
        // Without a compact header the old subtitle is the line under it.
        if let note = model.note ?? (model.head == nil && !model.subtitle.isEmpty ? model.subtitle : nil) {
            let line = label(note, size: 11, color: OfficeKitGlassInk.secondary)
            line.widthAnchor.constraint(lessThanOrEqualToConstant: drawerContentWidth).isActive = true
            stack.addArrangedSubview(line)
        }
        // A drawer with a compact header sends its own meters (none when nothing new would show); an older one's rings
        // are drawn as meters instead.
        let meters = model.meters.isEmpty && model.head == nil ? menuDrawerMeters(fromRings: model.rings) : model.meters
        if !meters.isEmpty { stack.addArrangedSubview(metersView(meters)) }
        if menuDrawerShowsStrip(id: model.id, historyCount: model.history.count) {
            // Beside a Used meter the bars would read as space, not as reading and writing.
            if model.id == "ssd" { stack.addArrangedSubview(sectionLabel("Activity")) }
            stack.addArrangedSubview(DrawerHistoryView(values: model.history))
        }
        if model.networkCheckAction {
            networkHealthViews(model).forEach { stack.addArrangedSubview($0) }
        }

        var showsRows = true
        if let second = menuDrawerSecondTab(model.id) {
            stack.addArrangedSubview(statsTabs(for: model, second: second))
            if statsHistoryTab.contains(model.id) {
                showsRows = false
                if !model.cores.isEmpty { stack.addArrangedSubview(DrawerCoresView(model.cores)) }
                menuDrawerVisibleDetails(model.details).forEach { stack.addArrangedSubview(detailView($0)) }
            }
        } else if !model.facts.isEmpty {
            menuDrawerVisibleLines(model.facts).forEach { stack.addArrangedSubview(lineView($0, dot: false)) }
        } else {
            menuDrawerVisibleDetails(model.details).forEach { stack.addArrangedSubview(detailView($0)) }
        }
        if showsRows, !model.rows.isEmpty {
            if menuDrawerSecondTab(model.id) == nil, let title = model.rowsTitle {
                stack.addArrangedSubview(sectionLabel(title))
            }
            let list = NSStackView(views: model.rows.map(rowView))
            list.orientation = .vertical
            list.alignment = .leading
            list.spacing = 0
            list.identifier = NSUserInterfaceItemIdentifier("drawer-list")
            stack.addArrangedSubview(list)
        }

        if let activeQuitRow {
            stack.addArrangedSubview(processQuitPrompt(for: activeQuitRow))
        } else {
            stack.addArrangedSubview(separator())
            stack.addArrangedSubview(footerView(model))
        }

        let controller = NSViewController()
        stack.widthAnchor.constraint(equalToConstant: CGFloat(menuDrawerWidth)).isActive = true
        let size = stack.fittingSize
        stack.setFrameSize(size)
        // Past about 540 pt the drawer keeps its height and the content scrolls inside it.
        if menuDrawerScrolls(Double(size.height)) {
            let scroll = NSScrollView(frame: NSRect(x: 0, y: 0, width: size.width, height: CGFloat(menuDrawerFittedHeight(Double(size.height)))))
            scroll.drawsBackground = false
            scroll.hasVerticalScroller = true
            scroll.autohidesScrollers = true
            scroll.borderType = .noBorder
            scroll.documentView = stack
            controller.view = scroll
        } else {
            controller.view = stack
        }
        return controller
    }

    // MARK: Keyboard

    /// Arrows move through the list, Return or ⌘Q asks to quit the selected app (or the one under the pointer), Esc closes.
    private func handleKey(_ event: NSEvent) -> Bool {
        let key = menuDrawerKey(keyCode: event.keyCode, command: event.modifierFlags.contains(.command))
        switch key {
        case .close:
            closePopover()
            return true
        case .up, .down:
            guard pendingQuitPid == nil, let openID, let model = models[openID], !statsHistoryTab.contains(openID) else { return false }
            let pids = model.rows.map(\.pid)
            let index = selectedPid.flatMap { pids.firstIndex(of: $0) }
            guard let next = menuDrawerMoveSelection(index, count: pids.count, down: key == .down) else { return false }
            selectedPid = pids[next]
            applySelection()
            return true
        case .quit:
            guard pendingQuitPid == nil, let openID, let model = models[openID], !statsHistoryTab.contains(openID),
                  let pid = selectedPid ?? hoveredPid,
                  let row = model.rows.first(where: { $0.pid == pid }), row.killable, pid >= 2 else { return false }
            beginQuit(Int32(pid))
            return true
        case .none:
            return false
        }
    }

    private func applySelection() {
        guard let host = popover?.contentViewController as? DrawerHostController else { return }
        for row in rowViews(in: host.view) {
            row.selected = row.pid == selectedPid
            if row.selected {
                row.scrollToVisible(row.bounds)
                NSAccessibility.post(element: row, notification: .focusedUIElementChanged)
            }
        }
    }

    // MARK: Quitting an app

    @objc private func quitRow(_ sender: NSButton) {
        beginQuit(Int32(sender.tag))
    }

    private func beginQuit(_ pid: Int32) {
        guard pid >= 2 else { return }
        pendingQuitPid = pid
        quitInProgress = false
        quitError = nil
        refreshOpenPopover(focusIdentifier: "drawer-quit-cancel")
    }

    private func processQuitPrompt(for row: MenuDrawerRow) -> NSView {
        let card = DrawerFocusableStackView()
        card.orientation = .vertical
        card.alignment = .width
        card.spacing = 7
        card.edgeInsets = NSEdgeInsets(top: 10, left: 10, bottom: 10, right: 10)
        card.wantsLayer = true
        // Prototype `.mb-confirm`: a 9 pt card with a hairline.
        card.layer?.cornerRadius = 9
        card.layer?.borderWidth = 0.5
        card.layer?.borderColor = NSColor.separatorColor.withAlphaComponent(0.55).cgColor
        card.layer?.backgroundColor = NSColor.windowBackgroundColor.withAlphaComponent(0.3).cgColor
        card.widthAnchor.constraint(equalToConstant: drawerContentWidth).isActive = true
        card.identifier = NSUserInterfaceItemIdentifier("drawer-quit-status")
        card.focusRingType = .default

        let title = NSTextField(labelWithString: "Quit \(row.name)?")
        title.font = .systemFont(ofSize: 13, weight: .semibold)
        card.addArrangedSubview(title)
        let message = NSTextField(wrappingLabelWithString: quitError ?? (quitInProgress
            ? "Closing this application. The menu stays open."
            : "Unsaved work may be lost. OfficeKit stays in the background."))
        message.identifier = NSUserInterfaceItemIdentifier("drawer-quit-status")
        message.font = .systemFont(ofSize: 12)
        message.textColor = quitError == nil ? OfficeKitGlassInk.secondary : OfficeKitGlassInk.bad
        card.addArrangedSubview(message)
        card.setAccessibilityElement(true)
        card.setAccessibilityRole(.group)
        card.setAccessibilityLabel("Quit confirmation for \(row.name)")

        if !quitInProgress {
            let actions = NSStackView()
            actions.orientation = .horizontal
            actions.alignment = .centerY
            actions.distribution = .fillEqually
            actions.spacing = 8
            let cancel = PointerButton(title: "Cancel", target: self, action: #selector(cancelQuit(_:)))
            cancel.tag = row.pid
            cancel.identifier = NSUserInterfaceItemIdentifier("drawer-quit-cancel")
            cancel.bezelStyle = .rounded
            cancel.keyEquivalent = "\u{1b}"
            cancel.refusesFirstResponder = false
            cancel.focusRingType = .default
            let confirm = PointerButton(title: quitError == nil ? "Quit \(row.name)" : "Try again", target: self, action: #selector(confirmQuit(_:)))
            confirm.tag = row.pid
            confirm.bezelStyle = .rounded
            confirm.bezelColor = OfficeKitGlassInk.accentFill
            confirm.keyEquivalent = "\r"
            confirm.refusesFirstResponder = false
            confirm.focusRingType = .default
            confirm.setAccessibilityLabel(quitError == nil ? "Confirm quit \(row.name)" : "Retry quitting \(row.name)")
            actions.addArrangedSubview(cancel)
            actions.addArrangedSubview(confirm)
            card.addArrangedSubview(actions)
        } else {
            let working = NSTextField(labelWithString: "Closing…")
            working.font = .systemFont(ofSize: 11, weight: .medium)
            working.textColor = OfficeKitGlassInk.secondary
            card.addArrangedSubview(working)
        }
        return card
    }

    @objc private func cancelQuit(_ sender: NSButton) {
        let pid = pendingQuitPid
        clearPendingQuit()
        refreshOpenPopover(focusIdentifier: pid.map { "drawer-quit-\($0)" })
        if let pid { quitCancelCallback?(pid) }
    }

    @objc private func confirmQuit(_ sender: NSButton) {
        guard let pid = pendingQuitPid, pid == Int32(sender.tag), !quitInProgress else { return }
        quitInProgress = true
        quitError = nil
        refreshOpenPopover(focusIdentifier: "drawer-quit-status")
        quitCallback?(pid)
    }

    @objc private func selectStatsTab(_ sender: NSSegmentedControl) {
        guard let id = sender.identifier?.rawValue.replacingOccurrences(of: "drawer-tabs-", with: ""),
              models[id] != nil else { return }
        if sender.selectedSegment == 1 { statsHistoryTab.insert(id) }
        else { statsHistoryTab.remove(id) }
        selectedPid = nil
        refreshOpenPopover(animated: true)
    }

    // MARK: Footer links

    /// Opens Activity Monitor with the fixed system command: no shell, no interpolated text, nothing logged.
    @objc private func openActivityMonitor(_ sender: NSButton) {
        closePopover()
        let command = menuDrawerActivityMonitorCommand
        let process = Process()
        process.executableURL = URL(fileURLWithPath: command.executable)
        process.arguments = command.arguments
        activityProcess = process
        try? process.run()
    }

    /// Opens one of the fixed System Settings panes named by the link's identifier; unknown names do nothing.
    @objc private func openSettingsPane(_ sender: NSButton) {
        closePopover()
        guard let key = sender.identifier?.rawValue else { return }
        openMenuDrawerSettingsPane(key)
    }

    @objc private func openStorage(_ sender: NSButton) {
        closePopover()
        storageCallback?()
    }

    @objc private func runNetworkCheck(_ sender: NSButton) {
        networkCheckCallback?()
    }
}

@_cdecl("officekit_drawers_set_callback")
public func officekitDrawersSetCallback(_ callback: @escaping @convention(c) (Int32) -> Void) {
    MenuDrawerController.shared.quitCallback = callback
}

@_cdecl("officekit_drawers_set_quit_cancel_callback")
public func officekitDrawersSetQuitCancelCallback(_ callback: @escaping @convention(c) (Int32) -> Void) {
    MenuDrawerController.shared.quitCancelCallback = callback
}

@_cdecl("officekit_drawers_set_storage_callback")
public func officekitDrawersSetStorageCallback(_ callback: @escaping @convention(c) () -> Void) {
    MenuDrawerController.shared.storageCallback = callback
}

@_cdecl("officekit_drawers_set_network_check_callback")
public func officekitDrawersSetNetworkCheckCallback(_ callback: @escaping @convention(c) () -> Void) {
    MenuDrawerController.shared.networkCheckCallback = callback
}

@_cdecl("officekit_drawers_set_power_callback")
public func officekitDrawersSetPowerCallback(_ callback: @escaping @convention(c) () -> Void) {
    onMainSync {
        MenuDrawerController.shared.powerCallback = callback
        MenuDrawerController.shared.watchPower()
    }
}

/// Replaces the drawers. Returns 4 for invalid content.
@_cdecl("officekit_drawers_update")
public func officekitDrawersUpdate(_ bytes: UnsafePointer<UInt8>?, _ length: UInt64) -> Int32 {
    guard let bytes, length > 0, length <= 64 * 1024,
          let models = menuDrawerModels(fromJSON: Data(bytes: bytes, count: Int(length))) else { return 4 }
    onMainSync { MenuDrawerController.shared.update(models) }
    return 0
}

@_cdecl("officekit_drawers_remove")
public func officekitDrawersRemove() {
    onMainSync { MenuDrawerController.shared.remove() }
}
