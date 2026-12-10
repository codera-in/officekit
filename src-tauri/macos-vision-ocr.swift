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
let maxPiiOutputBytes = 4 * 1024 * 1024
private let maxLineBytes = 4096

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

private func observations(from image: CGImage) -> [[String: Any]] {
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.usesLanguageCorrection = false
    request.minimumTextHeight = 0.006
    request.recognitionLanguages = ["en-US"]

    do {
        try VNImageRequestHandler(cgImage: image, options: [:]).perform([request])
    } catch {
        let diagnostic = "officekit-vision-ocr: Vision request failed (\((error as NSError).domain), \((error as NSError).code)): \(error.localizedDescription)\n"
        FileHandle.standardError.write(Data(diagnostic.utf8))
        fail(unavailableExit)
    }

    let results = request.results ?? []
    guard results.count <= maxObservations else { fail(invalidInputExit) }
    return results.flatMap { observation -> [[String: Any]] in
        guard let candidate = observation.topCandidates(1).first else { return [] }
        let text = candidate.string
        guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              text.utf8.count <= 4096 else { return [] }
        let expression = try! NSRegularExpression(pattern: #"\S+"#)
        let fullRange = NSRange(text.startIndex..<text.endIndex, in: text)
        let matches = expression.matches(in: text, range: fullRange)
        let boxes = matches.compactMap { match -> [String: Any]? in
            guard let range = Range(match.range, in: text),
                  let box = try? candidate.boundingBox(for: range) else { return nil }
            let token = String(text[range])
            return [
                "text": token,
                "x": Double(box.boundingBox.origin.x),
                "y": Double(box.boundingBox.origin.y),
                "width": Double(box.boundingBox.width),
                "height": Double(box.boundingBox.height),
                "confidence": Double(candidate.confidence),
            ]
        }
        return boxes
    }
}

// MARK: - Arguments

enum HelperMode: Equatable {
    /// No flag: today's words array, unchanged.
    case words
    /// `--pii [--faces] [--barcodes]`: lines, entities, faces and codes in top-left pixels.
    case pii(faces: Bool, barcodes: Bool)
}

/// Fixed flags only; anything else (a path, a repeat, an unknown flag) is invalid input.
func parseHelperArguments(_ arguments: [String]) -> HelperMode? {
    guard !arguments.isEmpty else { return .words }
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

func encodePiiOutput(_ object: [String: Any]) -> Data? {
    guard let data = try? JSONSerialization.data(withJSONObject: object, options: [.sortedKeys]),
          data.count <= maxPiiOutputBytes else { return nil }
    return data
}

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

    do {
        try VNImageRequestHandler(cgImage: image, options: [:]).perform(requests)
    } catch {
        // Domain and code only: never the image or any recognised text.
        let diagnostic = "officekit-vision-ocr: Vision request failed (\((error as NSError).domain), \((error as NSError).code))\n"
        FileHandle.standardError.write(Data(diagnostic.utf8))
        fail(unavailableExit)
    }

    let width = image.width, height = image.height
    let results = textRequest.results ?? []
    guard results.count <= maxObservations else { fail(invalidInputExit) }
    let expression = try! NSRegularExpression(pattern: #"\S+"#)
    var candidates: [VNRecognizedText] = []
    var lines: [[String: Any]] = []
    var entities: [PiiEntity] = []
    for observation in results {
        guard let candidate = observation.topCandidates(1).first else { continue }
        let text = candidate.string
        guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              text.utf8.count <= maxLineBytes else { continue }
        let fullRange = NSRange(text.startIndex..<text.endIndex, in: text)
        let words = expression.matches(in: text, range: fullRange).compactMap { match -> [String: Any]? in
            guard let range = Range(match.range, in: text),
                  let normalized = candidate.normalizedBox(for: range),
                  let rect = pixelRect(normalized: normalized, imageWidth: width, imageHeight: height) else { return nil }
            var word = boxJSON(rect)
            word["text"] = String(text[range])
            return word
        }
        guard !words.isEmpty else { continue }
        candidates.append(candidate)
        lines.append(["text": text, "words": words])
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
        guard let source = CGImageSourceCreateWithData(input as CFData, nil),
              let image = CGImageSourceCreateImageAtIndex(source, 0, nil),
              image.width > 0,
              image.height > 0,
              image.width <= maxImagePixels / image.height else {
            fail(invalidInputExit)
        }

        switch mode {
        case .words:
            let result = observations(from: image)
            let output: Data
            do {
                output = try JSONSerialization.data(withJSONObject: result, options: [.sortedKeys])
            } catch {
                fail(unavailableExit)
            }
            guard output.count <= maxOutputBytes else { fail(invalidInputExit) }
            FileHandle.standardOutput.write(output)
        case let .pii(faces, barcodes):
            FileHandle.standardOutput.write(piiOutput(from: image, faces: faces, barcodes: barcodes))
        }
    }
}
#endif
