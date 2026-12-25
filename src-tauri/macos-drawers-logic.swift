import Foundation

// Pure rules for the compact menu-bar drawers (UI item 10, approved 2026-12-04), so the Swift test runner can
// check them without AppKit. Every drawer is 300 pt wide and at most about 540 pt tall (prototype); the header carries the
// headline number; one row of up to three small labelled meters replaces the rings; lists are 26 pt rows with
// Quit only on the hovered or focused row; actions are footer links; rows that only say "Unavailable" are hidden.

let menuDrawerWidth = 300.0
let menuDrawerInset = 12.0
let menuDrawerContentWidthValue = menuDrawerWidth - 2 * menuDrawerInset
/// Taller content scrolls inside the drawer instead of growing past this.
let menuDrawerMaxHeight = 540.0 // prototype .drawer max-height (Phase I; was 420)
let menuDrawerRowHeight = 26.0
let menuDrawerStripHeight = 34.0
let menuDrawerMaxMeters = 3
let menuDrawerMaxFacts = 6

/// The header of a compact drawer: the headline value, an optional small unit after it ("of 32 GB"), an optional
/// second value drawn like the first in orange (Network's upload speed), and a right-aligned aside (time, model).
struct MenuDrawerHead: Equatable {
    let value: String
    var unit: String? = nil
    var second: String? = nil
    var aside: String? = nil
}

/// One small labelled meter: a caption, its value with units, and a 0 to 100 fill.
struct MenuDrawerMeter: Equatable {
    let label: String
    let value: String
    let percent: Double
    let tone: String?
    /// True when the value itself is drawn in the meter's colour (the pressure word).
    var tintsValue = false
}

private let gibibyte = 1024.0 * 1024.0 * 1024.0

private func shortNumber(_ amount: Double) -> String {
    amount >= 10 || amount == amount.rounded() && amount >= 1 ? String(format: "%.0f", amount) : String(format: "%.1f", amount)
}

private func scaled(_ value: Double, units: [String]) -> (Double, String) {
    var amount = max(0, value)
    var index = 0
    while amount >= 999.5, index < units.count - 1 {
        amount /= 1024
        index += 1
    }
    return (amount, units[index])
}

/// A byte count in the unit that keeps it short: "512 B", "9.8 KB", "590 MB", "2.1 GB". Ten and above drop the decimal. Never four digits: 1017 B is "1.0 KB".
func menuDrawerFormatBytes(_ bytes: Double) -> String {
    guard bytes.isFinite else { return "—" }
    let (amount, unit) = scaled(bytes, units: ["B", "KB", "MB", "GB", "TB"])
    return "\(unit == "B" ? String(format: "%.0f", amount) : shortNumber(amount)) \(unit)"
}

/// A transfer rate with its unit: "512 B/s", "15 KB/s", "1.2 MB/s".
func menuDrawerFormatRate(_ bytesPerSecond: Double) -> String {
    guard bytesPerSecond.isFinite else { return "—" }
    return "\(menuDrawerFormatBytes(bytesPerSecond))/s"
}

/// Memory in use as the header reads it: "27.3" with "of 32 GB" beside it. A whole total drops its decimal.
func menuDrawerOfTotal(usedBytes: Double, totalBytes: Double) -> (value: String, unit: String)? {
    guard usedBytes.isFinite, totalBytes.isFinite, usedBytes >= 0, totalBytes > 0 else { return nil }
    let used = min(usedBytes, totalBytes) / gibibyte
    let total = totalBytes / gibibyte
    let totalText = abs(total - total.rounded()) < 0.05 ? String(format: "%.0f", total.rounded()) : String(format: "%.1f", total)
    return (String(format: "%.1f", used), "of \(totalText) GB")
}

/// Memory pressure as a coloured word on a small meter: green Normal, yellow Warning, red Critical.
func menuDrawerPressureMeter(_ level: String) -> MenuDrawerMeter? {
    switch level {
    case "normal": return MenuDrawerMeter(label: "Pressure", value: "Normal", percent: 35, tone: "green", tintsValue: true)
    case "warning": return MenuDrawerMeter(label: "Pressure", value: "Warning", percent: 66, tone: "yellow", tintsValue: true)
    case "critical": return MenuDrawerMeter(label: "Pressure", value: "Critical", percent: 100, tone: "red", tintsValue: true)
    default: return nil
    }
}

private func boundedText(_ value: Any?) -> String? {
    guard let text = value as? String, !text.isEmpty, text.count <= menuDrawerMaxText,
          !text.unicodeScalars.contains(where: { CharacterSet.controlCharacters.contains($0) }) else { return nil }
    return text
}

private func finiteNumber(_ value: Any?) -> Double? {
    guard let number = value as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID() else { return nil }
    let double = number.doubleValue
    return double.isFinite ? double : nil
}

/// The header from the drawer's `head` object. It is formatted here from raw numbers where units matter:
/// `usedBytes` + `totalBytes` (Memory), `downBytes` + `upBytes` (Network); otherwise `text` is shown as sent.
func menuDrawerHead(from value: Any?) -> MenuDrawerHead? {
    guard let item = value as? [String: Any] else { return nil }
    let aside = boundedText(item["aside"])
    if let used = finiteNumber(item["usedBytes"]), let total = finiteNumber(item["totalBytes"]),
       let memory = menuDrawerOfTotal(usedBytes: used, totalBytes: total) {
        return MenuDrawerHead(value: memory.value, unit: memory.unit, aside: aside)
    }
    if let down = finiteNumber(item["downBytes"]), let up = finiteNumber(item["upBytes"]), down >= 0, up >= 0 {
        return MenuDrawerHead(value: "↓ \(menuDrawerFormatRate(down))", second: "↑ \(menuDrawerFormatRate(up))", aside: aside)
    }
    if let text = boundedText(item["text"]) {
        return MenuDrawerHead(value: text, unit: boundedText(item["unit"]), aside: aside)
    }
    return aside.map { MenuDrawerHead(value: "", aside: $0) }
}

/// Up to three meters from the drawer's `meters` list. `{"label":"Pressure","pressure":"warning"}` becomes the
/// coloured word; any other meter needs a label, a value and a percentage.
func menuDrawerMeters(from value: Any?) -> [MenuDrawerMeter] {
    var meters: [MenuDrawerMeter] = []
    for item in (value as? [[String: Any]] ?? []) where meters.count < menuDrawerMaxMeters {
        if let level = item["pressure"] as? String {
            if let pressure = menuDrawerPressureMeter(level) { meters.append(pressure) }
            continue
        }
        guard let label = boundedText(item["label"]), let text = boundedText(item["value"]),
              let percent = finiteNumber(item["percent"]) else { continue }
        let tone = (item["tone"] as? String).flatMap { menuDrawerTones.contains($0) ? $0 : nil }
        meters.append(MenuDrawerMeter(label: label, value: text, percent: menuDrawerClampPercent(percent), tone: tone))
    }
    return meters
}

/// A drawer that sends no meters still shows its rings, drawn as meters (Disk, Battery).
func menuDrawerMeters(fromRings rings: [MenuDrawerRing]) -> [MenuDrawerMeter] {
    rings.prefix(menuDrawerMaxMeters).map {
        MenuDrawerMeter(label: $0.title ?? "Used", value: $0.label, percent: $0.percent, tone: $0.tone)
    }
}

/// True for a value that only says something is not available; such rows are hidden.
func menuDrawerIsUnavailable(_ value: String) -> Bool {
    let text = value.trimmingCharacters(in: .whitespaces).lowercased()
    return text == "unavailable" || text == "not available"
}

func menuDrawerVisibleLines(_ lines: [MenuDrawerLine]) -> [MenuDrawerLine] {
    lines.filter { !menuDrawerIsUnavailable($0.value) }
}

/// Details without "Unavailable" lines, and without a sub-heading left with nothing under it.
func menuDrawerVisibleDetails(_ details: [MenuDrawerDetail]) -> [MenuDrawerDetail] {
    let kept = details.filter { detail in
        if case .line(let line) = detail { return !menuDrawerIsUnavailable(line.value) }
        return true
    }
    return kept.enumerated().filter { index, detail in
        guard case .heading = detail else { return true }
        let next = kept.indices.contains(index + 1) ? kept[index + 1] : nil
        if case .heading = next { return false }
        return next != nil
    }.map(\.element)
}

/// The second tab of the drawers that have a list: CPU shows per-core bars, Memory its breakdown.
func menuDrawerSecondTab(_ id: String) -> String? {
    switch id {
    case "cpu": return "Cores"
    case "ram": return "Breakdown"
    default: return nil
    }
}

/// The 34 pt history strip appears where history matters; Memory leaves it out.
func menuDrawerShowsStrip(id: String, historyCount: Int) -> Bool {
    historyCount > 0 && id != "ram"
}

/// The drawer's height: its content, up to the maximum, past which the content scrolls inside.
func menuDrawerFittedHeight(_ contentHeight: Double) -> Double {
    min(max(0, contentHeight), menuDrawerMaxHeight)
}

func menuDrawerScrolls(_ contentHeight: Double) -> Bool {
    contentHeight > menuDrawerMaxHeight + 0.5
}

/// A row shows Quit, in place of its usage bar, only while it is under the pointer or selected from the keyboard.
func menuDrawerQuitShown(killable: Bool, hovered: Bool, selected: Bool) -> Bool {
    killable && (hovered || selected)
}

/// The bar beside a row's value, as a 0 to 1 fraction.
func menuDrawerRowFraction(_ percent: Double?) -> Double {
    guard let percent, percent.isFinite else { return 0 }
    return menuDrawerClampPercent(percent) / 100
}

/// The grey process count after an application's name; one process shows none.
func menuDrawerProcessCount(_ count: Int?) -> String? {
    guard let count, count > 1 else { return nil }
    return count > 999 ? "999+" : String(count)
}

enum MenuDrawerKey: Equatable {
    case up, down, quit, close, none
}

/// Keyboard in a drawer: the arrows move through the list, Return or ⌘Q asks to quit the selected app, Esc closes.
func menuDrawerKey(keyCode: UInt16, command: Bool) -> MenuDrawerKey {
    switch keyCode {
    case 126: return .up
    case 125: return .down
    case 36, 76: return .quit
    case 12: return command ? .quit : .none
    case 53: return .close
    default: return .none
    }
}

/// The selected row after an arrow press: the first or last row from no selection, then one step, stopping at the ends.
func menuDrawerMoveSelection(_ current: Int?, count: Int, down: Bool) -> Int? {
    guard count > 0 else { return nil }
    guard let current, current >= 0, current < count else { return down ? 0 : count - 1 }
    return down ? min(count - 1, current + 1) : max(0, current - 1)
}

/// What VoiceOver reads first: the drawer and its headline value, e.g. "Memory, 27.3 of 32 GB".
func menuDrawerHeaderAnnouncement(heading: String, head: MenuDrawerHead?) -> String {
    guard let head, !head.value.isEmpty else { return heading }
    let value = [head.value, head.unit].compactMap { $0 }.joined(separator: " ")
    return [heading, value, head.second].compactMap { $0 }.joined(separator: ", ")
}

enum MenuDrawerLink: Equatable {
    case checkNetwork(String)
    case settings(String)
    case storage
    case activityMonitor
}

/// The footer links, left to right. Network: Check again, Settings ↗, then Activity Monitor ↗ on the right.
/// Nothing in a drawer is a counted button; while a quit is being confirmed the footer is hidden.
func menuDrawerFooterLinks(networkCheck: Bool, networkBusy: Bool, hasHealth: Bool, settingsPane: String?, storage: Bool) -> [MenuDrawerLink] {
    var links: [MenuDrawerLink] = []
    if networkCheck { links.append(.checkNetwork(networkBusy ? "Checking…" : hasHealth ? "Check again" : "Check now")) }
    if let settingsPane { links.append(.settings(settingsPane)) }
    if storage { links.append(.storage) }
    links.append(.activityMonitor)
    return links
}

func menuDrawerLinkTitle(_ link: MenuDrawerLink) -> String {
    switch link {
    case .checkNetwork(let title): return title
    case .settings: return "Settings ↗"
    case .storage: return "Storage analyser ↗"
    case .activityMonitor: return "Activity Monitor ↗"
    }
}

// MARK: How an item looks in the menu bar (Settings › Menu bar)

let menuBarStyles: Set<String> = ["pal", "text", "mini", "graph", "bars", "ring", "batt"]
let menuBarMaxText = 24

/// One item's look. `tone` is nil for Monochrome, which follows the menu bar's own ink.
struct MenuBarLook: Equatable {
    let style: String
    var label: String? = nil
    var icon = false
    var tone: String? = nil
    var value = 0.0
    var text = ""
    /// Two short lines for Network's compact style.
    var lines: [String] = []
    /// How the charge is going: a key of `menuBarMoods`, for the battery's face.
    var mood: String? = nil
    /// The item's face for the "pal" style (`menuBarFace`).
    var face: String? = nil

    /// Text without an icon stays a normal menu-bar title.
    var isPlainText: Bool { style == "text" && !icon }
}

/// An item's face, drawn once by the window (`face` in ui/data/menubar.js) as a small SVG picture. Only a short,
/// self-contained picture is taken: nothing that could point to another file or address.
func menuBarFace(_ value: Any?) -> String? {
    guard let face = value as? String, face.count <= 4000, face.hasPrefix("<svg "), face.hasSuffix("</svg>") else { return nil }
    let lower = face.lowercased()
    return ["href", "<image", "<!", "<style", "<script", "<use", "&"].contains(where: lower.contains) ? nil : face
}

/// The picture's `currentColor` is the text's color where it is drawn.
func menuBarFace(_ face: String, ink: (red: Double, green: Double, blue: Double)) -> Data {
    func byte(_ part: Double) -> Int { Int((min(1, max(0, part)) * 255).rounded()) }
    let color = String(format: "#%02x%02x%02x", byte(ink.red), byte(ink.green), byte(ink.blue))
    return Data(face.replacingOccurrences(of: "currentColor", with: color).utf8)
}

/// The battery's moods (`battery_mood` in system_stats.rs) and their colours. On battery it keeps the chosen colour.
let menuBarMoods: [String: String?] = ["battery": nil, "charging": "green", "fast": "sky", "slow": "orange", "holding": "purple",
                                       "full": "green", "low": "orange", "empty": "red"]

/// Green, then yellow from 60, red from 85. Battery and Bluetooth count what is missing; a temperature counts from 40°.
func menuBarLoadTone(_ id: String, _ value: Double) -> String {
    let load: Double
    switch id {
    case "battery", "bluetooth": load = 100 - value
    case "sensors": load = (value - 40) * 1.6
    default: load = value
    }
    return load >= 85 ? "red" : load >= 60 ? "yellow" : "green"
}

/// Nil when the style is unknown, so the item falls back to its plain text.
func menuBarLook(id: String, from value: Any?) -> MenuBarLook? {
    guard let look = value as? [String: Any], let style = look["style"] as? String, menuBarStyles.contains(style) else { return nil }
    func text(_ value: Any?) -> String? {
        guard let value = value as? String, !value.isEmpty, value.count <= menuBarMaxText,
              !value.unicodeScalars.contains(where: { CharacterSet.controlCharacters.contains($0) }) else { return nil }
        return value
    }
    let number = (look["value"] as? NSNumber)?.doubleValue ?? 0
    let amount = number.isFinite ? menuDrawerClampPercent(number) : 0
    var tone: String?
    switch look["color"] as? String {
    case "accent": tone = "accent"
    case "load": tone = menuBarLoadTone(id, amount)
    default: tone = nil
    }
    let mood = id == "battery" ? (look["mood"] as? String).flatMap { menuBarMoods[$0] == nil ? nil : $0 } : nil
    // The battery drawing always shows its mood's colour, or a charging one would look like any other.
    if style == "batt", let mood, let own = menuBarMoods[mood] ?? nil { tone = own }
    return MenuBarLook(style: style, label: text(look["label"]), icon: look["icon"] as? Bool ?? false, tone: tone, value: amount,
                       text: text(look["text"]) ?? "", lines: Array((look["lines"] as? [Any] ?? []).compactMap(text).prefix(2)), mood: mood,
                       face: style == "pal" ? menuBarFace(look["face"]) : nil)
}

/// macOS adds a new item at the left of ours. True when the wanted order cannot be reached that way.
func menuBarNeedsRebuild(shown: [String], wanted: [String]) -> Bool {
    Array(wanted.suffix(shown.count)) != shown
}

/// Where Quick controls goes: hanging from its menu bar icon (`icon`, or the pointer when the icon's place is unknown)
/// or in the middle of the screen when it was not opened from the icon. Either way inside `visible`, the part of that
/// screen without the menu bar and the Dock. Bottom-up points.
func quickControlsFrame(size: CGSize, screen: CGRect, visible: CGRect, pointer: CGPoint, icon: CGRect?, menuBar: CGFloat, underIcon: Bool) -> CGRect {
    let width = min(size.width, visible.width)
    guard underIcon else {
        let height = min(size.height, visible.height)
        return CGRect(x: (visible.midX - width / 2).rounded(), y: (visible.midY - height / 2).rounded(), width: width, height: height)
    }
    let x = min(max((icon?.midX ?? pointer.x) - width / 2, visible.minX), visible.maxX - width)
    // It ends above the Dock: on a short screen the panel is made shorter and its page scrolls.
    let top = min(icon?.minY ?? screen.maxY - menuBar, visible.maxY)
    let height = min(size.height, top - visible.minY)
    return CGRect(x: x.rounded(), y: top - height, width: width, height: height)
}

/// Only one panel hangs from the menu bar at a time (a stats drawer, Desktops, Quick controls). Each says when it
/// opens, with how to close it, and when it has closed.
final class MenuBarPanels {
    static let shared = MenuBarPanels()
    private var open: [(name: String, close: () -> Void)] = []

    /// The panels that are open, by name.
    var names: [String] { open.map(\.name) }

    /// `name` is about to open: every other open panel is closed first. The list is set before they are told, so a
    /// panel that reports its close from inside `close` finds itself already gone.
    func opening(_ name: String, close: @escaping () -> Void) {
        let others = open.filter { $0.name != name }
        open = [(name, close)]
        others.forEach { $0.close() }
    }

    /// `name` has closed, by whatever means.
    func closed(_ name: String) { open.removeAll { $0.name == name } }
}
