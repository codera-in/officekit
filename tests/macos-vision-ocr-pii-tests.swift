import AppKit
import CoreImage
import Foundation

/// A recognised line whose characters are spread evenly across the line's box, so a range maps to a known box.
struct FakeLine: PiiTextLine {
    let string: String
    let lineBox: CGRect

    func normalizedBox(for range: Range<String.Index>) -> CGRect? {
        let count = Double(string.count)
        guard count > 0 else { return nil }
        let start = Double(string.distance(from: string.startIndex, to: range.lowerBound))
        let end = Double(string.distance(from: string.startIndex, to: range.upperBound))
        return CGRect(
            x: lineBox.minX + lineBox.width * start / count,
            y: lineBox.minY,
            width: lineBox.width * (end - start) / count,
            height: lineBox.height
        )
    }
}

@main
struct MacOSVisionOcrPiiTests {
    static var passed = 0

    static func main() {
        argumentTests()
        coordinateTests()
        dataDetectorTests()
        nameTests()
        capTests()
        endToEndTests()
        print("macOS Vision OCR PII tests passed: \(passed)")
    }

    static func argumentTests() {
        require(parseHelperArguments([]) == .words, "No flag keeps the words output")
        require(parseHelperArguments(["--pii"]) == .pii(faces: false, barcodes: false), "--pii alone checks text only")
        require(parseHelperArguments(["--pii", "--faces", "--barcodes"]) == .pii(faces: true, barcodes: true), "--faces and --barcodes add detectors")
        require(parseHelperArguments(["--pii", "--barcodes"]) == .pii(faces: false, barcodes: true), "--barcodes alone adds codes")
        require(parseHelperArguments(["--faces"]) == nil, "--faces without --pii is rejected")
        require(parseHelperArguments(["--pii", "--pii"]) == nil, "A repeated flag is rejected")
        require(parseHelperArguments(["--pii", "--verbose"]) == nil, "An unknown flag is rejected")
        require(parseHelperArguments(["/etc/passwd"]) == nil, "A path argument is rejected")
        require(parseHelperArguments(["--text"]) == .text, "--text selects the copy-text output")
        require(parseHelperArguments(["--text", "--pii"]) == nil, "--text does not combine with --pii")
        require(parseHelperArguments(["--names"]) == .names, "--names reads text")
        require(parseHelperArguments(["--names", "--pii"]) == nil, "--names does not combine with --pii")
        let read = namesInText("Dear Priya Raman,\nWe hold 18 Quay Street, Bristol BS1 5HF for you. Yours, Priya Raman")
        require(read.filter { $0["kind"] == "person" }.map { $0["text"] } == ["Priya Raman"], "A person is named once")
        require(read.contains(["kind": "address", "text": "18 Quay Street, Bristol BS1 5HF"]), "A street address is read")
        require(parseHelperArguments(["--text", "--text"]) == nil, "A repeated --text is rejected")
        require(parseHelperArguments(["--text", "--faces"]) == nil, "--text takes no detector flags")

        // Text mode: a line's box holds all its words; the language comes from the text itself.
        require(lineRect([]) == nil, "A line with no word boxes has no box")
        require(close(lineRect([CGRect(x: 10, y: 20, width: 30, height: 8), CGRect(x: 50, y: 18, width: 20, height: 12)]),
                      CGRect(x: 10, y: 18, width: 60, height: 12)), "A line box is the union of its words")
        require(dominantLanguageCode([]) == nil, "No text has no language")
        require(dominantLanguageCode(["42", "7"]) == nil, "Digits alone have no language")
        require(dominantLanguageCode(["The amount due is shown below.", "Please pay by Friday."]) == "en", "English text is English")
        requireOffCI(dominantLanguageCode(["Le montant dû est indiqué ci-dessous.", "Merci de payer avant vendredi."]) == "fr", "French text is French")
        require(encodeTextOutput(["lines": [String](repeating: String(repeating: "x", count: 4096), count: 1100)]) == nil,
                "Text output over the cap is refused")
        require(encodeTextOutput(["width": 1, "height": 1, "lines": [], "language": NSNull()]) != nil, "An empty result encodes")
    }

    static func coordinateTests() {
        let flipped = pixelRect(normalized: CGRect(x: 0.1, y: 0.2, width: 0.3, height: 0.4), imageWidth: 1000, imageHeight: 500)
        require(close(flipped, CGRect(x: 100, y: 200, width: 300, height: 200)), "Vision's bottom-left frame becomes a top-left pixel rect")
        let edge = pixelRect(normalized: CGRect(x: 0.9, y: -0.1, width: 0.2, height: 0.3), imageWidth: 1000, imageHeight: 500)
        require(close(edge, CGRect(x: 900, y: 400, width: 100, height: 100)), "A box past the edges is clamped to the image")
        require(pixelRect(normalized: CGRect(x: 0.5, y: 0.5, width: 0, height: 0.1), imageWidth: 100, imageHeight: 100) == nil, "An empty box is dropped")
        require(pixelRect(normalized: CGRect(x: Double.nan, y: 0, width: 0.1, height: 0.1), imageWidth: 100, imageHeight: 100) == nil, "A non-finite box is dropped")
        require(pixelRect(normalized: CGRect(x: 1.2, y: 0.1, width: 0.1, height: 0.1), imageWidth: 100, imageHeight: 100) == nil, "A box outside the image is dropped")
    }

    static func dataDetectorTests() {
        let line = FakeLine(string: "Call +1 (415) 555-0132 or write to jane.appleseed@example.com", lineBox: CGRect(x: 0, y: 0.5, width: 1, height: 0.1))
        let found = dataDetectorEntities(line: line, imageWidth: 1000, imageHeight: 100)
        let kinds = Set(found.map(\.kind))
        require(kinds.contains("phone"), "A phone number is found")
        require(kinds.contains("email"), "A mailto link is reported as email")
        require(!kinds.contains("link"), "An email is not also reported as a plain link")
        if let phone = found.first(where: { $0.kind == "phone" }) {
            let start = Double(line.string.distance(from: line.string.startIndex, to: line.string.range(of: "+1")!.lowerBound))
            require(abs(phone.rect.minX - 1000 * start / Double(line.string.count)) < 1, "The phone box starts at the number, not the line")
            require(abs(phone.rect.minY - 40) < 0.001 && abs(phone.rect.height - 10) < 0.001, "The phone box is flipped to top-left pixels")
        }
        let web = dataDetectorEntities(line: FakeLine(string: "See https://example.com/account", lineBox: CGRect(x: 0, y: 0, width: 1, height: 0.1)), imageWidth: 100, imageHeight: 100)
        require(web.contains { $0.kind == "link" }, "A web link is found")
        let address = dataDetectorEntities(line: FakeLine(string: "Ship to 1 Infinite Loop, Cupertino, CA 95014", lineBox: CGRect(x: 0, y: 0, width: 1, height: 0.1)), imageWidth: 100, imageHeight: 100)
        require(address.contains { $0.kind == "address" }, "A postal address is found")
        let date = dataDetectorEntities(line: FakeLine(string: "Born on March 3, 1984", lineBox: CGRect(x: 0, y: 0, width: 1, height: 0.1)), imageWidth: 100, imageHeight: 100)
        require(date.contains { $0.kind == "date" }, "A date is found")
        require(dataDetectorEntities(line: FakeLine(string: "Nothing personal here", lineBox: CGRect(x: 0, y: 0, width: 1, height: 0.1)), imageWidth: 100, imageHeight: 100).isEmpty, "Plain words give no entities")
    }

    static func nameTests() {
        let lines = [
            FakeLine(string: "Quarterly review notes", lineBox: CGRect(x: 0, y: 0.8, width: 1, height: 0.1)),
            FakeLine(string: "Please ask Tim Cook about the budget", lineBox: CGRect(x: 0, y: 0.5, width: 1, height: 0.1)),
        ]
        let names = nameEntities(lines: lines, imageWidth: 1000, imageHeight: 100)
        let person = names.first { $0.kind == "person" }
        require(person != nil, "A mid-line person name is found")
        if let person {
            let text = lines[1].string
            let start = Double(text.distance(from: text.startIndex, to: text.range(of: "Tim")!.lowerBound))
            let end = Double(text.distance(from: text.startIndex, to: text.range(of: "Cook")!.upperBound))
            let count = Double(text.count)
            require(abs(person.rect.minX - 1000 * start / count) < 1, "The name box starts at the name")
            require(abs(person.rect.maxX - 1000 * end / count) < 1, "The name box ends at the name")
            require(abs(person.rect.minY - 40) < 0.001, "The name is boxed on its own line (second line, flipped)")
            require(person.text == "Tim Cook", "The entity carries the matched range only")
        }
        let places = nameEntities(lines: [FakeLine(string: "She flew from London to Paris for Microsoft", lineBox: CGRect(x: 0, y: 0, width: 1, height: 0.1))], imageWidth: 100, imageHeight: 100)
        require(places.contains { $0.kind == "place" }, "A place is found")
        require(places.contains { $0.kind == "organization" }, "An organisation is found")
        require(places.allSatisfy { ["person", "organization", "place"].contains($0.kind) }, "Names use only the three kinds")
        require(nameKind(for: .personalName) == "person" && nameKind(for: .organizationName) == "organization" && nameKind(for: .placeName) == "place", "Tags map to kinds")
        require(nameKind(for: .noun) == nil, "Other tags are ignored")
    }

    static func capTests() {
        require(piiCountsWithinCaps(entities: 2000, faces: 200, codes: 200), "The caps are inclusive")
        require(!piiCountsWithinCaps(entities: 2001, faces: 0, codes: 0), "Too many entities fail closed")
        require(!piiCountsWithinCaps(entities: 0, faces: 201, codes: 0), "Too many faces fail closed")
        require(!piiCountsWithinCaps(entities: 0, faces: 0, codes: 201), "Too many codes fail closed")
        require(encodePiiOutput(["width": 1, "height": 1, "lines": [], "entities": [], "faces": [], "codes": []]) != nil, "Small output encodes")
        let big = String(repeating: "a", count: 4 * 1024 * 1024)
        require(encodePiiOutput(["width": 1, "height": 1, "lines": [["text": big, "words": []]], "entities": [], "faces": [], "codes": []]) == nil, "Output over 4 MiB is refused")
    }

    static func endToEndTests() {
        guard let helper = ProcessInfo.processInfo.environment["OFFICEKIT_VISION_HELPER"] else {
            print("Skipping the end-to-end helper run; OFFICEKIT_VISION_HELPER is not set.")
            return
        }
        let fixture = renderFixture(lines: [
            "Account owner: Jane Appleseed",
            "Email jane.appleseed@example.com",
            "Phone +1 (415) 555-0132",
        ])
        let words = run(helper, [], fixture)
        require(words.status == 0, "The no-flag run succeeds")
        requireOffCI(words.stderr.isEmpty, "The no-flag run writes nothing to stderr")
        if let array = try? JSONSerialization.jsonObject(with: words.stdout) as? [[String: Any]] {
            require(!array.isEmpty, "The no-flag run returns words")
            require(array.allSatisfy { Set($0.keys) == ["confidence", "height", "text", "width", "x", "y"] }, "The no-flag output keeps its word shape")
            require(array.allSatisfy { (($0["x"] as? Double) ?? 2) <= 1 }, "The no-flag output keeps normalised coordinates")
        } else {
            require(false, "The no-flag output is a JSON array")
        }
        require(String(decoding: words.stdout, as: UTF8.self).hasPrefix("[{\"confidence\""), "The no-flag output is sorted-key JSON as before")

        let pii = run(helper, ["--pii", "--faces", "--barcodes"], fixture)
        require(pii.status == 0, "The PII run succeeds")
        // Virtualised CI runners can log Vision framework warnings; the privacy check below stays hard.
        requireOffCI(pii.stderr.isEmpty, "The PII run writes nothing to stderr")
        let stderrText = String(decoding: pii.stderr + words.stderr, as: UTF8.self)
        require(!stderrText.contains("Appleseed") && !stderrText.contains("555"), "stderr never contains recognised text")
        guard let object = try? JSONSerialization.jsonObject(with: pii.stdout) as? [String: Any] else {
            // Shape only, never the content: the byte count and where the JSON object starts.
            let firstBrace = pii.stdout.firstIndex(of: UInt8(ascii: "{")).map { String($0) } ?? "none"
            print("PII stdout: \(pii.stdout.count) bytes, first '{' at \(firstBrace)")
            require(false, "The PII output is a JSON object")
            return
        }
        require(Set(object.keys) == ["width", "height", "lines", "entities", "faces", "codes"], "The PII output has the six keys")
        require(object["width"] as? Int == 1200 && object["height"] as? Int == 300, "The PII output reports the pixel size")
        let lines = object["lines"] as? [[String: Any]] ?? []
        require(lines.contains { ($0["text"] as? String)?.contains("Appleseed") == true }, "Lines carry the recognised text")
        let wordBoxes = lines.flatMap { $0["words"] as? [[String: Any]] ?? [] }
        require(!wordBoxes.isEmpty && wordBoxes.allSatisfy { Set($0.keys) == ["text", "x", "y", "width", "height"] }, "Words carry a text and a pixel box")
        require(wordBoxes.allSatisfy { (($0["x"] as? Double) ?? -1) >= 0 && (($0["x"] as? Double) ?? 0) + (($0["width"] as? Double) ?? 0) <= 1200 }, "Word boxes are in pixels inside the image")
        let firstLineWord = wordBoxes.first { ($0["text"] as? String) == "Account" }
        require(((firstLineWord?["y"] as? Double) ?? 999) < 100, "The first line is near the top (top-left origin)")
        let entities = object["entities"] as? [[String: Any]] ?? []
        let kinds = Set(entities.compactMap { $0["kind"] as? String })
        require(kinds.contains("email"), "The email address is an entity")
        require(kinds.contains("phone"), "The phone number is an entity")
        // Natural Language name tagging varies with the OS version and model assets on CI images.
        requireOffCI(kinds.contains("person"), "The person name is an entity")
        require(entities.allSatisfy { Set($0.keys) == ["kind", "text", "x", "y", "width", "height"] }, "Entities carry kind, text and a pixel box")
        let codes = object["codes"] as? [[String: Any]] ?? []
        require(codes.count == 1, "The QR code is found once")
        if let code = codes.first, let x = code["x"] as? Double, let y = code["y"] as? Double,
           let width = code["width"] as? Double, let height = code["height"] as? Double {
            let found = CGRect(x: x, y: y, width: width, height: height)
            require(qrRect.insetBy(dx: -2, dy: -2).contains(found), "The code box lies inside the QR it was drawn in")
            require(width > qrRect.width / 2 && height > qrRect.height / 2, "The code box covers the QR, not a fragment")
        } else {
            require(false, "The code carries a pixel box")
        }

        let textOnly = run(helper, ["--pii"], fixture)
        if let object = try? JSONSerialization.jsonObject(with: textOnly.stdout) as? [String: Any] {
            require((object["faces"] as? [Any])?.isEmpty == true && (object["codes"] as? [Any])?.isEmpty == true, "Without the flags faces and codes are empty")
        } else {
            require(false, "The text-only PII run returns JSON")
        }
        require(run(helper, ["--faces"], fixture).status == 65, "A bad flag exits 65")

        // --text: lines in reading order with pixel boxes, the language, and nothing on stderr.
        let copied = run(helper, ["--text"], fixture)
        require(copied.status == 0, "The text run succeeds")
        requireOffCI(copied.stderr.isEmpty, "The text run writes nothing to stderr")
        require(!String(decoding: copied.stderr, as: UTF8.self).contains("Appleseed"), "The text run's stderr never contains recognised text")
        if let object = try? JSONSerialization.jsonObject(with: copied.stdout) as? [String: Any] {
            require(Set(object.keys) == ["width", "height", "lines", "language"], "The text output has its four keys")
            require(object["width"] as? Int == 1200 && object["height"] as? Int == 300, "The text output reports the pixel size")
            let rows = object["lines"] as? [[String: Any]] ?? []
            require(rows.count == 3, "Three drawn lines give three lines")
            require(rows.allSatisfy { Set($0.keys) == ["text", "x", "y", "width", "height"] }, "Each line carries its text and a pixel box")
            require((rows.first?["text"] as? String)?.contains("Account owner") == true, "Lines come in reading order")
            require(rows.map { ($0["y"] as? Double) ?? 0 } == rows.map { ($0["y"] as? Double) ?? 0 }.sorted(), "Lines run top to bottom")
            requireOffCI(object["language"] as? String == "en", "The language is English")
        } else {
            require(false, "The text output is a JSON object")
        }
        require(run(helper, ["--pii"], Data("not an image".utf8)).status == 65, "A bad image exits 65")
    }

    static func renderFixture(lines: [String]) -> Data {
        let width = 1200, height = 300
        guard let bitmap = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: width, pixelsHigh: height, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0),
              let context = NSGraphicsContext(bitmapImageRep: bitmap) else {
            fatalError("Could not create the fixture bitmap")
        }
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = context
        NSColor.white.setFill()
        NSRect(x: 0, y: 0, width: width, height: height).fill()
        let attributes: [NSAttributedString.Key: Any] = [.font: NSFont.systemFont(ofSize: 40), .foregroundColor: NSColor.black]
        for (index, line) in lines.enumerated() {
            NSAttributedString(string: line, attributes: attributes).draw(at: NSPoint(x: 30, y: height - 70 - index * 85))
        }
        drawQRCode(in: NSRect(x: qrRect.minX, y: CGFloat(height) - qrRect.maxY, width: qrRect.width, height: qrRect.height))
        NSGraphicsContext.restoreGraphicsState()
        guard let png = bitmap.representation(using: .png, properties: [:]) else { fatalError("Could not encode the fixture") }
        return png
    }

    /// Where the fixture's QR code is drawn, in top-left pixels (right of the text lines).
    static let qrRect = CGRect(x: 960, y: 40, width: 200, height: 200)

    /// A real QR code, scaled up without smoothing so its modules stay sharp.
    static func drawQRCode(in rect: NSRect) {
        guard let filter = CIFilter(name: "CIQRCodeGenerator") else { fatalError("CIQRCodeGenerator is unavailable") }
        filter.setValue(Data("officekit-vision-fixture".utf8), forKey: "inputMessage")
        filter.setValue("M", forKey: "inputCorrectionLevel")
        guard let output = filter.outputImage,
              let code = CIContext().createCGImage(output, from: output.extent) else { fatalError("Could not render the QR code") }
        NSGraphicsContext.current?.imageInterpolation = .none
        NSImage(cgImage: code, size: NSSize(width: code.width, height: code.height)).draw(in: rect)
    }

    static func run(_ helper: String, _ arguments: [String], _ input: Data) -> (status: Int32, stdout: Data, stderr: Data) {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: helper)
        process.arguments = arguments
        let stdin = Pipe(), stdout = Pipe(), stderr = Pipe()
        process.standardInput = stdin
        process.standardOutput = stdout
        process.standardError = stderr
        do { try process.run() } catch { fatalError("Could not start the helper") }
        // Both pipes are drained at once: reading stdout to the end first deadlocked on CI, where Vision writes
        // enough warnings to fill the stderr pipe while the helper still holds stdout open (three 60-minute
        // timeouts, 2026-12-13). A helper that runs past the deadline is stopped and reported, never waited on.
        var out = Data(), err = Data()
        let drained = DispatchGroup()
        drained.enter()
        DispatchQueue.global().async { out = stdout.fileHandleForReading.readDataToEndOfFile(); drained.leave() }
        drained.enter()
        DispatchQueue.global().async { err = stderr.fileHandleForReading.readDataToEndOfFile(); drained.leave() }
        let exited = DispatchSemaphore(value: 0)
        process.terminationHandler = { _ in exited.signal() }
        DispatchQueue.global().async {
            stdin.fileHandleForWriting.write(input)
            try? stdin.fileHandleForWriting.close()
        }
        if exited.wait(timeout: .now() + helperDeadlineSeconds) == .timedOut {
            print("HELPER DEADLINE: \(arguments.joined(separator: " ")) ran past \(Int(helperDeadlineSeconds)) s and was stopped")
            process.terminate()
            _ = exited.wait(timeout: .now() + 5)
        }
        _ = drained.wait(timeout: .now() + 5)
        return (process.terminationStatus, out, err)
    }

    static func close(_ actual: CGRect?, _ expected: CGRect) -> Bool {
        guard let actual else { return false }
        return [actual.minX - expected.minX, actual.minY - expected.minY, actual.width - expected.width, actual.height - expected.height]
            .allSatisfy { abs($0) < 0.001 }
    }

    /// True on CI (`CI` or `GITHUB_ACTIONS` set), where the runner image's OS assets vary.
    // Longest one helper run may take in these tests; a slow CI Mac reads the fixture in well under this.
    static let helperDeadlineSeconds: Double = 120
    static let onCI: Bool = ["CI", "GITHUB_ACTIONS"].contains { name in
        let value = (ProcessInfo.processInfo.environment[name] ?? "").lowercased()
        return !value.isEmpty && value != "false" && value != "0"
    }

    /// A hard check locally; on CI a miss is logged and the run continues. Only for checks that
    /// depend on the machine's OS assets, never for privacy checks.
    static func requireOffCI(_ condition: @autoclosure () -> Bool, _ message: String) {
        if onCI && !condition() {
            print("SOFT CHECK (CI, not failing): \(message)")
            return
        }
        require(condition(), message)
    }

    static func require(_ condition: @autoclosure () -> Bool, _ message: String) {
        guard condition() else {
            FileHandle.standardError.write(Data("FAIL: \(message)\n".utf8))
            exit(1)
        }
        passed += 1
    }
}
