import AppKit
import Foundation

// Pasteboard bridge for the screenshot capture bar. Rust owns the decisions (what to trim,
// whether to capture); this file only reads and writes the general pasteboard.
//
// Threading: Rust calls these from its `officekit-capture-clipboard` thread, but NSPasteboard
// is not thread-safe and the clipboard-history watcher reads it on the main thread. Every
// pasteboard access therefore runs on the main thread (`onMainSync`); image conversion and
// file I/O stay on the calling thread so the UI never waits on them. The Rust caller holds no
// lock while it calls in, so waiting for the main thread cannot deadlock.

private let captureBarMarkerType = NSPasteboard.PasteboardType("app.officekit.capture-bar")
private let captureBarMaxTextBytes = 1024 * 1024
private let captureBarMaxImageBytes = 64 * 1024 * 1024

@_cdecl("officekit_capture_clipboard_change_count")
public func officekitCaptureClipboardChangeCount() -> Int64 {
    onMainSync { Int64(NSPasteboard.general.changeCount) }
}

/// 0 = other / ours / empty, 1 = plain text only, 2 = an image (not a copied file).
/// Concealed, transient and auto-generated writes are "other": that covers OfficeKit's own
/// clipboard-history paste, password managers and the capture bar's marker, through the one
/// list the clipboard-history watcher uses (`globalConcealedPasteboardTypes`).
@_cdecl("officekit_capture_clipboard_kind")
public func officekitCaptureClipboardKind() -> Int32 {
    onMainSync { captureClipboardKind(NSPasteboard.general.types) }
}

/// Classifies a pasteboard's type list; pure, so it is safe on any thread.
func captureClipboardKind(_ types: [NSPasteboard.PasteboardType]?) -> Int32 {
    guard let types, !types.isEmpty else { return 0 }
    if types.contains(where: { globalConcealedPasteboardTypes.contains($0.rawValue) }) || types.contains(.fileURL) {
        return 0
    }
    let rich: [NSPasteboard.PasteboardType] = [.rtf, .rtfd, .html, .pdf, .URL]
    let imageTypes: [NSPasteboard.PasteboardType] = [.png, .tiff]
    if types.contains(where: { imageTypes.contains($0) }) { return 2 }
    if types.contains(.string) && !types.contains(where: { rich.contains($0) }) { return 1 }
    return 0
}

/// Copies the plain text (UTF-8) into `buffer`; returns its length, or -1 when it is missing
/// or larger than `capacity`.
@_cdecl("officekit_capture_clipboard_copy_text")
public func officekitCaptureClipboardCopyText(_ buffer: UnsafeMutablePointer<UInt8>, _ capacity: Int) -> Int {
    guard let text = onMainSync({ NSPasteboard.general.string(forType: .string) }) else { return -1 }
    let bytes = Array(text.utf8)
    guard bytes.count <= min(capacity, captureBarMaxTextBytes) else { return -1 }
    bytes.withUnsafeBufferPointer { source in
        if let base = source.baseAddress { buffer.update(from: base, count: bytes.count) }
    }
    return bytes.count
}

/// Replaces the pasteboard with this text plus the marker, only if the pasteboard has not
/// changed since `expectedChangeCount`. Returns the new change count, or -1.
@_cdecl("officekit_capture_clipboard_set_text")
public func officekitCaptureClipboardSetText(_ text: UnsafePointer<CChar>, _ expectedChangeCount: Int64) -> Int64 {
    let value = String(cString: text)
    return onMainSync {
        let pasteboard = NSPasteboard.general
        guard Int64(pasteboard.changeCount) == expectedChangeCount else { return -1 }
        pasteboard.clearContents()
        pasteboard.setString(value, forType: .string)
        pasteboard.setData(Data("1".utf8), forType: captureBarMarkerType)
        return Int64(pasteboard.changeCount)
    }
}

/// Writes the pasteboard image to `path` as PNG, but only the pasteboard item classified at
/// `expectedChangeCount`: if another app replaced it meanwhile (it may be concealed or
/// transient), nothing is written. Returns 1 on success, 0 otherwise.
@_cdecl("officekit_capture_clipboard_save_image")
public func officekitCaptureClipboardSaveImage(_ path: UnsafePointer<CChar>, _ expectedChangeCount: Int64) -> Int32 {
    let url = URL(fileURLWithPath: String(cString: path))
    // Read the bytes on the main thread, in one step, and only from the expected generation.
    let raw: (png: Data?, tiff: Data?)? = onMainSync {
        let pasteboard = NSPasteboard.general
        guard Int64(pasteboard.changeCount) == expectedChangeCount,
              captureClipboardKind(pasteboard.types) == 2 else { return nil }
        if let png = pasteboard.data(forType: .png) { return (png, nil) }
        return (nil, pasteboard.data(forType: .tiff))
    }
    guard let raw else { return 0 }
    var png = raw.png
    if png == nil, let tiff = raw.tiff, tiff.count <= captureBarMaxImageBytes,
       let rep = NSBitmapImageRep(data: tiff) {
        png = rep.representation(using: .png, properties: [:])
    }
    guard let data = png, !data.isEmpty, data.count <= captureBarMaxImageBytes else { return 0 }
    do {
        try data.write(to: url, options: [.withoutOverwriting])
        try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: url.path)
        return 1
    } catch {
        return 0
    }
}

/// Puts the image file's bytes on the pasteboard with the marker. Returns 1 on success.
@_cdecl("officekit_capture_clipboard_set_image")
public func officekitCaptureClipboardSetImage(_ path: UnsafePointer<CChar>) -> Int32 {
    let url = URL(fileURLWithPath: String(cString: path))
    guard let data = try? Data(contentsOf: url), !data.isEmpty, data.count <= captureBarMaxImageBytes else { return 0 }
    let type: NSPasteboard.PasteboardType = url.pathExtension.lowercased() == "png" ? .png : .tiff
    let payload: Data
    if type == .png {
        payload = data
    } else if let image = NSImage(data: data), let tiff = image.tiffRepresentation {
        payload = tiff
    } else {
        return 0
    }
    return onMainSync {
        let pasteboard = NSPasteboard.general
        pasteboard.clearContents()
        pasteboard.setData(payload, forType: type)
        pasteboard.setData(Data("1".utf8), forType: captureBarMarkerType)
        return 1
    }
}

/// Draws an app's own icon (or any file's) as a 64 px PNG into `out`. Returns its size in bytes, or 0. No pasteboard here.
@_cdecl("officekit_file_icon_png")
public func officekitFileIconPng(_ path: UnsafePointer<CChar>, _ out: UnsafeMutablePointer<UInt8>, _ capacity: Int64) -> Int64 {
    autoreleasepool {
        let icon = NSWorkspace.shared.icon(forFile: String(cString: path))
        guard let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: 64, pixelsHigh: 64, bitsPerSample: 8, samplesPerPixel: 4,
                                         hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0),
              let context = NSGraphicsContext(bitmapImageRep: rep) else { return 0 }
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = context
        context.imageInterpolation = .high
        icon.draw(in: NSRect(x: 0, y: 0, width: 64, height: 64))
        NSGraphicsContext.restoreGraphicsState()
        guard let png = rep.representation(using: .png, properties: [:]), !png.isEmpty, png.count <= Int(capacity) else { return 0 }
        png.copyBytes(to: out, count: png.count)
        return Int64(png.count)
    }
}
