import Foundation

// Pure logic for the Desktops menu-bar item: parsing macOS's space list and symbolic hotkeys, the
// banner coalescing state machine, name rules and the JSON the Rust side reads as `SpaceSnapshot`.
// No AppKit, so the Swift test runner compiles this file alone. The private CoreGraphics calls and
// the AppKit drawer live in macos-desktops.swift.

/// Upper bounds. Anything beyond them is dropped, so an unexpected list cannot grow the model.
let desktopsMaxDisplays = 8
let desktopsMaxSpacesPerDisplay = 16
/// The "Switch to Desktop 1…9" shortcuts are keys 118 to 126 in `AppleSymbolicHotKeys`.
let desktopsShortcutCount = 9
let desktopsFirstShortcutKey = 118
/// Virtual key codes for the digits 1 to 9 on a US layout, as stored in a shortcut's parameters.
let desktopsDigitKeyCodes = [18, 19, 20, 21, 23, 22, 26, 28, 25]
let desktopsNoCharacterParameter = 65535
let desktopsControlModifierParameter = 262144
/// Names are 1 to 32 characters, and the menu-bar item cuts them at this many.
let desktopsMaxNameCharacters = 32
let desktopsMenuBarNameCharacters = 14

enum DesktopShortcutState: String, Equatable {
    case on
    case off
    case changed
}

enum DesktopSpaceKind: String, Equatable {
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
struct DesktopSnapshot: Equatable {
    let displays: [DesktopDisplay]
}

/// What the reader sends to Rust: the space list plus the two settings the drawer needs.
struct DesktopReport: Equatable {
    let available: Bool
    let accessibility: Bool
    let shortcuts: [DesktopShortcutState]
    let displays: [DesktopDisplay]
}

/// True for the 8-4-4-4-12 hex form, in either case. Matches the Rust validator.
func desktopsIsUUID(_ value: String) -> Bool {
    let bytes = Array(value.utf8)
    guard bytes.count == 36 else { return false }
    for (offset, byte) in bytes.enumerated() {
        if [8, 13, 18, 23].contains(offset) {
            guard byte == UInt8(ascii: "-") else { return false }
        } else {
            let isHex = (byte >= 48 && byte <= 57) || (byte >= 65 && byte <= 70) || (byte >= 97 && byte <= 102)
            guard isHex else { return false }
        }
    }
    return true
}

/// A name is 1 to 32 characters once trimmed, with no control characters. Matches the Rust rule.
func desktopsNameIsValid(_ value: String) -> Bool {
    let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
    let length = trimmed.count
    guard length >= 1, length <= desktopsMaxNameCharacters else { return false }
    return !trimmed.unicodeScalars.contains { $0.properties.generalCategory == .control }
}

/// The name the menu-bar item shows: up to 14 characters, then an ellipsis when cut.
func desktopsMenuBarName(_ name: String) -> String {
    guard name.count > desktopsMenuBarNameCharacters else { return name }
    return String(name.prefix(desktopsMenuBarNameCharacters)) + "…"
}

/// Parses the array `CGSCopyManagedDisplaySpaces` returns. Wrong types, a missing UUID or a missing
/// display identifier give nil for the whole list, so the caller reports it unavailable (fail-open).
/// Unknown space types are skipped. Duplicate UUIDs are skipped too.
func parseManagedDisplaySpaces(_ raw: Any, activeSpaceID: Int?) -> DesktopSnapshot? {
    guard let rawDisplays = raw as? [Any] else { return nil }
    var displays: [DesktopDisplay] = []
    var globalIndex = 0
    for rawDisplay in rawDisplays.prefix(desktopsMaxDisplays) {
        guard let display = rawDisplay as? [String: Any],
              let identifier = display["Display Identifier"] as? String,
              let rawSpaces = display["Spaces"] as? [Any] else { return nil }
        let currentSpace = display["Current Space"] as? [String: Any]
        let currentUUID = currentSpace?["uuid"] as? String
        let currentManagedID = currentSpace?["ManagedSpaceID"] as? Int
        var spaces: [DesktopSpace] = []
        var userCount = 0
        for rawSpace in rawSpaces.prefix(desktopsMaxSpacesPerDisplay) {
            guard let space = rawSpace as? [String: Any],
                  let uuid = space["uuid"] as? String, desktopsIsUUID(uuid),
                  let type = space["type"] as? Int else { return nil }
            let lowered = uuid.lowercased()
            if spaces.contains(where: { $0.uuid.lowercased() == lowered }) { continue }
            let kind: DesktopSpaceKind
            switch type {
            case 0: kind = .user
            case 4: kind = .fullscreen
            default: continue
            }
            let managedID = (space["ManagedSpaceID"] as? Int) ?? (space["id64"] as? Int)
            let isCurrent: Bool
            if let currentUUID {
                isCurrent = currentUUID.lowercased() == lowered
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
    return DesktopSnapshot(displays: displays)
}

/// Reads the nine "Switch to Desktop N" shortcuts from the `AppleSymbolicHotKeys` dictionary.
/// A missing entry or `enabled` false is off. Enabled with exactly ⌃N is on. Any other binding is changed.
func symbolicHotkeyStates(_ plist: Any?) -> [DesktopShortcutState] {
    let hotkeys = plist as? [String: Any]
    return (0..<desktopsShortcutCount).map { position in
        guard let entry = hotkeys?[String(desktopsFirstShortcutKey + position)] as? [String: Any],
              (entry["enabled"] as? Bool) == true else { return .off }
        let value = entry["value"] as? [String: Any]
        let parameters = (value?["parameters"] as? [Any])?.compactMap { $0 as? Int }
        let expected = [
            desktopsNoCharacterParameter,
            desktopsDigitKeyCodes[position],
            desktopsControlModifierParameter,
        ]
        return parameters == expected ? .on : .changed
    }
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

/// Keeps one banner on screen at a time. A switch while one shows replaces any waiting switch, so a
/// quick run of switches shows only the last one.
struct BannerCoalescer<Item> {
    private(set) var showing: Item?
    private(set) var pending: Item?

    /// True when the item should appear now. Otherwise it waits and replaces any older pending item.
    mutating func request(_ item: Item) -> Bool {
        if showing == nil {
            showing = item
            return true
        }
        pending = item
        return false
    }

    /// Called when the shown banner has finished. Returns the next item to show, if one waits.
    mutating func finish() -> Item? {
        showing = pending
        pending = nil
        return showing
    }
}

/// The JSON Rust reads as `SpaceSnapshot`: camelCase keys, and `appName` is null unless the
/// full-screen owner resolves to a name. Returns nil only if JSON encoding fails.
func desktopReportJSON(_ report: DesktopReport, appName: (Int) -> String?) -> Data? {
    let displays: [[String: Any]] = report.displays.map { display in
        let spaces: [[String: Any]] = display.spaces.map { space in
            var owner: Any = NSNull()
            if let pid = space.ownerProcessID, let name = appName(pid) {
                owner = name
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
        return ["id": display.id, "name": display.name, "spaces": spaces]
    }
    let root: [String: Any] = [
        "available": report.available,
        "accessibility": report.accessibility,
        "shortcuts": report.shortcuts.map(\.rawValue),
        "displays": displays,
    ]
    return try? JSONSerialization.data(withJSONObject: root)
}
