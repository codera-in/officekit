import Foundation

// Pure logic for the Desktops menu-bar item: parsing macOS's space list and symbolic hotkeys, name
// rules and the JSON the Rust side reads as `SpaceSnapshot`.
// No AppKit, so the Swift test runner compiles this file alone. The private CoreGraphics calls and
// the AppKit drawer live in macos-desktops.swift.

/// Upper bounds. Anything beyond them is dropped, and the list is then marked incomplete, so it can
/// never forget a name.
let desktopsMaxDisplays = 8
let desktopsMaxSpacesPerDisplay = 16
/// The "Switch to Desktop 1…9" shortcuts are keys 118 to 126 in `AppleSymbolicHotKeys`.
let desktopsShortcutCount = 9
let desktopsFirstShortcutKey = 118
/// Virtual key codes for the digits 1 to 9 on a US layout, as stored in a shortcut's parameters.
let desktopsDigitKeyCodes = [18, 19, 20, 21, 23, 22, 26, 28, 25]
/// The ASCII codes of "1" to "9", stored as the character when a shortcut is set by hand.
let desktopsDigitCharacterCodes = (0..<desktopsShortcutCount).map { 49 + $0 }
let desktopsNoCharacterParameter = 65535
let desktopsControlModifierParameter = 262144
/// Names are 1 to 32 Unicode scalars, the count Rust uses too, and the menu-bar item cuts them at 14.
let desktopsMaxNameCharacters = 32
let desktopsMenuBarNameCharacters = 14
/// Full-screen app names are cut to this many scalars before they cross to Rust.
let desktopsMaxAppNameCharacters = 64
/// The largest list or model either way, the same cap Rust uses.
let desktopsMaxPayloadBytes = 64 * 1024

enum DesktopShortcutState: String, Equatable {
    case on
    case off
    case changed
}

enum DesktopSpaceKind: String, Equatable, Decodable {
    /// A numbered desktop (type 0 in the space list).
    case user
    /// A full-screen app space (type 4).
    case fullscreen
}

struct DesktopSpace: Equatable {
    let uuid: String
    /// The "Desktop N" number on its display, counting user desktops only.
    let index: Int
    /// The same number counted across all displays in order. Used when Spaces are shared.
    let globalIndex: Int
    let kind: DesktopSpaceKind
    let current: Bool
    /// The process that owns a full-screen space. The AppKit layer resolves it to an app name.
    let ownerProcessID: Int?
}

struct DesktopDisplay: Equatable {
    /// The CoreGraphics "Display Identifier": a display UUID, or "Main" when Spaces are shared.
    let identifier: String
    let id: String
    let name: String
    let spaces: [DesktopSpace]
}

/// The space list as read from `CGSCopyManagedDisplaySpaces`, after validation and the caps.
/// `complete` is false when a cap cut anything or an unknown space type was skipped.
struct DesktopSnapshot: Equatable {
    let displays: [DesktopDisplay]
    let complete: Bool
}

/// What the reader sends to Rust: the space list plus the two settings the drawer needs.
struct DesktopReport: Equatable {
    let available: Bool
    let accessibility: Bool
    let shortcuts: [DesktopShortcutState]
    let displays: [DesktopDisplay]
    let complete: Bool
}

/// True for the 8-4-4-4-12 hex form, in either case. Matches the Rust validator.
func desktopsIsUUID(_ value: String) -> Bool {
    value.utf8.count == 36 && UUID(uuidString: value) != nil
}

/// The name without the surrounding whitespace, as the drawer saves it.
func desktopsTrimmedName(_ value: String) -> String {
    value.trimmingCharacters(in: .whitespacesAndNewlines)
}

/// The number of Unicode scalars in a name. Rust counts the same way (`chars().count()`).
func desktopsNameLength(_ value: String) -> Int {
    value.unicodeScalars.count
}

/// A name is 1 to 32 Unicode scalars once trimmed, with no control characters. Matches the Rust rule.
func desktopsNameIsValid(_ value: String) -> Bool {
    let trimmed = desktopsTrimmedName(value)
    let length = desktopsNameLength(trimmed)
    guard length >= 1, length <= desktopsMaxNameCharacters else { return false }
    return !trimmed.unicodeScalars.contains { $0.properties.generalCategory == .control }
}

/// The first `count` Unicode scalars of a string.
func desktopsPrefix(_ value: String, _ count: Int) -> String {
    String(String.UnicodeScalarView(value.unicodeScalars.prefix(count)))
}

/// The name the menu-bar item shows: up to 14 scalars, then an ellipsis when cut.
func desktopsMenuBarName(_ name: String) -> String {
    guard desktopsNameLength(name) > desktopsMenuBarNameCharacters else { return name }
    return desktopsPrefix(name, desktopsMenuBarNameCharacters) + "…"
}

/// Parses the array `CGSCopyManagedDisplaySpaces` returns. Wrong types, a missing UUID or a missing
/// display identifier give nil for the whole list, so the caller reports it unavailable (fail-open).
/// Unknown space types are skipped, and every cap that cuts anything marks the list incomplete.
/// Duplicate UUIDs are skipped too.
/// macOS 27 lists a display's first desktop, and the current desktop when it is that one, with an
/// empty uuid (owner's Mac, macOS 27.2.1, 2026-12-01). That desktop gets a stable stand-in so its
/// name and colour persist: the display's own UUID when it has one, else a fixed UUID per display
/// position (the single "Main" list has one display).
func desktopsStandInUUID(displayIdentifier: String, displayNumber: Int) -> String {
    if desktopsIsUUID(displayIdentifier) { return displayIdentifier.uppercased() }
    return String(format: "00000000-0000-4000-8000-%012d", displayNumber)
}

func parseManagedDisplaySpaces(_ raw: Any, activeSpaceID: Int?) -> DesktopSnapshot? {
    guard let rawDisplays = raw as? [Any] else { return nil }
    var complete = rawDisplays.count <= desktopsMaxDisplays
    var displays: [DesktopDisplay] = []
    var globalIndex = 0
    for rawDisplay in rawDisplays.prefix(desktopsMaxDisplays) {
        guard let display = rawDisplay as? [String: Any],
              let identifier = display["Display Identifier"] as? String,
              let rawSpaces = display["Spaces"] as? [Any] else { return nil }
        let currentSpace = display["Current Space"] as? [String: Any]
        let currentUUID = currentSpace?["uuid"] as? String
        let currentManagedID = currentSpace?["ManagedSpaceID"] as? Int
        if rawSpaces.count > desktopsMaxSpacesPerDisplay { complete = false }
        var spaces: [DesktopSpace] = []
        var userCount = 0
        let standIn = desktopsStandInUUID(displayIdentifier: identifier, displayNumber: displays.count + 1)
        for rawSpace in rawSpaces.prefix(desktopsMaxSpacesPerDisplay) {
            guard let space = rawSpace as? [String: Any],
                  let rawUUID = space["uuid"] as? String,
                  let type = space["type"] as? Int else { return nil }
            // Only the empty uuid gets the stand-in; any other malformed uuid still marks the list unreadable.
            let uuid = rawUUID.isEmpty ? standIn : rawUUID
            guard desktopsIsUUID(uuid) else { return nil }
            let lowered = uuid.lowercased()
            if spaces.contains(where: { $0.uuid.lowercased() == lowered }) { continue }
            let kind: DesktopSpaceKind
            switch type {
            case 0: kind = .user
            case 4: kind = .fullscreen
            default:
                complete = false
                continue
            }
            let managedID = (space["ManagedSpaceID"] as? Int) ?? (space["id64"] as? Int)
            let isCurrent: Bool
            if let currentUUID {
                // Compared as macOS listed them, so an empty current uuid matches the empty-uuid desktop.
                isCurrent = currentUUID.lowercased() == rawUUID.lowercased()
            } else if let currentManagedID {
                isCurrent = currentManagedID == managedID
            } else {
                isCurrent = managedID != nil && managedID == activeSpaceID
            }
            let owner = (space["pid"] as? Int)
                ?? ((space["TileLayoutManager"] as? [String: Any])?["pid"] as? Int)
            var index = spaces.count + 1
            var global = 0
            if kind == .user {
                userCount += 1
                globalIndex += 1
                index = userCount
                global = globalIndex
            }
            spaces.append(DesktopSpace(
                uuid: uuid,
                index: index,
                globalIndex: global,
                kind: kind,
                current: isCurrent,
                ownerProcessID: kind == .fullscreen ? owner : nil
            ))
        }
        let number = displays.count + 1
        displays.append(DesktopDisplay(
            identifier: identifier,
            id: "display-\(number)",
            name: "Display \(number)",
            spaces: spaces
        ))
    }
    guard displays.contains(where: { !$0.spaces.isEmpty }) else { return nil }
    return DesktopSnapshot(displays: displays, complete: complete)
}

/// Reads the nine "Switch to Desktop N" shortcuts from the `AppleSymbolicHotKeys` dictionary.
/// A missing entry or `enabled` false is off. Enabled with ⌃N is on. Any other binding is changed.
/// macOS stores the default ⌃N with 65535 as the character, and a ⌃N set by hand with the digit's ASCII code.
func symbolicHotkeyStates(_ plist: Any?) -> [DesktopShortcutState] {
    let hotkeys = plist as? [String: Any]
    return (0..<desktopsShortcutCount).map { position in
        guard let entry = hotkeys?[String(desktopsFirstShortcutKey + position)] as? [String: Any],
              (entry["enabled"] as? Bool) == true else { return .off }
        let value = entry["value"] as? [String: Any]
        let parameters = (value?["parameters"] as? [Any])?.compactMap { $0 as? Int }
        let keyAndModifier = [desktopsDigitKeyCodes[position], desktopsControlModifierParameter]
        let characters = [desktopsNoCharacterParameter, desktopsDigitCharacterCodes[position]]
        let isControlDigit = characters.contains { parameters == [$0] + keyAndModifier }
        return isControlDigit ? .on : .changed
    }
}

/// The owner process ID as `pid_t`, or nil when it does not fit. A value from the private API that does not
/// fit is an unresolved owner, so the app-name lookup never traps on it.
func desktopsOwnerPID(_ processID: Int) -> pid_t? {
    pid_t(exactly: processID)
}

/// The space the drawer keeps clear at the top and bottom of the visible screen: the menu bar's
/// popover arrow and the window's edge.
let desktopsDrawerScreenMargin: CGFloat = 120

/// The popover height for the drawer: its full height when the list fits, else the visible screen less the margin.
func desktopsDrawerHeight(natural: CGFloat, visibleScreenHeight: CGFloat) -> CGFloat {
    min(natural, max(visibleScreenHeight - desktopsDrawerScreenMargin, 0))
}

/// The index of the display the menu-bar item shows: the display whose identifier matches the screen's
/// UUID (case-insensitive). No match, as with the single "Main" list, falls back to the first display.
/// Nil only when there are no displays.
func desktopsDisplayIndex(identifiers: [String], screenUUID: String?) -> Int? {
    guard !identifiers.isEmpty else { return nil }
    if let screenUUID, let index = identifiers.firstIndex(where: { $0.caseInsensitiveCompare(screenUUID) == .orderedSame }) {
        return index
    }
    return 0
}

/// The current space's UUID for each display identifier, for displays that have one.
func desktopsCurrentSpaces(_ displays: [DesktopDisplay]) -> [String: String] {
    var current: [String: String] = [:]
    for display in displays {
        if let space = display.spaces.first(where: \.current) {
            current[display.identifier] = space.uuid.lowercased()
        }
    }
    return current
}

/// The display identifiers whose current space changed between two reads, sorted. A display that was
/// not seen before, or that has no current space in either read, does not count as a switch.
func desktopsSwitchedDisplays(previous: [String: String], current: [String: String]) -> [String] {
    current.compactMap { identifier, uuid -> String? in
        guard let before = previous[identifier], before != uuid else { return nil }
        return identifier
    }.sorted()
}

/// The code `officekit_desktops_go_to` returns: 0 when the ⌃N key was sent, otherwise the first check
/// that failed. Accessibility is checked first, then the number, then the macOS shortcut for it.
/// `shortcutStates` is read only once the number is known to be in range.
func desktopsGoToOutcome(index: Int, trusted: Bool, shortcutStates: () -> [DesktopShortcutState]) -> Int32 {
    guard trusted else { return 2 }
    guard (1...desktopsShortcutCount).contains(index) else { return 3 }
    switch shortcutStates()[index - 1] {
    case .on: return 0
    case .off: return 4
    case .changed: return 5
    }
}

/// The owner process of full-screen space `uuid`, or nil when that space is not a full-screen space in
/// the list or has no owner. Go to reads the list again first, so a space that has closed is not found.
func desktopsFullscreenOwner(uuid: String, in displays: [DesktopDisplay]) -> Int? {
    displays
        .flatMap(\.spaces)
        .first { $0.kind == .fullscreen && $0.uuid.caseInsensitiveCompare(uuid) == .orderedSame }?
        .ownerProcessID
}

/// Of an app's windows, the one to raise: the first that reports itself as full screen.
func desktopsFullscreenWindowIndex(_ fullScreenFlags: [Bool?]) -> Int? {
    fullScreenFlags.firstIndex { $0 == true }
}

/// The Accessibility description macOS gives Mission Control's + button (in the Dock process).
let desktopsAddDesktopButtonDescription = "add desktop"
/// How long New desktop waits for Mission Control to show its + button: tries × interval.
let desktopsAddDesktopTries = 15
let desktopsAddDesktopPollSeconds = 0.1
/// Nodes and depth the Dock's Accessibility tree is searched to, so a changed tree cannot stall the drawer.
let desktopsAddDesktopMaxNodes = 2_000
let desktopsAddDesktopMaxDepth = 8

/// True for Mission Control's + button. Role and description, in any case.
func desktopsIsAddDesktopButton(role: String, description: String) -> Bool {
    role == "AXButton" && description.lowercased() == desktopsAddDesktopButtonDescription
}

/// Whether Mission Control is showing, from the roles of the Dock's top-level elements: the Dock alone is
/// one list; Mission Control adds a group. Used so Escape is pressed only to close Mission Control.
func desktopsMissionControlIsOpen(childRoles: [String]) -> Bool {
    childRoles.contains("AXGroup")
}

/// The user desktop in `after` that was not in `before`: the one New desktop added. A new full-screen app
/// is not counted.
func desktopsNewSpaceUUID(before: Set<String>, after: [DesktopSpace]) -> String? {
    after.first { $0.kind == .user && !before.contains($0.uuid) }?.uuid
}

/// Whether "Move left a space" (⌃←) and "Move right a space" (⌃→) are on. Go to presses them to reach a
/// full-screen Space it cannot raise directly.
struct DesktopsSpaceArrows: Equatable {
    let left: Bool
    let right: Bool
}

/// The symbolic hotkey ids, key codes and modifier for ⌃← and ⌃→. Arrow keys carry the function-key flag too.
let desktopsMoveLeftSpaceKey = 79
let desktopsMoveRightSpaceKey = 81
let desktopsLeftArrowKeyCode = 123
let desktopsRightArrowKeyCode = 124
let desktopsControlArrowModifierParameter = 8_650_752

/// Reads ⌃← and ⌃→ from `AppleSymbolicHotKeys`. Unlike ⌃N, these are on by default, so a missing entry is on.
/// Turned off, or rebound to anything but ⌃arrow, is off: Go to will not press a key that does something else.
func desktopsSpaceArrowShortcuts(_ plist: Any?) -> DesktopsSpaceArrows {
    let hotkeys = plist as? [String: Any]
    func isOn(_ id: Int, keyCode: Int) -> Bool {
        guard let entry = hotkeys?[String(id)] as? [String: Any] else { return true }
        guard (entry["enabled"] as? Bool) == true else { return false }
        let value = entry["value"] as? [String: Any]
        guard let parameters = (value?["parameters"] as? [Any])?.compactMap({ $0 as? Int }) else { return true }
        return parameters.count == 3 && parameters[1] == keyCode && parameters[2] == desktopsControlArrowModifierParameter
    }
    return DesktopsSpaceArrows(left: isOn(desktopsMoveLeftSpaceKey, keyCode: desktopsLeftArrowKeyCode),
                               right: isOn(desktopsMoveRightSpaceKey, keyCode: desktopsRightArrowKeyCode))
}

/// How Go to reaches a full-screen app's Space.
enum DesktopsFullscreenRoute: Equatable {
    /// Accessibility lists the full-screen window: raise it (the window at this index).
    case raise(Int)
    /// Activate the app. With no window on this desktop, macOS switches to the Space that holds its window.
    case activate
    /// Press ⌃→ (right) or ⌃← `count` times to walk to the Space.
    case step(right: Bool, count: Int)
    /// The shortcut the walk needs is off or rebound.
    case needsArrowKeys
    /// The Space is no longer in the list.
    case notFound
}

/// Picks the route. Accessibility only lists windows on the current Space, so the full-screen window is
/// usually missing when Go to is pressed from another desktop; `currentSpaceWindowCount` is how many windows it
/// did list. `spaces` is the target's display in Mission Control order.
func desktopsFullscreenRoute(
    spaces: [DesktopSpace],
    target: String,
    fullscreenWindowIndex: Int?,
    currentSpaceWindowCount: Int,
    arrows: DesktopsSpaceArrows
) -> DesktopsFullscreenRoute {
    guard let targetPosition = spaces.firstIndex(where: { $0.kind == .fullscreen && $0.uuid.caseInsensitiveCompare(target) == .orderedSame }) else {
        return .notFound
    }
    if let fullscreenWindowIndex { return .raise(fullscreenWindowIndex) }
    // No window of the app on this desktop: activating it is a single switch to its Space.
    guard currentSpaceWindowCount > 0, let currentPosition = spaces.firstIndex(where: \.current), currentPosition != targetPosition else {
        return .activate
    }
    // A window here too: activating would stay here, so walk to the Space instead.
    let right = targetPosition > currentPosition
    guard right ? arrows.right : arrows.left else { return .needsArrowKeys }
    return .step(right: right, count: abs(targetPosition - currentPosition))
}

/// The drawer's subtitle for one display: "1 desktop", "3 desktops · 1 full-screen app".
func desktopsCountSubtitle(userCount: Int, fullscreenCount: Int) -> String {
    let desktops = userCount == 1 ? "1 desktop" : "\(userCount) desktops"
    guard fullscreenCount > 0 else { return desktops }
    let apps = fullscreenCount == 1 ? "1 full-screen app" : "\(fullscreenCount) full-screen apps"
    return desktops + " · " + apps
}

/// The one notice the drawer shows at most. Accessibility wins when it is missing, and the shortcut
/// notice lists the desktops (1 to 9) whose shortcut is off or changed.
enum DesktopsNotice: Equatable {
    case none
    case accessibility
    case shortcuts(off: [Int], changed: [Int])
}

func desktopsNotice(accessibility: Bool, userCount: Int, shortcuts: [DesktopShortcutState]) -> DesktopsNotice {
    if !accessibility { return .accessibility }
    let numbers = Array(1...max(min(userCount, desktopsShortcutCount), 1)).filter { $0 <= userCount }
    let off = numbers.filter { shortcuts.indices.contains($0 - 1) && shortcuts[$0 - 1] == .off }
    let changed = numbers.filter { shortcuts.indices.contains($0 - 1) && shortcuts[$0 - 1] == .changed }
    if off.isEmpty && changed.isEmpty { return .none }
    return .shortcuts(off: off, changed: changed)
}

/// The app name a full-screen space carries to Rust: capped at 64 scalars.
func desktopsCappedAppName(_ name: String) -> String {
    desktopsPrefix(name, desktopsMaxAppNameCharacters)
}

/// The JSON Rust reads as `SpaceSnapshot`: camelCase keys, and `appName` is null unless the
/// full-screen owner resolves to a name. Returns nil only if JSON encoding fails.
func desktopReportJSON(_ report: DesktopReport, appName: (Int) -> String?) -> Data? {
    let displays: [[String: Any]] = report.displays.map { display in
        let spaces: [[String: Any]] = display.spaces.map { space in
            var owner: Any = NSNull()
            if let pid = space.ownerProcessID, let name = appName(pid) {
                owner = desktopsCappedAppName(name)
            }
            return [
                "uuid": space.uuid,
                "index": space.index,
                "globalIndex": space.globalIndex,
                "kind": space.kind.rawValue,
                "current": space.current,
                "appName": owner,
            ]
        }
        return ["identifier": display.identifier, "id": display.id, "name": display.name, "spaces": spaces]
    }
    let root: [String: Any] = [
        "available": report.available,
        "accessibility": report.accessibility,
        "complete": report.complete,
        "shortcuts": report.shortcuts.map(\.rawValue),
        "displays": displays,
    ]
    return try? JSONSerialization.data(withJSONObject: root)
}
