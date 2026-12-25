// swift-tools-version:6.2
import PackageDescription

// Tools 6.2 is needed to choose FluidAudio's traits. The bridge leaves out
// `NemoTextProcessing`: it is a prebuilt Rust static library, and this bridge is
// itself linked into a Rust program. Without it `TextNormalizer` passes text
// through unchanged, as it did in FluidAudio 0.14.8. `TTS` and `Diarizer` stay on
// for the Kokoro and diarization entry points.
let package = Package(
    name: "FluidAudioBridge",
    platforms: [
        .macOS(.v14),
        .iOS(.v17)
    ],
    products: [
        .library(
            name: "FluidAudioBridge",
            type: .static,
            targets: ["FluidAudioBridge"]
        ),
    ],
    dependencies: [
        .package(
            url: "https://github.com/FluidInference/FluidAudio.git",
            exact: "0.18.8",
            traits: ["TTS", "Diarizer"]
        ),
    ],
    targets: [
        .target(
            name: "FluidAudioBridge",
            dependencies: [
                .product(name: "FluidAudio", package: "FluidAudio"),
            ],
            path: "swift"
        ),
        .testTarget(
            name: "FluidAudioBridgeTests",
            dependencies: [
                "FluidAudioBridge",
                .product(name: "FluidAudio", package: "FluidAudio"),
            ],
            path: "tests"
        ),
    ],
    // The bridge blocks on semaphores around async calls and shares state across
    // C entry points; it is written for the Swift 5 language mode.
    swiftLanguageModes: [.v5]
)
