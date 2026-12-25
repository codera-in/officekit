import Foundation

@main
struct MacOSDrawersLogicTests {
    static var passed = 0

    static func main() {
        let gb = 1024.0 * 1024 * 1024

        // Size: 300 wide, at most about 540 tall (prototype); taller content scrolls inside.
        require(menuDrawerWidth == 300 && menuDrawerContentWidthValue == 276, "Drawers are 300 pt wide with 12 pt insets")
        require(menuDrawerFittedHeight(330) == 330 && menuDrawerFittedHeight(900) == 540, "A drawer is as tall as its content, up to 540 pt")
        require(!menuDrawerScrolls(540) && menuDrawerScrolls(541), "Only content past 540 pt scrolls")
        require(menuDrawerRowHeight == 26 && menuDrawerStripHeight == 34, "List rows are 26 pt and the history strip 34 pt")

        // Unit formatting.
        require(menuDrawerFormatBytes(512) == "512 B", "Bytes under a kilobyte stay whole")
        require(menuDrawerFormatBytes(9.8 * 1024) == "9.8 KB", "Small amounts keep one decimal")
        require(menuDrawerFormatBytes(590 * 1024 * 1024) == "590 MB", "Ten and above drop the decimal")
        require(menuDrawerFormatBytes(2.1 * gb) == "2.1 GB", "Gigabytes keep one decimal under ten")
        require(menuDrawerFormatBytes(1017) == "1.0 KB", "Never four digits: they run into the next menu bar item")
        require(menuDrawerFormatBytes(.nan) == "—", "A missing reading is a dash")
        require(menuDrawerFormatRate(15 * 1024) == "15 KB/s" && menuDrawerFormatRate(22.4 * 1024) == "22 KB/s", "Rates carry their unit")
        require(menuDrawerFormatRate(1.25 * 1024 * 1024) == "1.2 MB/s" || menuDrawerFormatRate(1.25 * 1024 * 1024) == "1.3 MB/s", "Megabytes per second keep one decimal")
        require(menuDrawerFormatRate(0) == "0 B/s", "An idle link reads 0 B/s")

        // "of N GB".
        let memory = menuDrawerOfTotal(usedBytes: 27.3 * gb, totalBytes: 32 * gb)
        require(memory?.value == "27.3" && memory?.unit == "of 32 GB", "Memory reads 27.3 of 32 GB")
        require(menuDrawerOfTotal(usedBytes: 7.2 * gb, totalBytes: 15.5 * gb)?.unit == "of 15.5 GB", "A fractional total keeps its decimal")
        require(menuDrawerOfTotal(usedBytes: 40 * gb, totalBytes: 32 * gb)?.value == "32.0", "Used never reads more than the total")
        require(menuDrawerOfTotal(usedBytes: 1, totalBytes: 0) == nil, "No total, no headline")

        // Pressure word and colour.
        require(menuDrawerPressureMeter("normal") == MenuDrawerMeter(label: "Pressure", value: "Normal", percent: 35, tone: "green", tintsValue: true), "Normal pressure is a green word")
        require(menuDrawerMeters(fromRings: [MenuDrawerRing(label: "1", percent: 1, tone: nil)]).first?.tintsValue == false, "Other meters keep a plain value")
        require(menuDrawerPressureMeter("warning")?.value == "Warning" && menuDrawerPressureMeter("warning")?.tone == "yellow", "Warning pressure is yellow")
        require(menuDrawerPressureMeter("critical")?.value == "Critical" && menuDrawerPressureMeter("critical")?.tone == "red", "Critical pressure is red")
        require(menuDrawerPressureMeter("unknown") == nil, "An unknown level shows no meter")

        // Headers from the payload.
        require(menuDrawerHead(from: ["usedBytes": 27.3 * gb, "totalBytes": 32 * gb, "aside": "11:34"]) == MenuDrawerHead(value: "27.3", unit: "of 32 GB", aside: "11:34"), "Memory's header is used of total")
        require(menuDrawerHead(from: ["downBytes": 15 * 1024, "upBytes": 22 * 1024]) == MenuDrawerHead(value: "↓ 15 KB/s", second: "↑ 22 KB/s"), "Network's header carries both speeds with units and arrows")
        require(menuDrawerHead(from: ["text": "32%", "aside": "11:34"]) == MenuDrawerHead(value: "32%", aside: "11:34"), "CPU's header is its percentage")
        require(menuDrawerHead(from: ["text": "x\u{0007}"]) == nil, "Control characters are rejected")
        require(menuDrawerHead(from: "32%") == nil && menuDrawerHead(from: nil) == nil, "A header must be an object")
        require(menuDrawerHead(from: ["downBytes": true, "upBytes": 1]) == nil, "Booleans are not numbers")
        require(menuDrawerHeaderAnnouncement(heading: "Memory", head: MenuDrawerHead(value: "27.3", unit: "of 32 GB")) == "Memory, 27.3 of 32 GB", "VoiceOver reads the header value first")
        require(menuDrawerHeaderAnnouncement(heading: "Network", head: MenuDrawerHead(value: "↓ 15 KB/s", second: "↑ 22 KB/s")) == "Network, ↓ 15 KB/s, ↑ 22 KB/s", "Both network speeds are read")
        require(menuDrawerHeaderAnnouncement(heading: "Bluetooth", head: nil) == "Bluetooth", "No value, just the name")

        // Meters.
        let meters = menuDrawerMeters(from: [
            ["label": "Pressure", "pressure": "warning"],
            ["label": "Used", "value": "88%", "percent": 140, "tone": "blue"],
            ["label": "Swap", "value": "1.4 GB", "percent": 20, "tone": "purple"],
            ["label": "Extra", "value": "1", "percent": 1],
        ])
        require(meters.count == 3, "At most three meters")
        require(meters[0].value == "Warning" && meters[0].tone == "yellow", "The pressure meter is the coloured word")
        require(meters[1].percent == 100, "Meter fills clamp to 100")
        require(meters[2].tone == nil, "Unknown tones are dropped")
        require(menuDrawerMeters(from: [["label": "Used", "percent": 10]]).isEmpty, "A meter needs its value with units")
        let rings = [MenuDrawerRing(label: "33%", percent: 33, tone: "blue"), MenuDrawerRing(label: "92%", percent: 92, tone: "teal", title: "Health")]
        require(menuDrawerMeters(fromRings: rings) == [MenuDrawerMeter(label: "Used", value: "33%", percent: 33, tone: "blue"), MenuDrawerMeter(label: "Health", value: "92%", percent: 92, tone: "teal")], "Rings become small labelled meters")

        // Hidden unavailable rows.
        require(menuDrawerIsUnavailable("Unavailable") && menuDrawerIsUnavailable(" unavailable ") && menuDrawerIsUnavailable("Not available"), "Unavailable values are recognised")
        require(!menuDrawerIsUnavailable("0 W") && !menuDrawerIsUnavailable("Checking…"), "Real values stay")
        let lines = [MenuDrawerLine(label: "Per-app activity", value: "Unavailable", tone: nil), MenuDrawerLine(label: "Power", value: "0.2 W", tone: nil)]
        require(menuDrawerVisibleLines(lines).map(\.label) == ["Power"], "Rows that only say Unavailable are hidden")
        let details: [MenuDrawerDetail] = [
            .heading("Chip"), .line(MenuDrawerLine(label: "Model", value: "Unavailable", tone: nil)),
            .heading("Power"), .line(MenuDrawerLine(label: "Power source", value: "Unavailable", tone: nil)), .line(MenuDrawerLine(label: "Now", value: "9.5 W", tone: nil)),
            .heading("Empty at the end"),
        ]
        require(menuDrawerVisibleDetails(details) == [.heading("Power"), .line(MenuDrawerLine(label: "Now", value: "9.5 W", tone: nil))], "A heading left with nothing under it is hidden too")

        // Tabs and the history strip.
        require(menuDrawerSecondTab("cpu") == "Cores" && menuDrawerSecondTab("ram") == "Breakdown" && menuDrawerSecondTab("gpu") == nil, "CPU has Apps and Cores, Memory Apps and Breakdown")
        require(menuDrawerShowsStrip(id: "cpu", historyCount: 4) && menuDrawerShowsStrip(id: "net", historyCount: 1), "CPU and Network show the strip")
        require(!menuDrawerShowsStrip(id: "ram", historyCount: 4) && !menuDrawerShowsStrip(id: "gpu", historyCount: 0), "Memory and an empty history show none")

        // Rows: Quit only on the hovered or selected row, a small bar, a grey process count.
        require(!menuDrawerQuitShown(killable: true, hovered: false, selected: false), "Quit is hidden on a resting row")
        require(menuDrawerQuitShown(killable: true, hovered: true, selected: false) && menuDrawerQuitShown(killable: true, hovered: false, selected: true), "Quit shows on hover or keyboard selection")
        require(!menuDrawerQuitShown(killable: false, hovered: true, selected: true), "A process that cannot be quit never shows Quit")
        require(menuDrawerRowFraction(54) == 0.54 && menuDrawerRowFraction(180) == 1 && menuDrawerRowFraction(nil) == 0, "Row bars are 0 to 1")
        require(menuDrawerProcessCount(57) == "57" && menuDrawerProcessCount(1) == nil && menuDrawerProcessCount(nil) == nil && menuDrawerProcessCount(5000) == "999+", "The process count shows for more than one")

        // Keyboard.
        require(menuDrawerKey(keyCode: 125, command: false) == .down && menuDrawerKey(keyCode: 126, command: false) == .up, "Arrows move through the list")
        require(menuDrawerKey(keyCode: 36, command: false) == .quit && menuDrawerKey(keyCode: 12, command: true) == .quit, "Return or Command-Q quits")
        require(menuDrawerKey(keyCode: 12, command: false) == .none, "A plain Q does nothing")
        require(menuDrawerKey(keyCode: 53, command: false) == .close, "Esc closes")
        require(menuDrawerMoveSelection(nil, count: 6, down: true) == 0 && menuDrawerMoveSelection(nil, count: 6, down: false) == 5, "The first arrow selects an end of the list")
        require(menuDrawerMoveSelection(2, count: 6, down: true) == 3 && menuDrawerMoveSelection(5, count: 6, down: true) == 5 && menuDrawerMoveSelection(0, count: 6, down: false) == 0, "Arrows step and stop at the ends")
        require(menuDrawerMoveSelection(9, count: 3, down: true) == 0 && menuDrawerMoveSelection(1, count: 0, down: true) == nil, "A stale selection restarts; an empty list selects nothing")

        // Footer links.
        let network = menuDrawerFooterLinks(networkCheck: true, networkBusy: false, hasHealth: true, settingsPane: "network", storage: false)
        require(network == [.checkNetwork("Check again"), .settings("network"), .activityMonitor], "Network: Check again, Settings, Activity Monitor")
        require(network.map(menuDrawerLinkTitle) == ["Check again", "Settings ↗", "Activity Monitor ↗"], "Link titles match the mock")
        require(menuDrawerFooterLinks(networkCheck: true, networkBusy: true, hasHealth: true, settingsPane: nil, storage: false).first == .checkNetwork("Checking…"), "A running check says so")
        require(menuDrawerFooterLinks(networkCheck: true, networkBusy: false, hasHealth: false, settingsPane: nil, storage: false).first == .checkNetwork("Check now"), "Before the first check the link reads Check now")
        require(menuDrawerFooterLinks(networkCheck: false, networkBusy: false, hasHealth: false, settingsPane: nil, storage: true) == [.storage, .activityMonitor], "Disk links the storage analyser")
        require(menuDrawerFooterLinks(networkCheck: false, networkBusy: false, hasHealth: false, settingsPane: nil, storage: false) == [.activityMonitor], "CPU, Memory and GPU link Activity Monitor")

        // Parsing the compact fields with the drawer.
        let json = Data("""
        {"drawers":[{"id":"ram","bar":"RAM 88%","heading":"Memory","big":"","sub":"s",
          "head":{"usedBytes":\(27.3 * gb),"totalBytes":\(32 * gb),"aside":"11:34"},
          "meters":[{"label":"Pressure","pressure":"normal"},{"label":"Used","value":"88%","percent":88,"tone":"blue"}],
          "facts":[{"label":"Power","value":"0.2 W"},{"label":"","value":"x"}],
          "note":"Wi-Fi · en1 · 192.168.1.103","foot":"Updates every 5 s",
          "rows":[{"pid":812,"name":"Chrome","value":"8.3 GB","killable":true,"count":91,"bar":100},{"pid":9,"name":"Claude","value":"973 MB","count":"7","bar":"x"}]}]}
        """.utf8)
        let ram = menuDrawerModels(fromJSON: json)?.first
        require(ram?.head == MenuDrawerHead(value: "27.3", unit: "of 32 GB", aside: "11:34"), "The compact header parses")
        require(ram?.meters.first?.value == "Normal" && ram?.meters.count == 2, "Meters parse")
        require(ram?.facts == [MenuDrawerLine(label: "Power", value: "0.2 W", tone: nil)], "Facts need a label")
        require(ram?.note == "Wi-Fi · en1 · 192.168.1.103" && ram?.footNote == "Updates every 5 s", "Note and footer text parse")
        require(ram?.rows.first?.count == 91 && ram?.rows.first?.bar == 100, "Rows carry a process count and a bar")
        require(ram?.rows.last?.count == nil && ram?.rows.last?.bar == nil, "Malformed counts and bars are dropped")
        require(ram.map { menuDrawerButtonCount($0) } == 0, "A drawer shows no counted buttons")

        // How each item looks in the menu bar (Settings › Menu bar, owner request 2026-12-20).
        let looks = Data("""
        {"drawers":[
          {"id":"cpu","bar":"CPU 91%","heading":"CPU","big":"","sub":"s","look":{"style":"graph","label":"CPU","icon":true,"color":"load","value":91,"text":"91%"}},
          {"id":"ram","bar":"RAM 88%","heading":"Memory","big":"","sub":"s","look":{"style":"text","label":"RAM","icon":false,"color":"mono","value":88,"text":"88%"}},
          {"id":"ssd","bar":"SSD 33%","heading":"Disk","big":"","sub":"s","look":{"style":"hologram","color":"mono","value":33,"text":"33%"}},
          {"id":"net","bar":"n","heading":"Network","big":"","sub":"s","look":{"style":"mini","color":"accent","value":900,"text":"a b","lines":["a","b","c"]}},
          {"id":"gpu","bar":"GPU 5%","heading":"GPU","big":"","sub":"s"}]}
        """.utf8)
        let looked = menuDrawerModels(fromJSON: looks) ?? []
        require(looked.count == 5, "A bad look never drops the item")
        require(looked[0].look == MenuBarLook(style: "graph", label: "CPU", icon: true, tone: "red", value: 91, text: "91%"), "A look parses, and By load is red past 85%")
        require(looked[1].look == MenuBarLook(style: "text", label: "RAM", icon: false, tone: nil, value: 88, text: "88%"), "Monochrome follows the menu bar")
        require(looked[1].look?.isPlainText == true && looked[0].look?.isPlainText == false, "Plain text stays a title")
        require(looked[2].look == nil && looked[4].look == nil, "An unknown or missing style falls back to the plain text")
        require(looked[3].look?.value == 100 && looked[3].look?.lines == ["a", "b"] && looked[3].look?.tone == "accent", "Values are clamped and at most two lines are kept")
        require(menuBarLoadTone("cpu", 59) == "green" && menuBarLoadTone("cpu", 60) == "yellow" && menuBarLoadTone("cpu", 85) == "red", "Load colours change at 60 and 85")
        require(menuBarLoadTone("battery", 10) == "red" && menuBarLoadTone("battery", 90) == "green", "A low battery is red")
        require(menuBarLoadTone("sensors", 45) == "green" && menuBarLoadTone("sensors", 95) == "red", "Temperature is judged from 40 degrees up")

        // The battery's face (owner request 2026-12-23): its mood sets the colour, and only the battery has one.
        let face = "<svg class=\"pal\" width=\"26\" height=\"16\"><path stroke=\"currentColor\"/></svg>"
        let faced = menuBarLook(id: "cpu", from: ["style": "pal", "value": 91, "text": "91%", "color": "load", "face": face])
        require(faced?.face == face && faced?.tone == "red", "A face goes along with its look")
        require(menuBarLook(id: "cpu", from: ["style": "text", "text": "9%", "face": face])?.face == nil, "Only Buddy draws a face")
        for bad in ["", "hello", "<svg ><image href=\"file:///x\"/></svg>", "<svg ><use/></svg>", "<!DOCTYPE x><svg ></svg>", "<svg " + String(repeating: "x", count: 4000) + "</svg>"] {
            require(menuBarFace(bad) == nil, "A picture that is not self-contained is left out")
        }
        require(String(decoding: menuBarFace(face, ink: (1, 0.5, 0)), as: UTF8.self).contains("stroke=\"#ff8000\""), "A face is drawn in the text's color")
        func battery(_ look: [String: Any], id: String = "battery") -> MenuBarLook? {
            menuBarLook(id: id, from: ["style": "batt", "color": "mono", "value": 41, "text": "41%"].merging(look) { $1 })
        }
        require(battery(["mood": "fast"])?.tone == "sky" && battery(["mood": "fast"])?.mood == "fast", "Fast charging is blue even in Monochrome")
        require(battery(["mood": "battery"])?.tone == nil && battery(["mood": "battery", "color": "accent"])?.tone == "accent", "On battery keeps the chosen colour")
        require(battery(["mood": "fast", "style": "text"])?.tone == nil, "Only the drawing takes the mood's colour")
        require(battery(["mood": "angry"])?.mood == nil && battery(["mood": "fast"], id: "cpu")?.mood == nil, "An unknown mood, or one on another item, is left out")

        // Order: a new item can only be added at the left, so any other change builds the row again.
        require(!menuBarNeedsRebuild(shown: ["ram", "ssd"], wanted: ["cpu", "ram", "ssd"]), "A new first item is simply added")
        require(!menuBarNeedsRebuild(shown: [], wanted: ["cpu", "ram"]) && !menuBarNeedsRebuild(shown: ["cpu"], wanted: ["cpu"]), "Nothing to move")
        require(menuBarNeedsRebuild(shown: ["cpu", "ssd"], wanted: ["cpu", "ram", "ssd"]) && menuBarNeedsRebuild(shown: ["cpu", "ram"], wanted: ["ram", "cpu"]), "A middle item or a new order rebuilds")

        let card = CGSize(width: 384, height: 720), laptop = CGRect(x: 0, y: 0, width: 1512, height: 982), wide = CGRect(x: -960, y: 982, width: 3440, height: 1440)
        // `under` is what the menu bar (and a notch) takes from the top, `dock` what the Dock takes from the bottom.
        let room = { (screen: CGRect, under: CGFloat, dock: CGFloat) in CGRect(x: screen.minX, y: screen.minY + dock, width: screen.width, height: screen.height - under - dock) }
        let placeIn = { (screen: CGRect, visible: CGRect, pointer: CGPoint, icon: CGRect?, under: Bool) in
            quickControlsFrame(size: card, screen: screen, visible: visible, pointer: pointer, icon: icon, menuBar: 24, underIcon: under)
        }
        let place = { (screen: CGRect, pointer: CGPoint, icon: CGRect?, under: Bool) in placeIn(screen, room(screen, 37, 0), pointer, icon, under) }
        require(place(laptop, CGPoint(x: 1000, y: 970), CGRect(x: 990, y: 945, width: 30, height: 37), true) == CGRect(x: 813, y: 225, width: 384, height: 720), "Quick controls hangs from its icon")
        require(place(laptop, CGPoint(x: 1500, y: 970), nil, true).maxX == 1512, "It stays inside the screen's edge, and hangs from the pointer when the icon's place is unknown")
        require(wide.contains(place(wide, CGPoint(x: 2400, y: 2410), nil, true)), "It opens on the screen whose menu bar was pressed")
        require(place(laptop, .zero, nil, false).midX == 756, "Opened from the launcher, it is in the middle")

        // A short screen (review finding 2026-12-25): 1280 × 800 with a 24 pt menu bar and a 78 pt Dock has 698 pt.
        let small = CGRect(x: 0, y: 0, width: 1280, height: 800), free = room(small, 24, 78), smallIcon = CGRect(x: 990, y: 776, width: 30, height: 24)
        let hung = placeIn(small, free, CGPoint(x: 1000, y: 790), smallIcon, true)
        require(free.contains(hung) && hung == CGRect(x: 813, y: 78, width: 384, height: 698), "On a short screen it ends above the Dock and is made shorter: \(hung)")
        let middle = placeIn(small, free, .zero, nil, false)
        require(free.contains(middle) && middle.midY == free.midY && middle.height == 698, "In the middle too: \(middle)")
        // The Dock on the left, and the icon's place unknown.
        let sideDock = CGRect(x: 70, y: 0, width: 1210, height: 776)
        require(sideDock.contains(placeIn(small, sideDock, CGPoint(x: 80, y: 790), nil, true)), "It does not go under a Dock at the side")
        require(placeIn(small, sideDock, CGPoint(x: 80, y: 790), nil, true).maxY == 776, "and still hangs from the menu bar")

        // One panel under the menu bar at a time (review finding 2026-12-25): opening one closes the other.
        let panels = MenuBarPanels()
        var closedLog: [String] = []
        let open = { (name: String) in panels.opening(name) { closedLog.append(name); panels.closed(name) } }
        open("drawer")
        require(closedLog.isEmpty && panels.names == ["drawer"], "The first panel opens with nothing to close")
        open("desktops")
        require(closedLog == ["drawer"] && panels.names == ["desktops"], "Opening Desktops closes the open drawer: \(closedLog), open \(panels.names)")
        open("desktops")
        require(closedLog == ["drawer"] && panels.names == ["desktops"], "A panel opening again (another drawer) closes itself its own way, not through here")
        open("quick-controls")
        require(closedLog == ["drawer", "desktops"] && panels.names == ["quick-controls"], "Quick controls closes Desktops: \(closedLog)")
        panels.closed("desktops")
        require(panels.names == ["quick-controls"], "A panel that reports its close late does not clear the one that is open")
        panels.closed("quick-controls")
        open("drawer")
        require(closedLog == ["drawer", "desktops"] && panels.names == ["drawer"], "A panel that closed by itself is not closed again")

        print("\(passed) drawer logic checks passed")
    }

    static func require(_ condition: Bool, _ message: String) {
        if condition {
            passed += 1
        } else {
            FileHandle.standardError.write(Data("FAILED: \(message)\n".utf8))
            exit(1)
        }
    }
}
