import CoreGraphics
import Foundation

// The launcher's content and places (approved mock 2026-12-22): which rows and tiles are listed for a query, where each
// one sits, what the arrow keys do and what is written on a row. No drawing here; macos-launcher.swift draws it.

let launcherSearchHeight = 64.0
let launcherFooterHeight = 42.0
/// Two rows of tiles fit without scrolling; a longer list shows half of its ninth row, so it reads as going on.
let launcherBodyMaxHeight = 434.0
let launcherBodyPadding = 10.0
private let emptyHeight = 170.0
private let headingHeight = 32.0
private let sectionGap = 8.0
private let answerGap = 6.0
private let tileHeight = 166.0
private let tileGap = 4.0
private let tileColumns = 4
private let answerHeight = 92.0

/// One group of rows or tiles. `total` counts the matches left out of `items` too; `chip` is the tab that lists them all.
struct LauncherSection: Equatable {
    let title: String
    let items: [GlobalPickerItem]
    var total = 0
    var chip = ""
    var tiles = false
}

private func launcherWords(_ query: String) -> [String] {
    query.lowercased().split(whereSeparator: \.isWhitespace).map(String.init)
}

/// Every typed word is in the name, or starts a word of the group or search words: "cal" is not looking for "local". An
/// app's folder is not something people look for, and a name that opens part of another tool's page is listed only for
/// its own name.
func launcherMatches(_ item: GlobalPickerItem, words: [String]) -> Bool {
    let title = item.title.lowercased()
    let more = item.part ? "" : (item.kind == "app" ? item.badge : "\(item.subtitle) \(item.badge)").lowercased()
    let starts = more.split { !$0.isLetter && !$0.isNumber }
    return words.allSatisfy { word in title.contains(word) || starts.contains { $0.hasPrefix(word) } || (word.contains { !$0.isLetter && !$0.isNumber } && more.contains(word)) }
}

/// Lower is better, and a name that opens part of a page never beats a whole tool with the words in its name.
private func launcherOrder(_ item: GlobalPickerItem, words: [String]) -> Int {
    let rank = launcherRank(item, words: words)
    return item.part ? max(3, rank) : rank
}

/// 0 the name starts with it, 1 a word in the name does, 2 it is in the name, 3 the words are, 4 only its group or search words.
private func launcherRank(_ item: GlobalPickerItem, words: [String]) -> Int {
    let title = item.title.lowercased(), typed = words.joined(separator: " ")
    if item.id.hasPrefix("desktop-"), typed.contains("desk") || typed.contains("go to") { return -1 }
    if title.hasPrefix(typed) { return 0 }
    if title.contains(" " + typed) { return 1 }
    if title.contains(typed) { return 2 }
    return words.allSatisfy { title.contains($0) } ? 3 : 4
}

func launcherSections(items: [GlobalPickerItem], query: String, chip: String, start: [String], quick: [GlobalPickerItem], drop: Bool) -> [LauncherSection] {
    let words = launcherWords(query)
    if drop {
        let rows = globalPickerDropOrder(items.filter { launcherMatches($0, words: words) })
        return rows.isEmpty ? [] : [LauncherSection(title: "", items: rows)]
    }
    let listed = globalPickerFilter(items, query: "", chip: chip).filter { words.isEmpty ? !$0.part : launcherMatches($0, words: words) }
    var sections: [LauncherSection] = []
    if !quick.isEmpty { sections.append(LauncherSection(title: "", items: quick)) }
    let finder = listed.filter { $0.kind == globalPickerFinderKind }
    if !finder.isEmpty { sections.append(LauncherSection(title: "", items: finder)) }

    if words.isEmpty && chip == "all" {
        let recent = Array(items.filter(\.recent).prefix(tileColumns * 2))
        if !recent.isEmpty { sections.append(LauncherSection(title: "Recent", items: recent, tiles: true)) }
        guard recent.count < tileColumns else { return sections }
        let common = start.filter { id in !recent.contains { $0.id == id } }.compactMap { id in items.first { $0.id == id } }
        let shown = Array(common.prefix(recent.isEmpty ? tileColumns * 2 : tileColumns))
        if !shown.isEmpty { sections.append(LauncherSection(title: "Start here", items: shown, tiles: true)) }
        return sections
    }

    var tools: [GlobalPickerItem] = [], apps: [GlobalPickerItem] = [], mac: [GlobalPickerItem] = []
    var settings: [GlobalPickerItem] = [], snippets: [GlobalPickerItem] = []
    for item in listed where item.kind != globalPickerFinderKind {
        switch item.kind {
        case "app": apps.append(item)
        case "snippet": snippets.append(item)
        case "tool" where item.id.hasPrefix("setting-"): settings.append(item)
        case "tool" where !item.id.hasPrefix("native-"): tools.append(item)
        default: mac.append(item)
        }
    }
    if words.isEmpty && chip == "tool" {
        // The whole list, by group, in the catalogue's order.
        var groups: [String] = []
        for tool in tools.filter({ !$0.recent }) + tools where !groups.contains(tool.subtitle) { groups.append(tool.subtitle) }
        sections += groups.map { group in LauncherSection(title: group, items: tools.filter { $0.subtitle == group }) }
        tools = []
    }
    func section(_ title: String, _ rows: [GlobalPickerItem], _ chipID: String, _ most: Int) -> (rank: Int, section: LauncherSection)? {
        guard !rows.isEmpty else { return nil }
        var ranked = rows.map { (rank: words.isEmpty ? 0 : launcherOrder($0, words: words), item: $0) }
        ranked = ranked.enumerated().sorted { a, b in
            a.element.rank != b.element.rank ? a.element.rank < b.element.rank : a.offset < b.offset
        }.map { $0.element }
        let shown: [GlobalPickerItem] = ranked.prefix(chip == "all" ? most : ranked.count).map { $0.item }
        return (min(ranked[0].rank, 1), LauncherSection(title: title, items: shown, total: rows.count, chip: chipID))
    }
    let found: [(rank: Int, section: LauncherSection)] = [
        section("Tools", tools, "tool", 5), section("Apps", apps, "app", 4), section("On this Mac", mac, "tool", 4),
        section("Settings", settings, "tool", 3), section("Snippets", snippets, "snippet", 4),
    ].compactMap { $0 }
    // The section with the name being typed comes first.
    let ordered = found.enumerated().sorted { a, b in
        a.element.rank != b.element.rank ? a.element.rank < b.element.rank : a.offset < b.offset
    }
    return sections + ordered.map { $0.element.section }
}

// MARK: - Clipboard and Snippets

/// The rows of the Clipboard and Snippets panels. Pinned clips keep their place on top, under their own heading;
/// snippets are listed under their folders until something is typed.
func pickerSections(items: [GlobalPickerItem], query: String, chip: String, snippets: Bool) -> [LauncherSection] {
    let rows = globalPickerFilter(items, query: query, chip: chip)
    guard !rows.isEmpty else { return [] }
    guard chip == "all", launcherWords(query).isEmpty else { return [LauncherSection(title: "", items: rows)] }
    if snippets {
        var folders: [String] = []
        for row in rows where !folders.contains(row.badge) { folders.append(row.badge) }
        guard folders.count > 1 else { return [LauncherSection(title: "", items: rows)] }
        return folders.map { folder in LauncherSection(title: folder.isEmpty ? "No folder" : folder, items: rows.filter { $0.badge == folder }) }
    }
    let pinned = rows.filter(\.pinned), rest = rows.filter { !$0.pinned }
    guard !pinned.isEmpty, !rest.isEmpty else { return [LauncherSection(title: "", items: rows)] }
    return [LauncherSection(title: "Pinned", items: pinned), LauncherSection(title: "Recent", items: rest)]
}

/// Return right after opening pastes what was copied last, so the choice starts below the pinned clips.
func pickerFirst(_ sections: [LauncherSection]) -> Int {
    sections.count == 2 && sections[0].title == "Pinned" ? sections[0].items.count : 0
}

/// The line under the preview of a text: where it came from, when, and how long it is.
func pickerCaption(_ item: GlobalPickerItem, snippets: Bool) -> String {
    let length = item.count == 1 ? "1 character" : "\(item.count.formatted(.number.locale(Locale(identifier: "en_US")))) characters"
    if snippets { return [item.subtitle.isEmpty ? "" : "Keyword \(item.subtitle)", item.badge, length].filter { !$0.isEmpty }.joined(separator: " · ") }
    let source = globalPickerSource(app: item.kind == "dictation" ? "" : item.subtitle, age: item.badge)
    return "\(item.kind == "dictation" ? source.replacingOccurrences(of: "Copied", with: "Dictated") : source) · \(length)"
}

func pickerEmptyMessage(query: String, chip: String, snippets: Bool) -> (String, String) {
    let typed = query.trimmingCharacters(in: .whitespacesAndNewlines)
    if !typed.isEmpty { return ("Nothing with “\(typed)”", chip == "all" ? "Try another word from the text." : "Press ⇥ to look in the other tabs.") }
    if snippets { return chip == "all" ? ("No snippets yet", "Save text you reuse in Clipboard and snippets.") : ("This folder is empty", "Add a snippet to it in Clipboard and snippets.") }
    switch chip {
    case "image": return ("No images yet", "Copy a picture or a screenshot and it shows here.")
    case "link": return ("No links yet", "Copy a web address and it shows here.")
    case "pinned": return ("Nothing pinned", "Press ⌘P on a clip to keep it here.")
    case "dictation": return ("No dictation yet", "What you dictate shows here.")
    default: return ("Nothing copied yet", "Copy something in any app and it shows here.")
    }
}

// MARK: - Places

struct LauncherCell: Equatable {
    enum Kind { case heading, tile, row, answer }
    let kind: Kind
    /// From the top left of the list.
    let frame: CGRect
    /// Place in `LauncherLayout.items`; nil for a heading.
    var item: Int? = nil
    /// The heading, or the heading a row is under.
    var title = ""
    var link = ""
    var chip = ""
}

struct LauncherLayout: Equatable {
    var cells: [LauncherCell] = []
    /// Everything that can be selected, in reading order: ⌘1 is the first.
    var items: [GlobalPickerItem] = []
    var height = 0.0

    func cell(forItem index: Int) -> LauncherCell? { cells.first { $0.item == index } }
}

func launcherLayout(_ sections: [LauncherSection], width: Double) -> LauncherLayout {
    var layout = LauncherLayout()
    var y = 0.0
    for section in sections {
        if !section.title.isEmpty {
            if y > 0 { y += sectionGap }
            let more = section.total > section.items.count ? "Show all \(section.total)" : ""
            layout.cells.append(LauncherCell(kind: .heading, frame: CGRect(x: 0, y: y, width: width, height: headingHeight), title: section.title, link: more, chip: section.chip))
            y += headingHeight
        }
        let tileWidth = (width - tileGap * Double(tileColumns - 1)) / Double(tileColumns)
        for (index, item) in section.items.enumerated() {
            let place = layout.items.count
            layout.items.append(item)
            if section.tiles {
                let column = index % tileColumns
                if index > 0 && column == 0 { y += tileHeight + tileGap }
                layout.cells.append(LauncherCell(kind: .tile, frame: CGRect(x: Double(column) * (tileWidth + tileGap), y: y, width: tileWidth, height: tileHeight), item: place))
            } else {
                let answer = item.kind == "quick" && index == 0
                let height = answer ? answerHeight : Double(globalLauncherRowHeight)
                layout.cells.append(LauncherCell(kind: answer ? .answer : .row, frame: CGRect(x: 0, y: y, width: width, height: height), item: place, title: section.title))
                y += height + (answer && section.items.count > 1 ? answerGap : 0)
            }
        }
        if section.tiles && !section.items.isEmpty { y += tileHeight }
    }
    layout.height = y
    return layout
}

/// The panel grows with its list up to a point, then the list scrolls. `extra` is the line for files or a message.
func launcherPanelHeight(bodyHeight: Double, extra: Double) -> Double {
    let body = bodyHeight > 0 ? min(launcherBodyMaxHeight, bodyHeight + launcherBodyPadding * 2) : emptyHeight
    return launcherSearchHeight + body + launcherFooterHeight + extra
}

/// The item an arrow key goes to; nil when the key belongs to the text field (left and right in a list).
func launcherMove(_ layout: LauncherLayout, from current: Int, dx: Int, dy: Int) -> Int? {
    guard let now = layout.cell(forItem: current) else { return dx == 0 ? 0 : nil }
    if dx != 0 {
        return now.kind == .tile ? min(layout.items.count - 1, max(0, current + dx)) : nil
    }
    let others = layout.cells.filter { $0.item != nil && (dy > 0 ? $0.frame.minY > now.frame.minY : $0.frame.minY < now.frame.minY) }
    guard let line = dy > 0 ? others.map(\.frame.minY).min() : others.map(\.frame.minY).max() else { return current }
    return others.filter { $0.frame.minY == line }.min { abs($0.frame.midX - now.frame.midX) < abs($1.frame.midX - now.frame.midX) }?.item
}

// MARK: - Words

/// The typed letters inside a name.
func launcherHighlights(_ title: String, query: String) -> [Range<String.Index>] {
    let words = launcherWords(query)
    guard !words.isEmpty else { return [] }
    if let whole = title.range(of: words.joined(separator: " "), options: .caseInsensitive) { return [whole] }
    return words.compactMap { title.range(of: $0, options: .caseInsensitive) }.sorted { $0.lowerBound < $1.lowerBound }
}

/// What Return does, for the footer.
func launcherVerb(_ item: GlobalPickerItem) -> String {
    switch item.kind {
    case globalPickerUnavailableKind: return ""
    case "quick": return item.icon == "quick-uuid" ? "Paste the UUID" : item.icon == "quick-password" ? "Paste the password" : "Paste the answer"
    case "snippet": return "Paste \(item.title)"
    case globalPickerFinderKind: return item.title
    case "app", "tool": return "Open \(item.title)"
    default: return item.title
    }
}

/// The faint words of a row: beside the name, and at the right edge.
func launcherRowText(_ item: GlobalPickerItem, drop: Bool) -> (detail: String, note: String) {
    if drop { return (item.subtitle, item.badge) }
    switch item.kind {
    case "app": return ("", "")
    case "tool" where !item.id.hasPrefix("native-"), "snippet": return (item.detail, item.subtitle)
    default: return (item.subtitle, "")
    }
}

func launcherEmptyMessage(query: String, chip: String) -> (String, String) {
    let typed = query.trimmingCharacters(in: .whitespacesAndNewlines)
    if typed.isEmpty {
        return chip == "snippet" ? ("No snippets yet", "Save text you reuse in Clipboard and snippets.") : ("Nothing here yet", "Type what you want to do.")
    }
    return ("Nothing called “\(typed)”", chip == "all" ? "Try what you want to do, such as “make smaller”." : "Press ⇥ to look in the other tabs.")
}

// MARK: - Widgets (owner approval, 2026-12-23)

let launcherCardHeight = 76.0
private let cardGap = 10.0
private let captionHeight = 24.0
private let pickerColumns = 3

/// What one widget shows, read by src-tauri/src/launcher_widgets.rs.
struct LauncherCard: Equatable {
    struct Face: Equatable { var svg: String? = nil; var battery: Double? = nil; var mood: String? = nil; var text = "" }
    struct Hour: Equatable { let at: Double; let symbol: String; let celsius: Double }
    let id: String
    var name = "", title = "", note = "", action = ""
    var faces: [Face] = []
    /// The month and the day on the calendar tile.
    var day: [String] = []
    var symbol = ""
    var ring: Double? = nil
    var celsius: Double? = nil
    var zone = "", sky = ""
    var hours: [Hour] = []
    /// The panel stays open when it is pressed.
    var stay = false
    /// Pressing it asks which city the weather is for.
    var asksCity = false
    /// Nothing was read yet.
    var isWaiting: Bool { title.isEmpty && faces.isEmpty && celsius == nil }
}

func launcherCard(from value: Any?) -> LauncherCard? {
    guard let raw = value as? [String: Any], let id = raw["id"] as? String, !id.isEmpty, id.count <= 32 else { return nil }
    func text(_ value: Any?, _ limit: Int = 200) -> String {
        String((value as? String ?? "").unicodeScalars.filter { !CharacterSet.controlCharacters.contains($0) }.prefix(limit).map(Character.init))
    }
    func number(_ value: Any?) -> Double? { (value as? NSNumber)?.doubleValue }
    var card = LauncherCard(id: id, name: text(raw["name"]), title: text(raw["title"]), note: text(raw["note"]), action: text(raw["action"], 24))
    card.faces = (raw["faces"] as? [[String: Any]] ?? []).prefix(4).compactMap { face in
        let svg = menuBarFace(face["svg"]), battery = number(face["battery"])
        guard svg != nil || battery != nil else { return nil }
        let mood = (face["mood"] as? String).flatMap { menuBarMoods[$0] == nil ? nil : $0 }
        return LauncherCard.Face(svg: svg, battery: battery.map(menuDrawerClampPercent), mood: mood, text: text(face["text"], 8))
    }
    if let day = raw["day"] as? [String: Any] { card.day = [text(day["month"], 6), text(day["day"], 4)] }
    card.symbol = text(raw["symbol"], 40)
    card.ring = number(raw["ring"]).map { min(1, max(0, $0)) }
    card.celsius = number(raw["celsius"])
    (card.zone, card.sky) = (text(raw["zone"], 64), text(raw["sky"], 40))
    card.hours = (raw["hours"] as? [[String: Any]] ?? []).prefix(3).compactMap { hour in
        guard let at = number(hour["at"]), let celsius = number(hour["celsius"]) else { return nil }
        return LauncherCard.Hour(at: at, symbol: text(hour["symbol"], 40), celsius: celsius)
    }
    card.stay = raw["stay"] as? Bool ?? false
    card.asksCity = raw["ask"] as? String == "city"
    return card
}

/// The widgets a launcher opens with: which are shown (in the order they were chosen) and every card there is.
struct LauncherWidgetSet: Equatable {
    var shown: [String] = []
    var cards: [LauncherCard] = []
    /// Settings › General › Temperature, resolved by the app (nil from an older app: this Mac's own unit).
    var fahrenheit: Bool? = nil
    static let most = 2

    var shownCards: [LauncherCard] { shown.compactMap { id in cards.first { $0.id == id } } }

    /// The same rule as `Chosen::toggle` in launcher_widgets.rs: a third takes the place of the oldest.
    mutating func toggle(_ id: String) {
        if let at = shown.firstIndex(of: id) { shown.remove(at: at); return }
        shown = (shown + [id]).suffix(Self.most)
    }

    mutating func take(_ card: LauncherCard) {
        if let at = cards.firstIndex(where: { $0.id == card.id }) { cards[at] = card }
    }
}

func launcherWidgets(from value: Any?) -> LauncherWidgetSet? {
    guard let raw = value as? [String: Any], let cards = raw["cards"] as? [Any], cards.count <= 16 else { return nil }
    let known = cards.compactMap(launcherCard)
    let shown = (raw["shown"] as? [String] ?? []).filter { id in known.contains { $0.id == id } }
    return LauncherWidgetSet(shown: Array(shown.prefix(LauncherWidgetSet.most)), cards: known, fahrenheit: raw["fahrenheit"] as? Bool)
}

/// The unit the Weather widget shows, set from the panel each time it opens.
var launcherFahrenheit: Bool? = nil

/// A Celsius reading as the widget shows it: rounded, in the chosen unit, without the letter.
func launcherDegreesText(_ celsius: Double, fahrenheit: Bool) -> String {
    let value = fahrenheit ? celsius * 9 / 5 + 32 : celsius
    return "\(Int(value.rounded()))°"
}

/// Where the cards sit, from the top: side by side under the search field, or all of them in rows of three with a name over each.
func launcherCardPlaces(count: Int, width: Double, picking: Bool) -> [CGRect] {
    let columns = picking ? pickerColumns : max(1, count)
    let each = (width - 28 - cardGap * Double(columns - 1)) / Double(columns)
    return (0..<count).map { index in
        let row = Double(index / columns), rowHeight = launcherCardHeight + captionHeight + cardGap
        return CGRect(x: 14 + Double(index % columns) * (each + cardGap), y: picking ? 6 + captionHeight + row * rowHeight : 14, width: each, height: launcherCardHeight)
    }
}

func launcherCardsHeight(count: Int, picking: Bool) -> Double {
    guard count > 0 else { return 0 }
    return picking ? 6 + (((count - 1) / pickerColumns) + 1).toDouble * (launcherCardHeight + captionHeight + cardGap) + 6 : 14 + launcherCardHeight + 2
}

/// The card an arrow key goes to while choosing widgets; the edges hold.
func launcherCardMove(from current: Int, dx: Int, dy: Int, count: Int) -> Int {
    let next = current + dx + dy * pickerColumns
    return (0..<count).contains(next) ? next : current
}

private extension Int { var toDouble: Double { Double(self) } }

/// What Return does on a card, for the footer.
func launcherCardVerb(_ card: LauncherCard) -> String {
    switch card.id {
    case "next" where card.action.isEmpty: return "Open Calendar"
    case "next" where card.action == "Allow", "play" where card.action == "Allow": return "Let OfficeKit read it"
    case "next" where card.action == "Open", "play" where card.action == "Open": return "Open System Settings"
    case "next": return "Join the call"
    case "play" where card.symbol.isEmpty: return "Open Music"
    case "play": return card.symbol.hasPrefix("pause") ? "Pause" : "Play"
    case "weather": return card.celsius == nil ? "Choose a city" : "Change the city"
    case "clip": return card.action.isEmpty ? "Open Clipboard settings" : card.action == "Paste" ? "Paste it" : "Turn on clipboard history"
    case "record": return card.action == "Stop" ? "Stop recording" : "Record a meeting"
    case "break": return "Open Ergonomics"
    case "disk": return "Open Storage analyser"
    default: return "Open System stats"
    }
}

/// A question that may be asked again before its answer comes (the city for the weather): each asking has a number,
/// and only the answer to the newest one is wanted.
struct LatestRequest {
    private var asked = 0
    /// An answer is on its way and still wanted.
    private(set) var waiting = false

    /// A new question; its number comes back with its answer.
    mutating func ask() -> Int {
        asked += 1
        waiting = true
        return asked
    }

    /// Typed on, gone back or closed: whatever is on its way is no longer wanted.
    mutating func drop() { waiting = false }

    /// True once, for the answer to the newest question while it is still wanted. An older question's answer, which
    /// can come after a newer one was asked, is never taken.
    mutating func take(_ number: Int) -> Bool {
        guard waiting, number == asked else { return false }
        waiting = false
        return true
    }
}
