import Foundation
import XCTest
import FluidAudio
@testable import FluidAudioBridge

final class ParakeetVocabularyBoostTests: XCTestCase {
    func testTermsAreTrimmedDedupedAndBounded() {
        let terms = ParakeetVocabularyBoostSettings.normalizedTerms([
            "  kubectl ", "Kubectl", "pull\t request", "PR", "", "   ",
            String(repeating: "x", count: 65), "machan", "SQL",
        ])
        // Words under five letters ("SQL", "mock") sound like too many ordinary words to listen for.
        XCTAssertEqual(terms, ["kubectl", "pull request", "machan"])
        XCTAssertEqual(ParakeetVocabularyBoostSettings.normalizedTerms(["mock", "mocks"]), ["mocks"])

        let many = (0..<300).map { "term\($0)" }
        XCTAssertEqual(ParakeetVocabularyBoostSettings.normalizedTerms(many).count, 256)
        XCTAssertEqual(
            ParakeetVocabularyBoostSettings.normalizedTerms([String(repeating: "y", count: 64)]).count, 1)
    }

    func testSimilarityThresholdIsTheMeasuredValueNotTheLibraryDefault() {
        // 0.55 (FluidAudio's default) made dozens of false replacements in MacParakeet's tests.
        XCTAssertEqual(ParakeetVocabularyBoostSettings.minSimilarity, 0.65)
    }

    func testARunawayCorrectionIsDroppedWhole() {
        let settings = ParakeetVocabularyBoostSettings.self
        // The report: one listed word turned up all over a sentence the speaker never said it in.
        let heard = "What more do we want to add. Some part of a plan that happened on that day."
        let runaway = "Mocks more mocks want to add. Some mocks of a plan that happened on that day."
        XCTAssertFalse(settings.acceptsCorrection(original: heard, corrected: runaway, terms: ["mocks"]))
        // A real fix or two is kept, and terms already in the text do not count.
        XCTAssertTrue(settings.acceptsCorrection(
            original: "Ask the cube cuttle team.", corrected: "Ask the kubectl team.", terms: ["kubectl"]))
        XCTAssertTrue(settings.acceptsCorrection(
            original: "kubectl and kubectl and cube cuttle", corrected: "kubectl and kubectl and kubectl", terms: ["kubectl"]))
        XCTAssertTrue(settings.acceptsCorrection(
            original: "machine and pull quest", corrected: "machan and pull request", terms: ["machan", "pull request"]))
        XCTAssertFalse(settings.acceptsCorrection(
            original: "a b c", corrected: "machan machan pull request", terms: ["machan", "pull request"]))
        XCTAssertEqual(settings.occurrences(of: "pull request", in: "Pull request, then pull-request."), 2)
        XCTAssertEqual(settings.occurrences(of: "mock", in: "mocking a mock"), 1)
    }

    func testOnlyShortNonEmptyAudioIsCorrected() {
        XCTAssertFalse(ParakeetVocabularyBoostSettings.audioFits(sampleCount: 0))
        XCTAssertTrue(ParakeetVocabularyBoostSettings.audioFits(sampleCount: 16_000))
        XCTAssertTrue(ParakeetVocabularyBoostSettings.audioFits(sampleCount: 300 * 16_000))
        XCTAssertFalse(ParakeetVocabularyBoostSettings.audioFits(sampleCount: 300 * 16_000 + 1))
    }

    func testWithoutTheVocabularyModelTranscriptsPassThroughUnchanged() async throws {
        let booster = ParakeetVocabularyBooster()
        try await booster.setTerms(["kubectl", "Postgres"])
        XCTAssertFalse(booster.modelsLoaded)
        XCTAssertEqual(booster.activeTermCount, 0)
        let text = await booster.apply(
            transcript: "cube cuttle get pods",
            tokenTimings: nil,
            samples: [Float](repeating: 0, count: 16_000)
        )
        XCTAssertEqual(text, "cube cuttle get pods")
    }

    func testCachedLoadIsOfflineAndKeepsAFolderItCannotLoad() async throws {
        let root = FileManager.default.temporaryDirectory
            .appendingPathComponent("ctc-\(UUID().uuidString)", isDirectory: true)
        defer { try? FileManager.default.removeItem(at: root) }
        let booster = ParakeetVocabularyBooster()

        let missing = await booster.loadCached(from: root.appendingPathComponent("missing"))
        XCTAssertFalse(missing)

        // Every file the model check looks for exists, but none is a real model.
        let broken = root.appendingPathComponent("broken", isDirectory: true)
        for name in ModelNames.CTC.requiredModels {
            try FileManager.default.createDirectory(
                at: broken.appendingPathComponent(name, isDirectory: true),
                withIntermediateDirectories: true)
            // Since FluidAudio 0.18 a bundle counts as present only with its root
            // `coremldata.bin` and a whole `model.mil` (an interrupted download lacks them).
            XCTAssertFalse(CtcModels.modelsExist(at: broken))
            let bundle = broken.appendingPathComponent(name)
            try Data().write(to: bundle.appendingPathComponent("coremldata.bin"))
            try Data("program(1.0)\n{\n}\n".utf8).write(to: bundle.appendingPathComponent("model.mil"))
        }
        try Data("{}".utf8).write(to: broken.appendingPathComponent(ModelNames.CTC.vocabularyPath))
        XCTAssertTrue(CtcModels.modelsExist(at: broken))

        let loaded = await booster.loadCached(from: broken)
        XCTAssertFalse(loaded)
        XCTAssertFalse(booster.modelsLoaded)
        // `CtcModels.load` would delete this folder and download again; the offline path keeps it.
        XCTAssertTrue(FileManager.default.fileExists(atPath: broken.path))
        XCTAssertTrue(CtcModels.modelsExist(at: broken))
    }

    func testTheVocabularyFolderIsTheOneTheAppRemovesWithParakeet() {
        // dictation::parakeet_vocabulary_directory deletes this folder with the last Parakeet.
        let folder = CtcModels.defaultCacheDirectory()
        XCTAssertEqual(folder.lastPathComponent, "parakeet-ctc-110m-coreml")
        XCTAssertEqual(folder.deletingLastPathComponent().lastPathComponent, "Models")
        XCTAssertEqual(
            folder.deletingLastPathComponent().deletingLastPathComponent().lastPathComponent,
            "FluidAudio")
    }

    // Without a model, unload is a no-op; the loaded-model cases are manual (docs/TESTING.md).
    func testUnloadWithoutAModelIsSafe() async throws {
        let booster = ParakeetVocabularyBooster()
        try await booster.setTerms(["kubectl"])
        booster.unload()
        XCTAssertFalse(booster.modelsLoaded)
        XCTAssertEqual(booster.activeTermCount, 0)
    }

    func testEntryPointRejectsBadInputAndReportsNoActiveTermsWithoutTheModel() {
        XCTAssertEqual(fluidaudio_set_asr_vocabulary(nil, nil), -1)
        let bridge = fluidaudio_bridge_create()
        defer { fluidaudio_bridge_destroy(bridge) }
        XCTAssertEqual(fluidaudio_set_asr_vocabulary(bridge, nil), -1)
        [CChar(bitPattern: 0xff), 0].withUnsafeBufferPointer { invalid in
            XCTAssertEqual(fluidaudio_set_asr_vocabulary(bridge, invalid.baseAddress), -1)
        }
        "kubectl\nPostgres\nmachan".withCString { terms in
            XCTAssertEqual(fluidaudio_set_asr_vocabulary(bridge, terms), 0)
        }
        "".withCString { terms in
            XCTAssertEqual(fluidaudio_set_asr_vocabulary(bridge, terms), 0)
        }
    }

    func testTranscribeWithOptionsRejectsNullInputAndAnUnloadedModelEitherWay() {
        let samples = [Float](repeating: 0, count: 16)
        let bridge = fluidaudio_bridge_create()
        defer { fluidaudio_bridge_destroy(bridge) }
        for correct: Int32 in [0, 1] {
            XCTAssertEqual(
                fluidaudio_transcribe_samples_with_options(nil, samples, 16, correct, nil, nil, nil, nil, nil), -1)
            XCTAssertEqual(
                fluidaudio_transcribe_samples_with_options(bridge, nil, 0, correct, nil, nil, nil, nil, nil), -1)
            // No Parakeet model is loaded, so both paths fail the same way instead of crashing.
            XCTAssertEqual(
                fluidaudio_transcribe_samples_with_options(bridge, samples, 16, correct, nil, nil, nil, nil, nil), -1)
        }
    }
}
