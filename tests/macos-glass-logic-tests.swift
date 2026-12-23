import Foundation

@main
struct MacOSGlassLogicTests {
    static var passed = 0

    static func main() {
        // Levels: the settings codes, an unknown code, and Reduce Transparency.
        require(officeKitGlassLevel(code: 0) == .clear, "0 is Clear")
        require(officeKitGlassLevel(code: 1) == .tinted, "1 is Tinted")
        require(officeKitGlassLevel(code: 2) == .solid, "2 is Solid")
        require(officeKitGlassLevel(code: 7) == .clear, "An unknown code is the default, Clear")
        require(officeKitGlassLevel(code: -1) == .clear, "A negative code is the default, Clear")
        require(OfficeKitGlassLevel.allCases.map(\.name) == ["clear", "tinted", "solid"], "The names match the settings file")
        for level in OfficeKitGlassLevel.allCases {
            require(officeKitGlassEffectiveLevel(level, reduceTransparency: true) == .solid, "Reduce Transparency makes \(level.name) solid")
            require(officeKitGlassEffectiveLevel(level, reduceTransparency: false) == level, "Without Reduce Transparency \(level.name) stays")
        }
        require(officeKitGlassShowsMaterial(.clear) && officeKitGlassShowsMaterial(.tinted), "Clear and Tinted show the material")
        require(!officeKitGlassShowsMaterial(.solid), "Solid shows no material")

        // Veils: Solid is opaque, Tinted is more frosted than Clear, and Clear still dims a little.
        for dark in [true, false] {
            let clear = officeKitGlassVeil(.clear, dark: dark).alpha
            let tinted = officeKitGlassVeil(.tinted, dark: dark).alpha
            let solid = officeKitGlassVeil(.solid, dark: dark).alpha
            require(clear > 0 && clear < tinted && tinted < solid && solid == 1, "Veils grow Clear < Tinted < Solid (dark \(dark))")
        }

        // The worst surfaces come from the veils: thinning the Clear veil makes them worse than the approved mocks.
        require(officeKitGlassLuminance(officeKitGlassWorstDarkSurface) <= officeKitGlassLuminance(0x3A3F4B), "Clear dark glass is no lighter than the approved #3A3F4B")
        require(officeKitGlassLuminance(officeKitGlassWorstLightSurface) >= officeKitGlassLuminance(0xCDD3DC), "Clear light glass is no darker than the approved #CDD3DC")

        // Text contrast on the worst glass of every level (owner report 2026-12-11: links and labels were not legible).
        for level in OfficeKitGlassLevel.allCases {
            let darkSurface = officeKitGlassWorstSurface(level, dark: true)
            let lightSurface = officeKitGlassWorstSurface(level, dark: false)
            for role in OfficeKitGlassInkRole.allCases {
                let onDark = officeKitGlassContrast(officeKitGlassInk(role, dark: true), on: darkSurface)
                let onLight = officeKitGlassContrast(officeKitGlassInk(role, dark: false), on: lightSurface)
                let minimum = officeKitGlassMinimumContrast(role)
                require(onDark >= minimum, "\(role) on dark \(level.name) glass is \(String(format: "%.2f", onDark)):1, needs \(minimum):1")
                require(onLight >= minimum, "\(role) on light \(level.name) glass is \(String(format: "%.2f", onLight)):1, needs \(minimum):1")
            }
            for dark in [true, false] {
                let surface = dark ? darkSurface : lightSurface
                let meter = officeKitGlassContrast(officeKitGlassMeter(dark: dark), on: surface)
                let amber = officeKitGlassContrast(officeKitGlassAmber(dark: dark), on: surface)
                require(meter >= 4.5, "The level meter on \(level.name) glass (dark \(dark)) is \(String(format: "%.2f", meter)):1, needs 4.5:1")
                require(amber >= 3, "The warming amber on \(level.name) glass (dark \(dark)) is \(String(format: "%.2f", amber)):1, needs 3:1")
            }
        }
        // The capture card's format badge (PNG, JPEG…) sits on the soft accent chip: its text must still read at 4.5:1 on
        // the worst glass of every level.
        for level in OfficeKitGlassLevel.allCases {
            for dark in [true, false] {
                let chip = officeKitGlassComposite(OfficeKitPanelSpec.accentSoft(dark: dark), over: officeKitGlassWorstSurface(level, dark: dark))
                let badge = officeKitGlassContrast(officeKitGlassInk(officeKitCaptureBadgeInk, dark: dark), on: chip)
                require(badge >= 4.5, "The capture badge on \(level.name) glass (dark \(dark)) is \(String(format: "%.2f", badge)):1, needs 4.5:1")
            }
        }
        // The colour that failed in the report: the light-mode link colour on dark glass.
        let oldLink = OfficeKitGlassRGBA(hex: 0x0068DA, alpha: 1)
        require(officeKitGlassContrast(oldLink, on: officeKitGlassWorstDarkSurface) < 3, "The old dark-blue link is below 3:1 on dark glass")

        // The contrast helpers themselves.
        require(abs(officeKitGlassContrast(OfficeKitGlassRGBA(hex: 0x000000, alpha: 1), on: 0xFFFFFF) - 21) < 0.01, "Black on white is 21:1")
        require(abs(officeKitGlassContrast(OfficeKitGlassRGBA(hex: 0x777777, alpha: 1), on: 0x777777) - 1) < 0.001, "Same colour is 1:1")
        require(officeKitGlassComposite(OfficeKitGlassRGBA(hex: 0xFFFFFF, alpha: 0.5), over: 0x000000) == 0x808080, "Half white over black is mid grey")
        require(officeKitGlassComposite(OfficeKitGlassRGBA(hex: 0x123456, alpha: 0), over: 0xABCDEF) == 0xABCDEF, "Clear text leaves the surface")

        // Card frames from the web layer.
        let bottomUp = officeKitGlassFrame(x: 8, y: 8, width: 300, height: 400, radius: 18, containerHeight: 600, flipped: false)
        require(bottomUp?.y == 192, "A card 8 px from the top of a 600 px window sits 192 pt up in AppKit")
        require(bottomUp?.radius == 18, "The corner radius is kept")
        let topDown = officeKitGlassFrame(x: 8, y: 8, width: 300, height: 400, radius: 18, containerHeight: 600, flipped: true)
        require(topDown?.y == 8, "A flipped view keeps the top offset")
        require(officeKitGlassFrame(x: 0, y: 0, width: 40, height: 20, radius: 99, containerHeight: 100, flipped: false)?.radius == 10, "The radius is at most half the short side")
        require(officeKitGlassFrame(x: 0, y: 0, width: 40, height: 20, radius: -4, containerHeight: 100, flipped: false)?.radius == 0, "A negative radius is square")
        require(officeKitGlassFrame(x: 0, y: 0, width: 0, height: 20, radius: 4, containerHeight: 100, flipped: false) == nil, "An empty card is refused")
        require(officeKitGlassFrame(x: .nan, y: 0, width: 40, height: 20, radius: 4, containerHeight: 100, flipped: false) == nil, "A NaN frame is refused")
        require(officeKitGlassFrame(x: 0, y: 0, width: 40, height: .infinity, radius: 4, containerHeight: 100, flipped: false) == nil, "An infinite frame is refused")
        require(officeKitGlassFrame(x: 0, y: 0, width: 9000, height: 20, radius: 4, containerHeight: 100, flipped: false) == nil, "A huge frame is refused")
        require(officeKitGlassFrame(x: 0, y: 0, width: 40, height: 20, radius: 4, containerHeight: 0, flipped: false) == nil, "A window with no height is refused")

        // Redesign panel spec (prototype 2026-12-19): the values the panels draw with.
        require(officeKitGlassInk(.link, dark: false) == OfficeKitGlassRGBA(hex: 0x463ECC, alpha: 1), "Light links are the prototype accent ink")
        require(officeKitGlassInk(.link, dark: true) == OfficeKitGlassRGBA(hex: 0xA3AFFF, alpha: 1), "Dark links are the prototype accent ink")
        for dark in [true, false] {
            let surface = officeKitGlassWorstSurface(.clear, dark: dark)
            require(officeKitGlassContrast(OfficeKitPanelSpec.accent(dark: dark), on: surface) >= 3, "The accent mark keeps 3:1 on the worst glass (dark \(dark))")
            require(OfficeKitPanelSpec.accentSoft(dark: dark).alpha == (dark ? 0.2 : 0.12), "Accent soft is 12% light, 20% dark")
        }
        require(OfficeKitPanelSpec.accent(dark: false).hex == 0x4F49DF, "The light accent is the prototype's")
        require(OfficeKitPanelSpec.Launcher.width == 720 && OfficeKitPanelSpec.Launcher.radius == 20 && OfficeKitPanelSpec.Launcher.searchFont == 22, "The launcher is 720 wide with 20 corners and 22 pt search")
        require(OfficeKitPanelSpec.Picker.width == 680 && OfficeKitPanelSpec.Picker.radius == 18, "Picker panels are 680 wide with 18 corners")
        require(OfficeKitPanelSpec.Picker.searchHeight == 58 && OfficeKitPanelSpec.Picker.searchFont == 19, "The search row is 58 tall in 19 pt")
        require(OfficeKitPanelSpec.Picker.rowHeight == 46 && OfficeKitPanelSpec.Picker.well == 30, "Picker rows are 46 tall with 30 wells")
        require(OfficeKitPanelSpec.Drawer.radius == 14 && OfficeKitPanelSpec.Drawer.trackHeight == 4, "Drawers have 14 corners and 4 pt meter tracks")
        require(OfficeKitPanelSpec.Desktops.drawerWidth == 320 && OfficeKitPanelSpec.Desktops.bannerRadius == 16, "Desktops drawer 320, banner 16")
        require(OfficeKitPanelSpec.Capture.radius == 14 && OfficeKitPanelSpec.Capture.width == 220, "Capture cards are 220 wide with 14 corners")
        require(OfficeKitPanelSpec.Capture.olderWidth < OfficeKitPanelSpec.Capture.width && OfficeKitPanelSpec.Capture.width < OfficeKitPanelSpec.Capture.hoverWidth, "Older cards shrink, hovered cards grow")
        require(OfficeKitPanelSpec.HUD.height == 44 && OfficeKitPanelSpec.HUD.radius == 22, "The HUD is a 44 pt pill")
        require(OfficeKitPanelSpec.HUD.coachWidth == 300 && OfficeKitPanelSpec.HUD.coachRadius == 16, "The Coach HUD is 300 wide with 16 corners")

        print("macOS glass logic tests passed: \(passed)")
    }

    static func require(_ condition: Bool, _ message: String) {
        if condition {
            passed += 1
        } else {
            FileHandle.standardError.write("FAIL: \(message)\n".data(using: .utf8)!)
            exit(1)
        }
    }
}
