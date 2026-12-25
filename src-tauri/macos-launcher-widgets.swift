import AppKit
import CoreLocation

// The launcher's widgets (owner approval, 2026-12-23): two cards under the search field, and the page that chooses them.
// Rust reads what they show (src-tauri/src/launcher_widgets.rs); this draws them and passes presses on.

/// Draws the cards. Which one is chosen belongs to the panel, as with the list.
final class LauncherWidgets: NSView {
    private(set) var cards: [LauncherCard] = []
    private var picking = false
    private var shown: [String] = []
    /// Two lines instead of the cards: the question about the city, or why it was not found.
    var message: (String, String)? { didSet { needsDisplay = true } }
    var selection: Int? { didSet { if selection != oldValue { needsDisplay = true } } }
    var onSelect: ((Int) -> Void)?
    var onPress: ((Int) -> Void)?
    private var pointer = NSPoint.zero

    override var isFlipped: Bool { true }

    override init(frame: NSRect) {
        super.init(frame: frame)
        addTrackingArea(NSTrackingArea(rect: .zero, options: [.mouseMoved, .activeAlways, .inVisibleRect], owner: self))
    }
    required init?(coder: NSCoder) { fatalError("not used") }

    func show(_ cards: [LauncherCard], shown: [String], picking: Bool) {
        (self.cards, self.shown, self.picking) = (cards, shown, picking)
        if let selection, !cards.indices.contains(selection) { self.selection = nil }
        needsDisplay = true
    }

    private var places: [CGRect] { message == nil ? launcherCardPlaces(count: cards.count, width: bounds.width, picking: picking) : [] }

    // MARK: Pointer

    private func card(at event: NSEvent) -> Int? {
        let point = convert(event.locationInWindow, from: nil)
        return places.firstIndex { $0.contains(point) }
    }
    override func mouseMoved(with event: NSEvent) {
        guard NSEvent.mouseLocation != pointer else { return }
        pointer = NSEvent.mouseLocation
        if let index = card(at: event), index != selection { onSelect?(index) }
    }
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
    override func mouseDown(with event: NSEvent) { if let index = card(at: event) { onSelect?(index) } }
    override func mouseUp(with event: NSEvent) { if let index = card(at: event), index == selection { onPress?(index) } }

    // MARK: Drawing

    override func draw(_ dirtyRect: NSRect) {
        if let message {
            for (text, offset) in [(launcherText(message.0, 17, .bold, LauncherInk.text), -12.0), (launcherText(message.1, 13, .regular, LauncherInk.second), 13)] {
                let room = bounds.width - 60
                text.line(x: (bounds.width - min(room, ceil(text.size().width))) / 2, midY: bounds.midY + offset, width: room)
            }
            return
        }
        for (index, rect) in places.enumerated() where rect.insetBy(dx: 0, dy: -30).intersects(dirtyRect) {
            let card = cards[index], on = picking && shown.contains(card.id)
            if picking {
                // MET Norway asks to be named beside its forecast.
                launcherText(card.id == "weather" ? "Weather by MET Norway" : card.name, 12.5, .semibold, LauncherInk.faint).line(x: rect.minX + 3, midY: rect.minY - 12, width: rect.width - 66)
                if on {
                    let mark = launcherText("Showing", 12.5, .semibold, LauncherInk.accent), width = ceil(mark.size().width)
                    mark.line(x: rect.maxX - 3 - width, midY: rect.minY - 12, width: width)
                }
            }
            let box = NSBezierPath(roundedRect: rect, xRadius: 12, yRadius: 12)
            // While choosing, a filled card is one that shows and the ring is where the keys are.
            let filled = picking ? on : index == selection
            (filled ? LauncherInk.selected : LauncherInk.quiet).setFill()
            box.fill()
            if picking, index == selection {
                let edge = NSBezierPath(roundedRect: rect.insetBy(dx: 1, dy: 1), xRadius: 11, yRadius: 11)
                edge.lineWidth = 2
                LauncherInk.accent.setStroke()
                edge.stroke()
            }
            draw(card, in: rect.insetBy(dx: 13, dy: 0), quiet: filled ? LauncherInk.second : LauncherInk.faint)
        }
    }

    private func draw(_ card: LauncherCard, in rect: NSRect, quiet: NSColor) {
        if card.faces.count > 1 || card.faces.first?.text.isEmpty == false { drawReadings(card.faces, in: rect); return }
        var left = rect.minX, right = rect.maxX
        if card.day.count == 2 { drawDay(card.day, NSRect(x: left, y: rect.midY - 23, width: 42, height: 46)); left += 54 }
        if !card.symbol.isEmpty {
            (picking ? LauncherInk.quiet : LauncherInk.accent).setFill()
            NSBezierPath(ovalIn: NSRect(x: left, y: rect.midY - 17, width: 34, height: 34)).fill()
            drawSymbol(card.symbol, 14, picking ? LauncherInk.second : LauncherInk.onAccent, NSRect(x: left, y: rect.midY - 17, width: 34, height: 34))
            left += 46
        }
        // A press only chooses the card there, so it names no action.
        if !card.action.isEmpty, !picking {
            let text = launcherText(card.action, 13, .semibold, LauncherInk.accent), width = ceil(text.size().width)
            text.line(x: right - width, midY: rect.midY, width: width)
            right -= width + 12
        }
        if let ring = card.ring { drawRing(ring, NSRect(x: right - 34, y: rect.midY - 17, width: 34, height: 34)); right -= 46 }
        if let face = card.faces.first {
            let size = faceSize(face, height: 28)
            drawFace(face, NSRect(x: right - size.width, y: rect.midY - 14, width: size.width, height: 28))
            right -= size.width + 12
        }
        for hour in card.hours.reversed() where right - left > 190 {
            let column = NSRect(x: right - 40, y: rect.minY, width: 40, height: rect.height)
            centre(launcherText(launcherHour(hour.at, zone: card.zone), 11.5, .regular, quiet), column, 16)
            drawSymbol(hour.symbol, 14, nil, NSRect(x: column.minX, y: column.minY + 27, width: 40, height: 20))
            centre(launcherText(launcherDegrees(hour.celsius), 12.5, .semibold, LauncherInk.text), column, 60)
            right -= 46
        }
        let room = right - left
        if let celsius = card.celsius {
            let used = launcherText(launcherDegrees(celsius), 27, .semibold, LauncherInk.text).line(x: left, midY: rect.midY - 10, width: room)
            drawSymbol(card.sky, 17, nil, NSRect(x: left + used + 8, y: rect.midY - 24, width: 26, height: 28))
            launcherText(card.note, 12.5, .regular, quiet).line(x: left, midY: rect.midY + 18, width: room)
        } else if card.isWaiting || card.note.isEmpty {
            launcherText(card.title.isEmpty ? card.name : card.title, 14, .semibold, card.isWaiting ? quiet : LauncherInk.text).line(x: left, midY: rect.midY, width: room)
        } else {
            launcherText(card.title, 14, .semibold, LauncherInk.text).line(x: left, midY: rect.midY - 9, width: room)
            launcherText(card.note, 12.5, .regular, quiet).line(x: left, midY: rect.midY + 10, width: room)
        }
    }

    /// This Mac: a face for each reading, with its number under it.
    private func drawReadings(_ faces: [LauncherCard.Face], in rect: NSRect) {
        let each = rect.width / Double(faces.count)
        for (index, face) in faces.enumerated() {
            let column = NSRect(x: rect.minX + Double(index) * each, y: rect.minY, width: each, height: rect.height), size = faceSize(face, height: 24)
            drawFace(face, NSRect(x: column.midX - size.width / 2, y: rect.minY + 14, width: size.width, height: 24))
            centre(launcherText(face.text, 12.5, .semibold, LauncherInk.text), column, 54)
        }
    }

    private func centre(_ text: NSAttributedString, _ column: NSRect, _ y: Double) {
        let width = min(column.width, ceil(text.size().width))
        text.line(x: column.midX - width / 2, midY: column.minY + y, width: width)
    }

    private func faceSize(_ face: LauncherCard.Face, height: Double) -> NSSize {
        let size = face.svg.map { menuFaceSize($0) } ?? batteryBuddySize(face.mood)
        return NSSize(width: size.width * height / 16, height: height)
    }

    private func drawFace(_ face: LauncherCard.Face, _ rect: NSRect) {
        // The faces are drawn from the bottom up, this view from the top down.
        let picture = NSImage(size: rect.size, flipped: false) { box in
            if let svg = face.svg {
                drawMenuFace(svg, ink: .labelColor, in: box)
            } else {
                drawBatteryBuddy(face.battery ?? 0, face.mood, at: .zero, scale: box.height / 16, ink: .labelColor, tint: drawerColor(menuBarMoods[face.mood ?? "battery"] ?? nil))
            }
            return true
        }
        picture.cacheMode = .never
        picture.draw(in: rect, from: .zero, operation: .sourceOver, fraction: 1, respectFlipped: true, hints: nil)
    }

    private func drawDay(_ day: [String], _ rect: NSRect) {
        LauncherInk.accent.setFill()
        NSBezierPath(roundedRect: rect, xRadius: 9, yRadius: 9).fill()
        centre(launcherText(day[0], 10, .semibold, LauncherInk.onAccent), rect, 13)
        centre(launcherText(day[1], 19, .semibold, LauncherInk.onAccent), rect, 30)
    }

    private func drawRing(_ share: Double, _ rect: NSRect) {
        for (part, color) in [(1.0, LauncherInk.quiet), (share, NSColor.systemGreen)] where part > 0 {
            let arc = NSBezierPath()
            arc.appendArc(withCenter: NSPoint(x: rect.midX, y: rect.midY), radius: 14, startAngle: -90, endAngle: -90 + 360 * min(part, 0.9999), clockwise: false)
            (arc.lineWidth, arc.lineCapStyle) = (5, .round)
            color.setStroke()
            arc.stroke()
        }
    }

    /// Nil colour: the symbol's own colours, for the sky.
    private func drawSymbol(_ name: String, _ size: Double, _ color: NSColor?, _ rect: NSRect) {
        let image = color.map { launcherSymbol(name, size: size, weight: .medium, color: $0) } ?? launcherSkySymbol(name, size: size)
        guard let image else { return }
        image.draw(in: NSRect(x: rect.midX - image.size.width / 2, y: rect.midY - image.size.height / 2, width: image.size.width, height: image.size.height),
                   from: .zero, operation: .sourceOver, fraction: 1, respectFlipped: true, hints: nil)
    }

    // MARK: VoiceOver

    override func accessibilityRole() -> NSAccessibility.Role? { .list }
    override func accessibilityLabel() -> String? { "Widgets" }
    override func isAccessibilityElement() -> Bool { true }
    override func accessibilityChildren() -> [Any]? {
        if let message {
            let element = LauncherElement()
            element.setAccessibilityParent(self)
            element.setAccessibilityFrameInParentSpace(bounds)
            element.setAccessibilityRole(.staticText)
            element.setAccessibilityLabel("\(message.0). \(message.1)")
            return [element]
        }
        return zip(cards, places).enumerated().map { index, pair in
            let element = LauncherElement()
            element.setAccessibilityParent(self)
            element.setAccessibilityFrameInParentSpace(pair.1)
            element.setAccessibilityRole(.button)
            element.setAccessibilityLabel(spoken(pair.0))
            element.setAccessibilitySelected(index == selection)
            element.press = { [weak self] in self?.onPress?(index) }
            return element
        }
    }

    func spoken(_ card: LauncherCard) -> String {
        let names = ["CPU", "Memory", "Disk"]
        let readings = card.faces.enumerated().compactMap { index, face in face.text.isEmpty ? nil : "\(face.battery != nil ? "Battery" : names.indices.contains(index) ? names[index] : "") \(face.text)" }
        let degrees = card.celsius.map(launcherDegrees) ?? ""
        return ([card.name, degrees, card.title, card.note] + readings + [picking ? "" : card.action, picking ? (shown.contains(card.id) ? "showing" : "not showing") : ""]).filter { !$0.isEmpty }.joined(separator: ", ")
    }
}

/// In the unit this Mac uses, without the letter.
func launcherDegrees(_ celsius: Double) -> String {
    let unit = UnitTemperature(forLocale: .current)
    let value = Measurement(value: celsius, unit: UnitTemperature.celsius).converted(to: unit == .fahrenheit ? .fahrenheit : .celsius).value
    return "\(Int(value.rounded()))°"
}

/// "4 PM" or "16:00", by this Mac's clock setting and the city's own time.
func launcherHour(_ at: Double, zone: String) -> String {
    let format = DateFormatter()
    format.setLocalizedDateFormatFromTemplate("j")
    format.timeZone = TimeZone(identifier: zone) ?? .current
    let text = format.string(from: Date(timeIntervalSince1970: at))
    return text.allSatisfy(\.isNumber) ? "\(text):00" : text
}

private func launcherSkySymbol(_ name: String, size: Double) -> NSImage? {
    let blue = NSColor(srgbRed: 0.35, green: 0.66, blue: 1, alpha: 1), cloud = LauncherInk.cloud, sun = NSColor.systemOrange
    let colors: [NSColor] = name.contains("sun.max") ? [sun] : name.contains("moon.stars") ? [LauncherInk.accent] : name.contains("cloud.sun") ? [cloud, sun]
        : name.contains("cloud.moon") ? [cloud, LauncherInk.accent] : name.contains("bolt") ? [cloud, sun] : name == "cloud.fill" ? [cloud] : [cloud, blue]
    return NSImage(systemSymbolName: name, accessibilityDescription: nil)?
        .withSymbolConfiguration(NSImage.SymbolConfiguration(pointSize: size, weight: .medium).applying(.init(paletteColors: colors)))
}

/// Looks a typed city up with macOS. Answers on the main thread: its name, place and time zone as JSON, or what to say.
func launcherFindCity(_ typed: String, _ done: @escaping (Result<Data, LauncherCityError>) -> Void) {
    let geocoder = CLGeocoder()
    geocoder.geocodeAddressString(typed) { places, error in
        _ = geocoder
        guard let place = places?.first(where: { $0.location != nil && $0.timeZone != nil }), let spot = place.location, let zone = place.timeZone,
              let name = place.locality ?? place.name else {
            let offline = (error as? CLError)?.code == .network
            DispatchQueue.main.async { done(.failure(offline ? .offline : .unknown)) }
            return
        }
        let area = place.isoCountryCode == "US" ? place.administrativeArea : nil
        let city: [String: Any] = ["name": String([name, area].compactMap { $0 }.joined(separator: ", ").prefix(60)), "latitude": spot.coordinate.latitude, "longitude": spot.coordinate.longitude, "zone": zone.identifier]
        let data = (try? JSONSerialization.data(withJSONObject: city)) ?? Data()
        DispatchQueue.main.async { done(.success(data)) }
    }
}
enum LauncherCityError: Error { case offline, unknown }

/// 0 not running, 1 may be asked what it plays, 2 macOS would ask first, 3 refused. Never brings up the question.
@_cdecl("officekit_player_state")
public func officekitPlayerState(_ index: Int32) -> Int32 {
    let bundles = ["com.apple.Music", "com.spotify.client"]
    guard bundles.indices.contains(Int(index)), !NSRunningApplication.runningApplications(withBundleIdentifier: bundles[Int(index)]).isEmpty else { return 0 }
    let target = NSAppleEventDescriptor(bundleIdentifier: bundles[Int(index)])
    guard let address = target.aeDesc else { return 0 }
    switch Int(AEDeterminePermissionToAutomateTarget(address, typeWildCard, typeWildCard, false)) {
    case Int(noErr): return 1
    case Int(errAEEventWouldRequireUserConsent): return 2
    case Int(errAEEventNotPermitted): return 3
    default: return 0
    }
}

/// One widget's card, as soon as it was read.
@_cdecl("officekit_launcher_widget")
public func officekitLauncherWidget(_ bytes: UnsafePointer<UInt8>?, _ length: UInt64) {
    guard let bytes, length > 0, length <= 64 * 1024,
          let card = launcherCard(from: try? JSONSerialization.jsonObject(with: Data(bytes: bytes, count: Int(length)))) else { return }
    DispatchQueue.main.async { GlobalPickerController.shared.receiveWidget(card) }
}
