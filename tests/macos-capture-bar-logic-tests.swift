import Foundation

@main
struct MacOSCaptureBarLogicTests {
    static var passed = 0

    static func main() {
        // Detail card 300 x 310 in the bottom-right corner; the resting preview (220 x 138) shares that corner.
        let detail = CGRect(x: 1400, y: 16, width: 300, height: 310)
        let restingCentre = CGPoint(x: 1590, y: 85)

        require(!captureBarPointerLeft(pointer: restingCentre, settlingFrame: detail), "A still pointer on the card mid-animation has not left it")
        require(!captureBarPointerLeft(pointer: CGPoint(x: 1410, y: 300), settlingFrame: detail), "A pointer anywhere on the detail card has not left it")
        require(captureBarPointerLeft(pointer: CGPoint(x: 1390, y: 300), settlingFrame: detail), "A pointer left of the card has left it")
        require(captureBarPointerLeft(pointer: CGPoint(x: 1500, y: 400), settlingFrame: detail), "A pointer above the card has left it")
        require(captureBarPointerLeft(pointer: CGPoint(x: 1700, y: 100), settlingFrame: detail), "A pointer on the far edge counts as outside")

        print("macOS capture bar logic tests passed: \(passed)")
    }

    static func require(_ condition: Bool, _ message: String) {
        guard condition else { fatalError("Assertion failed: \(message)") }
        passed += 1
    }
}
