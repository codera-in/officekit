import CoreImage
import Foundation
import ImageIO
import UniformTypeIdentifiers
import Vision

// Remove background (UI item 7). Apple Vision finds the foreground subjects of one image on this Mac:
// no download, no upload, no network. Rust owns the request and its bounds; the rules (limits, subject ids,
// fill parsing, messages) are in macos-remove-background-logic.swift and covered by a Swift logic test.
// The image arrives as encoded bytes and is decoded once; nothing is written to disk and nothing is logged.

private final class OfficeKitRemoveBackground {
    static let ciContext = CIContext(options: [.cacheIntermediates: false])
    static let srgb = CGColorSpace(name: CGColorSpace.sRGB)!

    struct Reply {
        var status: RemoveBackgroundStatus
        var bytes: Data = Data()
        var width = 0
        var height = 0
        var subjects: [Int] = []
    }

    /// mode 0 finds the subjects and returns a raw subject map (one byte per pixel, the subject id or 0);
    /// mode 1 returns the PNG with only the kept subjects, on a transparent or one-colour background.
    static func run(mode: Int32, input: Data, keep: [Int], fill: RemoveBackgroundFill) -> Reply {
        guard removeBackgroundSupported(majorVersion: ProcessInfo.processInfo.operatingSystemVersion.majorVersion) else {
            return Reply(status: .unsupportedOS)
        }
        guard let source = CGImageSourceCreateWithData(input as CFData, nil),
              CGImageSourceGetCount(source) > 0,
              let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              let width = properties[kCGImagePropertyPixelWidth] as? Int,
              let height = properties[kCGImagePropertyPixelHeight] as? Int else {
            return Reply(status: .invalidInput)
        }
        if let rejected = removeBackgroundValidateInput(byteCount: input.count, width: width, height: height) {
            return Reply(status: rejected)
        }
        guard let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else { return Reply(status: .invalidInput) }

        let request = VNGenerateForegroundInstanceMaskRequest()
        let handler = VNImageRequestHandler(cgImage: image, options: [:])
        do { try handler.perform([request]) } catch { return Reply(status: .failed) }
        guard let observation = request.results?.first else { return Reply(status: .noSubject) }

        let subjects: [Int]
        switch removeBackgroundClassify(subjectIDs: Array(observation.allInstances)) {
        case .none: return Reply(status: .noSubject)
        case .single(let id): subjects = [id]
        case .multiple(let ids): subjects = ids
        }

        if mode == 0 { return labelMap(observation, width: width, height: height, subjects: subjects) }
        guard let kept = removeBackgroundNormalizedKeep(keep, available: subjects) else { return Reply(status: .invalidInput) }
        return cutout(observation, handler: handler, width: width, height: height, subjects: subjects, keep: kept, fill: fill)
    }

    private static func labelMap(_ observation: VNInstanceMaskObservation, width: Int, height: Int, subjects: [Int]) -> Reply {
        let buffer = observation.instanceMask
        CVPixelBufferLockBaseAddress(buffer, .readOnly)
        defer { CVPixelBufferUnlockBaseAddress(buffer, .readOnly) }
        guard CVPixelBufferGetPixelFormatType(buffer) == kCVPixelFormatType_OneComponent8,
              let base = CVPixelBufferGetBaseAddress(buffer) else { return Reply(status: .failed) }
        let sourceWidth = CVPixelBufferGetWidth(buffer), sourceHeight = CVPixelBufferGetHeight(buffer)
        let stride = CVPixelBufferGetBytesPerRow(buffer)
        guard sourceWidth > 0, sourceHeight > 0 else { return Reply(status: .failed) }
        let size = removeBackgroundLabelMapSize(width: width, height: height)
        guard size.width > 0, size.height > 0 else { return Reply(status: .failed) }
        let allowed = Set(subjects)
        var map = Data(count: size.width * size.height)
        map.withUnsafeMutableBytes { output in
            let out = output.bindMemory(to: UInt8.self)
            let pixels = base.assumingMemoryBound(to: UInt8.self)
            for y in 0..<size.height {
                let sy = min(sourceHeight - 1, y * sourceHeight / size.height)
                for x in 0..<size.width {
                    let sx = min(sourceWidth - 1, x * sourceWidth / size.width)
                    let id = Int(pixels[sy * stride + sx])
                    out[y * size.width + x] = allowed.contains(id) ? UInt8(id) : 0
                }
            }
        }
        return Reply(status: .ok, bytes: map, width: size.width, height: size.height, subjects: subjects)
    }

    private static func cutout(_ observation: VNInstanceMaskObservation, handler: VNImageRequestHandler, width: Int, height: Int,
                               subjects: [Int], keep: [Int], fill: RemoveBackgroundFill) -> Reply {
        guard let masked = try? observation.generateMaskedImage(ofInstances: IndexSet(keep), from: handler, croppedToInstancesExtent: false) else {
            return Reply(status: .failed)
        }
        var composed = CIImage(cvPixelBuffer: masked)
        let frame = CGRect(x: 0, y: 0, width: width, height: height)
        if case .colour(let red, let green, let blue) = fill {
            let colour = CIColor(red: CGFloat(red) / 255, green: CGFloat(green) / 255, blue: CGFloat(blue) / 255, alpha: 1)
            composed = composed.composited(over: CIImage(color: colour).cropped(to: frame))
        }
        guard let png = ciContext.pngRepresentation(of: composed.cropped(to: frame), format: .RGBA8, colorSpace: srgb, options: [:]) else {
            return Reply(status: .failed)
        }
        return Reply(status: .ok, bytes: png, width: width, height: height, subjects: subjects)
    }
}

/// 1 when this macOS can run the foreground mask request.
@_cdecl("officekit_remove_background_available")
public func officekitRemoveBackgroundAvailable() -> Int32 {
    removeBackgroundSupported(majorVersion: ProcessInfo.processInfo.operatingSystemVersion.majorVersion) ? 1 : 0
}

/// Runs one request and calls `callback` before returning. The buffers are valid only during the callback.
/// `fillText` is "none" or "#RRGGBB" (a NUL-terminated C string); `keep` lists the subject ids to keep.
@_cdecl("officekit_remove_background_run")
public func officekitRemoveBackgroundRun(
    _ mode: Int32,
    _ bytes: UnsafePointer<UInt8>?, _ length: Int,
    _ keep: UnsafePointer<UInt32>?, _ keepLength: Int,
    _ fillText: UnsafePointer<CChar>?,
    _ context: UnsafeMutableRawPointer?,
    _ callback: @escaping @convention(c) (UnsafeMutableRawPointer?, Int32, UnsafePointer<UInt8>?, Int, Int32, Int32, UnsafePointer<UInt32>?, Int) -> Void
) {
    func reply(_ status: RemoveBackgroundStatus) {
        callback(context, status.rawValue, nil, 0, 0, 0, nil, 0)
    }
    guard let bytes, length > 0, length <= removeBackgroundMaxImageBytes, keepLength >= 0, keepLength <= removeBackgroundMaxSubjects,
          let fillText, let fill = removeBackgroundParseFill(String(cString: fillText)) else { return reply(.invalidInput) }
    let wanted = (0..<keepLength).map { Int(keep?[$0] ?? 0) }
    let result = OfficeKitRemoveBackground.run(mode: mode, input: Data(bytes: bytes, count: length), keep: wanted, fill: fill)
    guard result.status == .ok else { return reply(result.status) }
    let ids = result.subjects.map { UInt32($0) }
    result.bytes.withUnsafeBytes { output in
        ids.withUnsafeBufferPointer { idBuffer in
            callback(context, 0, output.bindMemory(to: UInt8.self).baseAddress, result.bytes.count,
                     Int32(result.width), Int32(result.height), idBuffer.baseAddress, ids.count)
        }
    }
}
