import CoreGraphics
import Foundation
import ImageIO
import NaturalLanguage
import Vision

private let maxImageBytes = 64 * 1024 * 1024
private let maxImagePixels = 40_000_000
private let maxObservations = 10_000
private let maxOutputBytes = 1024 * 1024
private let invalidInputExit: Int32 = 65
private let unavailableExit: Int32 = 69

// PII mode bounds: entities, faces and codes are capped and the JSON is capped at 4 MiB.
let maxPiiEntities = 2_000
let maxPiiFaces = 200
let maxPiiCodes = 200
/// Every JSON mode's output cap (`--pii`, and `--text`: about 1 MiB of text plus its boxes).
let maxHelperOutputBytes = 4 * 1024 * 1024
let maxPiiOutputBytes = maxHelperOutputBytes
let maxTextOutputBytes = maxHelperOutputBytes
private let maxLineBytes = 4096
private let maxNamesInputBytes = 8 * 1024 * 1024

private func fail(_ code: Int32) -> Never {
    exit(code)
}

private func readBoundedInput() -> Data {
    var input = Data()
    do {
        while let chunk = try FileHandle.standardInput.read(upToCount: 1024 * 1024), !chunk.isEmpty {
            guard input.count + chunk.count <= maxImageBytes else { fail(invalidInputExit) }
            input.append(chunk)
        }
    } catch {
        fail(invalidInputExit)
    }
    guard !input.isEmpty else { fail(invalidInputExit) }
    return input
}

/// Runs the Vision requests; a failure exits "unavailable" after a one-line diagnostic. The PII mode
/// writes the error's domain and code only, never the image or any recognised text.
private func perform(_ requests: [VNRequest], on image: CGImage, describingError: Bool) {
    do {
        try VNImageRequestHandler(cgImage: image, options: [:]).perform(requests)
    } catch {
        let detail = describingError ? ": \(error.localizedDescription)" : ""
        let diagnostic = "officekit-vision-ocr: Vision request failed (\((error as NSError).domain), \((error as NSError).code))\(detail)\n"
        FileHandle.standardError.write(Data(diagnostic.utf8))
        fail(unavailableExit)
    }
}

/// One run of non-space characters in a recognised line, with Vision's normalised bottom-left box.
private struct RecognizedWord {
    let text: String
    let normalized: CGRect
}

/// Each recognised line's top candidate and its words. Blank lines and lines over `maxLineBytes`
/// are skipped; more than `maxObservations` lines is invalid input.
private func recognizedLines(_ request: VNRecognizeTextRequest) -> [(candidate: VNRecognizedText, words: [RecognizedWord])] {
    let results = request.results ?? []
    guard results.count <= maxObservations else { fail(invalidInputExit) }
    let expression = try! NSRegularExpression(pattern: #"\S+"#)
    return results.compactMap { observation in
        guard let candidate = observation.topCandidates(1).first else { return nil }
        let text = candidate.string
        guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              text.utf8.count <= maxLineBytes else { return nil }
        let fullRange = NSRange(text.startIndex..<text.endIndex, in: text)
        let words = expression.matches(in: text, range: fullRange).compactMap { match -> RecognizedWord? in
            guard let range = Range(match.range, in: text),
                  let normalized = candidate.normalizedBox(for: range) else { return nil }
            return RecognizedWord(text: String(text[range]), normalized: normalized)
        }
        return (candidate, words)
    }
}

private func observations(from image: CGImage) -> [[String: Any]] {
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.usesLanguageCorrection = false
    request.minimumTextHeight = 0.006
    request.recognitionLanguages = ["en-US"]
    perform([request], on: image, describingError: true)

    return recognizedLines(request).flatMap { line in
        line.words.map { word -> [String: Any] in
            [
                "text": word.text,
                "x": Double(word.normalized.origin.x),
                "y": Double(word.normalized.origin.y),
                "width": Double(word.normalized.width),
                "height": Double(word.normalized.height),
                "confidence": Double(line.candidate.confidence),
            ]
        }
    }
}

// MARK: - Arguments

enum HelperMode: Equatable {
    /// No flag: today's words array, unchanged.
    case words
    /// `--pii [--faces] [--barcodes]`: lines, entities, faces and codes in top-left pixels.
    case pii(faces: Bool, barcodes: Bool)
    /// `--text`: lines with top-left pixel boxes and the dominant language, for copying text.
    case text
    /// `--names`: UTF-8 text on stdin; the people and street addresses in it.
    case names
}

/// Fixed flags only; anything else (a path, a repeat, an unknown flag) is invalid input.
func parseHelperArguments(_ arguments: [String]) -> HelperMode? {
    guard !arguments.isEmpty else { return .words }
    if arguments == ["--text"] { return .text }
    if arguments == ["--names"] { return .names }
    guard Set(arguments).count == arguments.count,
          arguments.contains("--pii"),
          arguments.allSatisfy({ ["--pii", "--faces", "--barcodes"].contains($0) }) else { return nil }
    return .pii(faces: arguments.contains("--faces"), barcodes: arguments.contains("--barcodes"))
}

// MARK: - PII mode, pure parts

/// A recognised line that can box any character range of its text (Vision's `VNRecognizedText`).
protocol PiiTextLine {
    var string: String { get }
    func normalizedBox(for range: Range<String.Index>) -> CGRect?
}

extension VNRecognizedText: PiiTextLine {
    func normalizedBox(for range: Range<String.Index>) -> CGRect? {
        (try? boundingBox(for: range))?.boundingBox
    }
}

struct PiiEntity: Equatable {
    let kind: String
    let text: String
    let rect: CGRect
}

/// Vision's normalised bottom-left frame to a top-left pixel rect, clamped to the image; nil when empty.
func pixelRect(normalized: CGRect, imageWidth: Int, imageHeight: Int) -> CGRect? {
    let values = [normalized.origin.x, normalized.origin.y, normalized.width, normalized.height]
    guard imageWidth > 0, imageHeight > 0, values.allSatisfy({ $0.isFinite }) else { return nil }
    let width = Double(imageWidth), height = Double(imageHeight)
    let left = max(0, min(width, Double(normalized.minX) * width))
    let right = max(0, min(width, Double(normalized.maxX) * width))
    let top = max(0, min(height, (1 - Double(normalized.maxY)) * height))
    let bottom = max(0, min(height, (1 - Double(normalized.minY)) * height))
    guard right > left, bottom > top else { return nil }
    return CGRect(x: left, y: top, width: right - left, height: bottom - top)
}

func boxJSON(_ rect: CGRect) -> [String: Any] {
    ["x": Double(rect.minX), "y": Double(rect.minY), "width": Double(rect.width), "height": Double(rect.height)]
}

private let dataDetector: NSDataDetector? = try? NSDataDetector(
    types: NSTextCheckingResult.CheckingType.phoneNumber.rawValue
        | NSTextCheckingResult.CheckingType.address.rawValue
        | NSTextCheckingResult.CheckingType.link.rawValue
        | NSTextCheckingResult.CheckingType.date.rawValue
)

func entityKind(for result: NSTextCheckingResult) -> String? {
    switch result.resultType {
    case .phoneNumber: return "phone"
    case .address: return "address"
    case .date: return "date"
    case .link: return result.url?.scheme?.lowercased() == "mailto" ? "email" : "link"
    default: return nil
    }
}

/// Apple Data Detectors on one line; each match is boxed from its exact character range.
func dataDetectorEntities(line: PiiTextLine, imageWidth: Int, imageHeight: Int) -> [PiiEntity] {
    guard let detector = dataDetector else { return [] }
    let text = line.string
    let fullRange = NSRange(text.startIndex..<text.endIndex, in: text)
    return detector.matches(in: text, options: [], range: fullRange).compactMap { match in
        guard let kind = entityKind(for: match),
              let range = Range(match.range, in: text),
              let normalized = line.normalizedBox(for: range),
              let rect = pixelRect(normalized: normalized, imageWidth: imageWidth, imageHeight: imageHeight) else { return nil }
        return PiiEntity(kind: kind, text: String(text[range]), rect: rect)
    }
}

func nameKind(for tag: NLTag) -> String? {
    switch tag {
    case .personalName: return "person"
    case .organizationName: return "organization"
    case .placeName: return "place"
    default: return nil
    }
}

/// Apple Natural Language names over the joined text, mapped back to the line (or lines) each one sits on.
func nameEntities(lines: [PiiTextLine], imageWidth: Int, imageHeight: Int) -> [PiiEntity] {
    var joined = ""
    var spans: [(start: Int, length: Int)] = []
    for (index, line) in lines.enumerated() {
        if index > 0 { joined += "\n" }
        spans.append((joined.utf16.count, line.string.utf16.count))
        joined += line.string
    }
    guard !joined.isEmpty else { return [] }
    let tagger = NLTagger(tagSchemes: [.nameType])
    tagger.string = joined
    var entities: [PiiEntity] = []
    tagger.enumerateTags(
        in: joined.startIndex..<joined.endIndex,
        unit: .word,
        scheme: .nameType,
        options: [.omitWhitespace, .omitPunctuation, .joinNames]
    ) { tag, tagRange in
        guard let tag, let kind = nameKind(for: tag) else { return true }
        let tagged = NSRange(tagRange, in: joined)
        for (index, span) in spans.enumerated() {
            let start = max(tagged.location, span.start)
            let end = min(tagged.location + tagged.length, span.start + span.length)
            guard end > start else { continue }
            let text = lines[index].string
            guard let range = Range(NSRange(location: start - span.start, length: end - start), in: text),
                  let normalized = lines[index].normalizedBox(for: range),
                  let rect = pixelRect(normalized: normalized, imageWidth: imageWidth, imageHeight: imageHeight) else { continue }
            entities.append(PiiEntity(kind: kind, text: String(text[range]), rect: rect))
        }
        return true
    }
    return entities
}

/// Over a cap the helper fails closed (exit 65) rather than leave detections unmasked.
func piiCountsWithinCaps(entities: Int, faces: Int, codes: Int) -> Bool {
    entities <= maxPiiEntities && faces <= maxPiiFaces && codes <= maxPiiCodes
}

/// Sorted-key JSON within the helper's output cap, or nil.
func encodeHelperOutput(_ object: [String: Any]) -> Data? {
    guard let data = try? JSONSerialization.data(withJSONObject: object, options: [.sortedKeys]),
          data.count <= maxHelperOutputBytes else { return nil }
    return data
}

func encodePiiOutput(_ object: [String: Any]) -> Data? { encodeHelperOutput(object) }

// MARK: - PII mode, Vision run

private func piiOutput(from image: CGImage, faces: Bool, barcodes: Bool) -> Data {
    let textRequest = VNRecognizeTextRequest()
    textRequest.recognitionLevel = .accurate
    textRequest.automaticallyDetectsLanguage = true
    textRequest.usesLanguageCorrection = false
    textRequest.revision = VNRecognizeTextRequestRevision3
    textRequest.minimumTextHeight = 0.006
    let faceRequest = faces ? VNDetectFaceRectanglesRequest() : nil
    let codeRequest = barcodes ? VNDetectBarcodesRequest() : nil
    let requests: [VNRequest] = [textRequest] + [faceRequest, codeRequest].compactMap { $0 }
    perform(requests, on: image, describingError: false)

    let width = image.width, height = image.height
    var candidates: [VNRecognizedText] = []
    var lines: [[String: Any]] = []
    var entities: [PiiEntity] = []
    for (candidate, recognized) in recognizedLines(textRequest) {
        let words = recognized.compactMap { word -> [String: Any]? in
            guard let rect = pixelRect(normalized: word.normalized, imageWidth: width, imageHeight: height) else { return nil }
            var row = boxJSON(rect)
            row["text"] = word.text
            return row
        }
        guard !words.isEmpty else { continue }
        candidates.append(candidate)
        lines.append(["text": candidate.string, "words": words])
        entities += dataDetectorEntities(line: candidate, imageWidth: width, imageHeight: height)
    }
    entities += nameEntities(lines: candidates, imageWidth: width, imageHeight: height)

    let faceRects = (faceRequest?.results ?? []).compactMap {
        pixelRect(normalized: $0.boundingBox, imageWidth: width, imageHeight: height)
    }
    let codeRects = (codeRequest?.results ?? []).compactMap {
        pixelRect(normalized: $0.boundingBox, imageWidth: width, imageHeight: height)
    }
    guard piiCountsWithinCaps(entities: entities.count, faces: faceRects.count, codes: codeRects.count) else {
        fail(invalidInputExit)
    }
    let object: [String: Any] = [
        "width": width,
        "height": height,
        "lines": lines,
        "entities": entities.map { entity -> [String: Any] in
            var row = boxJSON(entity.rect)
            row["kind"] = entity.kind
            row["text"] = entity.text
            return row
        },
        "faces": faceRects.map(boxJSON),
        "codes": codeRects.map(boxJSON),
    ]
    guard let output = encodePiiOutput(object) else { fail(invalidInputExit) }
    return output
}

// MARK: - Text mode

/// The smallest rect holding every word box of a line; nil when there are none.
func lineRect(_ words: [CGRect]) -> CGRect? {
    guard var rect = words.first else { return nil }
    for word in words.dropFirst() { rect = rect.union(word) }
    return rect
}

private let languageSampleCharacters = 20_000

/// The dominant language of the recognised text as a BCP 47 code, or nil when too little text to tell.
func dominantLanguageCode(_ lines: [String]) -> String? {
    // The first lines decide the dominant language as well as all of them would.
    let text = String(lines.joined(separator: "\n").prefix(languageSampleCharacters))
    guard text.unicodeScalars.lazy.filter({ CharacterSet.letters.contains($0) }).prefix(3).count == 3 else { return nil }
    let recognizer = NLLanguageRecognizer()
    recognizer.processString(text)
    guard let language = recognizer.dominantLanguage, language != .undetermined else { return nil }
    return language.rawValue
}

func encodeTextOutput(_ object: [String: Any]) -> Data? { encodeHelperOutput(object) }

private func textOutput(from image: CGImage) -> Data {
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.automaticallyDetectsLanguage = true
    // Text the user copies reads better corrected; PII mode keeps it off to match exact strings.
    request.usesLanguageCorrection = true
    request.revision = VNRecognizeTextRequestRevision3
    request.minimumTextHeight = 0.006
    perform([request], on: image, describingError: false)

    let width = image.width, height = image.height
    var lines: [[String: Any]] = []
    for (candidate, words) in recognizedLines(request) {
        let rects = words.compactMap { pixelRect(normalized: $0.normalized, imageWidth: width, imageHeight: height) }
        guard let rect = lineRect(rects) else { continue }
        var row = boxJSON(rect)
        row["text"] = candidate.string
        lines.append(row)
    }
    var object: [String: Any] = ["width": width, "height": height, "lines": lines]
    object["language"] = dominantLanguageCode(lines.compactMap { $0["text"] as? String }) ?? NSNull()
    guard let output = encodeTextOutput(object) else { fail(invalidInputExit) }
    return output
}

// MARK: - Names mode

/// The people and street addresses a text names, each once, in the order they first appear.
func namesInText(_ text: String) -> [[String: String]] {
    var seen = Set<String>(), found: [[String: String]] = []
    func add(_ kind: String, _ part: Substring) {
        let value = part.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !value.isEmpty, found.count < maxPiiEntities, seen.insert("\(kind)\n\(value)").inserted else { return }
        found.append(["kind": kind, "text": value])
    }
    let tagger = NLTagger(tagSchemes: [.nameType])
    tagger.string = text
    tagger.enumerateTags(
        in: text.startIndex..<text.endIndex,
        unit: .word,
        scheme: .nameType,
        options: [.omitWhitespace, .omitPunctuation, .joinNames]
    ) { tag, range in
        if tag == .personalName { add("person", text[range]) }
        return true
    }
    dataDetector?.enumerateMatches(in: text, options: [], range: NSRange(text.startIndex..<text.endIndex, in: text)) { match, _, _ in
        guard let match, match.resultType == .address, let range = Range(match.range, in: text) else { return }
        add("address", text[range])
    }
    return found
}

// MARK: - Program

// Built with -parse-as-library; the tests compile this file without the entry point.
#if !OFFICEKIT_VISION_OCR_TESTS
@main
struct OfficeKitVisionOcr {
    static func main() {
        guard let mode = parseHelperArguments(Array(CommandLine.arguments.dropFirst())) else {
            fail(invalidInputExit)
        }
        let input = readBoundedInput()
        if mode == .names {
            guard input.count <= maxNamesInputBytes, let text = String(data: input, encoding: .utf8) else { fail(invalidInputExit) }
            let result = reserveResultOutput()
            guard let output = encodeHelperOutput(["names": namesInText(text)]) else { fail(invalidInputExit) }
            result.write(output)
            try? result.close()
            return
        }
        guard let source = CGImageSourceCreateWithData(input as CFData, nil),
              let image = CGImageSourceCreateImageAtIndex(source, 0, nil),
              image.width > 0,
              image.height > 0,
              image.width <= maxImagePixels / image.height else {
            fail(invalidInputExit)
        }

        // stdout carries only the JSON result. System frameworks (Vision, Natural Language) can log
        // to stdout on some machines, so keep a private handle for the result and send everything
        // else written to stdout to stderr while the requests run.
        let result = reserveResultOutput()
        switch mode {
        case .words:
            let observed = observations(from: image)
            let output: Data
            do {
                output = try JSONSerialization.data(withJSONObject: observed, options: [.sortedKeys])
            } catch {
                fail(unavailableExit)
            }
            guard output.count <= maxOutputBytes else { fail(invalidInputExit) }
            result.write(output)
        case let .pii(faces, barcodes):
            result.write(piiOutput(from: image, faces: faces, barcodes: barcodes))
        case .text:
            result.write(textOutput(from: image))
        case .names:
            break // answered above: it reads text, not a picture
        }
        try? result.close()
    }

    /// A private duplicate of stdout for the JSON result; fd 1 is pointed at stderr afterwards.
    /// Falls back to plain stdout if the descriptors cannot be duplicated.
    static func reserveResultOutput() -> FileHandle {
        fflush(stdout)
        let saved = dup(STDOUT_FILENO)
        guard saved >= 0, dup2(STDERR_FILENO, STDOUT_FILENO) >= 0 else {
            if saved >= 0 { close(saved) }
            return FileHandle.standardOutput
        }
        return FileHandle(fileDescriptor: saved, closeOnDealloc: true)
    }
}
#endif
