import AppKit

// Drives the real launcher panel with its keys, without showing it, on the packaged tool list. Give a folder as the
// second argument to also get pictures of it.
private var delivered: [String] = []

@main
@MainActor
struct LauncherPanelTests {
    static let controller = GlobalPickerController.shared
    static var window: NSWindow { NSApp.windows.first { $0.contentView?.subviews.contains { $0 is LauncherBackdrop } == true }! }
    static var field: NSTextField { window.contentView!.subviews.compactMap { $0 as? NSTextField }.first { $0.accessibilityLabel() == "Search" }! }
    static var shown: [NSView] { window.contentView!.subviews.filter { !$0.isHidden } }

    static func require(_ condition: Bool, _ message: String) {
        guard !condition else { return }
        FileHandle.standardError.write(Data("FAILED: \(message)\n".utf8))
        exit(1)
    }
    static func type(_ text: String) {
        field.stringValue = text
        controller.controlTextDidChange(Notification(name: NSControl.textDidChangeNotification, object: field))
    }
    @discardableResult static func press(_ selector: Selector) -> Bool { controller.control(field, textView: NSTextView(), doCommandBy: selector) }
    static var chosen: String { controller.selectedItem?.id ?? "" }

    static func picture(_ name: String, dark: Bool) {
        guard CommandLine.arguments.count > 2 else { return }
        window.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
        let view = window.contentView!, pad = 24.0, size = NSSize(width: view.bounds.width + pad * 2, height: view.bounds.height + pad * 2)
        let rep = view.bitmapImageRepForCachingDisplay(in: view.bounds)!
        view.cacheDisplay(in: view.bounds, to: rep)
        // The blur behind the panel is not drawn off screen: a plain ground stands in for the desktop.
        let image = NSImage(size: size, flipped: false) { rect in
            NSColor(srgbRed: dark ? 0.16 : 0.8, green: dark ? 0.17 : 0.83, blue: dark ? 0.26 : 0.93, alpha: 1).setFill()
            rect.fill()
            let box = NSRect(x: pad, y: pad, width: view.bounds.width, height: view.bounds.height)
            NSBezierPath(roundedRect: box, xRadius: 20, yRadius: 20).addClip()
            rep.draw(in: box, from: .zero, operation: .sourceOver, fraction: 1, respectFlipped: true, hints: nil)
            return true
        }
        let out = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: Int(size.width * 2), pixelsHigh: Int(size.height * 2), bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
        out.size = size
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: out)
        image.draw(in: NSRect(origin: .zero, size: size))
        NSGraphicsContext.restoreGraphicsState()
        try! out.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: CommandLine.arguments[2]).appendingPathComponent("\(name)-\(dark ? "dark" : "light").png"))
    }
    static func pictures(_ name: String) { picture(name, dark: true); picture(name, dark: false) }

    static func content(recent: [String]) -> [String: Any] {
        let list = try! JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1]))) as! [String: Any]
        let tools = list["tools"] as! [String: [String: Any]], art = list["art"] as! [String: String]
        let named = try! JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: "ui/tools.json"))) as! [[String: Any]]
        let order = named.compactMap { $0["id"] as? String }.filter { tools[$0] != nil }
        let names = Dictionary(uniqueKeysWithValues: named.map { ($0["id"] as! String, $0["n"] as! String) })
        var items: [[String: Any]] = [["Calendar", "/System/Applications/Calendar.app"], ["Preview", "/System/Applications/Preview.app"], ["Notes", "/System/Applications/Notes.app"], ["Safari", "/Applications/Safari.app"]].map {
            ["id": "app-\($0[0].lowercased())", "title": $0[0], "subtitle": $0[1], "badge": "", "kind": "app", "icon": "app:\($0[1])"]
        }
        items.append(["id": "command-open-trash", "title": "Open Trash", "subtitle": "Shows the Trash in Finder", "badge": "bin", "kind": "command", "icon": "command-open-trash"])
        for id in order {
            let tool = tools[id]!
            items.append(["id": "tool-\(id)", "title": tool["name"] ?? names[id]!, "short": tool["short"] ?? "", "subtitle": tool["group"]!, "badge": tool["words"] ?? "", "kind": "tool", "icon": "tool",
                          "art": art[tool["art"] as! String]!, "part": tool["part"] ?? false])
        }
        items.append(["id": "setting-theme", "title": "Theme and glass", "subtitle": "General", "badge": "dark light", "kind": "tool", "icon": "tool|fa-gear|Settings"])
        items.append(["id": "sn1", "title": "Meeting note", "subtitle": ";note", "detail": "Agenda, decisions, next steps", "badge": "", "kind": "snippet", "icon": "snippet"])
        items.append(["id": "command-window-left", "title": "Left half", "subtitle": "Moves the front window to the left half", "badge": "window", "kind": "command", "icon": "command-window"])
        items = recent.compactMap { id in items.first { $0["id"] as? String == id } }.map { var item = $0; item["recent"] = true; return item } + items.filter { !recent.contains($0["id"] as! String) }
        return ["style": "launcher", "title": "Launcher", "placeholder": "What do you want to do?", "start": (list["start"] as! [String]).map { "tool-\($0)" }, "items": items,
                "chips": [["id": "all", "label": "All", "keyCode": 18, "modifierMask": 1], ["id": "app", "label": "Apps"], ["id": "tool", "label": "Tools"], ["id": "snippet", "label": "Snippets"]]]
    }
    static func decoded(_ object: [String: Any]) -> GlobalPickerContent { globalPickerContent(fromJSON: try! JSONSerialization.data(withJSONObject: object))! }

    /// The two cards under the search field, the page that chooses them and the question about the city.
    static func widgets(_ full: [String: Any], recents: [String]) {
        let list = try! JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1]))) as! [String: Any]
        let faces = list["faces"] as! [String: [String]]
        let cards: [[String: Any]] = [
            ["id": "mac", "name": "This Mac", "title": "", "note": "", "action": "", "faces": [["svg": faces["cpu"]![3], "text": "18%"], ["svg": faces["ram"]![15], "text": "76%"], ["svg": faces["ssd"]![8], "text": "43%"], ["battery": 62, "mood": "charging", "text": "62%"]]],
            ["id": "next", "name": "Next event", "title": "Design review", "note": "in 12 min · 45 min", "action": "Join", "day": ["month": "DEC", "day": "24"]],
            ["id": "play", "name": "Now playing", "title": "Clair de Lune", "note": "Debussy · Music", "action": "", "symbol": "pause.fill", "stay": true],
            ["id": "weather", "name": "Weather", "title": "", "note": "Berkeley, CA · Cloudy", "action": "", "celsius": 11.2, "sky": "cloud.fill", "zone": "America/Los_Angeles", "ask": "city",
             "hours": [["at": 1_798_160_400, "symbol": "cloud.sun.fill", "celsius": 12.4], ["at": 1_798_167_600, "symbol": "cloud.rain.fill", "celsius": 10], ["at": 1_798_174_800, "symbol": "moon.stars.fill", "celsius": 8]]],
            ["id": "clip", "name": "Last copied", "title": "Invoice 2041 total 1,240.5", "note": "From Safari, 2 min ago", "action": "Paste"],
            ["id": "break", "name": "Next break", "title": "Stand up in 18 min", "note": "Every 50 min", "action": "", "ring": 0.36],
            ["id": "disk", "name": "Free space", "title": "281 GB free", "note": "20 GB can be cleaned up", "action": "", "faces": [["svg": faces["ssd"]![8], "text": ""]]],
            ["id": "record", "name": "Meeting notes", "title": "Record a meeting", "note": "Notes are written on this Mac", "action": "Record"],
            ["id": "memory", "name": "Using the most memory", "title": "Safari", "note": "2.4 GB of 18 GB", "action": "", "faces": [["svg": faces["ram"]![15], "text": ""]]],
        ]
        func open(_ shown: [String], _ cards: [[String: Any]]) {
            var content = full
            content["widgets"] = ["shown": shown, "cards": cards]
            delivered = []
            controller.prepare(decoded(content))
        }
        let down = #selector(NSResponder.moveDown(_:)), up = #selector(NSResponder.moveUp(_:)), left = #selector(NSResponder.moveLeft(_:)), right = #selector(NSResponder.moveRight(_:))
        let enter = #selector(NSResponder.insertNewline(_:)), leave = #selector(NSResponder.cancelOperation(_:)), view = controller.widgetsView
        controller.prepare(decoded(full))
        let bare = window.frame.height
        open(["mac", "next"], cards)
        require(!view.isHidden && view.cards.map(\.id) == ["mac", "next"] && chosen == recents[0], "Two cards, and the first tool is still chosen")
        require(window.frame.height == bare + 92, "The panel grows by the cards: \(window.frame.height) after \(bare)")
        pictures("w1-cards")
        press(up); require(view.selection == 0 && chosen == "", "Up from the first row reaches the cards")
        press(right); require(view.selection == 1, "and right goes along them")
        pictures("w2-card-chosen")
        press(down); require(view.selection == nil && chosen == recents[0], "Down goes back")
        press(up); press(left); press(enter)
        require(delivered == ["6 mac"], "Return presses the card: \(delivered)")
        open(["mac", "next"], cards)
        type("pdf"); require(view.isHidden, "Typing hides the cards")
        type(""); require(!view.isHidden, "and they come back")
        press(#selector(NSResponder.insertTab(_:))); require(view.isHidden, "Only the first tab has them")
        controller.receiveWidget(launcherCard(from: ["id": "next", "name": "Next event", "title": "Lunch"])!)
        press(#selector(NSResponder.insertBacktab(_:))); require(view.cards.last?.title == "Lunch", "A late reading is kept")

        open(["mac", "next"], cards)
        controller.backdropLink("⌘,")
        require(view.cards.count == 9 && controller.launcherList.enclosingScrollView!.isHidden, "Every widget is offered")
        pictures("w3-choose")
        press(right); press(right); press(enter)
        require(delivered == ["8 all", "7 play"] || delivered == ["7 play"], "Return puts it in: \(delivered)")
        pictures("w4-chosen")
        press(leave); require(view.cards.map(\.id) == ["next", "play"] && !controller.launcherList.enclosingScrollView!.isHidden, "Done: the oldest made room")
        press(up); press(right); press(enter); require(delivered.last == "6 play" && view.selection == 1, "Pausing leaves the launcher open")

        var off = cards
        off[3] = ["id": "weather", "name": "Weather", "title": "Weather is off", "note": "Choose a city to turn it on", "action": "Choose", "ask": "city"]
        open(["mac", "weather"], off)
        press(up); press(right); press(enter)
        require(view.message?.0 == "Weather for which city?" && !delivered.contains("6 weather"), "The city is asked for in the panel")
        pictures("w5-city")
        type("Ber"); require(view.message != nil && !view.isHidden, "Typing a city is not a search")
        press(leave); require(view.message == nil && chosen == recents[0], "Esc goes back")
        open(["mac", "next"], off); controller.backdropLink("⌘,"); press(right); press(down); press(left)
        require(view.selection == 3, "On Weather"); press(enter)
        require(view.message != nil, "Weather without a city asks for one"); press(leave)
        require(view.selection == 3, "and the choice comes back to Weather"); press(leave)

        // Two lookups, the older one answering last (review finding 2026-12-25): the newer city stands.
        var lookups: [(typed: String, answer: (Result<Data, LauncherCityError>) -> Void)] = []
        let ownLookup = controller.cityLookup
        controller.cityLookup = { typed, answer in lookups.append((typed, answer)) }
        let cityAction = "\(globalPickerActionCity) "
        open(["mac", "weather"], off)
        press(up); press(right); press(enter)
        type("Berlin"); press(enter); press(enter)
        require(lookups.map(\.typed) == ["Berlin"] && view.message?.0 == "Looking for “Berlin”…", "One lookup at a time: \(lookups.map(\.typed))")
        type("Paris")
        require(view.message?.0 == "Weather for which city?", "Typing on brings the question back")
        press(enter)
        require(lookups.map(\.typed) == ["Berlin", "Paris"] && view.message?.0 == "Looking for “Paris”…", "The changed name is looked up: \(lookups.map(\.typed))")
        lookups[0].answer(.success(Data(#"{"name":"Berlin"}"#.utf8)))
        require(!delivered.contains { $0.hasPrefix(cityAction) } && view.message?.0 == "Looking for “Paris”…", "Berlin answering late is not taken as the city: \(delivered)")
        lookups[0].answer(.failure(.unknown))
        require(view.message?.0 == "Looking for “Paris”…", "nor is its failure shown over the newer lookup: \(view.message?.0 ?? "")")
        lookups[1].answer(.success(Data(#"{"name":"Paris"}"#.utf8)))
        require(delivered.filter { $0.hasPrefix(cityAction) } == [cityAction + #"{"name":"Paris"}"#] && view.message == nil, "Paris is the city, and the question is gone: \(delivered)")
        // Gone back and asked again: the answer to the first question is still not this one's.
        open(["mac", "weather"], off)
        press(up); press(right); press(enter)
        type("Oslo"); press(enter); press(leave)
        press(up); press(right); press(enter)
        type("Rome"); press(enter)
        lookups[2].answer(.success(Data(#"{"name":"Oslo"}"#.utf8)))
        require(lookups.map(\.typed).suffix(2) == ["Oslo", "Rome"] && delivered.isEmpty && view.message?.0 == "Looking for “Rome”…", "A lookup from before going back is dropped: \(delivered)")
        press(leave)
        lookups[3].answer(.success(Data(#"{"name":"Rome"}"#.utf8)))
        require(delivered.isEmpty, "And one that answers after Esc: \(delivered)")
        press(up); press(right); press(enter)
        type("Lima"); press(enter); controller.hide()
        lookups[4].answer(.success(Data(#"{"name":"Lima"}"#.utf8)))
        require(delivered.isEmpty, "And one that answers after the launcher was closed: \(delivered)")
        controller.cityLookup = ownLookup

        open(["mac", "next"], cards)
        controller.backdropLink("⌘,"); type("pdf"); require(view.isHidden && chosen.hasPrefix("tool-pdf"), "Typing while choosing is a search")
        open([], cards); require(view.isHidden && window.frame.height == bare, "No widgets, no gap")
        open(["clip", "break"], cards); pictures("w6-clip-break")
        open(["disk", "weather"], cards); pictures("w7-disk-weather")
        open(["weather"], [["id": "weather", "name": "Weather", "title": "", "note": "", "action": ""]]); pictures("w8-one-waiting")
    }

    static func main() {
        _ = NSApplication.shared
        controller.callback = { bytes, length, action in delivered.append("\(action) " + String(bytes: UnsafeBufferPointer(start: bytes, count: Int(length)), encoding: .utf8)!) }
        let down = #selector(NSResponder.moveDown(_:)), up = #selector(NSResponder.moveUp(_:)), left = #selector(NSResponder.moveLeft(_:)), right = #selector(NSResponder.moveRight(_:))
        let recents = ["tool-voice_transcription", "tool-pdf_compress", "app-preview", "tool-pdf_protect", "tool-loan_emi", "tool-screenshot_editor", "sn1", "tool-units_convert"]
        let full = content(recent: recents)

        controller.prepare(decoded(full))
        require(window.frame.width == 720 && !window.isVisible, "720 wide, and only prepared")
        require(chosen == recents[0], "The newest is chosen")
        pictures("1-recent")
        press(right); require(chosen == recents[1], "Right reads on")
        press(down); require(chosen == recents[5], "Down keeps the column")
        press(up); press(left); require(chosen == recents[0], "And back")
        controller.launcherList.showsKeys = true
        pictures("2-command-held")
        controller.launcherList.showsKeys = false

        type("pdf")
        require(chosen.hasPrefix("tool-pdf"), "A PDF tool first, not \(chosen)")
        require(!press(right), "While typing, left and right move the caret")
        pictures("3-pdf")
        let first = chosen
        press(down); press(#selector(NSResponder.insertNewline(_:)))
        require(delivered.count == 1 && delivered[0].hasPrefix("0 tool-") && delivered[0] != "0 \(first)", "Return opens the chosen row: \(delivered)")
        type("make smaller"); require(["tool-pdf_compress", "tool-image_batch", "tool-image_compress"].contains(chosen), "Said in other words: \(chosen)")
        type("note"); require(controller.launcherList.places.items.contains { $0.id == "sn1" }, "Snippets are found")
        pictures("4-note")
        type("12% of 340"); require(controller.selectedItem?.title == "40.8", "A sum: \(controller.selectedItem?.title ?? "")")
        pictures("5-sum")
        type("uuid"); pictures("6-uuid")
        type("zzqx"); require(controller.selectedItem == nil, "Nothing chosen when nothing is found")
        press(#selector(NSResponder.insertNewline(_:))); require(delivered.count == 1, "Return does nothing then")
        pictures("7-nothing")
        type("")
        press(#selector(NSResponder.insertTab(_:))); require(chosen.hasPrefix("app-"), "Tab goes to Apps")
        press(#selector(NSResponder.insertTab(_:))); require(chosen.hasPrefix("tool-"), "then Tools")
        pictures("8-tools")
        for _ in 0..<40 { press(down) }
        let list = controller.launcherList, seen = list.visibleRect, cell = list.places.cell(forItem: list.selection)!
        require(seen.contains(cell.frame.offsetBy(dx: launcherBodyPadding, dy: launcherBodyPadding)), "The chosen row is scrolled into view")
        require(list.places.items.count > 90 && window.frame.height == 64 + 434 + 42, "All tools, in a list that scrolls")

        // The Finder selection arrives late: it goes first and what was typed stays.
        controller.prepare(decoded(content(recent: ["tool-pdf_merge"])))
        require(controller.launcherList.places.cells.compactMap { $0.title.isEmpty ? nil : $0.title } == ["Recent", "Start here"], "Few recents")
        pictures("9-first-days")

        // The tools for files selected in Finder.
        let drop: [[String: Any]] = [("Merge PDFs", "Join several into one", "tool", "pdf_merge"), ("Compress PDF", "Takes 1 file · drop just one to use it", "tool-unavailable", "pdf_compress")].enumerated().map { index, row in
            let list = (content(recent: [])["items"] as! [[String: Any]]).first { $0["id"] as? String == "tool-\(row.3)" }!
            return ["id": "drop-\(index)", "title": row.0, "subtitle": row.1, "badge": "PDF", "kind": row.2, "icon": "tool", "art": list["art"]!]
        }
        controller.prepare(decoded(["style": "launcher", "title": "Tools for these files", "placeholder": "Filter tools", "chips": [], "items": drop,
                                    "drop": ["names": "invoice.pdf, scan.pdf", "meta": "PDF · 2 files · 3.4 MB"]]))
        pictures("a-files")
        press(down); press(#selector(NSResponder.insertNewline(_:))); require(delivered.count == 1, "A tool that cannot take the files does not open")

        // Clipboard: the same panel, wider, with the chosen clip shown whole beside the list.
        let long = "Hi Maya,\n\nThanks for the call this morning. The new dates work for us: we would start on 12 January and send the first draft two weeks later.\n\nCould you share the final logo and the two photos from the workshop? Then we have everything.\n\nBest,\nJordan"
        var clips: [[String: Any]] = [
            ["id": "p1", "title": "Maple Street 14, 80331 Munich", "subtitle": "Notes", "badge": "3d", "kind": "text", "pinned": true, "full": "Maple Street 14\n80331 Munich", "count": 29],
            ["id": "c1", "title": "Hi Maya, Thanks for the call this morning. The new dates work for us: we would", "subtitle": "Mail", "badge": "now", "kind": "text", "full": long, "count": long.count],
            ["id": "c2", "title": "https://www.example.com/travel/night-trains?from=munich", "subtitle": "Safari", "badge": "4m", "kind": "link", "full": "https://www.example.com/travel/night-trains?from=munich", "count": 55],
            ["id": "c3", "title": "Image", "subtitle": "Preview", "badge": "12m", "kind": "image", "preview": true],
        ]
        for n in 4..<24 { clips.append(["id": "c\(n)", "title": "npm run build -- --step \(n)", "subtitle": "Terminal", "badge": "\(n)h", "kind": "text", "full": "npm run build -- --step \(n)", "count": 26]) }
        let chips = [["id": "all", "label": "All"], ["id": "text", "label": "Text"], ["id": "image", "label": "Images"], ["id": "link", "label": "Links"], ["id": "pinned", "label": "Pinned"], ["id": "dictation", "label": "Dictation"]]
        let clipboard: [String: Any] = ["style": "clipboard", "title": "Clipboard history", "placeholder": "Search clipboard history", "chips": chips, "items": clips, "readOnlyChips": ["dictation"]]
        delivered = []
        controller.prepare(decoded(clipboard))
        let pane = controller.previewPane
        require(window.frame.size == NSSize(width: 800, height: 512) && !pane.isHidden, "Clipboard is 800 × 512 with the preview")
        require(chosen == "c1", "What was copied last is chosen, under the pinned clips: \(chosen)")
        require(delivered.contains("5 c3") == false || delivered.allSatisfy { $0.hasPrefix("5 ") }, "Only pictures are asked for")
        pictures("b-clipboard")
        press(up); require(chosen == "p1", "Up reaches the pinned clip")
        press(down); press(down); pictures("c-link")
        press(down); require(chosen == "c3", "And the picture")
        let photo = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: 1200, pixelsHigh: 800, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: photo)
        NSGradient(starting: .systemTeal, ending: .systemIndigo)!.draw(in: NSRect(x: 0, y: 0, width: 1200, height: 800), angle: 60)
        NSGraphicsContext.restoreGraphicsState()
        controller.receiveImage(id: "c3", png: photo.representation(using: .png, properties: [:])!)
        pictures("d-image")
        type("two photos"); require(chosen == "c1", "Words deep in a text are found")
        pictures("e-search")
        type("zzqx"); require(pane.isHidden && controller.selectedItem == nil, "No preview when nothing is found")
        pictures("f-nothing")
        type("")
        let hint = { field.placeholderAttributedString?.string ?? "" }
        require(hint() == "Search clipboard history", "The panel's hint: \(hint())")
        for _ in 0..<5 { press(#selector(NSResponder.insertTab(_:))) }
        require(hint() == "Search dictation", "On the Dictation tab the hint says what is searched: \(hint())")
        type("call"); type("")
        require(hint() == "Search dictation", "and it stays while searching there: \(hint())")
        pictures("g-dictation")
        press(#selector(NSResponder.insertTab(_:))); require(chosen == "c1", "Tab comes round to All")
        require(hint() == "Search clipboard history", "Back on All it is the panel's hint again: \(hint())")
        // A panel that opens on the Dictation tab ("Panel opens on" in Settings), and one refreshed while it is chosen.
        var onDictation = clipboard; onDictation["initialChip"] = "dictation"
        controller.prepare(decoded(onDictation)); require(hint() == "Search dictation", "Opened on Dictation: \(hint())")
        controller.prepare(decoded(clipboard)); require(hint() == "Search clipboard history", "Opened on All: \(hint())")
        controller.launcherList.onPin?(); require(delivered.last == "2 c1", "The pin on a row pins it: \(delivered)")
        // Pinned from the panel: the choice stays on the clip where it now sits.
        clips[1]["pinned"] = true
        var after = clipboard; after["items"] = clips
        controller.prepare(decoded(after)); require(controller.launcherList.places.items.prefix(2).map(\.id) == ["p1", "c1"] && chosen == "c2", "It moves up to the pinned ones")

        // Snippets, by folder.
        let snippets: [[String: Any]] = [("s1", "Signature", ";sig", "Email", "Best regards,\nJordan Lee\nMaple Studio"), ("s2", "Thanks for the invoice", ";inv", "Email", "Thank you, the invoice arrived. We will pay it by the end of the week."), ("s3", "Meeting note", ";note", "Work", "Agenda\nDecisions\nNext steps"), ("s4", "Address", "", "", "Maple Street 14")].map {
            ["id": $0.0, "title": $0.1, "subtitle": $0.2, "badge": $0.3, "kind": $0.3.lowercased(), "full": $0.4, "count": $0.4.count]
        }
        controller.prepare(decoded(["style": "snippets", "title": "Snippets", "placeholder": "Search names, keywords and text", "items": snippets,
                                    "chips": [["id": "all", "label": "All"]] + (1...11).map { ["id": "f\($0)", "label": "Folder number \($0)"] }]))
        require(controller.launcherList.places.cells.filter { $0.kind == .heading }.map(\.title) == ["Email", "Work", "No folder"], "Snippets are under their folders")
        pictures("h-snippets")
        press(#selector(NSResponder.insertBacktab(_:))); pictures("i-last-folder")
        // A short screen (review finding 2026-12-25): the panel opens whole on the screen it opens on.
        let ownScreen = controller.screenArea
        let short = CGRect(x: 0, y: 70, width: 1024, height: 546), tiny = CGRect(x: 40, y: 0, width: 700, height: 420)
        controller.screenArea = { short }
        controller.prepare(decoded(clipboard))
        require(short.contains(window.frame) && window.frame.size == NSSize(width: 800, height: 512), "Clipboard is not cut off by the Dock on a short screen: \(window.frame)")
        controller.prepare(decoded(full))
        press(#selector(NSResponder.insertTab(_:))); press(#selector(NSResponder.insertTab(_:)))
        require(short.contains(window.frame) && window.frame.height == 64 + 434 + 42, "Nor the launcher when its list is at its longest: \(window.frame)")
        controller.screenArea = { tiny }
        controller.prepare(decoded(clipboard))
        require(window.frame == tiny && window.contentView!.frame.size == tiny.size, "On a screen smaller than the panel it is as large as the screen: \(window.frame)")
        require(controller.launcherList.enclosingScrollView!.frame.maxY < tiny.height && pane.frame.maxX <= tiny.width, "and its list and preview are inside it")
        controller.prepare(decoded(full))
        press(#selector(NSResponder.insertTab(_:))); press(#selector(NSResponder.insertTab(_:)))
        require(tiny.contains(window.frame) && window.frame.height == tiny.height && controller.launcherList.enclosingScrollView!.frame.height == tiny.height - 64 - 42, "The launcher's list scrolls in what is left: \(window.frame)")
        controller.screenArea = ownScreen

        controller.prepare(decoded(full))
        require(window.frame.width == 720 && shown.contains { $0 is LauncherBackdrop } && chosen == recents[0], "And back to the launcher")
        widgets(full, recents: recents)
        print("macos-launcher: all tests passed")
    }
}
