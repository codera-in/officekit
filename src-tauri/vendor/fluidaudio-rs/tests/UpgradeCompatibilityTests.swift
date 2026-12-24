import Foundation
import XCTest
import FluidAudio
@testable import FluidAudioBridge

/// What an upgrade of FluidAudio must not change: the folders and file names of models a user
/// has already downloaded, and what the new Parakeet Unified loader needs on disk.
final class UpgradeCompatibilityTests: XCTestCase {
    func testDownloadedParakeetAndDictionaryModelsKeepTheirFolderAndFileNames() {
        XCTAssertEqual(Repo.parakeetV3.folderName, "parakeet-tdt-0.6b-v3")
        XCTAssertEqual(Repo.parakeetV2.folderName, "parakeet-tdt-0.6b-v2")
        XCTAssertEqual(Repo.parakeetCtc110m.folderName, "parakeet-ctc-110m-coreml")
        XCTAssertEqual(ModelNames.ASR.preprocessorFile, "Preprocessor.mlmodelc")
        XCTAssertEqual(ModelNames.ASR.encoderFile, "Encoder.mlmodelc")
        XCTAssertEqual(ModelNames.ASR.decoderFile, "Decoder.mlmodelc")
        XCTAssertEqual(ModelNames.ASR.jointV3File, "JointDecisionv3.mlmodelc")
        XCTAssertEqual(ModelNames.ASR.jointFile, "JointDecision.mlmodelc")
        XCTAssertEqual(ModelNames.ASR.vocabularyFile, "parakeet_vocab.json")
    }

    func testVendoredQwen3KeepsTheFileNamesOfTheRemovedFluidAudioBackend() {
        XCTAssertEqual(Qwen3AsrFileNames.audioEncoderFile, "qwen3_asr_audio_encoder_v2.mlmodelc")
        XCTAssertEqual(Qwen3AsrFileNames.decoderStatefulFile, "qwen3_asr_decoder_stateful.mlmodelc")
        XCTAssertEqual(Qwen3AsrFileNames.embeddingsFile, "qwen3_asr_embeddings.bin")
    }

    func testParakeetUnifiedUsesTheInt8StreamingEncoderAndFluidAudiosFolder() {
        XCTAssertEqual(Repo.parakeetUnified.folderName, "parakeet-unified-en-0.6b")
        XCTAssertEqual(
            ParakeetUnifiedEngine.requiredBundles,
            [
                "parakeet_unified_encoder_streaming_70_7_7_int8.mlmodelc",
                "parakeet_unified_decoder.mlmodelc",
                "parakeet_unified_joint_decision_single_step.mlmodelc",
            ])
        XCTAssertEqual(ParakeetUnifiedEngine.vocabularyFile, "vocab.json")
    }

    func testParakeetUnifiedEntryPointsRejectNullMissingAndIncompleteFolders() throws {
        XCTAssertEqual(fluidaudio_initialize_unified_asr_cached(nil, nil), -1)
        XCTAssertEqual(fluidaudio_is_unified_asr_available(nil), 0)
        XCTAssertEqual(fluidaudio_unified_live_start(nil), -1)
        fluidaudio_unified_live_stop(nil)
        let bridge = fluidaudio_bridge_create()
        defer { fluidaudio_bridge_destroy(bridge) }
        XCTAssertEqual(fluidaudio_initialize_unified_asr_cached(bridge, nil), -1)
        "".withCString { XCTAssertEqual(fluidaudio_initialize_unified_asr_cached(bridge, $0), -1) }

        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        root.path.withCString { XCTAssertEqual(fluidaudio_initialize_unified_asr_cached(bridge, $0), -1) }
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        XCTAssertFalse(ParakeetUnifiedEngine.filesPresent(directory: root))
        // Every bundle but no vocabulary, then a vocabulary that is a folder: neither is a model.
        for name in ParakeetUnifiedEngine.requiredBundles {
            try FileManager.default.createDirectory(
                at: root.appendingPathComponent(name), withIntermediateDirectories: true)
        }
        XCTAssertFalse(ParakeetUnifiedEngine.filesPresent(directory: root))
        let vocabulary = root.appendingPathComponent(ParakeetUnifiedEngine.vocabularyFile)
        try FileManager.default.createDirectory(at: vocabulary, withIntermediateDirectories: true)
        XCTAssertFalse(ParakeetUnifiedEngine.filesPresent(directory: root))
        try FileManager.default.removeItem(at: vocabulary)
        try Data("{}".utf8).write(to: vocabulary)
        XCTAssertTrue(ParakeetUnifiedEngine.filesPresent(directory: root))
        // The names are right but the bundles are empty: the load fails and nothing is kept.
        root.path.withCString { XCTAssertEqual(fluidaudio_initialize_unified_asr_cached(bridge, $0), -1) }
        XCTAssertEqual(fluidaudio_is_unified_asr_available(bridge), 0)
        XCTAssertEqual(fluidaudio_is_asr_available(bridge), 0)

        // Without a loaded model the live session refuses to start, feed or finish.
        XCTAssertEqual(fluidaudio_unified_live_start(bridge), -1)
        var text: UnsafeMutablePointer<CChar>?
        let samples = [Float](repeating: 0, count: 160)
        XCTAssertEqual(fluidaudio_unified_live_feed(bridge, samples, UInt32(samples.count), &text), -1)
        XCTAssertNil(text)
        XCTAssertEqual(fluidaudio_unified_live_feed(bridge, samples, 0, &text), -1)
        XCTAssertEqual(fluidaudio_unified_live_feed(bridge, nil, 160, &text), -1)
        XCTAssertEqual(fluidaudio_unified_live_feed(bridge, samples, 160, nil), -1)
        XCTAssertEqual(fluidaudio_unified_live_finish(bridge, &text), -1)
        XCTAssertEqual(fluidaudio_unified_live_finish(bridge, nil), -1)
        XCTAssertNil(text)
        fluidaudio_unified_live_stop(bridge)
    }

    func testQwen3StreamingNeedsAModelFolder() {
        let bridge = fluidaudio_bridge_create()
        defer { fluidaudio_bridge_destroy(bridge) }
        XCTAssertEqual(fluidaudio_initialize_qwen3_streaming(nil, nil), -1)
        XCTAssertEqual(fluidaudio_initialize_qwen3_streaming(bridge, nil), -1)
        let missing = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        missing.path.withCString { XCTAssertEqual(fluidaudio_initialize_qwen3_streaming(bridge, $0), -1) }
    }

    func testPcmBufferRefusesNoSamplesAndKeepsEverySample() throws {
        XCTAssertThrowsError(try bridgePcmBuffer([]))
        let buffer = try bridgePcmBuffer([0.25, -0.5, 1])
        XCTAssertEqual(buffer.frameLength, 3)
        XCTAssertEqual(buffer.format.sampleRate, 16_000)
        XCTAssertEqual(buffer.format.channelCount, 1)
        XCTAssertEqual(buffer.floatChannelData?[0][1], -0.5)
    }
}
