import Foundation

// Compiled with src-tauri/macos-file-namer.swift (OFFICEKIT_FILE_NAMER_TESTS drops its @main entry).
// The last part drives the real helper, so the request loop itself is covered, not only its helpers.

private var failures = 0
private func expect(_ condition: Bool, _ message: String) {
    if !condition { failures += 1; print("FAIL: \(message)") }
}

private func run(_ helper: String, _ arguments: [String], input: String) -> (status: Int32, lines: [String]) {
    let process = Process()
    let stdin = Pipe(), stdout = Pipe()
    process.executableURL = URL(fileURLWithPath: helper)
    process.arguments = arguments
    process.standardInput = stdin
    process.standardOutput = stdout
    do { try process.run() } catch { return (-1, []) }
    try? stdin.fileHandleForWriting.write(contentsOf: Data(input.utf8))
    try? stdin.fileHandleForWriting.close()
    let output = stdout.fileHandleForReading.readDataToEndOfFile()
    process.waitUntilExit()
    return (process.terminationStatus, String(decoding: output, as: UTF8.self).split(separator: "\n").map(String.init))
}

@main
struct FileNamerTests {
    static func main() {
        expect(requestText(#"{"text":"hello"}"#) == "hello", "a request carries its text")
        expect(requestText(#"{"text":"  "}"#) == nil, "blank text is refused")
        expect(requestText(#"{"text":"a","path":"/x"}"#) == nil, "unknown fields are refused")
        expect(requestText(#"{"text":1}"#) == nil, "text must be a string")
        expect(requestText("not json") == nil, "anything else is refused")
        let long = #"{"text":""# + String(repeating: "a", count: 5_000) + #""}"#
        expect(requestText(long)?.count == maximumPromptCharacters, "long text is cut to the prompt limit")
        let huge = #"{"text":""# + String(repeating: "a", count: maximumLineBytes) + #""}"#
        expect(requestText(huge) == nil, "an oversized line is refused")
        expect(replyLine(["kind": "a\nb"]) == Data("{\"kind\":\"a\\nb\"}\n".utf8), "a reply is always one line")

        let states = ["available", "off", "preparing", "unsupported"]
        expect(states.contains(modelStatus()), "the status is one the backend knows")
        guard let helper = ProcessInfo.processInfo.environment["OFFICEKIT_FILE_NAMER"] else { fatalError("OFFICEKIT_FILE_NAMER is not set") }
        let status = run(helper, ["--status"], input: "")
        expect(status.status == 0 && status.lines == [modelStatus()], "--status prints one known word")

        let served = run(helper, [], input: "junk\n" + #"{"text":"Northwind Bank\nCurrent account statement"}"# + "\n")
        if modelStatus() == "available" {
            expect(served.status == 0 && served.lines.count == 2, "one reply per request")
            expect(served.lines.first == #"{"error":"invalid"}"#, "a bad request gets an error and the helper goes on")
            let fields = served.lines.last.flatMap { try? JSONSerialization.jsonObject(with: Data($0.utf8)) as? [String: String] }
            expect(fields.map { Set($0.keys) == ["kind", "organisation", "person", "topic"] || $0["error"] == "failed" } == true, "a reply has the four fields or says it failed")
        } else {
            expect(served.status == 69 && served.lines.isEmpty, "without the model the helper says so and stops")
            print("SKIP: the on-device model is not available here; the reply itself was not tested.")
        }
        if failures > 0 { exit(1) }
        print("File naming helper tests passed.")
    }
}
