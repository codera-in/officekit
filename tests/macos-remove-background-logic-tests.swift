import Foundation

@main
struct MacOSRemoveBackgroundLogicTests {
    static var passed = 0

    static func main() {
        // Unsupported OS: Vision's foreground mask starts at macOS 14.
        require(!removeBackgroundSupported(majorVersion: 13), "macOS 13 is unsupported")
        require(removeBackgroundSupported(majorVersion: 14) && removeBackgroundSupported(majorVersion: 26), "macOS 14 and later are supported")
        require(removeBackgroundMessage(.unsupportedOS) == "Needs macOS 14", "The older-system message is Needs macOS 14")

        // Input validation: bounded bytes and pixels, no zero or overflowing sizes.
        require(removeBackgroundValidateInput(byteCount: 1, width: 1, height: 1) == nil, "A one-pixel image is accepted")
        require(removeBackgroundValidateInput(byteCount: removeBackgroundMaxImageBytes, width: 8000, height: 5000) == nil, "64 MiB and 40 million pixels are accepted")
        require(removeBackgroundValidateInput(byteCount: 0, width: 10, height: 10) == .invalidInput, "Empty input is refused")
        require(removeBackgroundValidateInput(byteCount: removeBackgroundMaxImageBytes + 1, width: 10, height: 10) == .invalidInput, "Input over 64 MiB is refused")
        require(removeBackgroundValidateInput(byteCount: 10, width: 8001, height: 5000) == .invalidInput, "More than 40 million pixels is refused")
        require(removeBackgroundValidateInput(byteCount: 10, width: 0, height: 10) == .invalidInput && removeBackgroundValidateInput(byteCount: 10, width: 10, height: -1) == .invalidInput, "Zero and negative sizes are refused")
        require(removeBackgroundValidateInput(byteCount: 10, width: Int.max, height: 2) == .invalidInput, "An overflowing size is refused without trapping")

        // No subject, one subject, several subjects.
        require(removeBackgroundClassify(subjectIDs: []) == .none, "No ids means no subject")
        require(removeBackgroundClassify(subjectIDs: [0, 256, -3]) == .none, "Ids outside 1 to 255 are not subjects")
        require(removeBackgroundClassify(subjectIDs: [2]) == .single(2), "One id is a single subject")
        require(removeBackgroundClassify(subjectIDs: [3, 1, 3, 2]) == .multiple([1, 2, 3]), "Several subjects are sorted and de-duplicated")
        require(removeBackgroundClassify(subjectIDs: Array(1...200)).multipleCount == removeBackgroundMaxSubjects, "A runaway result is capped at 32 subjects")
        require(removeBackgroundMessage(.noSubject).hasPrefix("No subject found"), "No subject has its own message")

        // Which subjects to keep.
        require(removeBackgroundNormalizedKeep([2, 1, 2], available: [1, 2, 3]) == [1, 2], "Keep is de-duplicated and sorted")
        require(removeBackgroundNormalizedKeep([], available: [1, 2]) == nil, "Keeping nothing is refused")
        require(removeBackgroundNormalizedKeep([4], available: [1, 2, 3]) == nil, "An unknown subject is refused")
        require(removeBackgroundNormalizedKeep(Array(repeating: 1, count: 33), available: [1]) == nil, "More than 32 requested ids are refused")

        // The subject map is bounded and keeps its shape.
        require(removeBackgroundLabelMapSize(width: 800, height: 600) == (800, 600), "A small image keeps its size")
        require(removeBackgroundLabelMapSize(width: 4096, height: 2048) == (1024, 512), "A large image scales to 1024 on its long side")
        require(removeBackgroundLabelMapSize(width: 40_000, height: 1) == (1024, 1), "A thin image never scales to zero")
        require(removeBackgroundLabelMapSize(width: 0, height: 5) == (0, 0), "A degenerate size stays empty")

        // The chosen background.
        require(removeBackgroundParseFill("none") == .transparent, "none is transparent")
        require(removeBackgroundParseFill("#FFFFFF") == .colour(red: 255, green: 255, blue: 255), "White parses")
        require(removeBackgroundParseFill("#1f6feb") == .colour(red: 31, green: 111, blue: 235), "Lower case parses")
        require(removeBackgroundParseFill("#12345") == nil && removeBackgroundParseFill("123456") == nil && removeBackgroundParseFill("#12345G") == nil && removeBackgroundParseFill("red") == nil, "Anything else is refused")
        require(removeBackgroundParseFill("#１２３４５６") == nil, "Full-width digits are refused")

        print("macos-remove-background-logic-tests: \(passed) checks passed")
    }

    static func require(_ condition: @autoclosure () -> Bool, _ message: String) {
        guard condition() else {
            FileHandle.standardError.write(Data("FAILED: \(message)\n".utf8))
            exit(1)
        }
        passed += 1
    }
}

private extension RemoveBackgroundSubjects {
    var multipleCount: Int {
        if case .multiple(let ids) = self { return ids.count }
        return 0
    }
}
