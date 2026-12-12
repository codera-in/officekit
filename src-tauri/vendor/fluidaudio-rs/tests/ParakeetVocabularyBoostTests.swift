import Foundation
import XCTest
import FluidAudio
@testable import FluidAudioBridge

final class ParakeetVocabularyBoostTests: XCTestCase {
    func testTermsAreTrimmedDedupedAndBounded() {
        let terms = ParakeetVocabularyBoostSettings.normalizedTerms([
            "  kubectl ", "Kubectl", "pull\t request", "PR", "", "   ",
            String(repeating: "x", count: 65), "machan",
        ])
        XCTAssertEqual(terms, ["kubectl", "pull request", "machan"])

        let many = (0..<300).map { "term\($0)" }
        XCTAssertEqual(ParakeetVocabularyBoostSettings.normalizedTerms(many).count, 256)
        XCTAssertEqual(
            ParakeetVocabularyBoostSettings.normalizedTerms([String(repeating: "y", count: 64)]).count, 1)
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
            tokenTimings: [],
            samples: [Float](repeating: 0, count: 16_000)
        )
        XCTAssertEqual(text, "cube cuttle get pods")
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
}
