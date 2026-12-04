import Foundation

// Remove background (UI item 7): the pure rules the native Vision code follows. Nothing here touches
// Vision, AppKit or the file system, so tests/macos-remove-background-logic-tests.swift compiles it alone.

let removeBackgroundMaxImageBytes = 64 * 1024 * 1024
let removeBackgroundMaxPixels = 40_000_000
let removeBackgroundMaxSubjects = 32
let removeBackgroundMinimumMajorVersion = 14
/// The subject map the editor draws and hit-tests is at most this many pixels on its long side.
let removeBackgroundLabelMapSide = 1024

/// Status codes shared with Rust (`src/remove_background.rs`).
enum RemoveBackgroundStatus: Int32 {
    case ok = 0
    case invalidInput = 1
    case unsupportedOS = 2
    case noSubject = 3
    case failed = 4
}

/// The words the user sees for each outcome. Never includes file names or image content.
func removeBackgroundMessage(_ status: RemoveBackgroundStatus) -> String {
    switch status {
    case .ok: return ""
    case .invalidInput: return "Choose an image up to 64 MiB and 40 million pixels."
    case .unsupportedOS: return "Needs macOS 14"
    case .noSubject: return "No subject found. Try an image with a clear person, animal or object."
    case .failed: return "The background could not be removed. Your image is unchanged."
    }
}

/// Vision's foreground mask needs macOS 14 or later.
func removeBackgroundSupported(majorVersion: Int) -> Bool {
    majorVersion >= removeBackgroundMinimumMajorVersion
}

/// Rejects empty, oversized or degenerate input. Returns nil when the image may be processed.
func removeBackgroundValidateInput(byteCount: Int, width: Int, height: Int) -> RemoveBackgroundStatus? {
    guard byteCount > 0, byteCount <= removeBackgroundMaxImageBytes else { return .invalidInput }
    guard width > 0, height > 0 else { return .invalidInput }
    // Divide instead of multiplying so a huge side cannot overflow.
    guard width <= removeBackgroundMaxPixels / height else { return .invalidInput }
    return nil
}

/// What Vision found: nothing, one subject, or several the user can keep or drop.
enum RemoveBackgroundSubjects: Equatable {
    case none
    case single(Int)
    case multiple([Int])
}

/// Sorts and de-duplicates the subject ids Vision reports, drops ids that do not fit a map byte (1 to 255)
/// and caps the list, so a runaway result cannot reach the UI.
func removeBackgroundClassify(subjectIDs: [Int]) -> RemoveBackgroundSubjects {
    let valid = Array(Set(subjectIDs.filter { $0 >= 1 && $0 <= 255 })).sorted().prefix(removeBackgroundMaxSubjects)
    switch valid.count {
    case 0: return .none
    case 1: return .single(valid[valid.startIndex])
    default: return .multiple(Array(valid))
    }
}

/// The subjects to keep: a non-empty set of ids that all exist. Returns nil for an empty, unknown or
/// over-long request so the caller refuses it instead of guessing.
func removeBackgroundNormalizedKeep(_ requested: [Int], available: [Int]) -> [Int]? {
    guard !requested.isEmpty, requested.count <= removeBackgroundMaxSubjects else { return nil }
    let unique = Set(requested)
    guard unique.isSubset(of: Set(available)) else { return nil }
    return unique.sorted()
}

/// The size of the subject map: the image scaled down so its long side is at most 1024, never up, never 0.
func removeBackgroundLabelMapSize(width: Int, height: Int) -> (width: Int, height: Int) {
    guard width > 0, height > 0 else { return (0, 0) }
    let longSide = max(width, height)
    guard longSide > removeBackgroundLabelMapSide else { return (width, height) }
    let scale = Double(removeBackgroundLabelMapSide) / Double(longSide)
    return (max(1, Int((Double(width) * scale).rounded())), max(1, Int((Double(height) * scale).rounded())))
}

/// The background the user chose: transparent, or one opaque colour (white is just a colour).
enum RemoveBackgroundFill: Equatable {
    case transparent
    case colour(red: UInt8, green: UInt8, blue: UInt8)
}

/// Parses "none" or "#RRGGBB" (case-insensitive). Anything else is nil.
func removeBackgroundParseFill(_ text: String) -> RemoveBackgroundFill? {
    if text == "none" { return .transparent }
    let scalars = Array(text.unicodeScalars)
    guard scalars.count == 7, scalars[0] == "#" else { return nil }
    var channels: [UInt8] = []
    var index = 1
    while index < 7 {
        guard let high = hexDigit(scalars[index]), let low = hexDigit(scalars[index + 1]) else { return nil }
        channels.append(UInt8(high * 16 + low))
        index += 2
    }
    return .colour(red: channels[0], green: channels[1], blue: channels[2])
}

private func hexDigit(_ scalar: Unicode.Scalar) -> Int? {
    switch scalar {
    case "0"..."9": return Int(scalar.value) - 48
    case "a"..."f": return Int(scalar.value) - 87
    case "A"..."F": return Int(scalar.value) - 55
    default: return nil
    }
}
