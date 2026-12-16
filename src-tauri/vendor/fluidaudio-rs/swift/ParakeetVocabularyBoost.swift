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
    /// Shorter terms match too many ordinary words: with "mock" listed, "what", "that" and "much" all came back
    /// as "mock" (reported 2026-12-16). A short word is still fixed by an explicit "Often misheard as" entry.
    static let minTermLength = 5
    /// One clip may gain a listed term this many times from correction; more means the rescorer is guessing,
    /// so the transcript is kept as Parakeet heard it.
    static let maxAddedTermsPerClip = 2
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

    /// How often `term` appears in `text` as whole words, ignoring case.
    static func occurrences(of term: String, in text: String) -> Int {
        let words = text.lowercased().split { !$0.isLetter && !$0.isNumber && $0 != "'" }.map(String.init)
        let wanted = term.lowercased().split { !$0.isLetter && !$0.isNumber && $0 != "'" }.map(String.init)
        guard !wanted.isEmpty, words.count >= wanted.count else { return 0 }
        return (0...(words.count - wanted.count)).filter { Array(words[$0..<($0 + wanted.count)]) == wanted }.count
    }

    /// Whether a corrected transcript may replace the original: listed terms together gain at most
    /// `maxAddedTermsPerClip` occurrences. A runaway correction is dropped whole, never half kept.
    static func acceptsCorrection(original: String, corrected: String, terms: [String]) -> Bool {
        let added = terms.reduce(0) { sum, term in
            sum + max(0, occurrences(of: term, in: corrected) - occurrences(of: term, in: original))
        }
        return added <= maxAddedTermsPerClip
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
        let activeCount: Int
        let context: CustomVocabularyContext
        let spotter: CtcKeywordSpotter
        let rescorer: VocabularyRescorer
        let cbw: Float
    }

    private let lock = NSLock()
    private var models: Models?
    private var prepared: Prepared?
    private var requestedTerms: [String] = []
    private var loading = false
    /// One background fetch per booster at a time.
    private var fetching = false
    /// Bumped by `unload`, so a load that finishes afterwards is dropped, not kept in memory.
    private var generation = 0

    private func locked<T>(_ body: () throws -> T) rethrows -> T {
        lock.lock()
        defer { lock.unlock() }
        return try body()
    }

    var modelsLoaded: Bool { locked { models != nil } }

    /// Terms the tokenizer could encode, i.e. the ones that can actually be corrected.
    var activeTermCount: Int { locked { prepared?.activeCount ?? 0 } }

    /// Make the vocabulary model ready without holding up Parakeet: load it from disk when it is
    /// there, otherwise download it (about 100 MB, once) and then load it. Owner decision
    /// 2026-12-12: an installed Parakeet fetches it automatically in the background. Until it is
    /// ready, and if anything fails, transcripts pass through uncorrected.
    func prepareInBackground(directory: URL = CtcModels.defaultCacheDirectory()) {
        let start = locked { () -> Int? in
            if models != nil || fetching { return nil }
            fetching = true
            return generation
        }
        guard let start else { return }
        Task.detached(priority: .utility) { [self] in
            defer { self.locked { self.fetching = false } }
            if await self.loadCached(from: directory) { return }
            guard let downloaded = try? await CtcModels.download(to: directory) else { return }
            // Cleanup ran during the download: keep the files, do not load them into memory.
            guard self.locked({ self.generation == start }) else { return }
            _ = await self.loadCached(from: downloaded)
        }
    }

    /// Load the vocabulary model only from files already on disk. Never touches the network:
    /// `CtcModels.loadDirect` does not fall back to a download (unlike `CtcModels.load`, which
    /// deletes and re-downloads a folder it cannot load). A folder that fails to load is kept.
    @discardableResult
    func loadCached(from directory: URL = CtcModels.defaultCacheDirectory()) async -> Bool {
        guard CtcModels.modelsExist(at: directory) else { return false }
        let claim = locked { () -> Int? in
            if models != nil || loading { return nil }
            loading = true
            return generation
        }
        guard let claim else { return modelsLoaded }
        defer { locked { loading = false } }
        do {
            let ctc = try await CtcModels.loadDirect(from: directory)
            let tokenizer = try await CtcTokenizer.load(from: directory)
            let pending = locked { () -> [String]? in
                guard generation == claim else { return nil }
                models = Models(ctc: ctc, directory: directory, tokenizer: tokenizer)
                return requestedTerms
            }
            guard let pending else { return false }
            try? await prepare(pending)
            return true
        } catch {
            return false
        }
    }

    /// Release the model and the prepared vocabulary (bridge cleanup).
    func unload() {
        locked {
            generation += 1
            models = nil
            prepared = nil
        }
    }

    /// Remember the terms and, when the model is loaded, rebuild the rescorer if they changed.
    /// A failed rebuild clears the old vocabulary, so removed terms are never corrected again.
    func setTerms(_ raw: [String]) async throws {
        let terms = ParakeetVocabularyBoostSettings.normalizedTerms(raw)
        let unchanged = locked {
            requestedTerms = terms
            return (prepared?.terms ?? []) == terms
        }
        if unchanged { return }
        do {
            try await prepare(terms)
        } catch {
            publish(nil, for: terms)
            throw error
        }
    }

    private func prepare(_ terms: [String]) async throws {
        let loaded = locked { models }
        let vocabularyTerms = loaded.map { loaded in
            terms.compactMap { term -> CustomVocabularyTerm? in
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
        } ?? []
        guard let loaded, !vocabularyTerms.isEmpty else {
            publish(nil, for: terms)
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
        publish(
            Prepared(
                terms: terms,
                activeCount: vocabularyTerms.count,
                context: context,
                spotter: spotter,
                rescorer: rescorer,
                cbw: cbw
            ),
            for: terms
        )
    }

    /// A newer request may have arrived while this one was building; keep only the latest.
    private func publish(_ value: Prepared?, for terms: [String]) {
        locked {
            if requestedTerms == terms { prepared = value }
        }
    }

    /// Correct dictionary terms in a Parakeet transcript. Returns the input unchanged when there
    /// is no vocabulary, no model, no timings, audio is too long, or anything fails.
    func apply(transcript: String, tokenTimings: [TokenTiming]?, samples: [Float]) async -> String {
        let current = locked { prepared }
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
            guard output.wasModified,
                  ParakeetVocabularyBoostSettings.acceptsCorrection(
                      original: transcript, corrected: output.text, terms: current.terms)
            else { return transcript }
            return output.text
        } catch {
            return transcript
        }
    }
}
