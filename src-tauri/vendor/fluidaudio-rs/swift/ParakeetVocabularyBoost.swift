import FluidAudio
import Foundation

/// Tuning for Parakeet custom-vocabulary correction. Parakeet takes no text prompt, so the
/// personal dictionary is applied after decoding: a small CTC model listens to the same audio
/// for the listed terms and rewrites near-miss words using Parakeet's token timings.
enum ParakeetVocabularyBoostSettings {
    /// Stricter than FluidAudio's size-based default (0.55). MacParakeet measured 0.55 making
    /// dozens of false replacements on ordinary English; 0.65 kept term recall high while the
    /// LibriSpeech error rate moved by about 0.1 point.
    static let minSimilarity: Float = 0.65
    /// Shorter terms ("PR", "UI") match too many ordinary words.
    static let minTermLength = 3
    static let termWeight: Float = 10.0
    /// Matches the dictionary's own bounds (dictation_quality::MAX_VOCABULARY_TERMS / _CHARACTERS).
    static let maxTerms = 256
    static let maxTermCharacters = 64
    /// Dictation clips are short; longer audio skips correction rather than holding it in memory twice.
    static let maxAudioSeconds: Double = 5 * 60
    static let sampleRate: Double = 16_000

    /// Trim, drop blank, short or over-long terms, and keep the first spelling of each term.
    static func normalizedTerms(_ raw: [String]) -> [String] {
        var seen = Set<String>()
        var terms: [String] = []
        for value in raw {
            let term = value.split(whereSeparator: \.isWhitespace).joined(separator: " ")
            guard term.count >= minTermLength, term.count <= maxTermCharacters else { continue }
            guard seen.insert(term.lowercased()).inserted else { continue }
            terms.append(term)
            if terms.count == maxTerms { break }
        }
        return terms
    }

    static func audioFits(sampleCount: Int) -> Bool {
        sampleCount > 0 && Double(sampleCount) <= maxAudioSeconds * sampleRate
    }
}

/// Holds the CTC model and the prepared vocabulary. Every method is safe to call from any
/// thread, and every failure leaves the transcript as Parakeet produced it.
final class ParakeetVocabularyBooster: @unchecked Sendable {
    private struct Models {
        let ctc: CtcModels
        let directory: URL
        let tokenizer: CtcTokenizer
    }

    private struct Prepared {
        let terms: [String]
        let context: CustomVocabularyContext
        let spotter: CtcKeywordSpotter
        let rescorer: VocabularyRescorer
        let cbw: Float
    }

    private let lock = NSLock()
    private var models: Models?
    private var prepared: Prepared?
    private var requestedTerms: [String] = []

    var modelsLoaded: Bool {
        lock.lock()
        defer { lock.unlock() }
        return models != nil
    }

    var activeTermCount: Int {
        lock.lock()
        defer { lock.unlock() }
        return prepared?.terms.count ?? 0
    }

    /// Download the CTC model if it is missing, then load it. Called only from explicit
    /// Parakeet preparation, which already downloads the speech model itself.
    func downloadAndLoad() async throws {
        let directory = try await CtcModels.download()
        try await load(from: directory)
    }

    /// Load the CTC model only when it is already on disk. Never touches the network.
    @discardableResult
    func loadCachedIfPresent() async -> Bool {
        let directory = CtcModels.defaultCacheDirectory()
        guard CtcModels.modelsExist(at: directory) else { return false }
        do {
            try await load(from: directory)
            return true
        } catch {
            return false
        }
    }

    private func load(from directory: URL) async throws {
        if modelsLoaded { return }
        let ctc = try await CtcModels.load(from: directory)
        let tokenizer = try await CtcTokenizer.load(from: directory)
        lock.lock()
        models = Models(ctc: ctc, directory: directory, tokenizer: tokenizer)
        let pending = requestedTerms
        lock.unlock()
        try await prepare(pending)
    }

    /// Remember the terms and, when the model is loaded, rebuild the rescorer if they changed.
    func setTerms(_ raw: [String]) async throws {
        let terms = ParakeetVocabularyBoostSettings.normalizedTerms(raw)
        lock.lock()
        requestedTerms = terms
        let unchanged = prepared?.terms == terms || (terms.isEmpty && prepared == nil)
        lock.unlock()
        if unchanged { return }
        try await prepare(terms)
    }

    private func prepare(_ terms: [String]) async throws {
        lock.lock()
        let loaded = models
        lock.unlock()
        guard let loaded, !terms.isEmpty else {
            lock.lock()
            prepared = nil
            lock.unlock()
            return
        }
        let vocabularyTerms = terms.compactMap { term -> CustomVocabularyTerm? in
            let tokenIds = loaded.tokenizer.encode(term)
            guard !tokenIds.isEmpty else { return nil }
            return CustomVocabularyTerm(
                text: term,
                weight: ParakeetVocabularyBoostSettings.termWeight,
                aliases: nil,
                tokenIds: nil,
                ctcTokenIds: tokenIds
            )
        }
        guard !vocabularyTerms.isEmpty else {
            lock.lock()
            prepared = nil
            lock.unlock()
            return
        }
        let context = CustomVocabularyContext(
            terms: vocabularyTerms,
            minSimilarity: ParakeetVocabularyBoostSettings.minSimilarity,
            minTermLength: ParakeetVocabularyBoostSettings.minTermLength
        )
        let spotter = CtcKeywordSpotter(models: loaded.ctc, blankId: loaded.ctc.vocabulary.count)
        let rescorer = try await VocabularyRescorer.create(
            spotter: spotter,
            vocabulary: context,
            config: .default,
            ctcModelDirectory: loaded.directory
        )
        let cbw = ContextBiasingConstants.rescorerConfig(forVocabSize: vocabularyTerms.count).cbw
        lock.lock()
        // A newer request may have arrived while this one was building; keep only the latest.
        if requestedTerms == terms {
            prepared = Prepared(terms: terms, context: context, spotter: spotter, rescorer: rescorer, cbw: cbw)
        }
        lock.unlock()
    }

    /// Correct dictionary terms in a Parakeet transcript. Returns the input unchanged when there
    /// is no vocabulary, no model, no timings, audio is too long, or anything fails.
    func apply(transcript: String, tokenTimings: [TokenTiming]?, samples: [Float]) async -> String {
        lock.lock()
        let current = prepared
        lock.unlock()
        guard let current,
              let tokenTimings, !tokenTimings.isEmpty,
              !transcript.isEmpty,
              ParakeetVocabularyBoostSettings.audioFits(sampleCount: samples.count)
        else { return transcript }
        do {
            let spot = try await current.spotter.spotKeywordsWithLogProbs(
                audioSamples: samples,
                customVocabulary: current.context,
                minScore: nil
            )
            guard !spot.logProbs.isEmpty else { return transcript }
            let output = current.rescorer.ctcTokenRescore(
                transcript: transcript,
                tokenTimings: tokenTimings,
                logProbs: spot.logProbs,
                frameDuration: spot.frameDuration,
                cbw: current.cbw,
                marginSeconds: ContextBiasingConstants.defaultMarginSeconds,
                minSimilarity: ParakeetVocabularyBoostSettings.minSimilarity
            )
            return output.wasModified ? output.text : transcript
        } catch {
            return transcript
        }
    }
}
