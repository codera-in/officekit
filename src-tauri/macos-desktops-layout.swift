import AppKit

// Layout for the Desktops drawer that the Swift test runner can check without the private
// CoreGraphics calls in macos-desktops.swift.

/// A document view whose origin is its top-left corner, so a short drawer starts at the top of its
/// scroll view instead of below the visible area.
final class DesktopsFlippedView: NSView {
    override var isFlipped: Bool { true }
}

/// Wraps the drawer's stack in a scroll view that states its own size: the stack's full height,
/// capped to the screen (see `desktopsDrawerHeight`); past the cap the drawer scrolls.
/// Without an explicit size, macOS 27 sizes the popover from the scroll view's fitting size, which is
/// zero, and the drawer opened as an empty strip (owner report 2026-12-01).
func desktopsWrapDrawer(_ stack: NSStackView, width: CGFloat, visibleScreenHeight: CGFloat) -> NSScrollView {
    let container = DesktopsFlippedView()
    container.translatesAutoresizingMaskIntoConstraints = false
    container.addSubview(stack)
    NSLayoutConstraint.activate([
        stack.leadingAnchor.constraint(equalTo: container.leadingAnchor),
        stack.trailingAnchor.constraint(equalTo: container.trailingAnchor),
        stack.topAnchor.constraint(equalTo: container.topAnchor),
        stack.bottomAnchor.constraint(equalTo: container.bottomAnchor),
        container.widthAnchor.constraint(equalToConstant: width),
    ])
    let scroll = NSScrollView()
    scroll.hasVerticalScroller = true
    scroll.autohidesScrollers = true
    scroll.scrollerStyle = .overlay
    scroll.drawsBackground = false
    scroll.borderType = .noBorder
    scroll.documentView = container
    NSLayoutConstraint.activate([
        container.leadingAnchor.constraint(equalTo: scroll.contentView.leadingAnchor),
        container.trailingAnchor.constraint(equalTo: scroll.contentView.trailingAnchor),
        container.topAnchor.constraint(equalTo: scroll.contentView.topAnchor),
    ])
    container.layoutSubtreeIfNeeded()
    let height = desktopsDrawerHeight(natural: container.fittingSize.height, visibleScreenHeight: visibleScreenHeight)
    scroll.translatesAutoresizingMaskIntoConstraints = false
    NSLayoutConstraint.activate([
        scroll.widthAnchor.constraint(equalToConstant: width),
        scroll.heightAnchor.constraint(equalToConstant: height),
    ])
    return scroll
}

/// Pins `view` to all four edges of `container`, adding it to the container first. Constraints between
/// views with no common ancestor throw an Objective-C exception, which unwinds into Rust and aborts the app.
func desktopsPin(_ view: NSView, to container: NSView) {
    if view.superview !== container { container.addSubview(view) }
    view.translatesAutoresizingMaskIntoConstraints = false
    NSLayoutConstraint.activate([
        view.leadingAnchor.constraint(equalTo: container.leadingAnchor),
        view.trailingAnchor.constraint(equalTo: container.trailingAnchor),
        view.topAnchor.constraint(equalTo: container.topAnchor),
        view.bottomAnchor.constraint(equalTo: container.bottomAnchor),
    ])
}
