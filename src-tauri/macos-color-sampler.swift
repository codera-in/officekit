import AppKit
import Foundation

// Color converter "Pick from screen" (approved mock color-converter, 2026-12-04).
// NSColorSampler is macOS's own magnifier: the system draws it and returns one colour, so no
// screen-recording permission is needed and no pixels other than the chosen one reach OfficeKit.
// Esc cancels. Rust owns the request; this file only shows the sampler and reports the sRGB result.

private final class OfficeKitColorSampler {
    static let shared = OfficeKitColorSampler()
    private var sampler: NSColorSampler?

    /// status 1 picked (channels 0…1 in sRGB), 0 cancelled, 2 the colour had no sRGB form.
    func show(_ callback: @escaping @convention(c) (Int32, Double, Double, Double, Double) -> Void) {
        DispatchQueue.main.async {
            guard self.sampler == nil else { return }
            let sampler = NSColorSampler()
            self.sampler = sampler
            sampler.show { color in
                self.sampler = nil
                guard let color else { callback(0, 0, 0, 0, 0); return }
                guard let srgb = color.usingColorSpace(.sRGB) else { callback(2, 0, 0, 0, 0); return }
                callback(1, Double(srgb.redComponent), Double(srgb.greenComponent),
                         Double(srgb.blueComponent), Double(srgb.alphaComponent))
            }
        }
    }
}

@_cdecl("officekit_color_sampler_show")
public func officekitColorSamplerShow(_ callback: @escaping @convention(c) (Int32, Double, Double, Double, Double) -> Void) {
    OfficeKitColorSampler.shared.show(callback)
}
