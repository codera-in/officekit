import AppKit
import ApplicationServices
import Foundation

// The macOS permission to control other apps. System Settings has called it Accessibility (up to 26), Device Control
// and Data Access (27.0 to 27.2) and System & App Protection Override (27.3). From 27.3 a person can also allow only
// chosen apps: AXIsProcessTrusted() is then true although keys and clicks for every other app are dropped.

/// True when OfficeKit may control the app with this bundle identifier, or every app when it is nil.
func officekitMayControl(_ bundleIdentifier: String? = nil) -> Bool {
    guard AXIsProcessTrusted() else { return false }
    guard let target = appControlTarget(bundleIdentifier) else { return true }
    return AXIsProcessTrustedWithOptions([target.key: target.value] as CFDictionary)
}

func officekitMayControlFrontmostApp() -> Bool {
    officekitMayControl(NSWorkspace.shared.frontmostApplication?.bundleIdentifier)
}

/// 0 every app, 1 not allowed, 2 only the apps the person chose.
func appControlStatus() -> Int32 {
    guard AXIsProcessTrusted() else { return 1 }
    return officekitMayControl() ? 0 : 2
}

/// Asks macOS for every app. The answer comes later, so callers read `appControlStatus` again.
func appControlRequest() -> Int32 {
    var options: [String: Any] = [kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true]
    if let target = appControlTarget(nil) { options[target.key] = target.value }
    _ = AXIsProcessTrustedWithOptions(options as CFDictionary)
    return appControlStatus()
}

/// The option that names an app in a trust check, or nil before macOS 27.3. Apple's constants are looked up by name
/// so an older SDK can still build the app.
private func appControlTarget(_ bundleIdentifier: String?) -> (key: String, value: String)? {
    func constant(_ name: String) -> String? {
        dlsym(UnsafeMutableRawPointer(bitPattern: -2), name).map { $0.assumingMemoryBound(to: CFString.self).pointee as String }
    }
    guard let key = constant("kAXTrustedCheckOptionTargetBundleIdentifier"),
          let every = constant("kAXTrustedCheckTargetAllApplications") else { return nil }
    return (key, bundleIdentifier ?? every)
}

/// The macOS version as major × 100 + minor, for the name System Settings gives this permission.
@_cdecl("officekit_macos_version")
public func officekitMacosVersion() -> Int32 {
    let version = ProcessInfo.processInfo.operatingSystemVersion
    return Int32(version.majorVersion * 100 + min(version.minorVersion, 99))
}
