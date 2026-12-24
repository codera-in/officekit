import Foundation
import EventKit

// All EventKit reads run on a serial background queue; permission UI never waits
// on a Rust scheduler lock or blocks the main queue.
private let calendarQueue = DispatchQueue(label: "app.officekit.calendar")
private let calendarStore = EKEventStore()
private var calendarRequestPending = false

@_cdecl("officekit_calendar_request_access")
func officekitCalendarRequestAccess() {
    calendarQueue.async {
        guard EKEventStore.authorizationStatus(for: .event) == .notDetermined,
              !calendarRequestPending else { return }
        calendarRequestPending = true
        DispatchQueue.main.async {
            calendarStore.requestFullAccessToEvents { _, _ in
                calendarQueue.async { calendarRequestPending = false }
            }
        }
    }
}

@_cdecl("officekit_calendar_snapshot")
func officekitCalendarSnapshot(_ enabled: Bool) -> UnsafeMutablePointer<CChar>? {
    let value: [String: Any] = calendarQueue.sync {
        let access = EKEventStore.authorizationStatus(for: .event)
        let status: String
        switch access {
        case .fullAccess: status = "allowed"
        case .notDetermined: status = calendarRequestPending ? "requesting" : "permission-needed"
        case .denied, .writeOnly: status = "denied"
        case .restricted: status = "restricted"
        default: status = "error"
        }
        guard enabled && status == "allowed" else {
            return ["status": status, "calendars": [], "events": []]
        }
        // Refetch after edits, account changes, or waking; never read Calendar's private DB.
        calendarStore.refreshSourcesIfNecessary()
        let calendars = calendarStore.calendars(for: .event)
        guard calendars.count <= 256 else { return ["status": "error", "calendars": [], "events": []] }
        let now = Date()
        let predicate = calendarStore.predicateForEvents(withStart: now.addingTimeInterval(-10), end: now.addingTimeInterval(1800), calendars: calendars)
        let events = calendarStore.events(matching: predicate).filter { event in
            !event.isAllDay && event.status != .canceled
                && !(event.attendees ?? []).contains(where: { $0.isCurrentUser && $0.participantStatus == .declined })
                && event.startDate >= now.addingTimeInterval(-8)
                && event.startDate <= now.addingTimeInterval(1800)
        }.sorted { $0.startDate < $1.startDate }
        guard events.count <= 2048 else { return ["status": "error", "calendars": [], "events": []] }
        let rows: [[String: Any]] = events.compactMap { event in
            guard let identifier = event.eventIdentifier, let calendar = event.calendar else { return nil }
            let start = event.startDate.timeIntervalSince1970
            guard start.isFinite && start >= 0 else { return nil }
            let occurrence = (event.occurrenceDate ?? event.startDate).timeIntervalSince1970
            var row: [String: Any] = ["id": "\(identifier)|\(Int64(occurrence))", "calendarId": calendar.calendarIdentifier,
                    "title": String((event.title ?? "Untitled meeting").prefix(512)),
                    "calendarTitle": String(calendar.title.prefix(512)), "start": UInt64(start)]
            let end = event.endDate.timeIntervalSince1970
            if end.isFinite && end >= start { row["end"] = UInt64(end) }
            // Join (2026-12-05): the first meeting link in the event, on an approved meeting host. Rust checks it again.
            if let link = meetingVideoLink(event) { row["videoUrl"] = link }
            return row
        }
        return ["status": "allowed", "calendars": calendars.map { ["id": $0.calendarIdentifier, "title": String($0.title.prefix(512))] }, "events": rows]
    }
    guard let data = try? JSONSerialization.data(withJSONObject: value), let json = String(data: data, encoding: .utf8) else { return nil }
    return strdup(json)
}

/// The event that is on, or the next one until tomorrow night, for the launcher's widget. Only that one is handed on.
@_cdecl("officekit_calendar_next")
func officekitCalendarNext() -> UnsafeMutablePointer<CChar>? {
    let value: [String: Any] = calendarQueue.sync {
        let now = Date(), calendar = Calendar.current
        func tile(_ date: Date) -> [String: Any] {
            ["month": date.formatted(.dateTime.month(.abbreviated)).uppercased(), "day": date.formatted(.dateTime.day())]
        }
        let status: String
        switch EKEventStore.authorizationStatus(for: .event) {
        case .fullAccess: status = "allowed"
        case .notDetermined: status = calendarRequestPending ? "requesting" : "permission-needed"
        case .denied, .writeOnly, .restricted: status = "denied"
        default: status = "error"
        }
        guard status == "allowed", let end = calendar.date(byAdding: .day, value: 2, to: calendar.startOfDay(for: now)) else {
            return ["status": status, "today": tile(now)]
        }
        calendarStore.refreshSourcesIfNecessary()
        let events = calendarStore.events(matching: calendarStore.predicateForEvents(withStart: now, end: end, calendars: nil)).filter { event in
            !event.isAllDay && event.status != .canceled && event.endDate > now
                && !(event.attendees ?? []).contains(where: { $0.isCurrentUser && $0.participantStatus == .declined })
        }
        let on = events.filter { $0.startDate <= now }.max { $0.startDate < $1.startDate }
        let next = events.filter { $0.startDate > now }.min { $0.startDate < $1.startDate }
        // While one is still on, the next shows ten minutes before it starts.
        let nextIsClose = next.map { $0.startDate.timeIntervalSince(now) <= 600 } ?? false
        guard let event = nextIsClose ? next : on ?? next, event.startDate.timeIntervalSince1970 >= 0 else { return ["status": status, "today": tile(now)] }
        var row: [String: Any] = ["title": String((event.title ?? "").isEmpty ? "Untitled event" : event.title.prefix(200)), "start": UInt64(event.startDate.timeIntervalSince1970),
                                  "end": UInt64(max(0, event.endDate.timeIntervalSince1970)), "at": event.startDate.formatted(date: .omitted, time: .shortened),
                                  "until": event.endDate.formatted(date: .omitted, time: .shortened), "tomorrow": calendar.isDateInTomorrow(event.startDate),
                                  "day": tile(max(now, event.startDate))]
        if let link = meetingVideoLink(event) { row["videoUrl"] = link }
        return ["status": status, "today": tile(now), "event": row]
    }
    guard let data = try? JSONSerialization.data(withJSONObject: value), let json = String(data: data, encoding: .utf8) else { return nil }
    return strdup(json)
}

@_cdecl("officekit_calendar_free")
func officekitCalendarFree(_ pointer: UnsafeMutablePointer<CChar>?) { free(pointer) }

/// The first link in the event's URL, location or notes whose host is an approved meeting host (https only).
/// The list matches meeting_calendar::meeting_link_allowed in Rust, which checks the link again before opening it.
private let officekitMeetingHosts = ["zoom.us", "meet.google.com", "teams.microsoft.com", "teams.live.com", "webex.com", "whereby.com"]

private func meetingVideoLink(_ event: EKEvent) -> String? {
    let texts = [event.url?.absoluteString, event.location, event.notes].compactMap { $0 }
    for text in texts {
        guard let regex = try? NSRegularExpression(pattern: "https://[^\\s<>\"']{1,2000}") else { continue }
        for match in regex.matches(in: text, range: NSRange(text.startIndex..., in: text)) {
            guard let range = Range(match.range, in: text) else { continue }
            let link = String(text[range])
            let host = link.dropFirst("https://".count).prefix { $0 != "/" && $0 != "?" && $0 != "#" }.lowercased()
            if officekitMeetingHosts.contains(where: { host == $0 || host.hasSuffix("." + $0) }) { return link }
        }
    }
    return nil
}
