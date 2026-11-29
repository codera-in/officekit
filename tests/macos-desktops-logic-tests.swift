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

        // Banner coalescing.
        var coalescer = BannerCoalescer<String>()
        require(coalescer.request("Writing") == true, "The first switch shows at once")
        require(coalescer.request("Design") == false, "A switch during a banner waits")
        require(coalescer.request("Research") == false, "A second waiting switch replaces the first")
        require(coalescer.pending == "Research", "The pending banner is the latest switch")
        require(coalescer.finish() == "Research", "When the banner ends the latest waiting switch shows")
        require(coalescer.finish() == nil, "With nothing waiting the coalescer goes idle")
        require(coalescer.request("Mail") == true, "After idle a switch shows at once")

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
            displays: parsed?.displays ?? []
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
        let unavailableJSON = desktopReportJSON(DesktopReport(available: false, accessibility: false, shortcuts: [], displays: []), appName: { _ in nil })
        let unavailableObject = unavailableJSON.flatMap { try? JSONSerialization.jsonObject(with: $0) } as? [String: Any]
        require(unavailableObject?["available"] as? Bool == false && (unavailableObject?["displays"] as? [Any])?.isEmpty == true, "An unavailable report has no displays")
        let unresolved = desktopReportJSON(DesktopReport(available: true, accessibility: true, shortcuts: [], displays: parsed?.displays ?? []), appName: { _ in nil })
        let unresolvedSpaces = ((try? JSONSerialization.jsonObject(with: unresolved!)) as? [String: Any])?["displays"] as? [[String: Any]]
        require((unresolvedSpaces?.first?["spaces"] as? [[String: Any]])?[2]["appName"] is NSNull, "An unresolved owner writes a null app name")

        print("macOS desktops logic tests passed: \(passed)")
    }

    static func require(_ condition: Bool, _ message: String) {
        guard condition else {
            fatalError("Assertion failed: \(message)")
        }
        passed += 1
    }
}
