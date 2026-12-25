import Foundation
import XCTest
import FluidAudio
@testable import FluidAudioBridge

final class SenseVoiceBridgeTests: XCTestCase {
    func testSenseVoiceUsesTheInt8EncoderInverseTextNormAndFluidAudiosFolder() {
        XCTAssertEqual(Repo.senseVoiceSmall.folderName, "sensevoice-small")
        XCTAssertEqual(
            SenseVoiceEngine.requiredBundles,
            ["SenseVoicePreprocessor.mlmodelc", "SenseVoiceSmall_int8.mlmodelc"])
        XCTAssertEqual(SenseVoiceEngine.vocabularyFile, "vocab.json")
        // 14 writes punctuation and digits; FluidAudio's default (15) does not.
        XCTAssertEqual(SenseVoiceEngine.textNorm, 14)
        XCTAssertNotEqual(SenseVoiceEngine.textNorm, SenseVoiceConfig.defaultTextNorm)
        XCTAssertEqual(SenseVoiceEngine.languages, [0, 3, 4, 7, 11, 12])
        // Under the 108 s (1,800 frames) at which FluidAudio cuts audio without saying so.
        XCTAssertEqual(SenseVoiceConfig.maxFrames, 1_800)
        XCTAssertLessThan(SenseVoiceEngine.maximumSamples, 108 * 16_000)
    }

    func testSenseVoiceEntryPointsRejectNullMissingAndIncompleteFolders() throws {
        XCTAssertEqual(fluidaudio_initialize_sensevoice_cached(nil, nil), -1)
        XCTAssertEqual(fluidaudio_is_sensevoice_available(nil), 0)
        let bridge = fluidaudio_bridge_create()
        defer { fluidaudio_bridge_destroy(bridge) }
        XCTAssertEqual(fluidaudio_initialize_sensevoice_cached(bridge, nil), -1)
        "".withCString { XCTAssertEqual(fluidaudio_initialize_sensevoice_cached(bridge, $0), -1) }

        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        root.path.withCString { XCTAssertEqual(fluidaudio_initialize_sensevoice_cached(bridge, $0), -1) }
        // The right names with nothing inside: FluidAudio's own check refuses the folder before
        // CoreML is asked to open it.
        for name in SenseVoiceEngine.requiredBundles {
            try FileManager.default.createDirectory(
                at: root.appendingPathComponent(name), withIntermediateDirectories: true)
        }
        XCTAssertFalse(SenseVoiceEngine.filesPresent(directory: root))
        try Data("[]".utf8).write(to: root.appendingPathComponent(SenseVoiceEngine.vocabularyFile))
        XCTAssertTrue(SenseVoiceEngine.filesPresent(directory: root))
        XCTAssertFalse(SenseVoiceModels.modelsExist(at: root, precision: .int8))
        root.path.withCString { XCTAssertEqual(fluidaudio_initialize_sensevoice_cached(bridge, $0), -1) }
        XCTAssertEqual(fluidaudio_is_sensevoice_available(bridge), 0)

        // Nothing loaded: transcription is refused and no text is returned.
        var text: UnsafeMutablePointer<CChar>?
        let samples = [Float](repeating: 0, count: 160)
        XCTAssertEqual(fluidaudio_sensevoice_transcribe(bridge, samples, 160, 0, &text), -1)
        XCTAssertNil(text)
        XCTAssertEqual(fluidaudio_sensevoice_transcribe(bridge, samples, 0, 0, &text), -1)
        XCTAssertEqual(fluidaudio_sensevoice_transcribe(bridge, nil, 160, 0, &text), -1)
        XCTAssertEqual(fluidaudio_sensevoice_transcribe(bridge, samples, 160, 0, nil), -1)
        XCTAssertEqual(fluidaudio_sensevoice_transcribe(nil, samples, 160, 0, &text), -1)
    }
}
