import Foundation

@main
struct MacOSDesktopsLogicTests {
    static var passed = 0

    static func main() {
        let uuidA = "6B2F4C1E-0A1B-4C2D-8E3F-123456789ABC"
        let uuidB = "11111111-2222-4333-8444-555555555555"
        let uuidFull = "99999999-8888-4777-8666-555555555555"

        func display(_ identifier: String, _ spaces: [[String: Any]], current: [String: Any]? = nil) -> [String: Any] {
            var dict: [String: Any] = ["Display Identifier": identifier, "Spaces": spaces]
            if let current { dict["Current Space"] = current }
            return dict
        }

        // Good fixture: one display, three desktops, the second current, one full-screen app.
        let good: [Any] = [display("Main", [
            ["uuid": uuidA, "type": 0, "ManagedSpaceID": 1],
            ["uuid": uuidB, "type": 0, "ManagedSpaceID": 42],
            ["uuid": uuidFull, "type": 4, "ManagedSpaceID": 7, "pid": 555],
        ], current: ["uuid": uuidB, "ManagedSpaceID": 42])]
        let parsed = parseManagedDisplaySpaces(good, activeSpaceID: nil)
        require(parsed != nil, "A good fixture parses")
        let spaces = parsed?.displays.first?.spaces ?? []
        require(spaces.count == 3, "All three spaces are kept")
        require(spaces[0].index == 1 && spaces[1].index == 2, "User desktops are numbered 1 and 2")
        require(spaces[1].current && !spaces[0].current, "The current space is marked from Current Space")
        require(spaces[2].kind == .fullscreen && spaces[2].ownerProcessID == 555, "Full-screen space keeps its owner")
        require(spaces[2].index == 3, "Full-screen space takes its position")
        require(parsed?.displays.first?.id == "display-1" && parsed?.displays.first?.name == "Display 1", "Displays get neutral names")

        // Two displays: indexes restart per display, and the global index keeps counting.
        let two: [Any] = [
            display("Main", [["uuid": uuidA, "type": 0], ["uuid": uuidB, "type": 0]]),
            display("External", [["uuid": uuidFull, "type": 0]]),
        ]
        let twoParsed = parseManagedDisplaySpaces(two, activeSpaceID: nil)
        require(twoParsed?.displays.count == 2, "Two displays parse")
        require(twoParsed?.displays[1].spaces[0].index == 1, "The second display starts again at Desktop 1")
        require(twoParsed?.displays[1].spaces[0].globalIndex == 3, "The global index counts across displays")

        // The active space fills in when Current Space is absent.
        let activeOnly: [Any] = [display("Main", [["uuid": uuidA, "type": 0, "id64": 9]])]
        require(parseManagedDisplaySpaces(activeOnly, activeSpaceID: 9)?.displays[0].spaces[0].current == true, "The active space ID marks a current space when Current Space is missing")

        // Malformed input gives nil for the whole snapshot.
        require(parseManagedDisplaySpaces("not a list", activeSpaceID: nil) == nil, "A non-array is refused")
        require(parseManagedDisplaySpaces([] as [Any], activeSpaceID: nil) == nil, "An empty list is unavailable")
        require(parseManagedDisplaySpaces([display("Main", [["uuid": 12, "type": 0]])], activeSpaceID: nil) == nil, "A non-string UUID is refused")
        require(parseManagedDisplaySpaces([display("Main", [["type": 0]])], activeSpaceID: nil) == nil, "A missing UUID is refused")
        require(parseManagedDisplaySpaces([display("Main", [["uuid": "not-a-uuid", "type": 0]])], activeSpaceID: nil) == nil, "A UUID of the wrong form is refused")
        require(parseManagedDisplaySpaces([display("Main", [["uuid": uuidA, "type": "0"]])], activeSpaceID: nil) == nil, "A string type is refused")
        require(parseManagedDisplaySpaces([["Display Identifier": "Main", "Spaces": "many"]], activeSpaceID: nil) == nil, "Non-array Spaces is refused")
        require(parseManagedDisplaySpaces([["Spaces": []]], activeSpaceID: nil) == nil, "A display without an identifier is refused")
        require(parseManagedDisplaySpaces([display("Main", [] as [[String: Any]])], activeSpaceID: nil) == nil, "Displays with no spaces are unavailable")
        require(parseManagedDisplaySpaces([["Display Identifier": "Main", "Spaces": [["uuid": uuidA, "type": 0]]], 5], activeSpaceID: nil) == nil, "A non-dictionary display is refused")

        // Oversized input: 20 spaces are capped at 16.
        let many = (0..<20).map { index -> [String: Any] in
            ["uuid": String(format: "%08X-0000-4000-8000-000000000000", index), "type": 0]
        }
        let capped = parseManagedDisplaySpaces([display("Main", many)], activeSpaceID: nil)
        require(capped?.displays[0].spaces.count == 16, "Spaces are capped at 16 per display")
        require(capped?.displays[0].spaces.last?.index == 16, "The capped list keeps its numbering")

        // Oversized input: 10 displays are capped at 8.
        let manyDisplays = (0..<10).map { index in display("Display-\(index)", [["uuid": uuidA, "type": 0]]) }
        require(parseManagedDisplaySpaces(manyDisplays, activeSpaceID: nil)?.displays.count == 8, "Displays are capped at 8")

        // Unknown space types are skipped, and duplicate UUIDs are kept once.
        let mixed: [Any] = [display("Main", [
            ["uuid": uuidA, "type": 7],
            ["uuid": uuidB, "type": 0],
            ["uuid": uuidB.lowercased(), "type": 0],
        ])]
        let mixedSpaces = parseManagedDisplaySpaces(mixed, activeSpaceID: nil)?.displays[0].spaces ?? []
        require(mixedSpaces.count == 1 && mixedSpaces[0].index == 1, "Unknown types are skipped and duplicates are kept once")

        // A full-screen space with no owner has no owner process.
        let noOwner: [Any] = [display("Main", [["uuid": uuidFull, "type": 4], ["uuid": uuidA, "type": 0]])]
        require(parseManagedDisplaySpaces(noOwner, activeSpaceID: nil)?.displays[0].spaces[0].ownerProcessID == nil, "A full-screen space without an owner has no process ID")

        // Symbolic hotkeys.
        let noPlist = symbolicHotkeyStates(nil)
        require(noPlist.count == 9 && noPlist.allSatisfy { $0 == .off }, "No plist means nine off shortcuts")
        let onDefault: [String: Any] = [
            "118": ["enabled": true, "value": ["parameters": [65535, 18, 262144]]],
            "126": ["enabled": true, "value": ["parameters": [65535, 25, 262144]]],
        ]
        let defaultStates = symbolicHotkeyStates(onDefault)
        require(defaultStates[0] == .on && defaultStates[8] == .on, "⌃1 and ⌃9 with the default key codes are on")
        require(defaultStates[1] == .off, "A missing key is off")
        let disabled: [String: Any] = ["119": ["enabled": false, "value": ["parameters": [65535, 19, 262144]]]]
        require(symbolicHotkeyStates(disabled)[1] == .off, "A disabled shortcut is off even with ⌃2 bindings")
        let remapped: [String: Any] = [
            "120": ["enabled": true, "value": ["parameters": [65535, 20, 1048576]]],
            "121": ["enabled": true, "value": ["parameters": [65535, 99, 262144]]],
            "122": ["enabled": true],
        ]
        let remappedStates = symbolicHotkeyStates(remapped)
        require(remappedStates[2] == .changed, "A shortcut with another modifier is changed")
        require(remappedStates[3] == .changed, "A shortcut with another key code is changed")
        require(remappedStates[4] == .changed, "An enabled shortcut without parameters is changed")
        require(symbolicHotkeyStates(["118": "not a dictionary"])[0] == .off, "A malformed entry is off")
        // A ⌃N set by hand stores the digit's ASCII code in place of 65535. It still switches, so it is on.
        let manualDigits: [String: Any] = [
            "118": ["enabled": true, "value": ["parameters": [49, 18, 262144]]],
            "119": ["enabled": true, "value": ["parameters": [50, 18, 262144]]],
            "120": ["enabled": true, "value": ["parameters": [51, 99, 262144]]],
            "121": ["enabled": true, "value": ["parameters": [52, 21, 1048576]]],
            "126": ["enabled": true, "value": ["parameters": [57, 25, 262144]]],
        ]
        let manualStates = symbolicHotkeyStates(manualDigits)
        require(manualStates[0] == .on && manualStates[8] == .on, "⌃1 and ⌃9 with the digit's ASCII code are on")
        require(manualStates[1] == .changed, "An ASCII code that is not the key's digit is changed")
        require(manualStates[2] == .changed, "An ASCII code with another key code is changed")
        require(manualStates[3] == .changed, "An ASCII code with another modifier is changed")

        // Names.
        require(desktopsNameIsValid("  Writing  "), "A trimmed name of 1 to 32 characters is valid")
        require(!desktopsNameIsValid("   "), "A blank name is refused")
        require(!desktopsNameIsValid(String(repeating: "a", count: 33)), "A name of 33 characters is refused")
        require(desktopsNameIsValid(String(repeating: "é", count: 32)), "Accented letters count one character each")
        require(!desktopsNameIsValid("two\nlines"), "A name with a control character is refused")
        require(desktopsMenuBarName("Client onboarding Q1") == "Client onboard…", "A long name is cut at 14 characters with an ellipsis")
        require(desktopsMenuBarName("Writing") == "Writing", "A short name is shown whole")

        // The report JSON matches the Rust SpaceSnapshot shape.
        let report = DesktopReport(
            available: true,
            accessibility: false,
            shortcuts: [.on, .off, .changed, .on, .on, .on, .on, .on, .on],
            displays: parsed?.displays ?? [],
            complete: true
        )
        let json = desktopReportJSON(report, appName: { _ in "Keynote" })
        let object = json.flatMap { try? JSONSerialization.jsonObject(with: $0) } as? [String: Any]
        require(object?["available"] as? Bool == true && object?["accessibility"] as? Bool == false, "The report carries the two flags")
        require((object?["shortcuts"] as? [String])?.prefix(3).elementsEqual(["on", "off", "changed"]) == true, "Shortcut states are written as on, off or changed")
        let jsonSpaces = (object?["displays"] as? [[String: Any]])?.first?["spaces"] as? [[String: Any]]
        require(jsonSpaces?.count == 3, "Spaces are written per display")
        require(jsonSpaces?[0]["kind"] as? String == "user" && jsonSpaces?[2]["kind"] as? String == "fullscreen", "Kinds are user and fullscreen")
        require(jsonSpaces?[2]["appName"] as? String == "Keynote", "A full-screen owner's app name is written")
        require(jsonSpaces?[0]["appName"] is NSNull, "A user desktop has a null app name")
        require(jsonSpaces?[1]["current"] as? Bool == true && jsonSpaces?[1]["index"] as? Int == 2, "Current and index are written")
        let unavailableJSON = desktopReportJSON(DesktopReport(available: false, accessibility: false, shortcuts: [], displays: [], complete: false), appName: { _ in nil })
        let unavailableObject = unavailableJSON.flatMap { try? JSONSerialization.jsonObject(with: $0) } as? [String: Any]
        require(unavailableObject?["available"] as? Bool == false && (unavailableObject?["displays"] as? [Any])?.isEmpty == true, "An unavailable report has no displays")
        let unresolved = desktopReportJSON(DesktopReport(available: true, accessibility: true, shortcuts: [], displays: parsed?.displays ?? [], complete: true), appName: { _ in nil })
        let unresolvedSpaces = ((try? JSONSerialization.jsonObject(with: unresolved!)) as? [String: Any])?["displays"] as? [[String: Any]]
        require((unresolvedSpaces?.first?["spaces"] as? [[String: Any]])?[2]["appName"] is NSNull, "An unresolved owner writes a null app name")

        // Global numbering: two displays with 3 and 2 user desktops number 1 to 5 across them.
        let threeAndTwo: [Any] = [
            display("Main", [["uuid": uuidA, "type": 0], ["uuid": uuidB, "type": 0], ["uuid": uuidFull, "type": 0]]),
            display("External", [["uuid": "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee", "type": 0], ["uuid": "bbbbbbbb-cccc-4ddd-8eee-ffffffffffff", "type": 0]]),
        ]
        let globals = parseManagedDisplaySpaces(threeAndTwo, activeSpaceID: nil)?.displays.flatMap { $0.spaces.map(\.globalIndex) } ?? []
        require(globals == [1, 2, 3, 4, 5], "Global indexes count user desktops across displays in order")
        let perDisplay = parseManagedDisplaySpaces(threeAndTwo, activeSpaceID: nil)?.displays.flatMap { $0.spaces.map(\.index) } ?? []
        require(perDisplay == [1, 2, 3, 1, 2], "Per-display indexes restart on each display")
        let withFullScreen: [Any] = [display("Main", [["uuid": uuidFull, "type": 4], ["uuid": uuidA, "type": 0]])]
        let fullGlobal = parseManagedDisplaySpaces(withFullScreen, activeSpaceID: nil)?.displays[0].spaces.map(\.globalIndex) ?? []
        require(fullGlobal == [0, 1], "Full-screen spaces take no global number")
        let globalJSON = desktopReportJSON(DesktopReport(available: true, accessibility: true, shortcuts: [], displays: parseManagedDisplaySpaces(threeAndTwo, activeSpaceID: nil)?.displays ?? [], complete: true), appName: { _ in nil })
        let globalObject = globalJSON.flatMap { try? JSONSerialization.jsonObject(with: $0) } as? [String: Any]
        let jsonDisplays = globalObject?["displays"] as? [[String: Any]]
        require((jsonDisplays?[1]["spaces"] as? [[String: Any]])?.first?["globalIndex"] as? Int == 4, "The JSON carries globalIndex, and a second display continues the count")

        // Display matching: the screen's UUID picks the display, case-insensitively, else the first display.
        let identifiers = ["AAAAAAAA-1111-4222-8333-444444444444", "Main"]
        require(desktopsDisplayIndex(identifiers: identifiers, screenUUID: "aaaaaaaa-1111-4222-8333-444444444444") == 0, "A screen UUID matches its display ignoring case")
        require(desktopsDisplayIndex(identifiers: identifiers, screenUUID: "AAAAAAAA-1111-4222-8333-444444444444") == 0, "An upper-case screen UUID matches too")
        require(desktopsDisplayIndex(identifiers: identifiers, screenUUID: "BBBBBBBB-1111-4222-8333-444444444444") == 0, "An unmatched screen falls back to the first display")
        require(desktopsDisplayIndex(identifiers: ["Main"], screenUUID: nil) == 0, "The single Main list uses the first display when no screen is known")
        require(desktopsDisplayIndex(identifiers: ["x", "AAAAAAAA-1111-4222-8333-444444444444"], screenUUID: "aaaaaaaa-1111-4222-8333-444444444444") == 1, "The matched display can be the second one")
        require(desktopsDisplayIndex(identifiers: [], screenUUID: "aaaaaaaa-1111-4222-8333-444444444444") == nil, "No displays gives no index")

        // Switch detection: only a display whose current space changed counts, and not the first read.
        let firstRead = desktopsCurrentSpaces(parseManagedDisplaySpaces(threeAndTwo, activeSpaceID: nil)?.displays ?? [])
        require(firstRead.isEmpty, "Without a current space nothing is recorded")
        let before = ["main": uuidA.lowercased(), "external": uuidB.lowercased()]
        let after = ["main": uuidB.lowercased(), "external": uuidB.lowercased()]
        require(desktopsSwitchedDisplays(previous: before, current: after) == ["main"], "Only the display whose current space changed is reported")
        require(desktopsSwitchedDisplays(previous: before, current: before).isEmpty, "The same space on a second read is not a switch")
        require(desktopsSwitchedDisplays(previous: [:], current: after).isEmpty, "A display seen for the first time is not a switch")
        require(desktopsSwitchedDisplays(previous: before, current: [:]).isEmpty, "A display with no current space now is not a switch")
        let sample = parseManagedDisplaySpaces([display("Main", [["uuid": uuidA, "type": 0], ["uuid": uuidB, "type": 0]], current: ["uuid": uuidB, "ManagedSpaceID": 42])], activeSpaceID: nil)?.displays ?? []
        require(desktopsCurrentSpaces(sample) == ["Main": uuidB.lowercased()], "The current space is recorded lower-case per display identifier")

        // Go to outcomes: the first failed check wins, and the shortcut is read only for a valid number.
        let onStates = [DesktopShortcutState](repeating: .on, count: 9)
        var reads = 0
        let read: () -> [DesktopShortcutState] = { reads += 1; return onStates }
        require(desktopsGoToOutcome(index: 1, trusted: true, shortcutStates: read) == 0, "An on shortcut with access sends the key")
        require(desktopsGoToOutcome(index: 9, trusted: false, shortcutStates: read) == 2, "No Accessibility access gives 2")
        require(desktopsGoToOutcome(index: 0, trusted: true, shortcutStates: read) == 3, "Zero is out of range, code 3")
        require(desktopsGoToOutcome(index: 10, trusted: true, shortcutStates: read) == 3, "Ten is out of range, code 3")
        require(reads == 1, "The shortcut is read only for a number that is in range")
        var offStates = onStates
        offStates[2] = .off
        var changedStates = onStates
        changedStates[2] = .changed
        require(desktopsGoToOutcome(index: 3, trusted: true, shortcutStates: { offStates }) == 4, "An off shortcut gives 4")
        require(desktopsGoToOutcome(index: 3, trusted: true, shortcutStates: { changedStates }) == 5, "A changed shortcut gives 5")
        require(desktopsGoToOutcome(index: 2, trusted: true, shortcutStates: { changedStates }) == 0, "Other desktops are not affected by one changed shortcut")
        require(desktopsGoToOutcome(index: 3, trusted: false, shortcutStates: { offStates }) == 2, "Access is checked before the shortcut")

        // Completeness: a cap that cuts anything, or a space type this build does not know, is not complete.
        let nine = (0..<9).map { index in display("Display \(index)", [["uuid": uuidA, "type": 0]]) }
        require(parseManagedDisplaySpaces(nine, activeSpaceID: nil)?.complete == false, "More than 8 displays is not complete")
        let sixteenPlusOne = (0..<17).map { index in ["uuid": "00000000-0000-4000-8000-\(String(format: "%012d", index))", "type": 0] as [String: Any] }
        require(parseManagedDisplaySpaces([display("Main", sixteenPlusOne)], activeSpaceID: nil)?.complete == false, "More than 16 spaces on a display is not complete")
        let unknownType = [display("Main", [["uuid": uuidA, "type": 0], ["uuid": uuidB, "type": 7]])]
        require(parseManagedDisplaySpaces(unknownType, activeSpaceID: nil)?.complete == false, "A skipped space type is not complete")
        require(parseManagedDisplaySpaces(threeAndTwo, activeSpaceID: nil)?.complete == true, "A list within the caps is complete")

        // Names count Unicode scalars, as Rust does: five family emoji are 35 scalars, over the limit.
        let family = "👨‍👩‍👧‍👦"
        require(!desktopsNameIsValid(String(repeating: family, count: 5)), "A name over 32 scalars is refused even when its graphemes are few")
        require(desktopsNameIsValid(String(repeating: "🙂", count: 32)), "32 emoji are 32 scalars and allowed")
        require(desktopsNameLength("é") == 1 && desktopsNameLength("e\u{301}") == 2, "The length counts scalars")

        // Owner process IDs: one that does not fit pid_t is refused, so the lookup cannot trap.
        require(desktopsOwnerPID(42) == 42 && desktopsOwnerPID(Int(Int32.max)) == Int32.max, "A process ID that fits pid_t is kept")
        require(desktopsOwnerPID(2147483648) == nil && desktopsOwnerPID(-2147483649) == nil, "A process ID outside pid_t is refused")

        // Drawer height: the full height while the list fits, else the visible screen less a margin.
        require(desktopsDrawerHeight(natural: 400, visibleScreenHeight: 900) == 400, "A drawer that fits keeps its full height")
        require(desktopsDrawerHeight(natural: 2000, visibleScreenHeight: 900) == 900 - desktopsDrawerScreenMargin, "A tall drawer is capped at the visible screen less the margin")

        // The drawer's one notice: Accessibility first, then the shortcuts that are off or changed.
        require(desktopsNotice(accessibility: false, userCount: 3, shortcuts: onStates) == .accessibility, "Missing Accessibility is the one notice")
        require(desktopsNotice(accessibility: true, userCount: 3, shortcuts: [.on, .off, .off, .on, .on, .on, .on, .on, .on]) == .shortcuts(off: [2, 3], changed: []), "Shortcuts that are off are listed")
        require(desktopsNotice(accessibility: true, userCount: 4, shortcuts: [.on, .on, .on, .changed, .on, .on, .on, .on, .on]) == .shortcuts(off: [], changed: [4]), "A changed shortcut is listed")
        require(desktopsNotice(accessibility: true, userCount: 3, shortcuts: onStates) == .none, "All shortcuts on gives no notice")
        require(desktopsNotice(accessibility: true, userCount: 0, shortcuts: [DesktopShortcutState](repeating: .off, count: 9)) == .none, "No desktops gives no notice")

        // The JSON carries the display identifier and the completeness flag, and caps the app name.
        let identifiedReport = DesktopReport(available: true, accessibility: true, shortcuts: onStates, displays: parsed?.displays ?? [], complete: false)
        let identified = (try? JSONSerialization.jsonObject(with: desktopReportJSON(identifiedReport, appName: { _ in nil })!)) as? [String: Any]
        require(identified?["complete"] as? Bool == false, "The report carries the completeness flag")
        require((identified?["displays"] as? [[String: Any]])?.first?["identifier"] as? String == parsed?.displays.first?.identifier, "Each display carries its identifier")
        let withPID: [Any] = [display("Main", [["uuid": uuidFull, "type": 4, "pid": 42]])]
        let longApp = desktopReportJSON(DesktopReport(available: true, accessibility: true, shortcuts: onStates, displays: parseManagedDisplaySpaces(withPID, activeSpaceID: nil)?.displays ?? [], complete: true), appName: { _ in String(repeating: "a", count: 100) })
        let longSpaces = ((try? JSONSerialization.jsonObject(with: longApp!)) as? [String: Any]).flatMap { ($0["displays"] as? [[String: Any]])?.first?["spaces"] as? [[String: Any]] } ?? []
        require((longSpaces.first?["appName"] as? String)?.count == 64, "A full-screen app name is capped at 64 characters")

        // macOS 27.2.1: the first desktop and the current-space entry have an empty uuid.
        let displayUUID = "4A47CBF1-F4E2-4467-A132-B386FB6FE887"
        let emptyFirst: [Any] = [display("Main", [
            ["uuid": "", "type": 0, "ManagedSpaceID": 1],
            ["uuid": uuidFull, "type": 4, "ManagedSpaceID": 98],
        ], current: ["uuid": "", "ManagedSpaceID": 1, "type": 0])]
        let macOS27 = parseManagedDisplaySpaces(emptyFirst, activeSpaceID: 1)
        require(macOS27 != nil, "A first desktop with an empty uuid does not make the list unavailable")
        let first27 = macOS27?.displays.first?.spaces.first
        require(first27?.uuid == "00000000-0000-4000-8000-000000000001", "The single list's first desktop gets the fixed stand-in")
        require(first27.map { desktopsIsUUID($0.uuid) } == true, "The stand-in is a valid UUID for Rust's check")
        require(first27?.current == true && first27?.index == 1, "The empty-uuid desktop is current desktop 1")
        require(macOS27?.displays.first?.spaces.last?.kind == .fullscreen, "The full-screen app is still listed")
        let again = parseManagedDisplaySpaces(emptyFirst, activeSpaceID: 1)?.displays.first?.spaces.first?.uuid
        require(again == first27?.uuid, "The stand-in is the same on every read, so a name persists")
        let displayStandIn = parseManagedDisplaySpaces([display(displayUUID.lowercased(), [["uuid": "", "type": 0]])], activeSpaceID: nil)
        require(displayStandIn?.displays.first?.spaces.first?.uuid == displayUUID, "With a display UUID the stand-in is that display's UUID")
        let malformed = parseManagedDisplaySpaces([display("Main", [["uuid": "not-a-uuid", "type": 0]])], activeSpaceID: nil)
        require(malformed == nil, "A malformed, non-empty uuid still marks the list unreadable")

        // Go to a full-screen app (owner report 2026-12-04: a full-screen Chrome could not be reached).
        let fullDisplays = parsed?.displays ?? []
        require(desktopsFullscreenOwner(uuid: uuidFull, in: fullDisplays) == 555, "A full-screen space resolves to its owner")
        require(desktopsFullscreenOwner(uuid: uuidFull.lowercased(), in: fullDisplays) == 555, "The UUID matches in either case")
        require(desktopsFullscreenOwner(uuid: uuidA, in: fullDisplays) == nil, "A user desktop has no full-screen owner")
        require(desktopsFullscreenOwner(uuid: "00000000-0000-4000-8000-000000000000", in: fullDisplays) == nil, "A space that closed is not found")
        require(desktopsFullscreenWindowIndex([false, nil, true, true]) == 2, "The first full-screen window is raised")
        require(desktopsFullscreenWindowIndex([false, nil]) == nil, "No full-screen window means not found")

        // New desktop: Mission Control's + is found by role and description, and the new desktop by its UUID.
        require(desktopsIsAddDesktopButton(role: "AXButton", description: "add desktop"), "Mission Control's + is the add desktop button")
        require(desktopsIsAddDesktopButton(role: "AXButton", description: "Add Desktop"), "The description matches in any case")
        require(!desktopsIsAddDesktopButton(role: "AXGroup", description: "add desktop"), "Only a button is pressed")
        require(!desktopsIsAddDesktopButton(role: "AXButton", description: "Desktop 2"), "A desktop thumbnail is not the + button")
        require(desktopsMissionControlIsOpen(childRoles: ["AXList", "AXGroup"]), "The Dock shows a group while Mission Control is open")
        require(!desktopsMissionControlIsOpen(childRoles: ["AXList"]), "The Dock alone is just its list")
        let beforeAdd: Set<String> = ["U1", "F1"]
        let afterAdd = [
            DesktopSpace(uuid: "U1", index: 1, globalIndex: 1, kind: .user, current: true, ownerProcessID: nil),
            DesktopSpace(uuid: "U2", index: 2, globalIndex: 2, kind: .user, current: false, ownerProcessID: nil),
            DesktopSpace(uuid: "F1", index: 0, globalIndex: 0, kind: .fullscreen, current: false, ownerProcessID: 9),
        ]
        require(desktopsNewSpaceUUID(before: beforeAdd, after: afterAdd) == "U2", "The desktop that was not there before is the new one")
        require(desktopsNewSpaceUUID(before: ["U1", "U2", "F1"], after: afterAdd) == nil, "No new desktop when the list did not grow")
        let newFullscreen = afterAdd + [DesktopSpace(uuid: "F2", index: 0, globalIndex: 0, kind: .fullscreen, current: false, ownerProcessID: 4)]
        require(desktopsNewSpaceUUID(before: ["U1", "U2", "F1"], after: newFullscreen) == nil, "An app going full screen is not a new desktop")

        // Go to a full-screen app from another desktop. Accessibility lists only the current Space's windows,
        // so the full-screen window is usually missing from it; the route must not depend on seeing it.
        let fsSpaces = [
            DesktopSpace(uuid: "D1", index: 1, globalIndex: 1, kind: .user, current: true, ownerProcessID: nil),
            DesktopSpace(uuid: "D2", index: 2, globalIndex: 2, kind: .user, current: false, ownerProcessID: nil),
            DesktopSpace(uuid: "FS", index: 3, globalIndex: 3, kind: .fullscreen, current: false, ownerProcessID: 555),
        ]
        let arrowsOn = DesktopsSpaceArrows(left: true, right: true)
        require(desktopsFullscreenRoute(spaces: fsSpaces, target: "FS", fullscreenWindowIndex: 1, currentSpaceWindowCount: 2, arrows: arrowsOn) == .raise(1), "A listed full-screen window is raised directly")
        require(desktopsFullscreenRoute(spaces: fsSpaces, target: "FS", fullscreenWindowIndex: nil, currentSpaceWindowCount: 0, arrows: arrowsOn) == .activate, "An app with no window on this desktop is activated; macOS switches to its full-screen Space (the reported bug)")
        require(desktopsFullscreenRoute(spaces: fsSpaces, target: "fs", fullscreenWindowIndex: nil, currentSpaceWindowCount: 1, arrows: arrowsOn) == .step(right: true, count: 2), "With a window here too, Go to steps right to the full-screen Space (uuid case ignored)")
        let fromRight = [DesktopSpace(uuid: "D1", index: 1, globalIndex: 1, kind: .user, current: false, ownerProcessID: nil), DesktopSpace(uuid: "FS", index: 2, globalIndex: 2, kind: .fullscreen, current: false, ownerProcessID: 555),
                         DesktopSpace(uuid: "D2", index: 3, globalIndex: 3, kind: .user, current: true, ownerProcessID: nil)]
        require(desktopsFullscreenRoute(spaces: fromRight, target: "FS", fullscreenWindowIndex: nil, currentSpaceWindowCount: 1, arrows: arrowsOn) == .step(right: false, count: 1), "It steps left when the full-screen Space is to the left")
        require(desktopsFullscreenRoute(spaces: fsSpaces, target: "FS", fullscreenWindowIndex: nil, currentSpaceWindowCount: 1, arrows: DesktopsSpaceArrows(left: true, right: false)) == .needsArrowKeys, "Without the shortcut it needs, Go to says which shortcut to turn on")
        require(desktopsFullscreenRoute(spaces: fsSpaces, target: "gone", fullscreenWindowIndex: nil, currentSpaceWindowCount: 0, arrows: arrowsOn) == .notFound, "A Space that has closed is not found")
        let onTarget = fsSpaces.map { DesktopSpace(uuid: $0.uuid, index: $0.index, globalIndex: $0.globalIndex, kind: $0.kind, current: $0.uuid == "FS", ownerProcessID: $0.ownerProcessID) }
        require(desktopsFullscreenRoute(spaces: onTarget, target: "FS", fullscreenWindowIndex: nil, currentSpaceWindowCount: 0, arrows: arrowsOn) == .activate, "Already on that Space: the app is just brought forward")
        let noCurrent = fsSpaces.map { DesktopSpace(uuid: $0.uuid, index: $0.index, globalIndex: $0.globalIndex, kind: $0.kind, current: false, ownerProcessID: $0.ownerProcessID) }
        require(desktopsFullscreenRoute(spaces: noCurrent, target: "FS", fullscreenWindowIndex: nil, currentSpaceWindowCount: 1, arrows: arrowsOn) == .activate, "No current Space on that display (another display is active): activate")

        // ⌃← and ⌃→ ("Move left/right a space") are on unless turned off or rebound; a missing entry is macOS's default, on.
        require(desktopsSpaceArrowShortcuts(nil) == DesktopsSpaceArrows(left: true, right: true), "No saved shortcuts: macOS defaults, both on")
        require(desktopsSpaceArrowShortcuts(["79": ["enabled": false], "81": ["enabled": true, "value": ["parameters": [65535, 124, 8650752]]]]) == DesktopsSpaceArrows(left: false, right: true), "A turned-off shortcut is off")
        require(desktopsSpaceArrowShortcuts(["79": ["enabled": true, "value": ["parameters": [65535, 123, 1572864]]]]).left == false, "A rebound shortcut is not ⌃←, so it is not pressed")
        require(desktopsSpaceArrowShortcuts(["79": ["enabled": true, "value": ["parameters": [65535, 123, 8650752]]]]).left, "Enabled ⌃← is on")

        // Header counts with the right plural.
        require(desktopsCountSubtitle(userCount: 1, fullscreenCount: 1) == "1 desktop · 1 full-screen app", "Singular desktop and app")
        require(desktopsCountSubtitle(userCount: 3, fullscreenCount: 0) == "3 desktops", "No app part without full-screen apps")
        require(desktopsCountSubtitle(userCount: 2, fullscreenCount: 2) == "2 desktops · 2 full-screen apps", "Plural desktops and apps")

        print("macOS desktops logic tests passed: \(passed)")
    }

    static func require(_ condition: Bool, _ message: String) {
        guard condition else {
            fatalError("Assertion failed: \(message)")
        }
        passed += 1
    }
}
