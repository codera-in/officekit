/// The microphone and this Mac's audio for the same moments: always equally long.
struct MeetingAudio {
    var microphone: [Float] = []
    var system: [Float] = []

    mutating func append(_ other: MeetingAudio) {
        microphone.append(contentsOf: other.microphone)
        system.append(contentsOf: other.system)
    }
}

/// Lines up a meeting's two live sources, the microphone and this Mac's audio, as two channels of one recording.
///
/// Each source arrives in its own buffers on its own thread, so a buffer waits here until the other side has
/// covered the same moment. Samples that waited longer than `maximumWait` have no partner (Mac audio that never
/// started, a microphone that stalled) and go through beside silence; the newer ones stay, so a side that comes
/// back is never paired with audio more than `maximumWait` samples away.
/// Not thread-safe: the capture calls it under its lock.
struct MeetingAudioAligner {
    /// A quarter of a second at 16 kHz: longer than any one buffer, short enough to keep both sides together.
    static let defaultMaximumWait = 4_000

    private let maximumWait: Int
    private var microphone: [Float] = []
    private var system: [Float] = []

    /// Samples taken but not returned yet. The longer side decides how many Stop will add.
    var waiting: Int { waiting(addingMicrophone: 0) }

    /// What `waiting` would count with these samples too. The two sides of one moment count once.
    func waiting(addingMicrophone newMicrophone: Int = 0, addingSystem newSystem: Int = 0) -> Int {
        max(microphone.count + newMicrophone, system.count + newSystem)
    }

    init(maximumWait: Int = MeetingAudioAligner.defaultMaximumWait) {
        self.maximumWait = maximumWait
    }

    /// Takes microphone samples and returns the audio that is now complete.
    mutating func addMicrophone(_ samples: [Float]) -> MeetingAudio {
        microphone.append(contentsOf: samples)
        return takeAligned(keepingAtMost: maximumWait)
    }

    /// Takes samples of this Mac's audio and returns the audio that is now complete.
    mutating func addSystem(_ samples: [Float]) -> MeetingAudio {
        system.append(contentsOf: samples)
        return takeAligned(keepingAtMost: maximumWait)
    }

    /// Returns everything still waiting. Call once, when the recording stops.
    mutating func finish() -> MeetingAudio {
        takeAligned(keepingAtMost: 0)
    }

    private mutating func takeAligned(keepingAtMost limit: Int) -> MeetingAudio {
        let ready = max(min(microphone.count, system.count), waiting - limit)
        return MeetingAudio(microphone: Self.take(ready, from: &microphone), system: Self.take(ready, from: &system))
    }

    /// Moves the oldest samples out, with silence for any that are missing, and leaves no copy of the speech
    /// behind, as the capture does with its own buffer.
    private static func take(_ count: Int, from samples: inout [Float]) -> [Float] {
        let present = min(count, samples.count)
        let taken = Array(samples.prefix(present)) + [Float](repeating: 0, count: count - present)
        for index in 0..<present { samples[index] = 0 }
        samples.removeFirst(present)
        return taken
    }
}
