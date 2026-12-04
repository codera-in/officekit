import Foundation
import UserNotifications

// The storage nudge (UI/UX item 9): one standard macOS notification with Review and Not now.
// It is used only for the automatic storage check, so it is not a general notification system.
// Permission is asked the first time a notification is due, never at install. Focus and Do Not
// Disturb are applied by macOS. The text carries amounts only, never file names.

private let storageCategory = "officekit.storage"
private let reviewAction = "officekit.storage.review"
private let notNowAction = "officekit.storage.not-now"

private var storageNotifyCallback: (@convention(c) (Int32) -> Void)?

private final class StorageNotificationDelegate: NSObject, UNUserNotificationCenterDelegate {
    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        completionHandler([.banner, .list])
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
                                withCompletionHandler completionHandler: @escaping () -> Void) {
        defer { completionHandler() }
        guard response.notification.request.content.categoryIdentifier == storageCategory else { return }
        switch response.actionIdentifier {
        case reviewAction, UNNotificationDefaultActionIdentifier: storageNotifyCallback?(1)
        case notNowAction, UNNotificationDismissActionIdentifier: storageNotifyCallback?(2)
        default: break
        }
    }
}

private let storageDelegate = StorageNotificationDelegate()
private var storageCenterReady = false

/// UNUserNotificationCenter raises an exception outside an app bundle (a development binary).
private func storageNotificationsAvailable() -> Bool {
    Bundle.main.bundleIdentifier != nil && Bundle.main.bundleURL.pathExtension == "app"
}

private func storageCenter() -> UNUserNotificationCenter? {
    guard storageNotificationsAvailable() else { return nil }
    let center = UNUserNotificationCenter.current()
    if !storageCenterReady {
        storageCenterReady = true
        center.delegate = storageDelegate
        let review = UNNotificationAction(identifier: reviewAction, title: "Review", options: [.foreground])
        let notNow = UNNotificationAction(identifier: notNowAction, title: "Not now", options: [])
        let category = UNNotificationCategory(identifier: storageCategory, actions: [review, notNow],
                                              intentIdentifiers: [], options: [.customDismissAction])
        center.setNotificationCategories([category])
    }
    return center
}

@_cdecl("officekit_storage_notify_set_callback")
public func officekit_storage_notify_set_callback(_ callback: @convention(c) (Int32) -> Void) {
    storageNotifyCallback = callback
    // Set the delegate early, so a click that relaunches the app reaches it.
    DispatchQueue.main.async { _ = storageCenter() }
}

/// Posts the storage notification. 0 when it was handed to macOS, 1 when notifications are
/// unavailable here. Asking for permission happens on the first call.
@_cdecl("officekit_storage_notify")
public func officekit_storage_notify(_ title: UnsafePointer<CChar>, _ body: UnsafePointer<CChar>) -> Int32 {
    guard storageNotificationsAvailable() else { return 1 }
    let titleText = String(cString: title)
    let bodyText = String(cString: body)
    DispatchQueue.main.async {
        guard let center = storageCenter() else { return }
        center.requestAuthorization(options: [.alert, .badge]) { granted, _ in
            guard granted else { return }
            let content = UNMutableNotificationContent()
            content.title = titleText
            content.body = bodyText
            content.categoryIdentifier = storageCategory
            content.threadIdentifier = storageCategory
            // One storage notification at a time: a newer one replaces the older.
            let request = UNNotificationRequest(identifier: storageCategory, content: content, trigger: nil)
            center.add(request, withCompletionHandler: nil)
        }
    }
    return 0
}
