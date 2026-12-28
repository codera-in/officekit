import Foundation

// What the launcher lists and where it sits (approved mock 2026-12-22), without a window.
private func item(_ id: String, _ title: String, _ kind: String = "tool", subtitle: String = "", badge: String = "", recent: Bool = false, part: Bool = false) -> GlobalPickerItem {
    GlobalPickerItem(id: id, title: title, subtitle: subtitle, badge: badge, kind: kind, pinned: false, icon: "", recent: recent, part: part)
}

func launcherLogicTests(_ require: (Bool, String) -> Void) {
    let tools = (1...7).map { item("tool-pdf\($0)", "PDF job \($0)", subtitle: "PDF") }
    let all = tools + [
        item("tool-merge", "Merge PDFs", subtitle: "PDF", badge: "combine join together"),
        item("tool-even", "Even Pages", subtitle: "PDF", part: true),
        item("tool-crop", "Crop a photo", subtitle: "Images"),
        item("app-preview", "Preview", "app", subtitle: "/System/Applications/Preview.app"),
        item("app-pdfer", "PDFer", "app", subtitle: "/Applications/PDFer.app"),
        item("command-open-trash", "Open Trash", "command", subtitle: "Shows the Trash in Finder"),
        item("command-window-left", "Left half", "command", subtitle: "Moves the window"),
        item("setting-general_theme", "Theme", subtitle: "Settings › General"),
        item("sn1", "Email signature", "snippet", subtitle: ";sig"),
    ]
    func sections(_ items: [GlobalPickerItem], _ query: String, _ chip: String = "all", start: [String] = [], quick: [GlobalPickerItem] = [], drop: Bool = false) -> [LauncherSection] {
        launcherSections(items: items, query: query, chip: chip, start: start, quick: quick, drop: drop)
    }
    // Nothing typed: tiles.
    let fresh = sections(all, "", start: ["tool-merge", "tool-crop", "tool-gone"])
    require(fresh.map(\.title) == ["Start here"] && fresh[0].tiles, "A first launch starts on common tasks")
    require(fresh[0].items.map(\.id) == ["tool-merge", "tool-crop"], "Start tiles skip tools that are not listed")
    let used = (1...10).map { item("tool-r\($0)", "R\($0)", recent: true) } + all
    let recent = sections(used, "", start: ["tool-merge"])
    require(recent.map(\.title) == ["Recent"] && recent[0].items.count == 8, "Eight recent tiles")
    let few = sections([item("tool-merge", "Merge PDFs", recent: true)] + tools, "", start: ["tool-merge", "tool-pdf1", "tool-pdf2", "tool-pdf3", "tool-pdf4", "tool-pdf5"])
    require(few.map(\.title) == ["Recent", "Start here"], "A few recents are joined by common tasks")
    require(few[1].items.map(\.id) == ["tool-pdf1", "tool-pdf2", "tool-pdf3", "tool-pdf4"], "No tile twice, one row")
    let finder = item(globalPickerFinderKind, "Use 2 files selected in Finder", globalPickerFinderKind)
    let overFinder = sections([finder] + used, "")
    require(overFinder.count == 2 && overFinder[0].title.isEmpty && !overFinder[0].tiles && overFinder[0].items == [finder], "The Finder selection is a row above the tiles")
    // Typed: sections, five tools at most, the name being typed first.
    let pdf = sections(all, "pdf")
    require(pdf.map(\.title) == ["Tools", "Apps"], "Sections with a match: \(pdf.map(\.title))")
    require(pdf[0].items.count == 5 && pdf[0].total == 8 && pdf[0].chip == "tool", "Five tools and a way to all eight")
    require(sections(all, "prev").map(\.title) == ["Apps"], "Only the app matches")
    let both = sections(all + [item("tool-x", "Compress for preview", subtitle: "PDF")], "preview")
    require(both.map(\.title) == ["Apps", "Tools"], "The name being typed comes first")
    require(sections(all, "applications").isEmpty, "The folder an app is in is not a match")
    require(sections(all, "together combine").first?.items.map(\.id) == ["tool-merge"], "Words match in any order")
    require(sections(all, "trash").map(\.title) == ["On this Mac"], "Mac commands have their own heading")
    require(sections(all, "theme").map(\.title) == ["Settings"], "Settings have their own heading")
    require(sections(all, "zzz").isEmpty, "Nothing found")
    let local = [item("tool-sign", "Edit and sign a PDF", subtitle: "PDF", badge: "annotate local scale sign-here"), item("tool-loan", "Work out a loan", subtitle: "Money", badge: "emi calculator")]
    require(sections(local, "cal").flatMap(\.items).map(\.id) == ["tool-loan"], "A search word is matched from its start, not inside local or scale")
    require(sections(local, "sign-here").count == 1 && sections(local, "oan").count == 1, "Typed punctuation and the middle of a name still match")
    let sum = item("quick:calc", "40", "quick")
    require(sections(all, "12+28", quick: [sum]).map { $0.items.map(\.id) } == [["quick:calc"]], "The answer stands alone")
    // Tabs.
    require(sections(all, "", "tool").map(\.title) == ["PDF", "Images", "On this Mac", "Settings"], "The Tools tab is grouped: \(sections(all, "", "tool").map(\.title))")
    require(!sections(all, "", "tool").flatMap(\.items).contains { $0.part }, "Names that open part of a page are found by typing only")
    require(sections(all, "even", "tool").flatMap(\.items).map(\.id) == ["tool-even"], "Typing still finds them")
    require(sections(all, "pdf", "tool")[0].items.count == 8, "A tab lists every match")
    let part = [item("tool-pdf_even", "PDF even pages", part: true)] + all
    require(sections(part, "pdf", "tool")[0].items.map(\.id).suffix(2) == ["tool-merge", "tool-pdf_even"], "Whole tools before parts of a page")
    require(sections(all, "", "app").map(\.title) == ["Apps", "On this Mac"], "The Apps tab")
    require(sections(all, "", "snippet").map(\.title) == ["Snippets"], "The Snippets tab")
    // Drop list: one plain list, dimmed rows last.
    let dim = item("drop-0", "Compress", globalPickerUnavailableKind)
    require(sections([dim, item("drop-1", "Merge")], "", drop: true).map { $0.items.map(\.id) } == [["drop-1", "drop-0"]], "The drop list keeps what fits on top")

    // Places.
    let grid = launcherLayout(recent, width: 700)
    let tiles = grid.cells.filter { $0.kind == .tile }
    require(tiles.count == 8 && tiles[4].frame.minX == tiles[0].frame.minX && tiles[4].frame.minY > tiles[3].frame.maxY, "Two rows of four")
    require(tiles[3].frame.maxX == 700, "The grid fills the width")
    require(grid.height + 20 <= launcherBodyMaxHeight, "Two rows of tiles need no scrolling")
    let list = launcherLayout(sections(all, "pdf"), width: 700)
    require(list.cells.map(\.kind) == [.heading, .row, .row, .row, .row, .row, .heading, .row], "Headings and rows")
    require(list.cells.filter { $0.kind == .row }.allSatisfy { $0.frame.height == Double(globalLauncherRowHeight) }, "46 pt rows")
    require(list.cells[0].link == "Show all 8" && list.cells[6].link.isEmpty, "The link only when something is left out")
    require(list.items.count == 6, "Rows and items line up")
    require(launcherPanelHeight(bodyHeight: 0, extra: 0) == 64 + 170 + 42, "Room for the message")
    require(launcherPanelHeight(bodyHeight: 9000, extra: 30) == 64 + launcherBodyMaxHeight + 42 + 30, "The panel stops growing")
    let answer = launcherLayout([LauncherSection(title: "", items: [sum, sum])], width: 700)
    require(launcherPanelHeight(bodyHeight: answer.height, extra: 0) < 64 + 170 + 42 + 1, "No empty space under an answer")
    require(answer.cells.map(\.kind) == [.answer, .row], "One large answer")

    // Arrow keys.
    require(launcherMove(grid, from: 1, dx: 0, dy: 1) == 5 && launcherMove(grid, from: 5, dx: 0, dy: -1) == 1, "Up and down keep the column")
    require(launcherMove(grid, from: 3, dx: 1, dy: 0) == 4 && launcherMove(grid, from: 0, dx: -1, dy: 0) == 0, "Left and right read on")
    require(launcherMove(grid, from: 6, dx: 0, dy: 1) == 6, "The last row stays")
    require(launcherMove(list, from: 4, dx: 0, dy: 1) == 5, "Down crosses a heading")
    require(launcherMove(list, from: 0, dx: 1, dy: 0) == nil, "In a list the arrows belong to the text")
    let mixed = launcherLayout(overFinder, width: 700)
    require(launcherMove(mixed, from: 0, dx: 0, dy: 1) == 1 || launcherMove(mixed, from: 0, dx: 0, dy: 1) == 2, "From the Finder row into the tiles")
    require(launcherMove(mixed, from: 3, dx: 0, dy: -1) == 0, "And back")
    require(launcherMove(launcherLayout([], width: 700), from: 0, dx: 0, dy: 1) == 0, "Nothing to move in")

    // Words.
    func marked(_ title: String, _ query: String) -> [String] { launcherHighlights(title, query: query).map { String(title[$0]) } }
    require(marked("Merge PDFs", "pdf") == ["PDF"], "The typed letters")
    require(marked("Merge PDFs", "pdf merge") == ["Merge", "PDF"], "Each word when they are apart")
    require(marked("Merge PDFs", "  ").isEmpty && marked("Merge PDFs", "zip").isEmpty, "Nothing to mark")
    require(marked("İstanbul app", "app") == ["app"], "Letters that change length in lower case")
    require(launcherVerb(tools[0]) == "Open PDF job 1" && launcherVerb(all.last!) == "Paste Email signature", "Return says what it does")
    require(launcherVerb(sum) == "Paste the answer" && launcherVerb(finder) == "Use 2 files selected in Finder", "Answers and files")
    require(launcherVerb(dim) == "", "A dimmed row does nothing")
    let notes = { (row: GlobalPickerItem, drop: Bool) in launcherRowText(row, drop: drop) }
    require(notes(tools[0], false) == ("", "PDF") && notes(all[10], false) == ("", ""), "A tool shows its group, an app only its name")
    require(notes(item("command-x", "Left half", "command", subtitle: "Moves it"), false) == ("Moves it", ""), "A command says what it does")
    require(notes(item("drop-1", "Merge", subtitle: "Joins files", badge: "PDF"), true) == ("Joins files", "PDF"), "A drop row explains itself")
    require(launcherEmptyMessage(query: "zz", chip: "all").0 == "Nothing called “zz”", "Nothing found")
    require(launcherEmptyMessage(query: "", chip: "snippet").0 == "No snippets yet", "An empty tab")

    // Widgets: what Rust sends is checked, two are shown, and the oldest makes room.
    require(launcherCard(from: ["id": "", "name": "x"]) == nil && launcherCard(from: ["id": String(repeating: "a", count: 33)]) == nil && launcherCard(from: "mac") == nil, "A card needs a short id")
    let ringed = launcherCard(from: ["id": "break", "title": "Up\u{7}", "ring": 7, "symbol": "x", "stay": true])!
    require(ringed.title == "Up" && ringed.ring == 1 && ringed.stay && !ringed.isWaiting, "Bounded, and no control characters")
    require(launcherCard(from: ["id": "mac", "faces": [["svg": "<svg onload=x>", "text": "1%"], ["battery": 140, "mood": "nonsense", "text": "100%"]]])!.faces == [LauncherCard.Face(svg: nil, battery: 100, mood: nil, text: "100%")], "Only pictures of ours")
    require(launcherCard(from: ["id": "weather", "name": "Weather"])!.isWaiting, "Nothing read yet")
    var set = launcherWidgets(from: ["shown": ["next", "gone", "mac"], "cards": [["id": "mac"], ["id": "next"], ["id": "clip"]]])!
    require(set.shown == ["next", "mac"], "A card that no longer exists is left out")
    set.toggle("clip"); require(set.shown == ["mac", "clip"], "The oldest makes room")
    set.toggle("mac"); require(set.shown == ["clip"], "Pressed again, it goes")
    set.take(LauncherCard(id: "clip", title: "Hello")); set.take(LauncherCard(id: "other"))
    require(set.shownCards.map(\.title) == ["Hello"] && set.cards.count == 3, "A reading replaces its own card only")
    // Temperature unit (Settings › General › Temperature): the app sends it resolved; an older app sends none.
    require(launcherWidgets(from: ["cards": [], "fahrenheit": true])!.fahrenheit == true && launcherWidgets(from: ["cards": [], "fahrenheit": false])!.fahrenheit == false, "The unit the app chose")
    require(launcherWidgets(from: ["cards": []])!.fahrenheit == nil && launcherWidgets(from: ["cards": [], "fahrenheit": "yes"])!.fahrenheit == nil, "No unit, or not a yes/no: this Mac's own")
    require(launcherDegreesText(25, fahrenheit: true) == "77°" && launcherDegreesText(25, fahrenheit: false) == "25°", "25 °C is 77 °F")
    require(launcherDegreesText(-40, fahrenheit: true) == "-40°" && launcherDegreesText(-12.4, fahrenheit: false) == "-12°" && launcherDegreesText(21.6, fahrenheit: true) == "71°", "Rounded, minus sign kept")
    require(launcherDegreesText(-0.5, fahrenheit: false) == "-1°" && launcherDegreesText(0.5, fahrenheit: false) == "1°" && launcherDegreesText(-0.4, fahrenheit: false) == "0°" && launcherDegreesText(-22.5, fahrenheit: true) == "-9°", "Halves away from zero, the same as Home (tests/home-weather.test.mjs)")
    let two = launcherCardPlaces(count: 2, width: 720, picking: false), nine = launcherCardPlaces(count: 9, width: 720, picking: true)
    require(two[0].minX == 14 && two[1].maxX == 706 && two[0].width == two[1].width, "Two fill the width")
    require(nine[3].minX == nine[0].minX && nine[8].maxX <= 706 && nine[8].maxY < launcherCardsHeight(count: 9, picking: true), "Three rows of three fit")
    require(launcherCardsHeight(count: 0, picking: false) == 0, "No widgets, no space")
    require(launcherCardMove(from: 4, dx: 0, dy: 1, count: 9) == 7 && launcherCardMove(from: 7, dx: 0, dy: 1, count: 9) == 7 && launcherCardMove(from: 0, dx: -1, dy: 0, count: 9) == 0, "The edges hold")
    require(launcherCardVerb(LauncherCard(id: "play", symbol: "pause.fill")) == "Pause" && launcherCardVerb(LauncherCard(id: "weather")) == "Choose a city", "Return says what it does")

    // The city for the weather (review finding 2026-12-25): an older lookup that answers late does not replace a newer one.
    var city = LatestRequest()
    require(!city.waiting && !city.take(0) && !city.take(1), "Nothing asked, nothing taken")
    let berlin = city.ask()
    require(city.waiting, "A lookup is on its way")
    city.drop()
    require(!city.waiting, "Typing on drops it, so Return may ask again")
    let paris = city.ask()
    require(paris != berlin && !city.take(berlin), "The older lookup's answer is not taken while the newer one is awaited")
    require(city.waiting, "and the newer one is still awaited")
    require(city.take(paris) && !city.waiting, "The newest lookup's answer is taken")
    require(!city.take(paris), "Once only")
    let closed = city.ask(); city.drop()
    require(!city.take(closed), "An answer after going back or closing is not taken")
}
