import CoreML
import Foundation
import FluidAudio

/// SenseVoiceSmall (`FunAudioLLM/SenseVoiceSmall`), loaded only from a folder that already
/// holds the model. OfficeKit downloads the pinned files itself and checks their size and
/// SHA-256; nothing here touches the network or deletes a file.
///
/// The model reads one utterance at a time and has no streaming mode. The int8 encoder runs
/// on the Neural Engine (FluidAudio pins it to `.cpuAndNeuralEngine`); the front end runs on
/// the CPU.
final class SenseVoiceEngine {
    static let precision = SenseVoiceEncoderPrecision.int8
    /// Text-norm index 14 (`withitn`): digits, punctuation and casing are written out. The
    /// model's other setting, 15, returns bare lower-case words.
    static let textNorm: Int32 = 14
    /// The language indexes the model was trained with: auto-detect, Mandarin, English,
    /// Cantonese, Japanese, Korean.
    static let languages: Set<Int32> = [0, 3, 4, 7, 11, 12]
    /// The encoder's largest input is 1,800 frames of 60 ms (108 s) and FluidAudio cuts
    /// anything longer without saying so. Refuse it instead; the app sends pieces of about 25 s.
    static let maximumSamples = 100 * 16_000
    /// What `SenseVoiceModels.load(from:precision:)` opens. Kept in step with
    /// `SENSEVOICE_SMALL_INT8` in model_manifests.rs.
    static let requiredBundles = [
        ModelNames.SenseVoice.preprocessorFile,
        ModelNames.SenseVoice.encoderInt8 + ".mlmodelc",
    ]
    static let vocabularyFile = ModelNames.SenseVoice.vocabularyFile

    private let models: SenseVoiceModels
    /// One manager per language: the language is fixed when a manager is made. They share the
    /// loaded models, so a second language costs no second copy.
    private var managers: [Int32: SenseVoiceManager] = [:]
    private let lock = NSLock()

    private init(models: SenseVoiceModels) {
        self.models = models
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

    static func load(directory: URL) throws -> SenseVoiceEngine {
        guard filesPresent(directory: directory),
              SenseVoiceModels.modelsExist(at: directory, precision: precision)
        else { throw BridgeError.notInitialized }
        return SenseVoiceEngine(models: try SenseVoiceModels.load(from: directory, precision: precision))
    }

    private func manager(language: Int32) -> SenseVoiceManager {
        lock.lock()
        defer { lock.unlock() }
        if let manager = managers[language] { return manager }
        let manager = SenseVoiceManager(models: models, language: language, textNorm: Self.textNorm)
        managers[language] = manager
        return manager
    }

    /// The text of one utterance. `language` is one of `languages`.
    func transcribe(_ samples: [Float], language: Int32) async throws -> String {
        guard !samples.isEmpty, samples.count <= Self.maximumSamples, Self.languages.contains(language)
        else { throw BridgeError.noResult }
        return try await manager(language: language).transcribe(audio: samples)
            .trimmingCharacters(in: .whitespacesAndNewlines)
    }
}

extension FluidAudioBridgeInternal {
    func initializeCachedSenseVoice(directory: URL) throws {
        senseVoiceEngine = try SenseVoiceEngine.load(directory: directory)
    }

    func senseVoiceTranscribe(_ samples: [Float], language: Int32) throws -> String {
        guard let engine = senseVoiceEngine else { throw BridgeError.notInitialized }
        return try bridgeAwait { try await engine.transcribe(samples, language: language) }
    }
}

// MARK: - C entry points

/// Loads SenseVoiceSmall from `path`. Returns 0, or -1 when the folder is missing, incomplete
/// or cannot be loaded. It never downloads.
@_cdecl("fluidaudio_initialize_sensevoice_cached")
public func fluidaudio_initialize_sensevoice_cached(
    _ ptr: UnsafeMutableRawPointer?, _ path: UnsafePointer<CChar>?
) -> Int32 {
    guard let ptr, let directory = cachedModelDirectory(path) else { return -1 }
    let bridge = Unmanaged<FluidAudioBridgeInternal>.fromOpaque(ptr).takeUnretainedValue()
    do {
        try bridge.initializeCachedSenseVoice(directory: directory)
        return 0
    } catch { return -1 }
}

@_cdecl("fluidaudio_is_sensevoice_available")
public func fluidaudio_is_sensevoice_available(_ ptr: UnsafeMutableRawPointer?) -> Int32 {
    guard let ptr else { return 0 }
    let bridge = Unmanaged<FluidAudioBridgeInternal>.fromOpaque(ptr).takeUnretainedValue()
    return bridge.senseVoiceEngine == nil ? 0 : 1
}

/// Transcribes up to 100 s of 16 kHz mono samples and writes the text to `outText` (free it
/// with `fluidaudio_free_string`). `language` is 0 (auto), 3 (Mandarin), 4 (English),
/// 7 (Cantonese), 11 (Japanese) or 12 (Korean).
@_cdecl("fluidaudio_sensevoice_transcribe")
public func fluidaudio_sensevoice_transcribe(
    _ ptr: UnsafeMutableRawPointer?,
    _ samples: UnsafePointer<Float>?,
    _ count: UInt32,
    _ language: Int32,
    _ outText: UnsafeMutablePointer<UnsafeMutablePointer<CChar>?>?
) -> Int32 {
    guard let ptr, let samples, count > 0, let outText else { return -1 }
    outText.pointee = nil
    let bridge = Unmanaged<FluidAudioBridgeInternal>.fromOpaque(ptr).takeUnretainedValue()
    let values = Array(UnsafeBufferPointer(start: samples, count: Int(count)))
    do {
        outText.pointee = strdup(try bridge.senseVoiceTranscribe(values, language: language))
        return 0
    } catch { return -1 }
}
