import CoreML
import Foundation
import FluidAudio

/// Nemotron 3.5 ASR Streaming (`nvidia/nemotron-3.5-asr-streaming-0.6b`), multilingual, loaded
/// only from a folder that already holds the model. OfficeKit downloads the pinned files
/// itself and checks their size and SHA-256; nothing here touches the network or deletes a file.
///
/// The folder is the `multilingual/2240ms` tier with `encoder_v2.mlmodelc` beside the other
/// models, which is how FluidAudio lays it out. FluidAudio loads `encoder_v2` in place of
/// `encoder` when it is there: the same weights, rebuilt so the Neural Engines of M2 and M3
/// Macs accept them. Words arrive in steps of 2.24 s of sound.
///
/// The models are loaded once and shared by two sessions: one that decodes whole recordings,
/// and one for the live preview, made the first time it is asked for.
final class NemotronEngine {
    /// The locales NVIDIA lists as working out of the box (transcription-ready and
    /// broad-coverage), plus `auto`. The model's `metadata.json` names 121 keys, most of them
    /// untrained or aliases; only these are accepted.
    static let languages: Set<String> = [
        "auto",
        "en-US", "en-GB", "es-US", "es-ES", "fr-FR", "fr-CA", "it-IT", "pt-BR", "pt-PT", "nl-NL",
        "de-DE", "tr-TR", "ru-RU", "ar-AR", "hi-IN", "ja-JP", "ko-KR", "vi-VN", "uk-UA",
        "pl-PL", "sv-SE", "cs-CZ", "nb-NO", "da-DK", "bg-BG", "fi-FI", "hr-HR", "sk-SK", "zh-CN",
        "hu-HU", "ro-RO", "et-EE",
    ]
    /// What the loader opens. Kept in step with `NEMOTRON_3_5_MULTILINGUAL_2240` in
    /// model_manifests.rs.
    static let requiredBundles = [
        ModelNames.NemotronMultilingualStreaming.encoderV2File,
        "decoder_joint.mlmodelc",
        ModelNames.NemotronMultilingualStreaming.decoderFile,
        ModelNames.NemotronMultilingualStreaming.jointFile,
    ]
    static let requiredFiles = [
        ModelNames.NemotronMultilingualStreaming.tokenizer,
        ModelNames.NemotronMultilingualStreaming.metadata,
    ]

    private let shared: SharedNemotronMultilingualModels
    private let oneShot: StreamingNemotronMultilingualAsrManager
    private var live: StreamingNemotronMultilingualAsrManager?

    private init(shared: SharedNemotronMultilingualModels, oneShot: StreamingNemotronMultilingualAsrManager) {
        self.shared = shared
        self.oneShot = oneShot
    }

    /// Every bundle must be a real folder and each JSON file a real file before CoreML sees them.
    static func filesPresent(directory: URL) -> Bool {
        let files = FileManager.default
        func kind(_ name: String) -> FileAttributeType? {
            (try? files.attributesOfItem(atPath: directory.appendingPathComponent(name).path))?[.type]
                as? FileAttributeType
        }
        return requiredBundles.allSatisfy { kind($0) == .typeDirectory }
            && requiredFiles.allSatisfy { kind($0) == .typeRegular }
    }

    private static func session(_ shared: SharedNemotronMultilingualModels) async throws
        -> StreamingNemotronMultilingualAsrManager
    {
        let manager = StreamingNemotronMultilingualAsrManager()
        try await manager.loadFromShared(shared)
        return manager
    }

    static func load(directory: URL) async throws -> NemotronEngine {
        guard filesPresent(directory: directory) else { throw BridgeError.notInitialized }
        // FluidAudio pins the int8 encoder to the Neural Engine; the default here is that.
        let shared = try await StreamingNemotronMultilingualAsrManager.preloadShared(from: directory)
        // An unknown language quietly becomes `auto` inside FluidAudio. Every locale offered
        // must be one this model file really knows, so a choice is never silently dropped.
        let detect = shared.config.promptId(forLanguage: "auto")
        for language in languages where language != "auto" {
            guard shared.config.promptId(forLanguage: language) != detect else {
                throw BridgeError.notInitialized
            }
        }
        return NemotronEngine(shared: shared, oneShot: try await session(shared))
    }

    /// The text of a whole buffer, decoded in a session of its own.
    func transcribe(_ samples: [Float], language: String) async throws -> String {
        guard !samples.isEmpty, Self.languages.contains(language) else { throw BridgeError.noResult }
        await oneShot.reset()
        await oneShot.setLanguage(language)
        _ = try await oneShot.process(samples: samples)
        let text = try await oneShot.finish()
        await oneShot.reset()
        return text.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// Begin a live session in `language`. Any earlier one is dropped.
    func liveStart(language: String) async throws {
        guard Self.languages.contains(language) else { throw BridgeError.noResult }
        if live == nil {
            live = try await Self.session(shared)
        }
        await live?.reset()
        await live?.setLanguage(language)
    }

    /// Add audio to the live session and return everything heard so far.
    func liveFeed(_ samples: [Float]) async throws -> String {
        guard let live, !samples.isEmpty else { throw BridgeError.notInitialized }
        _ = try await live.process(samples: samples)
        return await live.getPartialTranscript().trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// Decode what is left, return the whole text, and clear the session.
    func liveFinish() async throws -> String {
        guard let live else { throw BridgeError.notInitialized }
        let text = try await live.finish()
        await live.reset()
        return text.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// Forget the live session's audio and text. The loaded models stay.
    func liveStop() async {
        await live?.reset()
    }
}

extension FluidAudioBridgeInternal {
    func initializeCachedNemotron(directory: URL) throws {
        nemotronEngine = try bridgeAwait { try await NemotronEngine.load(directory: directory) }
    }

    func nemotronTranscribe(_ samples: [Float], language: String) throws -> String {
        guard let engine = nemotronEngine else { throw BridgeError.notInitialized }
        return try bridgeAwait { try await engine.transcribe(samples, language: language) }
    }

    func nemotronLiveStart(language: String) throws {
        guard let engine = nemotronEngine else { throw BridgeError.notInitialized }
        try bridgeAwait { try await engine.liveStart(language: language) }
    }

    func nemotronLiveFeed(_ samples: [Float]) throws -> String {
        guard let engine = nemotronEngine else { throw BridgeError.notInitialized }
        return try bridgeAwait { try await engine.liveFeed(samples) }
    }

    func nemotronLiveFinish() throws -> String {
        guard let engine = nemotronEngine else { throw BridgeError.notInitialized }
        return try bridgeAwait { try await engine.liveFinish() }
    }

    func nemotronLiveStop() {
        guard let engine = nemotronEngine else { return }
        try? bridgeAwait { await engine.liveStop() }
    }
}

// MARK: - C entry points

private func nemotronBridge(_ ptr: UnsafeMutableRawPointer?) -> FluidAudioBridgeInternal? {
    guard let ptr else { return nil }
    return Unmanaged<FluidAudioBridgeInternal>.fromOpaque(ptr).takeUnretainedValue()
}

/// A language argument: `auto` or one of `NemotronEngine.languages`. Anything else is nil.
private func nemotronLanguage(_ language: UnsafePointer<CChar>?) -> String? {
    guard let language, let text = String(validatingUTF8: language), NemotronEngine.languages.contains(text)
    else { return nil }
    return text
}

/// Loads Nemotron 3.5 from `path`. Returns 0, or -1 when the folder is missing, incomplete or
/// cannot be loaded. It never downloads.
@_cdecl("fluidaudio_initialize_nemotron_cached")
public func fluidaudio_initialize_nemotron_cached(
    _ ptr: UnsafeMutableRawPointer?, _ path: UnsafePointer<CChar>?
) -> Int32 {
    guard let bridge = nemotronBridge(ptr), let directory = cachedModelDirectory(path) else { return -1 }
    do {
        try bridge.initializeCachedNemotron(directory: directory)
        return 0
    } catch { return -1 }
}

@_cdecl("fluidaudio_is_nemotron_available")
public func fluidaudio_is_nemotron_available(_ ptr: UnsafeMutableRawPointer?) -> Int32 {
    nemotronBridge(ptr)?.nemotronEngine == nil ? 0 : 1
}

/// Transcribes 16 kHz mono samples in `language` (`auto` or a locale such as `ja-JP`) and
/// writes the text to `outText` (free it with `fluidaudio_free_string`).
@_cdecl("fluidaudio_nemotron_transcribe")
public func fluidaudio_nemotron_transcribe(
    _ ptr: UnsafeMutableRawPointer?,
    _ samples: UnsafePointer<Float>?,
    _ count: UInt32,
    _ language: UnsafePointer<CChar>?,
    _ outText: UnsafeMutablePointer<UnsafeMutablePointer<CChar>?>?
) -> Int32 {
    guard let outText else { return -1 }
    outText.pointee = nil
    guard let bridge = nemotronBridge(ptr), let samples, count > 0, let language = nemotronLanguage(language)
    else { return -1 }
    let values = Array(UnsafeBufferPointer(start: samples, count: Int(count)))
    do {
        outText.pointee = strdup(try bridge.nemotronTranscribe(values, language: language))
        return 0
    } catch { return -1 }
}

/// Starts (or restarts) the live session in `language`.
@_cdecl("fluidaudio_nemotron_live_start")
public func fluidaudio_nemotron_live_start(
    _ ptr: UnsafeMutableRawPointer?, _ language: UnsafePointer<CChar>?
) -> Int32 {
    guard let bridge = nemotronBridge(ptr), let language = nemotronLanguage(language) else { return -1 }
    do {
        try bridge.nemotronLiveStart(language: language)
        return 0
    } catch { return -1 }
}

/// Feeds 16 kHz mono samples and writes the text heard so far to `outText`.
@_cdecl("fluidaudio_nemotron_live_feed")
public func fluidaudio_nemotron_live_feed(
    _ ptr: UnsafeMutableRawPointer?,
    _ samples: UnsafePointer<Float>?,
    _ count: UInt32,
    _ outText: UnsafeMutablePointer<UnsafeMutablePointer<CChar>?>?
) -> Int32 {
    guard let outText else { return -1 }
    outText.pointee = nil
    guard let bridge = nemotronBridge(ptr), let samples, count > 0 else { return -1 }
    let values = Array(UnsafeBufferPointer(start: samples, count: Int(count)))
    do {
        outText.pointee = strdup(try bridge.nemotronLiveFeed(values))
        return 0
    } catch { return -1 }
}

/// Ends the live session and writes its whole text to `outText`.
@_cdecl("fluidaudio_nemotron_live_finish")
public func fluidaudio_nemotron_live_finish(
    _ ptr: UnsafeMutableRawPointer?,
    _ outText: UnsafeMutablePointer<UnsafeMutablePointer<CChar>?>?
) -> Int32 {
    guard let outText else { return -1 }
    outText.pointee = nil
    guard let bridge = nemotronBridge(ptr) else { return -1 }
    do {
        outText.pointee = strdup(try bridge.nemotronLiveFinish())
        return 0
    } catch { return -1 }
}

/// Drops what the live session heard without decoding the rest. Safe to call at any time.
@_cdecl("fluidaudio_nemotron_live_stop")
public func fluidaudio_nemotron_live_stop(_ ptr: UnsafeMutableRawPointer?) {
    nemotronBridge(ptr)?.nemotronLiveStop()
}
