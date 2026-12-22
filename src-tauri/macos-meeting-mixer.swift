/// Mixes a meeting's two live sources, the microphone and this Mac's audio, into one track.
///
/// Each source arrives in its own buffers on its own thread, so a buffer waits here until the other side has
/// covered the same moment, and the two are then added together. A side that waits longer than `maximumWait`
/// samples has no partner (Mac audio that never started, a microphone that stalled) and goes through alone.
/// Not thread-safe: the capture calls it under its lock.
struct MeetingAudioMixer {
    /// A quarter of a second at 16 kHz: longer than any one buffer, short enough to keep both sides together.
    static let defaultMaximumWait = 4_000

    private let maximumWait: Int
    private var microphone: [Float] = []
    private var system: [Float] = []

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
        if microphone.count > limit {
            mixed.append(contentsOf: microphone)
            Self.take(microphone.count, from: &microphone)
        }
        if system.count > limit {
            mixed.append(contentsOf: system)
            Self.take(system.count, from: &system)
        }
        return mixed
    }

    /// Removes samples and leaves no copy of the speech behind, as the capture does with its own buffer.
    private static func take(_ count: Int, from samples: inout [Float]) {
        for index in 0..<count { samples[index] = 0 }
        samples.removeFirst(count)
    }
}
