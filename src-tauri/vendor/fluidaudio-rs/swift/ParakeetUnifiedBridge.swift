import AVFoundation
import CoreML
import Foundation
import FluidAudio

/// Runs `body` on a task and waits for it. The bridge is entered from Rust threads, never from
/// Swift's cooperative pool, so blocking here cannot starve the task.
func bridgeAwait<T>(_ body: @escaping () async throws -> T) throws -> T {
    let semaphore = DispatchSemaphore(value: 0)
    var outcome: Result<T, Error>?
    Task {
        do {
            outcome = .success(try await body())
        } catch {
            outcome = .failure(error)
        }
        semaphore.signal()
    }
    semaphore.wait()
    guard let outcome else { throw BridgeError.noResult }
    return try outcome.get()
}

/// 16 kHz mono samples as the buffer FluidAudio's streaming managers take.
func bridgePcmBuffer(_ samples: [Float]) throws -> AVAudioPCMBuffer {
    guard !samples.isEmpty, samples.count <= Int(UInt32.max),
          let format = AVAudioFormat(
              commonFormat: .pcmFormatFloat32, sampleRate: 16_000, channels: 1, interleaved: false),
          let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(samples.count)),
          let channel = buffer.floatChannelData?[0]
    else { throw BridgeError.noResult }
    buffer.frameLength = AVAudioFrameCount(samples.count)
    samples.withUnsafeBufferPointer { source in
        channel.update(from: source.baseAddress!, count: samples.count)
    }
    return buffer
}

/// Parakeet Unified English (`nvidia/parakeet-unified-en-0.6b`), loaded only from a folder that
/// already holds the model. OfficeKit downloads the pinned files itself and checks their size
/// and SHA-256; nothing here touches the network or deletes a file.
///
/// One encoder serves both paths: the chunked-attention streaming export `[70, 7, 7]`
/// (5.6 s of history, 0.56 s chunks, 0.56 s look-ahead: words arrive about 1.12 s behind the
/// voice). A whole recording is decoded by feeding it to a fresh session and finishing it, so
/// the model is on disk once and the text of a preview and of the final pass come from the
/// same weights.
final class ParakeetUnifiedEngine {
    /// The latency tier. Its `[left, chunk, right]` context is baked into the encoder file.
    static let config = UnifiedConfig(leftFrames: 70, chunkFrames: 7, rightFrames: 7)
    static let precision = UnifiedEncoderPrecision.int8
    /// What `loadModels(from:)` opens. Kept in step with `PARAKEET_UNIFIED_*` in dictation.rs.
    static var requiredBundles: [String] {
        let names = config.family
        return [
            names.streamingEncoderFile(precision: precision, contextSuffix: config.contextSuffix),
            names.decoderFile,
            names.jointDecisionFile,
        ]
    }
    static var vocabularyFile: String { config.family.vocab }

    private let directory: URL
    /// Decodes whole buffers: each call starts from a clean state.
    private let oneShot: StreamingUnifiedAsrManager
    /// The live session. Loaded on first use, so file transcription alone holds one encoder.
    private var live: StreamingUnifiedAsrManager?

    private init(directory: URL, oneShot: StreamingUnifiedAsrManager) {
        self.directory = directory
        self.oneShot = oneShot
    }

    private static func manager(directory: URL) async throws -> StreamingUnifiedAsrManager {
        let configuration = MLModelConfiguration()
        // The int8 encoder must stay off the GPU (FluidAudio coerces `.all` the same way).
        configuration.computeUnits = .cpuAndNeuralEngine
        let manager = StreamingUnifiedAsrManager(
            configuration: configuration, config: config, encoderPrecision: precision)
        try await manager.loadModels(from: directory)
        return manager
    }

    /// Every bundle must be a real folder and the vocabulary a real file before CoreML sees them.
    static func filesPresent(directory: URL) -> Bool {
        let files = FileManager.default
        func kind(_ name: String) -> FileAttributeType? {
            (try? files.attributesOfItem(atPath: directory.appendingPathComponent(name).path))?[.type]
                as? FileAttributeType
        }
        return requiredBundles.allSatisfy { kind($0) == .typeDirectory }
            && kind(vocabularyFile) == .typeRegular
    }

    static func load(directory: URL) async throws -> ParakeetUnifiedEngine {
        guard filesPresent(directory: directory) else { throw BridgeError.notInitialized }
        return ParakeetUnifiedEngine(directory: directory, oneShot: try await manager(directory: directory))
    }

    /// The text of a whole buffer and the time of each token, for dictionary correction.
    func transcribe(_ samples: [Float]) async throws -> (text: String, timings: [TokenTiming]) {
        let buffer = try bridgePcmBuffer(samples)
        try await oneShot.reset()
        try await oneShot.appendAudio(buffer)
        try await oneShot.processBufferedAudio()
        let text = try await oneShot.finish()
        let timings = await oneShot.consumeTokenTimings()
        try await oneShot.reset()
        return (text.trimmingCharacters(in: .whitespacesAndNewlines), timings)
    }

    /// Begin a live session. Any earlier one is dropped.
    func liveStart() async throws {
        if live == nil {
            live = try await Self.manager(directory: directory)
        }
        try await live?.reset()
    }

    /// Add audio to the live session and return everything heard so far.
    func liveFeed(_ samples: [Float]) async throws -> String {
        guard let live else { throw BridgeError.notInitialized }
        try await live.appendAudio(try bridgePcmBuffer(samples))
        try await live.processBufferedAudio()
        // Timings are only kept for whole-buffer decodes; drain them so a long session stays small.
        _ = await live.consumeTokenTimings()
        return await live.getPartialTranscript().trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// Decode what is left, return the whole text, and clear the session.
    func liveFinish() async throws -> String {
        guard let live else { throw BridgeError.notInitialized }
        let text = try await live.finish()
        try await live.reset()
        return text.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// Forget the live session's audio and text. The loaded encoder stays for the next one.
    func liveStop() async {
        try? await live?.reset()
    }
}

extension FluidAudioBridgeInternal {
    func initializeCachedUnifiedAsr(directory: URL) throws {
        let engine = try bridgeAwait { try await ParakeetUnifiedEngine.load(directory: directory) }
        unifiedEngine = engine
        // Same dictionary model as Parakeet v2 and v3: loaded from disk, or fetched once in
        // the background when it is missing.
        vocabularyBooster.prepareInBackground()
    }

    /// Whole-buffer decode with the tuple the TDT path returns. Confidence is not reported by
    /// the streaming decoder, so it is 0.
    func unifiedTranscribeSamples(
        _ engine: ParakeetUnifiedEngine,
        _ samples: [Float],
        correctVocabulary: Bool
    ) throws -> (String, Float, Double, Double, Float) {
        let booster = vocabularyBooster
        let started = Date()
        let text = try bridgeAwait { () -> String in
            let decoded = try await engine.transcribe(samples)
            guard correctVocabulary else { return decoded.text }
            return await booster.apply(
                transcript: decoded.text, tokenTimings: decoded.timings, samples: samples)
        }
        let processing = Date().timeIntervalSince(started)
        let duration = Double(samples.count) / 16_000
        let rtfx = processing > 0 ? Float(duration / processing) : 0
        return (text, 0, duration, processing, rtfx)
    }

    func unifiedLiveStart() throws {
        guard let engine = unifiedEngine else { throw BridgeError.notInitialized }
        try bridgeAwait { try await engine.liveStart() }
    }

    func unifiedLiveFeed(_ samples: [Float]) throws -> String {
        guard let engine = unifiedEngine else { throw BridgeError.notInitialized }
        return try bridgeAwait { try await engine.liveFeed(samples) }
    }

    func unifiedLiveFinish() throws -> String {
        guard let engine = unifiedEngine else { throw BridgeError.notInitialized }
        return try bridgeAwait { try await engine.liveFinish() }
    }

    func unifiedLiveStop() {
        guard let engine = unifiedEngine else { return }
        try? bridgeAwait { await engine.liveStop() }
    }
}

// MARK: - C entry points

/// Loads Parakeet Unified English from `path`. Returns 0, or -1 when the folder is missing,
/// incomplete or cannot be loaded. It never downloads.
@_cdecl("fluidaudio_initialize_unified_asr_cached")
public func fluidaudio_initialize_unified_asr_cached(
    _ ptr: UnsafeMutableRawPointer?, _ path: UnsafePointer<CChar>?
) -> Int32 {
    guard let ptr, let directory = cachedModelDirectory(path) else { return -1 }
    let bridge = Unmanaged<FluidAudioBridgeInternal>.fromOpaque(ptr).takeUnretainedValue()
    do {
        try bridge.initializeCachedUnifiedAsr(directory: directory)
        return 0
    } catch { return -1 }
}

@_cdecl("fluidaudio_is_unified_asr_available")
public func fluidaudio_is_unified_asr_available(_ ptr: UnsafeMutableRawPointer?) -> Int32 {
    guard let ptr else { return 0 }
    let bridge = Unmanaged<FluidAudioBridgeInternal>.fromOpaque(ptr).takeUnretainedValue()
    return bridge.unifiedEngine == nil ? 0 : 1
}

/// Starts (or restarts) the live session.
@_cdecl("fluidaudio_unified_live_start")
public func fluidaudio_unified_live_start(_ ptr: UnsafeMutableRawPointer?) -> Int32 {
    guard let ptr else { return -1 }
    let bridge = Unmanaged<FluidAudioBridgeInternal>.fromOpaque(ptr).takeUnretainedValue()
    do {
        try bridge.unifiedLiveStart()
        return 0
    } catch { return -1 }
}

/// Feeds 16 kHz mono samples and writes the text heard so far to `outText` (free it with
/// `fluidaudio_free_string`).
@_cdecl("fluidaudio_unified_live_feed")
public func fluidaudio_unified_live_feed(
    _ ptr: UnsafeMutableRawPointer?,
    _ samples: UnsafePointer<Float>?,
    _ count: UInt32,
    _ outText: UnsafeMutablePointer<UnsafeMutablePointer<CChar>?>?
) -> Int32 {
    guard let ptr, let samples, count > 0, let outText else { return -1 }
    outText.pointee = nil
    let bridge = Unmanaged<FluidAudioBridgeInternal>.fromOpaque(ptr).takeUnretainedValue()
    let values = Array(UnsafeBufferPointer(start: samples, count: Int(count)))
    do {
        outText.pointee = strdup(try bridge.unifiedLiveFeed(values))
        return 0
    } catch { return -1 }
}

/// Drops what the live session heard without decoding the rest. Safe to call at any time.
@_cdecl("fluidaudio_unified_live_stop")
public func fluidaudio_unified_live_stop(_ ptr: UnsafeMutableRawPointer?) {
    guard let ptr else { return }
    Unmanaged<FluidAudioBridgeInternal>.fromOpaque(ptr).takeUnretainedValue().unifiedLiveStop()
}

/// Ends the live session and writes its whole text to `outText`.
@_cdecl("fluidaudio_unified_live_finish")
public func fluidaudio_unified_live_finish(
    _ ptr: UnsafeMutableRawPointer?,
    _ outText: UnsafeMutablePointer<UnsafeMutablePointer<CChar>?>?
) -> Int32 {
    guard let ptr, let outText else { return -1 }
    outText.pointee = nil
    let bridge = Unmanaged<FluidAudioBridgeInternal>.fromOpaque(ptr).takeUnretainedValue()
    do {
        outText.pointee = strdup(try bridge.unifiedLiveFinish())
        return 0
    } catch { return -1 }
}
