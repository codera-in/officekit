import AppKit

// The launcher's look (approved mock 2026-12-22, DESIGN_SYSTEM.md "Launcher"): the panel behind it, the tabs beside the
// search field and the list of tiles and rows. What is listed, and where, comes from macos-launcher-logic.swift; the
// panel, keys and actions stay with GlobalPickerController.

private func ink(_ light: UInt32, _ dark: UInt32, _ lightAlpha: Double = 1, _ darkAlpha: Double = 1) -> NSColor {
    NSColor(name: nil) { appearance in
        let night = officeKitGlassIsDark(appearance)
        return officeKitGlassColor(OfficeKitGlassRGBA(hex: night ? dark : light, alpha: night ? darkAlpha : lightAlpha))
    }
}

enum LauncherInk {
    static let text = ink(0x17171B, 0xF3F3F6)
    static let second = ink(0x55555F, 0xB9B9C3)
    static let faint = ink(0x62626D, 0x9A9AA6)
    static let accent = ink(0x4F46E5, 0x8F89FF)
    /// Accent words on the selected row.
    static let accentOnSelected = ink(0x4338CA, 0xB4AFFF)
    /// Words and marks on a filled accent.
    static let onAccent = ink(0xFFFFFF, 0x14121D)
    static let cloud = ink(0x8FA6C8, 0xB9C8E0)
    static let edge = ink(0xFFFFFF, 0xFFFFFF, 0.9, 0.18)
    static let selected = ink(0x4F46E5, 0x8F89FF, 0.14, 0.22)
    static let quiet = ink(0x000000, 0xFFFFFF, 0.05, 0.08)
    static let panel = ink(0xF8F8FC, 0x1D1D22, 0.82, 0.82)
    static let washTop = ink(0xF4F4FB, 0x2A2A34)
    static let washBottom = ink(0xE7E7F3, 0x212129)
    static let badge = ink(0xFFFFFF, 0x4A4A50)
    static let badgeText = ink(0x3A3A40, 0xF2F2F5)
    static let badgeEdge = ink(0xC8C8D0, 0xFFFFFF, 1, 0.14)

    /// The colours of a drawing (`"@name"` in src-tauri/launcher-tools.json), the same as the window's.
    static func drawing(dark: Bool) -> [String: String] {
        dark
            ? ["paper": "#3a3a41", "edge": "#85858f", "gray": "#8d8d98", "accent": "#8f89ff", "soft": "#a5a0ff", "cut": "#17171b", "ink": "#f3f3f6",
               "ink2": "#b9b9c3", "faint": "#9a9aa6", "p1": "#7f97d8", "p2": "#c3a4cd", "p3": "#f4f1ff", "p4": "#7073cf", "p5": "#4b44c4"]
            : ["paper": "#ffffff", "edge": "#c9c9d2", "gray": "#c3c3cd", "accent": "#4f46e5", "soft": "#bdb9f8", "cut": "#ffffff", "ink": "#17171b",
               "ink2": "#55555f", "faint": "#6c6c77", "p1": "#c4d6ff", "p2": "#f0dcf3", "p3": "#ffffff", "p4": "#9a9cf2", "p5": "#5b53e4"]
    }
}

func launcherText(_ text: String, _ size: Double, _ weight: NSFont.Weight, _ color: NSColor, _ truncate: NSLineBreakMode = .byTruncatingTail) -> NSMutableAttributedString {
    let style = NSMutableParagraphStyle()
    style.lineBreakMode = truncate
    return NSMutableAttributedString(string: text, attributes: [.font: NSFont.systemFont(ofSize: size, weight: weight), .foregroundColor: color, .paragraphStyle: style])
}

extension NSAttributedString {
    /// One line, centred on `midY`, no wider than `width`. Returns the width used.
    @discardableResult
    func line(x: Double, midY: Double, width: Double) -> Double {
        guard width > 4 else { return 0 }
        let size = self.size(), used = min(width, ceil(size.width))
        draw(with: NSRect(x: x, y: midY - size.height / 2, width: used, height: size.height), options: [.usesLineFragmentOrigin, .truncatesLastVisibleLine])
        return used
    }
}

/// Everything behind the controls: the tint over the blurred desktop, the two hairlines, the magnifier and the key hints.
final class LauncherBackdrop: NSView {
    var verb = "" { didSet { if verb != oldValue { needsDisplay = true } } }
    var hints: [(key: String, does: String)] = [] { didSet { needsDisplay = true } }
    /// A hint that is also a link, by its key: drawn in the accent and pressed with a click.
    var links: [String: () -> Void] = [:]
    private var linkPlaces: [(NSRect, String)] = []

    override func draw(_ dirtyRect: NSRect) {
        LauncherInk.panel.setFill()
        bounds.fill()
        LauncherInk.quiet.setFill()
        NSRect(x: 0, y: bounds.maxY - launcherSearchHeight, width: bounds.width, height: 1).fill()
        NSRect(x: 0, y: launcherFooterHeight - 1, width: bounds.width, height: 1).fill()
        LauncherInk.edge.setStroke()
        let edge = NSBezierPath(roundedRect: bounds.insetBy(dx: 0.5, dy: 0.5), xRadius: OfficeKitPanelSpec.Launcher.radius - 0.5, yRadius: OfficeKitPanelSpec.Launcher.radius - 0.5)
        edge.lineWidth = 1
        edge.stroke()
        if let glass = launcherSymbol("magnifyingglass", size: 19, weight: .medium, color: LauncherInk.faint) {
            glass.draw(in: NSRect(x: 31 - glass.size.width / 2, y: bounds.maxY - launcherSearchHeight / 2 - glass.size.height / 2, width: glass.size.width, height: glass.size.height))
        }
        let midY = launcherFooterHeight / 2
        var right = bounds.width - 20
        linkPlaces = []
        for hint in hints.reversed() {
            let link = links[hint.key] != nil
            let text = launcherText(hint.key, 12.5, .semibold, LauncherInk.second)
            text.append(launcherText(" " + hint.does, 12.5, link ? .semibold : .regular, link ? LauncherInk.accent : LauncherInk.faint))
            let width = ceil(text.size().width)
            if link { linkPlaces.append((NSRect(x: right - width - 6, y: 0, width: width + 12, height: launcherFooterHeight), hint.key)) }
            text.line(x: right - width, midY: midY, width: width)
            right -= width + 16
        }
        guard !verb.isEmpty else { return }
        let text = launcherText("↵", 12.5, .semibold, LauncherInk.second)
        text.append(launcherText(" " + verb, 12.5, .regular, LauncherInk.faint))
        text.line(x: 20, midY: midY, width: right - 20)
    }

    // Clicks on the panel's empty parts do nothing and never move it.
    override var mouseDownCanMoveWindow: Bool { false }
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
    override func mouseDown(with event: NSEvent) {}
    override func mouseUp(with event: NSEvent) {
        let point = convert(event.locationInWindow, from: nil)
        if let key = linkPlaces.first(where: { $0.0.contains(point) })?.1 { links[key]?() }
    }
    override func accessibilityChildren() -> [Any]? {
        linkPlaces.map { place, key in
            let element = LauncherElement()
            element.setAccessibilityParent(self)
            element.setAccessibilityFrameInParentSpace(place)
            element.setAccessibilityRole(.button)
            element.setAccessibilityLabel(hints.first { $0.key == key }?.does)
            element.press = { [weak self] in self?.links[key]?() }
            return element
        }
    }
}

/// The quiet strip that names the files the listed tools are for.
final class LauncherStrip: NSView {
    override func draw(_ dirtyRect: NSRect) {
        LauncherInk.quiet.setFill()
        NSBezierPath(roundedRect: bounds, xRadius: 8, yRadius: 8).fill()
    }
}

/// All, Apps, Tools, Snippets: words, the chosen one on a quiet pill.
final class LauncherTab: NSButton {
    var chosen = false { didSet { needsDisplay = true; setAccessibilityValue(chosen ? 1 : 0) } }
    private var hovered = false { didSet { needsDisplay = true } }
    private var label: NSAttributedString { launcherText(title, 13, .medium, chosen ? LauncherInk.text : hovered ? LauncherInk.second : LauncherInk.faint) }

    static func make(_ title: String, tip: String, tag: Int, target: AnyObject, action: Selector) -> LauncherTab {
        let tab = LauncherTab(title: title, target: target, action: action)
        tab.isBordered = false
        tab.refusesFirstResponder = true
        tab.tag = tag
        tab.toolTip = tip.isEmpty ? nil : tip
        tab.setAccessibilityRole(.radioButton)
        tab.frame.size = NSSize(width: ceil(tab.label.size().width) + 20, height: 28)
        tab.addTrackingArea(NSTrackingArea(rect: .zero, options: [.mouseEnteredAndExited, .activeAlways, .inVisibleRect], owner: tab))
        return tab
    }

    override func mouseEntered(with event: NSEvent) { hovered = true }
    override func mouseExited(with event: NSEvent) { hovered = false }

    override func draw(_ dirtyRect: NSRect) {
        if chosen {
            LauncherInk.quiet.setFill()
            NSBezierPath(roundedRect: bounds, xRadius: 8, yRadius: 8).fill()
        }
        label.line(x: 10, midY: bounds.midY, width: bounds.width - 16)
    }
}

func launcherSymbol(_ name: String, size: Double, weight: NSFont.Weight, color: NSColor) -> NSImage? {
    NSImage(systemSymbolName: name, accessibilityDescription: nil)?
        .withSymbolConfiguration(NSImage.SymbolConfiguration(pointSize: size, weight: weight).applying(.init(paletteColors: [color])))
}

/// One selectable place for VoiceOver: read as a button, pressed like a click.
final class LauncherElement: NSAccessibilityElement {
    var press: (() -> Void)?
    override func accessibilityPerformPress() -> Bool { press?(); return press != nil }
}

/// The list: headings, tiles, rows and the large answer. Drawn in one view, so typing never rebuilds views.
final class LauncherList: NSView {
    private(set) var places = LauncherLayout()
    private var query = "", chip = "all", drop = false
    /// The chosen item: arrow keys and the pointer both move it.
    var selection = 0 { didSet { if selection != oldValue { needsDisplay = true; onSelect?() } } }
    /// ⌘1 to ⌘9 beside their items, while ⌘ is down.
    var showsKeys = false { didSet { if showsKeys != oldValue { needsDisplay = true } } }
    var onSelect: (() -> Void)?
    var onOpen: (() -> Void)?
    var onChip: ((String) -> Void)?
    /// Clipboard and Snippets rows: a name and when it was copied, or its keyword.
    var style = "launcher"
    /// An image clip's small picture, once it has loaded.
    var thumbnail: ((GlobalPickerItem) -> NSImage?)?
    /// A picture's size in pixels, once it has loaded.
    var pixels: ((GlobalPickerItem) -> String)?
    /// Whether this row has a pin, and what a click on it does.
    var canPin: ((GlobalPickerItem) -> Bool)?
    var onPin: (() -> Void)?

    private var drawings: [String: NSImage] = [:]
    private var appIcons: [String: NSImage] = [:]
    /// Where the pointer last was. The list moving under a still pointer never changes the selection.
    private var pointer = NSPoint.zero

    override var isFlipped: Bool { true }

    override init(frame: NSRect) {
        super.init(frame: frame)
        addTrackingArea(NSTrackingArea(rect: .zero, options: [.mouseMoved, .activeAlways, .inVisibleRect], owner: self))
    }
    required init?(coder: NSCoder) { fatalError("not used") }

    func show(_ layout: LauncherLayout, query: String, chip: String, drop: Bool, width: Double, first: Int = 0) {
        places = layout
        (self.query, self.chip, self.drop) = (query, chip, drop)
        setFrameSize(NSSize(width: width, height: layout.height + launcherBodyPadding * 2))
        selection = first
        pointer = NSEvent.mouseLocation
        needsDisplay = true
    }

    /// Brings the selected item into view; the first one brings its heading along.
    func reveal() {
        guard let cell = places.cell(forItem: selection) else { return }
        scrollToVisible(selection == 0 ? NSRect(x: 0, y: 0, width: 1, height: 1) : place(cell).insetBy(dx: 0, dy: -launcherBodyPadding))
    }

    private func place(_ cell: LauncherCell) -> NSRect { cell.frame.offsetBy(dx: launcherBodyPadding, dy: launcherBodyPadding) }

    // MARK: Pointer

    private func cell(at event: NSEvent) -> LauncherCell? {
        let point = convert(event.locationInWindow, from: nil)
        return places.cells.first { place($0).contains(point) }
    }

    override func mouseMoved(with event: NSEvent) {
        guard NSEvent.mouseLocation != pointer else { return }
        pointer = NSEvent.mouseLocation
        if let item = cell(at: event)?.item { selection = item }
    }

    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
    override func mouseDown(with event: NSEvent) { if let item = cell(at: event)?.item { selection = item } }
    override func mouseUp(with event: NSEvent) {
        guard let cell = cell(at: event) else { return }
        if let item = cell.item, item == selection, canPin?(places.items[item]) == true,
           convert(event.locationInWindow, from: nil).x > place(cell).maxX - pinWidth { onPin?(); return }
        if let item = cell.item { if item == selection { onOpen?() } } else if !cell.link.isEmpty { onChip?(cell.chip) }
    }

    // MARK: Drawing

    override func draw(_ dirtyRect: NSRect) {
        if places.items.isEmpty {
            let message = style == "launcher" ? launcherEmptyMessage(query: query, chip: chip) : pickerEmptyMessage(query: query, chip: chip, snippets: style == "snippets")
            let height = enclosingScrollView?.contentSize.height ?? bounds.height
            let first = launcherText(message.0, 17, .bold, LauncherInk.text, .byTruncatingMiddle), second = launcherText(message.1, 14, .regular, LauncherInk.second)
            let room = bounds.width - 80
            first.line(x: (bounds.width - min(room, first.size().width)) / 2, midY: height / 2 - 12, width: room)
            second.line(x: (bounds.width - min(room, second.size().width)) / 2, midY: height / 2 + 13, width: room)
            return
        }
        for cell in places.cells where place(cell).intersects(dirtyRect) {
            let rect = place(cell)
            guard let index = cell.item else { drawHeading(cell, rect); continue }
            let item = places.items[index]
            if index == selection {
                LauncherInk.selected.setFill()
                let radius = cell.kind == .row ? 11.0 : 14.0
                NSBezierPath(roundedRect: rect, xRadius: radius, yRadius: radius).fill()
            }
            switch cell.kind {
            case .tile: drawTile(item, index, rect)
            case .answer: drawAnswer(item, rect)
            default: if style == "launcher" { drawRow(item, index, rect, under: cell.title) } else { drawClip(item, index, rect) }
            }
        }
    }

    /// Faint words, a step stronger on the selection.
    private func quiet(_ index: Int) -> NSColor { index == selection ? LauncherInk.second : LauncherInk.faint }

    private func drawHeading(_ cell: LauncherCell, _ rect: NSRect) {
        launcherText(cell.title, 12.5, .semibold, LauncherInk.faint).line(x: rect.minX + 10, midY: rect.maxY - 15, width: rect.width - 160)
        guard !cell.link.isEmpty else { return }
        let link = launcherText(cell.link, 12.5, .semibold, LauncherInk.accent), width = ceil(link.size().width)
        link.line(x: rect.maxX - 10 - width, midY: rect.maxY - 15, width: width)
    }

    private func drawTile(_ item: GlobalPickerItem, _ index: Int, _ rect: NSRect) {
        let box = NSRect(x: rect.minX + 8, y: rect.minY + 8, width: rect.width - 16, height: 104)
        drawPicture(item, in: box, radius: 10, large: true)
        launcherText(item.short.isEmpty ? item.title : item.short, 13.5, .semibold, LauncherInk.text).line(x: box.minX + 2, midY: box.maxY + 17, width: box.width - 4)
        let under = item.kind == "app" ? "App" : item.kind == "snippet" ? "Snippet" : item.subtitle
        launcherText(under, 12, .regular, quiet(index)).line(x: box.minX + 2, midY: box.maxY + 35, width: box.width - 4)
        drawKey(index, right: box.maxX - 4, midY: box.minY + 14)
    }

    private func drawRow(_ item: GlobalPickerItem, _ index: Int, _ rect: NSRect, under heading: String) {
        let openable = globalPickerCanOpen(kind: item.kind)
        let context = NSGraphicsContext.current?.cgContext
        // This tool cannot take these files: its picture is dimmed and its name quiet; the words beside it say why.
        if !openable { context?.saveGState(); context?.setAlpha(0.45); context?.beginTransparencyLayer(auxiliaryInfo: nil) }
        drawPicture(item, in: NSRect(x: rect.minX + 10, y: rect.midY - 16, width: 46, height: 32), radius: 8, large: false)
        if !openable { context?.endTransparencyLayer(); context?.restoreGState() }
        var text = launcherRowText(item, drop: drop)
        if item.kind == "quick" { text = (launcherQuestion(item), "Paste") }
        var right = rect.maxX - 10
        if showsKeys && openable && index < 9 { right = drawKey(index, right: right, midY: rect.midY) - 10 }
        if !text.note.isEmpty && text.note != heading {
            let note = launcherText(text.note, 12.5, .regular, quiet(index)), width = min(200, ceil(note.size().width))
            note.line(x: right - width, midY: rect.midY, width: width)
            right -= width + 14
        }
        let left = rect.minX + 68
        let name = launcherText(item.title, 14.5, .semibold, openable ? LauncherInk.text : quiet(index))
        for range in launcherHighlights(item.title, query: query) where item.kind != "quick" {
            name.addAttribute(.foregroundColor, value: index == selection ? LauncherInk.accentOnSelected : LauncherInk.accent, range: NSRange(range, in: item.title))
        }
        if item.kind == "quick" { name.addAttribute(.font, value: NSFont.monospacedSystemFont(ofSize: 13.5, weight: .semibold), range: NSRange(location: 0, length: name.length)) }
        let used = name.line(x: left, midY: rect.midY, width: right - left)
        if !text.detail.isEmpty { launcherText(text.detail, 13, .regular, quiet(index)).line(x: left + used + 10, midY: rect.midY, width: right - left - used - 10) }
    }

    /// A clip or snippet: what it is, its text, and when it was copied or its keyword. The pane beside the list has the rest.
    private func drawClip(_ item: GlobalPickerItem, _ index: Int, _ rect: NSRect) {
        let box = NSRect(x: rect.minX + 8, y: rect.midY - 15, width: 40, height: 30)
        if let small = thumbnail?(item) {
            NSGraphicsContext.saveGraphicsState()
            NSBezierPath(roundedRect: box, xRadius: 6, yRadius: 6).addClip()
            small.draw(in: box, from: .zero, operation: .sourceOver, fraction: 1, respectFlipped: true, hints: nil)
            NSGraphicsContext.restoreGraphicsState()
            LauncherInk.quiet.setStroke()
            NSBezierPath(roundedRect: box.insetBy(dx: 0.5, dy: 0.5), xRadius: 5.5, yRadius: 5.5).stroke()
        } else {
            LauncherInk.quiet.setFill()
            let well = centered(NSSize(width: 30, height: 30), box)
            NSBezierPath(roundedRect: well, xRadius: 8, yRadius: 8).fill()
            let name = item.preview ? "photo" : item.kind == "link" ? "link" : item.kind == "dictation" ? "mic" : style == "snippets" ? "text.quote" : "text.alignleft"
            if let symbol = launcherSymbol(name, size: 13, weight: .medium, color: LauncherInk.second) {
                symbol.draw(in: centered(symbol.size, well), from: .zero, operation: .sourceOver, fraction: 1, respectFlipped: true, hints: nil)
            }
        }
        var right = rect.maxX - 10
        if canPin?(item) == true, item.pinned || index == selection,
           let pin = launcherSymbol(item.pinned ? "pin.fill" : "pin", size: 12, weight: .medium, color: item.pinned ? LauncherInk.accent : LauncherInk.faint) {
            pin.draw(in: centered(pin.size, NSRect(x: rect.maxX - pinWidth, y: rect.minY, width: pinWidth - 4, height: rect.height)), from: .zero, operation: .sourceOver, fraction: 1, respectFlipped: true, hints: nil)
            right = rect.maxX - pinWidth
        }
        if showsKeys && index < 9 {
            right = drawKey(index, right: right, midY: rect.midY) - 10
        } else {
            let note = launcherText(style == "snippets" ? item.subtitle : item.badge, 12.5, .regular, quiet(index)), width = min(110, ceil(note.size().width))
            note.line(x: right - width, midY: rect.midY, width: width)
            right -= width + 12
        }
        let left = rect.minX + 58, name = launcherText(item.title, 14, .medium, LauncherInk.text)
        for range in launcherHighlights(item.title, query: query) {
            name.addAttribute(.foregroundColor, value: index == selection ? LauncherInk.accentOnSelected : LauncherInk.accent, range: NSRange(range, in: item.title))
        }
        if item.preview, let size = pixels?(item), !size.isEmpty { name.append(launcherText("  " + size, 13, .regular, quiet(index))) }
        name.line(x: left, midY: rect.midY, width: right - left)
    }

    private func drawAnswer(_ item: GlobalPickerItem, _ rect: NSRect) {
        let hint = launcherText("Paste", 13, .regular, LauncherInk.second), hintWidth = ceil(hint.size().width)
        hint.line(x: rect.maxX - 18 - hintWidth, midY: rect.midY, width: hintWidth)
        let room = rect.width - 36 - hintWidth - 16
        launcherText(launcherQuestion(item), 14, .regular, LauncherInk.second).line(x: rect.minX + 18, midY: rect.minY + 25, width: room)
        // A sum is large; an id or password is set in even letters, as large as fits.
        let size = item.title.count > 20 ? 21.0 : 34.0
        let value = launcherText(item.title, size, .bold, LauncherInk.text, .byTruncatingMiddle), all = NSRange(location: 0, length: value.length)
        value.addAttribute(.font, value: item.icon == "quick-calc" ? NSFont.monospacedDigitSystemFont(ofSize: size, weight: .bold) : NSFont.monospacedSystemFont(ofSize: min(size, 24), weight: .semibold), range: all)
        if size > 30 && item.icon == "quick-calc" { value.addAttribute(.kern, value: -0.9, range: all) }
        value.line(x: rect.minX + 18, midY: rect.minY + 58, width: room)
    }

    /// "⌘3" in a small label, only while ⌘ is held. Returns its left edge.
    @discardableResult
    private func drawKey(_ index: Int, right: Double, midY: Double) -> Double {
        guard showsKeys, index < 9 else { return right }
        let text = launcherText("⌘\(index + 1)", 12, .semibold, LauncherInk.badgeText), width = ceil(text.size().width) + 12
        LauncherInk.badge.setFill()
        let label = NSBezierPath(roundedRect: NSRect(x: right - width, y: midY - 10, width: width, height: 20), xRadius: 6, yRadius: 6)
        label.fill()
        LauncherInk.badgeEdge.setStroke()
        label.lineWidth = 0.5
        label.stroke()
        text.line(x: right - width + 6, midY: midY, width: width)
        return right - width
    }

    // MARK: Pictures

    /// A tool's drawing on its wash, an app's own icon, or a symbol for everything else.
    private func drawPicture(_ item: GlobalPickerItem, in box: NSRect, radius: Double, large: Bool) {
        if let path = globalPickerApplicationPath(fromIcon: item.icon) {
            let side = large ? 72.0 : 32.0
            if large { drawWash(box, radius) }
            appIcon(path).draw(in: centered(NSSize(width: side, height: side), box), from: .zero, operation: .sourceOver, fraction: 1, respectFlipped: true, hints: [.interpolation: NSImageInterpolation.high.rawValue])
            return
        }
        if !item.art.isEmpty, let art = drawing(item.art) {
            drawWash(box, radius)
            let shadow = NSShadow()
            shadow.shadowOffset = NSSize(width: 0, height: large ? -3 : -1)
            shadow.shadowBlurRadius = large ? 5 : 2
            shadow.shadowColor = NSColor(srgbRed: 0.05, green: 0.04, blue: 0.2, alpha: dark ? 0.34 : 0.1)
            NSGraphicsContext.saveGraphicsState()
            shadow.set()
            NSGraphicsContext.current?.cgContext.beginTransparencyLayer(auxiliaryInfo: nil)
            NSShadow().set()
            art.draw(in: centered(large ? NSSize(width: 136, height: 86) : NSSize(width: 42, height: 27), box), from: .zero, operation: .sourceOver, fraction: 1, respectFlipped: true, hints: nil)
            NSGraphicsContext.current?.cgContext.endTransparencyLayer()
            NSGraphicsContext.restoreGraphicsState()
            return
        }
        let square = large ? box : centered(NSSize(width: 32, height: 32), box)
        if large { drawWash(box, radius) } else {
            LauncherInk.quiet.setFill()
            NSBezierPath(roundedRect: square, xRadius: radius, yRadius: radius).fill()
        }
        if item.kind == "snippet" {
            let text = NSAttributedString(string: "Aa", attributes: [.font: NSFont.monospacedSystemFont(ofSize: large ? 30 : 12, weight: .semibold), .foregroundColor: LauncherInk.second])
            text.line(x: square.midX - text.size().width / 2, midY: square.midY, width: 80)
        } else if let symbol = launcherSymbol(launcherSymbolName(item), size: large ? 34 : 15, weight: .regular, color: LauncherInk.second) {
            symbol.draw(in: centered(symbol.size, square), from: .zero, operation: .sourceOver, fraction: 1, respectFlipped: true, hints: nil)
        }
    }

    private var dark: Bool { officeKitGlassIsDark(effectiveAppearance) }

    private func centered(_ size: NSSize, _ box: NSRect) -> NSRect {
        NSRect(x: box.midX - size.width / 2, y: box.midY - size.height / 2, width: size.width, height: size.height)
    }

    private func drawWash(_ box: NSRect, _ radius: Double) {
        NSGradient(starting: LauncherInk.washTop, ending: LauncherInk.washBottom)?.draw(in: NSBezierPath(roundedRect: box, xRadius: radius, yRadius: radius), angle: 90)
    }

    private func drawing(_ svg: String) -> NSImage? {
        let key = (dark ? "d" : "l") + svg
        if let cached = drawings[key] { return cached }
        var text = svg
        for (name, value) in LauncherInk.drawing(dark: dark) { text = text.replacingOccurrences(of: "\"@\(name)\"", with: "\"\(value)\"") }
        let image = NSImage(data: Data(text.utf8))
        drawings[key] = image
        return image
    }

    private func appIcon(_ path: String) -> NSImage {
        if let cached = appIcons[path] { return cached }
        let image = NSWorkspace.shared.icon(forFile: path)
        appIcons[path] = image
        return image
    }

    // MARK: VoiceOver

    override func accessibilityRole() -> NSAccessibility.Role? { .list }
    override func accessibilityLabel() -> String? { "Results" }
    override func isAccessibilityElement() -> Bool { true }
    override func accessibilityChildren() -> [Any]? {
        places.cells.map { cell in
            let element = LauncherElement()
            element.setAccessibilityParent(self)
            element.setAccessibilityFrameInParentSpace(place(cell))
            guard let index = cell.item else {
                element.setAccessibilityRole(cell.link.isEmpty ? .staticText : .button)
                element.setAccessibilityLabel(cell.link.isEmpty ? cell.title : "\(cell.title), \(cell.link)")
                if !cell.link.isEmpty { element.press = { [weak self] in self?.onChip?(cell.chip) } }
                return element
            }
            element.setAccessibilityRole(.button)
            element.setAccessibilityLabel(spoken(places.items[index]))
            element.setAccessibilitySelected(index == selection)
            element.press = { [weak self] in self?.selection = index; self?.onOpen?() }
            return element
        }
    }

    func spoken(_ item: GlobalPickerItem) -> String {
        if style != "launcher" { return [item.title, item.pinned ? "pinned" : "", item.subtitle, item.badge].filter { !$0.isEmpty }.joined(separator: ", ") }
        let text = launcherRowText(item, drop: drop)
        return [item.title, text.detail, text.note].filter { !$0.isEmpty }.joined(separator: ", ")
    }
}

private let pinWidth = 34.0

/// What Return will paste, shown whole beside the list: the text with its line breaks, or the picture.
final class LauncherPreview: NSView {
    private let scroll = NSScrollView(), text = NSTextView(), picture = NSImageView()
    private let caption = NSTextField(labelWithString: "")

    override init(frame: NSRect) {
        super.init(frame: frame)
        text.isEditable = false
        text.isSelectable = false
        text.drawsBackground = false
        text.textContainerInset = NSSize(width: 0, height: 2)
        text.textContainer?.lineFragmentPadding = 0
        text.textContainer?.widthTracksTextView = true
        text.isVerticallyResizable = true
        text.autoresizingMask = [.width]
        scroll.documentView = text
        scroll.drawsBackground = false
        scroll.hasVerticalScroller = true
        scroll.scrollerStyle = .overlay
        picture.imageScaling = .scaleProportionallyDown
        picture.setAccessibilityLabel("Preview of the selected image")
        caption.font = .systemFont(ofSize: 12.5)
        caption.textColor = LauncherInk.faint
        caption.lineBreakMode = .byTruncatingTail
        for view in [scroll, picture, caption] { addSubview(view) }
    }
    required init?(coder: NSCoder) { fatalError("not used") }

    override func draw(_ dirtyRect: NSRect) {
        LauncherInk.quiet.setFill()
        NSBezierPath(roundedRect: bounds, xRadius: 14, yRadius: 14).fill()
    }

    override func resizeSubviews(withOldSize oldSize: NSSize) {
        let body = NSRect(x: 16, y: 46, width: max(0, bounds.width - 32), height: max(0, bounds.height - 60))
        scroll.frame = body
        picture.frame = body
        caption.frame = NSRect(x: 14, y: 14, width: body.width + 4, height: 17)
        text.frame.size.width = body.width
    }

    func show(text words: String, link: Bool, query: String, note: String) {
        scroll.isHidden = false
        picture.isHidden = true
        caption.stringValue = note
        let style = NSMutableParagraphStyle()
        style.lineSpacing = 3
        let shown = NSMutableAttributedString(string: words, attributes: [.font: NSFont.systemFont(ofSize: 14), .foregroundColor: link ? LauncherInk.accent : LauncherInk.text, .paragraphStyle: style])
        let found = launcherHighlights(words, query: query).map { NSRange($0, in: words) }
        for range in found { shown.addAttribute(.backgroundColor, value: LauncherInk.selected, range: range) }
        text.textStorage?.setAttributedString(shown)
        text.scrollRangeToVisible(found.first ?? NSRange(location: 0, length: 0))
    }

    func show(image: NSImage?, note: String) {
        scroll.isHidden = true
        picture.isHidden = false
        picture.image = image
        caption.stringValue = note
    }
}

/// What an answer answers: the sum, or what kind of value it is, without the key hints (the footer has them).
func launcherQuestion(_ item: GlobalPickerItem) -> String {
    item.subtitle.components(separatedBy: " · Enter pastes")[0]
}

private func launcherSymbolName(_ item: GlobalPickerItem) -> String {
    switch item.icon {
    case "quick-calc": return "equal"
    case "quick-uuid": return "number"
    case "quick-password": return "key"
    case "command-open-trash": return "trash"
    case "command-empty-trash": return "trash.slash"
    case "command-desktop": return "display"
    case "command-window": return "rectangle.split.2x1"
    case "finder-selection": return "folder"
    default: break
    }
    if item.id == "native-meeting-recording" { return "mic" }
    if item.id == "native-quick-controls" { return "switch.2" }
    if item.id.hasPrefix("setting-") { return "gearshape" }
    let symbol = globalToolGlyph(fromIcon: item.icon).symbol, outline = globalOutlineSymbol(symbol)
    return NSImage(systemSymbolName: outline, accessibilityDescription: nil) == nil ? symbol : outline
}
