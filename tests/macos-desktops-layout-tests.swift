import AppKit

// The Desktops drawer must tell the popover its real size. Before this check existed the scroll view
// reported a fitting height of zero and macOS 27 opened the drawer as an empty strip.
@main
struct MacOSDesktopsLayoutTests {
    static var passed = 0

    static func stack(lines: Int) -> NSStackView {
        let stack = NSStackView()
        stack.orientation = .vertical
        stack.alignment = .width
        stack.spacing = 8
        stack.translatesAutoresizingMaskIntoConstraints = false
        stack.edgeInsets = NSEdgeInsets(top: 12, left: 14, bottom: 12, right: 14)
        for index in 0..<lines {
            let field = NSTextField(wrappingLabelWithString: "Line \(index): this version of macOS is not sharing its desktop list with OfficeKit.")
            field.preferredMaxLayoutWidth = 292
            stack.addArrangedSubview(field)
        }
        return stack
    }

    static func main() {
        _ = NSApplication.shared

        let short = desktopsWrapDrawer(stack(lines: 2), width: 320, visibleScreenHeight: 2000)
        let natural = short.documentView?.fittingSize.height ?? 0
        require(natural > 40, "The drawer content has a real height")
        require(short.fittingSize.width == 320, "The scroll view states the drawer width")
        require(short.fittingSize.height == natural, "The scroll view states the full content height, never zero")
        require(short.documentView?.isFlipped == true, "The content starts at the top of the drawer")

        let capped = desktopsWrapDrawer(stack(lines: 40), width: 320, visibleScreenHeight: 600)
        require(capped.fittingSize.height == 600 - desktopsDrawerScreenMargin, "A long drawer is capped to the screen and scrolls")
        require((capped.documentView?.fittingSize.height ?? 0) > capped.fittingSize.height, "The capped drawer's content is taller than its window")

        // Every line starts at the left edge and a row's last view ends at the right one (the panel hugged the right side, 2026-12-24).
        let lines = stack(lines: 0)
        let title = NSTextField(labelWithString: "Desktops"), here = NSTextField(labelWithString: "Here"), short2 = NSTextField(labelWithString: "Short")
        let button = NSButton(title: "Open", target: nil, action: nil)
        let row1 = desktopsRow([title], trailing: [here])
        [row1, short2, button].forEach(lines.addArrangedSubview)
        desktopsFillWidth(lines)
        let filled = desktopsWrapDrawer(lines, width: 320, visibleScreenHeight: 2000)
        filled.frame = NSRect(origin: .zero, size: filled.fittingSize)
        filled.layoutSubtreeIfNeeded()
        func edges(_ view: NSView) -> (CGFloat, CGFloat) {
            let frame = view.convert(view.alignmentRect(forFrame: view.bounds), to: lines)
            return (frame.minX, frame.maxX)
        }
        require(abs(edges(title).0 - 14) < 3 && abs(edges(short2).0 - 14) < 3 && abs(edges(button).0 - 14) < 8, "Every line starts at the left edge")
        require(abs(edges(here).1 - 306) < 3, "A row's last view ends at the right edge")
        require(edges(button).1 < 160, "A button keeps its own width")

        // A row pinned to a container it is not yet in: constraints between views with no common ancestor
        // throw an Objective-C exception, which aborted the app when the drawer opened (v1.0.145). Without
        // the fix this run ends in that exception instead of reaching the checks.
        let row = NSView()
        let container = NSView()
        desktopsPin(row, to: container)
        require(row.superview === container, "Pinning adds the row to its container first")
        require(container.constraints.count == 4, "The row is pinned on all four edges")
        desktopsPin(row, to: container)
        require(container.subviews.count == 1, "Pinning again does not add the row twice")

        print("macOS desktops layout tests passed: \(passed)")
    }

    static func require(_ condition: Bool, _ message: String) {
        guard condition else {
            fatalError("Assertion failed: \(message)")
        }
        passed += 1
    }
}
