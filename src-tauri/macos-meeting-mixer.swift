/// Mixes a meeting's two live sources, the microphone and this Mac's audio, into one track.
///
/// Each source arrives in its own buffers on its own thread, so a buffer waits here until the other side has
/// covered the same moment, and the two are then added together. Samples that waited longer than `maximumWait`
/// have no partner (Mac audio that never started, a microphone that stalled) and go through alone; the newer ones
/// stay, so a side that comes back is never paired with audio more than `maximumWait` samples away.
/// Not thread-safe: the capture calls it under its lock.
struct MeetingAudioMixer {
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

    init(maximumWait: Int = MeetingAudioMixer.defaultMaximumWait) {
        self.maximumWait = maximumWait
    }

    /// Takes microphone samples and returns the mixed samples that are now complete.
    mutating func addMicrophone(_ samples: [Float]) -> [Float] {
        microphone.append(contentsOf: samples)
        return takeMixed(keepingAtMost: maximumWait)
    }

    /// Takes samples of this Mac's audio and returns the mixed samples that are now complete.
    mutating func addSystem(_ samples: [Float]) -> [Float] {
        system.append(contentsOf: samples)
        return takeMixed(keepingAtMost: maximumWait)
    }

    /// Returns everything still waiting. Call once, when the recording stops.
    mutating func finish() -> [Float] {
        takeMixed(keepingAtMost: 0)
    }

    private mutating func takeMixed(keepingAtMost limit: Int) -> [Float] {
        let paired = min(microphone.count, system.count)
        var mixed = [Float]()
        mixed.reserveCapacity(max(microphone.count, system.count))
        for index in 0..<paired {
            mixed.append(max(-1, min(1, microphone[index] + system[index])))
        }
        Self.take(paired, from: &microphone)
        Self.take(paired, from: &system)
        Self.passThrough(from: &microphone, keeping: limit, into: &mixed)
        Self.passThrough(from: &system, keeping: limit, into: &mixed)
        return mixed
    }

    /// Moves the oldest samples on alone, keeping the newest `limit` for a partner that may still come.
    private static func passThrough(from samples: inout [Float], keeping limit: Int, into mixed: inout [Float]) {
        let expired = samples.count - limit
        guard expired > 0 else { return }
        mixed.append(contentsOf: samples.prefix(expired))
        take(expired, from: &samples)
    }

    /// Removes samples and leaves no copy of the speech behind, as the capture does with its own buffer.
    private static func take(_ count: Int, from samples: inout [Float]) {
        for index in 0..<count { samples[index] = 0 }
        samples.removeFirst(count)
    }
}
