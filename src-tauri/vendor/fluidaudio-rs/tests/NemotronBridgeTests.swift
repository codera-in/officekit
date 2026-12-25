import Foundation
import XCTest
import FluidAudio
@testable import FluidAudioBridge

final class NemotronBridgeTests: XCTestCase {
    func testNemotronLoadsTheSecondEncoderBuildAndOffersOnlyWorkingLocales() {
        // OfficeKit keeps the model where FluidAudio would: this folder, then multilingual/2240ms.
        XCTAssertEqual(Repo.nemotronMultilingual.folderName, "nemotron-multilingual")
        XCTAssertEqual(
            Repo.nemotronMultilingual.remotePath,
            "FluidInference/Nemotron-3.5-ASR-Streaming-Multilingual-0.6b-CoreML")
        XCTAssertEqual(
            NemotronEngine.requiredBundles,
            ["encoder_v2.mlmodelc", "decoder_joint.mlmodelc", "decoder.mlmodelc", "joint.mlmodelc"])
        XCTAssertEqual(NemotronEngine.requiredFiles, ["tokenizer.json", "metadata.json"])
        // 32 locales NVIDIA lists as working out of the box, and auto.
        XCTAssertEqual(NemotronEngine.languages.count, 33)
        XCTAssertTrue(NemotronEngine.languages.contains("auto"))
        XCTAssertTrue(NemotronEngine.languages.contains("ja-JP"))
        // Named in the model's file, but needing fine-tuning: not offered.
        for locale in ["el-GR", "he-IL", "th-TH", "nn-NO", "lt-LT", "lv-LV", "mt-MT", "sl-SI"] {
            XCTAssertFalse(NemotronEngine.languages.contains(locale), locale)
        }
        // The folder of the 2.24 s tier that has the second encoder build.
        XCTAssertTrue(ModelNames.NemotronMultilingualStreaming.encoderV2ChunkMs.contains(2240))
    }

    func testNemotronEntryPointsRejectNullMissingAndIncompleteFoldersAndUnknownLanguages() throws {
        XCTAssertEqual(fluidaudio_initialize_nemotron_cached(nil, nil), -1)
        XCTAssertEqual(fluidaudio_is_nemotron_available(nil), 0)
        fluidaudio_nemotron_live_stop(nil)
        let bridge = fluidaudio_bridge_create()
        defer { fluidaudio_bridge_destroy(bridge) }
        XCTAssertEqual(fluidaudio_initialize_nemotron_cached(bridge, nil), -1)
        "".withCString { XCTAssertEqual(fluidaudio_initialize_nemotron_cached(bridge, $0), -1) }

        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        root.path.withCString { XCTAssertEqual(fluidaudio_initialize_nemotron_cached(bridge, $0), -1) }
        for name in NemotronEngine.requiredBundles {
            try FileManager.default.createDirectory(
                at: root.appendingPathComponent(name), withIntermediateDirectories: true)
        }
        try Data("{}".utf8).write(to: root.appendingPathComponent("tokenizer.json"))
        XCTAssertFalse(NemotronEngine.filesPresent(directory: root))
        try Data("{}".utf8).write(to: root.appendingPathComponent("metadata.json"))
        XCTAssertTrue(NemotronEngine.filesPresent(directory: root))
        // The names are right but nothing in them is a model: the load fails, nothing is kept.
        root.path.withCString { XCTAssertEqual(fluidaudio_initialize_nemotron_cached(bridge, $0), -1) }
        XCTAssertEqual(fluidaudio_is_nemotron_available(bridge), 0)

        var text: UnsafeMutablePointer<CChar>?
        let samples = [Float](repeating: 0, count: 160)
        "auto".withCString { language in
            XCTAssertEqual(fluidaudio_nemotron_transcribe(bridge, samples, 160, language, &text), -1)
            XCTAssertEqual(fluidaudio_nemotron_transcribe(bridge, samples, 0, language, &text), -1)
            XCTAssertEqual(fluidaudio_nemotron_transcribe(bridge, nil, 160, language, &text), -1)
            XCTAssertEqual(fluidaudio_nemotron_transcribe(bridge, samples, 160, language, nil), -1)
            XCTAssertEqual(fluidaudio_nemotron_live_start(bridge, language), -1)
        }
        // A language outside the list is refused before anything else is looked at.
        for unknown in ["", "xx-XX", "el-GR", "JA-jp", "en"] {
            unknown.withCString { language in
                XCTAssertEqual(fluidaudio_nemotron_transcribe(bridge, samples, 160, language, &text), -1)
                XCTAssertEqual(fluidaudio_nemotron_live_start(bridge, language), -1)
            }
        }
        XCTAssertEqual(fluidaudio_nemotron_transcribe(bridge, samples, 160, nil, &text), -1)
        XCTAssertEqual(fluidaudio_nemotron_live_start(bridge, nil), -1)
        XCTAssertEqual(fluidaudio_nemotron_live_feed(bridge, samples, 160, &text), -1)
        XCTAssertEqual(fluidaudio_nemotron_live_feed(bridge, samples, 160, nil), -1)
        XCTAssertEqual(fluidaudio_nemotron_live_finish(bridge, &text), -1)
        XCTAssertEqual(fluidaudio_nemotron_live_finish(bridge, nil), -1)
        XCTAssertNil(text)
        fluidaudio_nemotron_live_stop(bridge)
    }
}
