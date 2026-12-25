import AppKit

// The small faces of the menu bar, its panels and the launcher's widgets. Each item's own face comes as a picture from
// the window (`face` in ui/data/menubar.js); the battery's is drawn here.

/// The colour for a tone the logic layer accepted, or nil when the drawer did not ask for one. Fills and dots only.
func drawerColor(_ tone: String?) -> NSColor? {
    switch tone {
    case "blue": return OfficeKitGlassInk.accentFill
    case "orange": return .systemOrange
    case "red": return .systemRed
    case "grey": return .systemGray
    case "teal": return .systemTeal
    case "violet": return .systemIndigo
    case "green": return .systemGreen
    case "yellow": return .systemYellow
    case "sky": return NSColor(srgbRed: 0.25, green: 0.55, blue: 1, alpha: 1) // the window's --mbw-blue; the accent stays indigo
    case "purple": return .systemPurple
    default: return nil
    }
}

/// An item's face (`menuBarFace`), in the ink of the appearance it is drawn in.
func drawMenuFace(_ face: String, ink: NSColor, in rect: NSRect) {
    let color = ink.usingColorSpace(.sRGB) ?? .black
    NSImage(data: menuBarFace(face, ink: (color.redComponent, color.greenComponent, color.blueComponent)))?.draw(in: rect)
}

func menuFaceSize(_ face: String) -> NSSize {
    NSImage(data: menuBarFace(face, ink: (0, 0, 0)))?.size ?? .zero
}

func batteryBuddySize(_ mood: String?) -> NSSize {
    NSSize(width: mood == "fast" ? 34 : mood == nil || mood == "battery" || mood == "low" || mood == "empty" ? 28 : 32, height: 16)
}

/// The battery with a face: the outline fills with the charge, the face and the colour say how it is going. The window
/// draws the same picture (mbBuddy in ui/proto/polish.js, whose 35 by 16 box this follows): change both together.
func drawBatteryBuddy(_ level: Double, _ mood: String?, at origin: NSPoint, scale: CGFloat = 1, ink: NSColor, tint: NSColor?) {
    NSGraphicsContext.saveGraphicsState()
    defer { NSGraphicsContext.restoreGraphicsState() }
    let turn = NSAffineTransform()
    turn.translateX(by: origin.x, yBy: origin.y + 16 * scale)
    turn.scaleX(by: scale, yBy: -scale)
    turn.concat()
    let mark = tint ?? ink

    func fill(_ rect: NSRect, _ radius: CGFloat, _ color: NSColor) {
        color.setFill()
        NSBezierPath(roundedRect: rect, xRadius: radius, yRadius: radius).fill()
    }
    func dot(_ x: CGFloat, _ y: CGFloat, _ width: CGFloat, _ height: CGFloat) {
        ink.setFill()
        NSBezierPath(ovalIn: NSRect(x: x - width / 2, y: y - height / 2, width: width, height: height)).fill()
    }
    func stroke(_ color: NSColor, _ build: (NSBezierPath) -> Void) {
        let path = NSBezierPath()
        path.lineWidth = 1.3
        path.lineCapStyle = .round
        path.lineJoinStyle = .round
        build(path)
        color.setStroke()
        path.stroke()
    }
    /// A line bent by `bend` in its middle; down is positive.
    func curve(_ x: CGFloat, _ y: CGFloat, _ width: CGFloat, _ bend: CGFloat) {
        stroke(ink) { path in
            path.move(to: NSPoint(x: x, y: y))
            path.curve(to: NSPoint(x: x + width, y: y), controlPoint1: NSPoint(x: x + width / 3, y: y + bend * 2 / 3),
                       controlPoint2: NSPoint(x: x + width * 2 / 3, y: y + bend * 2 / 3))
        }
    }
    func bolt(_ x: CGFloat) {
        let path = NSBezierPath()
        for (index, point) in [(3.4, 0.0), (0, 5), (2.3, 5), (1.6, 9), (5.2, 3.8), (2.9, 3.8)].enumerated() {
            let at = NSPoint(x: x + point.0, y: 3.5 + point.1)
            if index == 0 { path.move(to: at) } else { path.line(to: at) }
        }
        path.close()
        mark.setFill()
        path.fill()
    }

    fill(NSRect(x: 2.6, y: 3.1, width: max(1.5, 20.8 * CGFloat(min(100, max(0, level))) / 100), height: 9.8), 2.4,
         mark.withAlphaComponent(tint == nil ? 0.32 : 0.72))
    let shell = NSBezierPath(roundedRect: NSRect(x: 1, y: 1.5, width: 24, height: 13), xRadius: 3.9, yRadius: 3.9)
    shell.lineWidth = 1.2
    ink.withAlphaComponent(0.75).setStroke()
    shell.stroke()

    switch mood {
    case "holding":
        curve(7.6, 7.3, 2.8, 1.3); curve(15.6, 7.3, 2.8, 1.3)
    case "full":
        curve(7.6, 7.7, 2.8, -1.9); curve(15.6, 7.7, 2.8, -1.9)
    case "empty":
        for x: CGFloat in [8, 16] {
            stroke(ink) { path in
                path.move(to: NSPoint(x: x, y: 6)); path.line(to: NSPoint(x: x + 2, y: 8))
                path.move(to: NSPoint(x: x + 2, y: 6)); path.line(to: NSPoint(x: x, y: 8))
            }
        }
    default:
        let size: CGFloat = mood == "fast" ? 3 : 2.3
        dot(9, 7, size, size); dot(17, 7, size, size)
    }
    switch mood {
    case "fast": dot(13, 10, 3.4, 3)
    case "holding": curve(12.3, 10.3, 1.4, 0)
    case "slow": curve(11.4, 10.3, 3.2, 0)
    case "low", "empty": curve(11.2, 11, 3.6, -1.6)
    default: curve(10.9, 9.5, 4.2, 2.1)
    }
    switch mood {
    case "charging", "slow": bolt(26.3)
    case "fast": bolt(25.6); bolt(29)
    case "holding":
        stroke(mark) { path in
            path.move(to: NSPoint(x: 27, y: 4.5)); path.line(to: NSPoint(x: 30.4, y: 4.5))
            path.line(to: NSPoint(x: 27, y: 8.5)); path.line(to: NSPoint(x: 30.4, y: 8.5))
        }
    case "full":
        let star = NSBezierPath()
        for (index, point) in [(0.0, -4.2), (1.1, -1.1), (4.2, 0), (1.1, 1.1), (0, 4.2), (-1.1, 1.1), (-4.2, 0), (-1.1, -1.1)].enumerated() {
            let at = NSPoint(x: 28.6 + point.0 * 0.75, y: 7.7 + point.1 * 0.95)
            if index == 0 { star.move(to: at) } else { star.line(to: at) }
        }
        star.close()
        mark.setFill()
        star.fill()
    default: fill(NSRect(x: 26.3, y: 5.8, width: 1.7, height: 4.4), 0.85, ink.withAlphaComponent(0.6))
    }
}
