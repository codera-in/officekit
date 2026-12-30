"""Static release-contract tests for the bundled local API process."""

import json
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]


class TauriBackendSidecarTests(unittest.TestCase):
    def test_tauri_bundle_declares_the_backend_sidecar(self):
        config = json.loads((ROOT / "src-tauri/tauri.conf.json").read_text(encoding="utf-8"))
        mac_config = json.loads((ROOT / "src-tauri/tauri.macos.conf.json").read_text(encoding="utf-8"))

        self.assertIn("binaries/officekit-backend", config["bundle"]["externalBin"])
        self.assertIn(
            "resources/officekit-backend/**/*",
            mac_config["bundle"]["resources"],
        )

    def test_python_sidecar_has_a_loopback_entrypoint(self):
        entry = ROOT / "backend_main.py"
        self.assertTrue(entry.is_file())
        source = entry.read_text(encoding="utf-8")

        self.assertIn('host="127.0.0.1"', source)
        self.assertIn("reload=False", source)
        self.assertIn('"OFFICEKIT_API_PORT", "8000"', source)
        self.assertIn("port=sidecar_api_port()", source)

    def test_tauri_starts_and_stops_the_backend_process(self):
        source = (ROOT / "src-tauri/src/lib.rs").read_text(encoding="utf-8")
        process = (ROOT / "src-tauri/src/backend_process.rs").read_text(encoding="utf-8")

        self.assertIn('.sidecar("officekit-backend")', process)
        self.assertIn(".try_recv()", process)
        self.assertIn("startup_event_is_failure", process)
        self.assertIn(".kill()", process)
        self.assertRegex(process, r'"OFFICEKIT_API_PORT",\s+self\.backend\.address\(\)\.port\(\)')
        self.assertIn('.env("OFFICEKIT_PARENT_PID", std::process::id().to_string())', process)
        self.assertIn('.env("OFFICEKIT_GATEWAY", "1")', process)
        exit_event = source.split("RunEvent::Exit", 1)[1]
        self.assertIn("python.0.quit();", exit_event)
        self.assertIn("agent_session::withdraw(", exit_event)
        # Launch does not start Python on macOS.
        self.assertIn('let on_demand = cfg!(target_os = "macos");', source)
        self.assertRegex(source, r"if !on_demand \{\s+backend\.prewarm\(\);\s+\}")
        self.assertIn('fn officekit_api_origin(address: State<\'_, GatewayAddress>)', source)
        self.assertIn('fn bind_gateway_from(preferred: SocketAddr)', source)
        self.assertIn('.env("OFFICEKIT_APP_VERSION", env!("CARGO_PKG_VERSION"))', process)
        self.assertIn('"OFFICEKIT_RELEASE_MANIFEST_URL"', process)
        self.assertIn("update_check::MANIFEST_URL", process)
        check = (ROOT / "src-tauri/src/update_check.rs").read_text(encoding="utf-8")
        self.assertIn('"https://officekit.app/releases/latest.json"', check)

    def test_a_failed_dictation_stop_reports_on_the_overlay_without_buttons(self):
        source = (ROOT / "src-tauri/src/lib.rs").read_text(encoding="utf-8")
        arm = source.split("stop_failure_report(", 2)[-1].split('let _ = app.emit("dictation-error", error);', 1)[0]
        self.assertIn("officekit_dictation_overlay_fail(", arm)
        swift = (ROOT / "src-tauri/macos-dictation.swift").read_text(encoding="utf-8")
        fail = swift.split("func fail(_ text: String, generation value: UInt64) {", 1)[1].split("func finish(", 1)[0]
        self.assertIn("self.cancelButton?.isHidden = true", fail)

    def test_build_script_produces_the_target_triple_sidecar(self):
        source = (ROOT / "scripts/build-backend-sidecar.mjs").read_text(encoding="utf-8")

        self.assertIn("platform === 'darwin' ? '--onedir' : '--onefile'", source)
        self.assertIn("sidecar-launcher.rs", source)
        self.assertIn("--add-data", source)
        self.assertIn("'--print', 'host-tuple'", source)
        self.assertIn("officekit-backend-${targetTriple}", source)

    def test_native_paste_restore_requires_a_complete_bounded_clipboard_snapshot(self):
        source = (ROOT / "src-tauri/macos-dictation.swift").read_text(encoding="utf-8")
        snapshot = source.split("func snapshot(", 1)[1].split("func restore(", 1)[0]

        self.assertNotIn("compactMap", snapshot)
        self.assertIn("guard let data = item.data(forType: type) else { return nil }", snapshot)
        self.assertIn("addingReportingOverflow", snapshot)
        self.assertIn("dictationMaxClipboardSnapshotBytes", snapshot)

    def test_native_audio_stop_preserves_shared_coach_engine_and_waits_for_solo_stop(self):
        source = (ROOT / "src-tauri/macos-dictation.swift").read_text(encoding="utf-8")
        stop = source.split("private func stopLocked(waitForFirstBuffer: Bool) -> Int32 {", 1)[1].split(
            "func releaseWarmMicrophone(", 1
        )[0]

        # A shared engine (coach) and a warm one (CR-391) both keep running; only teardown stops it.
        shared_capture = stop.split("if dictationCaptureHasActiveOwner", 1)[1].split("let activeEngine", 1)[0]
        self.assertIn("let hasSamples = !samples.isEmpty", shared_capture)
        self.assertIn("dictationKeepsMicrophoneWarm(", shared_capture)
        self.assertNotIn("activeEngine.stop()", shared_capture)
        self.assertNotIn("shutDown(", shared_capture)
        # Teardown goes through the one shutDown(_:) helper, which removes the tap and stops the engine.
        self.assertLess(stop.index("let activeEngine"), stop.rindex("shutDown(activeEngine)"))
        shut_down = source.split("private func shutDown(_ activeEngine: AVAudioEngine?) {", 1)[1].split("\n    }\n", 1)[0]
        self.assertIn("activeEngine.inputNode.removeTap(onBus: 0)", shut_down)
        self.assertIn("activeEngine.stop()", shut_down)
        # The first-buffer grace is skipped only for a capture already known to be silent.
        self.assertIn("if waitForFirstBuffer && !Thread.isMainThread {", stop)

    def test_microphone_start_check_is_wired_into_both_dictation_paths(self):
        # CR-391 (QA-6): the tested helpers only help if the threads call them.
        lib = (ROOT / "src-tauri/src/lib.rs").read_text(encoding="utf-8")
        swift = (ROOT / "src-tauri/macos-dictation.swift").read_text(encoding="utf-8")

        monitor = lib.split("fn run_dictation_hotkey_monitor(", 1)[1].split("\nfn ", 1)[0]
        self.assertIn("mic_watch = Some((generation, Instant::now()))", monitor)
        self.assertIn("started.elapsed() >= MIC_START_TIMEOUT", monitor)
        self.assertIn("CaptureOwner::HeldKey", monitor)
        self.assertNotIn("CaptureOwner::Tray", monitor)

        end = lib.split("fn end_capture_if_microphone_silent(", 1)[1].split("\nfn ", 1)[0]
        self.assertLess(
            end.index("abandon_silent_capture("),
            end.index("officekit_dictation_discard_silent_capture()"),
        )

        tray = lib.split("fn abandon_silent_tray_capture(", 1)[1].split("\nfn ", 1)[0]
        self.assertIn("CaptureOwner::Tray(generation)", tray)
        preview = lib.split("fn run_dictation_preview(", 1)[1].split("\nfn ", 1)[0]
        self.assertIn("abandon_silent_tray_capture(&app, generation)", preview)
        self.assertLess(preview.index("!= MicSignal::Live"), preview.index("commit_ready_segment(&app, generation)"))

        # The audio tap drops unowned (warm, idle) buffers before any conversion or sample work.
        consume = swift.split("private func consume(", 1)[1].split("converter.convert(", 1)[0]
        self.assertIn("guard owned else { return }", consume)

    def test_parakeet_model_download_repairs_required_vocabulary(self):
        package = (ROOT / "src-tauri/vendor/fluidaudio-rs/Package.swift").read_text(encoding="utf-8")
        resolution = json.loads(
            (ROOT / "src-tauri/vendor/fluidaudio-rs/Package.resolved").read_text(encoding="utf-8")
        )
        bridge = (ROOT / "src-tauri/vendor/fluidaudio-rs/swift/FluidAudioBridge.swift").read_text(
            encoding="utf-8"
        )

        self.assertIn('exact: "0.18.8"', package)
        # The prebuilt NemoTextProcessing library is left out: only these traits are on.
        self.assertIn('traits: ["TTS", "Diarizer"]', package)
        self.assertIn("swift-tools-version:6.2", package)
        fluid_audio = next(pin for pin in resolution["pins"] if pin["identity"] == "fluidaudio")
        self.assertEqual(fluid_audio["state"]["version"], "0.18.8")
        self.assertEqual(
            fluid_audio["state"]["revision"], "7e73ea3099706a21cf06e478c4440d1e9cdd0830"
        )

        repair = bridge.split("private func downloadAndLoadParakeetModels(", 1)[1].split(
            "func initializeAsr(version:", 1
        )[0]
        implementation = (ROOT / "src-tauri/vendor/fluidaudio-rs/swift/ParakeetVocabularyRepair.swift").read_text(
            encoding="utf-8"
        )
        self.assertIn("AsrModels.download(", repair)
        self.assertIn("version: version,", repair)
        self.assertIn("case .v2: .parakeetV2", repair)
        self.assertIn("case .v3: .parakeetV3", repair)
        self.assertIn("ParakeetVocabularyRepair.ensurePresent", repair)
        self.assertIn("repository: repository", repair)
        self.assertIn("ModelHub.fetchFile", repair)
        self.assertLess(repair.index("ensurePresent"), repair.index("AsrModels.load(from:"))
        self.assertIn('private static let vocabularyFileName = "parakeet_vocab.json"', implementation)
        self.assertIn("ModelRegistry.resolveModel", implementation)
        self.assertIn("repository: Repo = .parakeetV3", implementation)
        self.assertIn("vocabulary.keys.allSatisfy", implementation)
        self.assertIn("data.write(to: vocabularyURL, options: .atomic)", implementation)
        self.assertGreaterEqual(bridge.count("downloadAndLoadParakeetModels("), 3)

    def test_qwen3_model_avoids_mps_gpu_decoder_path(self):
        bridge = (ROOT / "src-tauri/vendor/fluidaudio-rs/swift/FluidAudioBridge.swift").read_text(
            encoding="utf-8"
        )
        setup = bridge.split("func initializeCachedQwen3Asr(", 1)[1].split(
            "func qwen3TranscribeSamples", 1
        )[0]

        self.assertIn("Qwen3AsrManager()", setup)
        self.assertIn(
            "manager.loadModels(from: directory, computeUnits: .cpuAndNeuralEngine)",
            setup,
        )

    def test_qwen3_is_loaded_from_disk_and_downloaded_by_the_app_from_pinned_files(self):
        # FluidAudio dropped its Qwen3 backend in 0.15.3. The bridge keeps the 0.14.8 sources
        # and never downloads; the app fetches the pinned files and checks each SHA-256.
        vendor = ROOT / "src-tauri/vendor/fluidaudio-rs"
        bridge = (vendor / "swift/FluidAudioBridge.swift").read_text(encoding="utf-8")
        sources = sorted(path.name for path in (vendor / "swift/Qwen3Asr").glob("*.swift"))
        self.assertEqual(
            sources,
            [
                "Qwen3AsrConfig.swift",
                "Qwen3AsrManager.swift",
                "Qwen3AsrModels.swift",
                "Qwen3RoPE.swift",
                "Qwen3StreamingManager.swift",
                "WhisperMelSpectrogram.swift",
            ],
        )
        for name in sources:
            text = (vendor / "swift/Qwen3Asr" / name).read_text(encoding="utf-8")
            self.assertIn("FluidAudio 0.14.8", text, name)
            self.assertIn("Apache", text, name)
            self.assertNotIn("DownloadUtils", text, name)
            self.assertNotIn("URLSession", text, name)
        self.assertNotIn("Qwen3AsrModels.download", bridge)
        self.assertNotIn("fluidaudio_initialize_qwen3_asr_with_progress", bridge)
        lib = (ROOT / "src-tauri/src/lib.rs").read_text(encoding="utf-8")
        prepare = lib.split("fn dictation_prepare_model(", 1)[1].split("\nfn ", 1)[0]
        self.assertIn("ensure_pinned_model_files(model, None, &app)", prepare)
        self.assertIn("init_qwen3_asr_cached(&directory)", prepare)
        self.assertIn("init_unified_asr_cached(&directory)", prepare)
        self.assertNotIn("init_qwen3_asr_with_progress", lib)


if __name__ == "__main__":
    unittest.main()
