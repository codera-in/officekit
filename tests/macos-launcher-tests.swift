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
        type("make smaller"); require(chosen == "tool-pdf_compress" || chosen == "tool-image_batch", "Said in other words: \(chosen)")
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

        // Clipboard keeps its own panel.
        controller.prepare(decoded(["style": "", "title": "Clipboard", "placeholder": "Search clipboard", "chips": [["id": "all", "label": "All"]],
                                    "items": [["id": "c1", "title": "Hello", "subtitle": "Notes", "badge": "2m", "kind": "text"], ["id": "c2", "title": "Second", "subtitle": "Mail", "badge": "3m", "kind": "text"]]]))
        require(window.frame.size == NSSize(width: 680, height: 464) && !shown.contains { $0 is LauncherBackdrop || $0 is LauncherTab }, "Clipboard is 680 × 464 without the launcher's parts")
        press(down); require(chosen == "c2", "Its rows still move")
        pictures("b-clipboard")
        controller.prepare(decoded(full))
        require(window.frame.width == 720 && shown.contains { $0 is LauncherBackdrop } && chosen == recents[0], "And back to the launcher")
        print("macos-launcher: all tests passed")
    }
}
