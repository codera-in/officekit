import CoreGraphics
import Foundation

// Aggregate idle time only. No event tap is installed and no key contents are read.
private func idleSeconds(_ state: CGEventSourceStateID) -> Double {
    let idle = CGEventSource.secondsSinceLastEventType(
        state,
        eventType: CGEventType(rawValue: UInt32.max)!
    )
    return idle.isFinite && idle >= 0 ? idle : Double.infinity
}

@_cdecl("officekit_user_activity_idle_seconds")
func officekitUserActivityIdleSeconds() -> Double {
    idleSeconds(.combinedSessionState)
}

// Seconds since the last real keyboard, mouse or trackpad input. The HID system state excludes
// events that apps post, so an AI tool or automation running on its own does not count as the
// person being at the Mac. Aggregate idle time only, as above.
@_cdecl("officekit_user_hardware_idle_seconds")
func officekitUserHardwareIdleSeconds() -> Double {
    idleSeconds(.hidSystemState)
}
