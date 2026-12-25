# Screenshot capture bar: one-click Mask PII — LLD

Version: 1.1.4 · Note on test files of the 1.0.190 window named here, 2026-12-25. Earlier: 1.1.3 · The working overlay shows a spinner with "Masking personal details…" (owner request), beside the text or above it on the 176 pt older card, 2026-12-11. Earlier: 1.1.2 · Review round 1 copy: "code" not "QR code", "No face or code check", 2026-12-10. Earlier: 1.1.1 · `maskSummary` is structured `{head, detail, found}` (Rust `MaskSummary`, Swift `CaptureBarMaskSummary`); the string-joined form and Swift's leading-digit check below are superseded, 2026-12-10. Earlier: 1.1.0 · As built: deviations are listed in `docs/hld/screenshot-mask-pii.md` §10; Step B adds no catalogue row, Step C adds `masking` and `pending_privacy` instead of `Policy::Privacy`, 2026-12-10. Earlier: 1.0.0 · File-by-file plan for `docs/hld/screenshot-mask-pii.md` 1.0.1 (owner agreed the HLD, 2026-12-10).

Test files (2026-12-25): tests named here that are no longer in the tree were the 1.0.190 window's. They were migrated to the redesigned window and deleted; `docs/parity/test-migration/README.md` lists each one with the test files that hold its cases now.

References: HLD §n = `docs/hld/screenshot-mask-pii.md`; MP-n = `docs/PRD.md` acceptance; approved mock `design/mocks/screenshot-capture-mask-pii.html`.

## 1. File map

### Step A: Vision helper PII mode (HLD §3, §4.2; MP-4, MP-6)

| Path | Change |
|---|---|
| `src-tauri/macos-vision-ocr.swift` | Parse `CommandLine.arguments`: no flag gives today's output unchanged; `--pii [--faces] [--barcodes]` gives the PII JSON (see the list below). |
| `scripts/build-backend-sidecar.mjs` | Add `-framework NaturalLanguage` to `visionArgs`. |
| `tests/macos-vision-ocr-pii-tests.swift` (new) + `scripts/run-macos-vision-ocr-tests.mjs` (new, modelled on `run-macos-capture-bar-tests.mjs`) | Pure-function tests and one end-to-end run on a rendered fixture PNG. Covered: coordinate flip; range-to-box mapping of a mid-line name; entity kinds; caps; that the no-flag output is unchanged; and that stderr never contains recognised text. |

The `--pii` mode in `macos-vision-ocr.swift`:

- **One request handler.** It runs `VNRecognizeTextRequest`, configured as follows:
  - `.accurate`
  - `automaticallyDetectsLanguage = true`
  - `usesLanguageCorrection = false`
  - `revision = VNRecognizeTextRequestRevision3`
  - minimum text height `0.006`, as today

  It also runs the optional `VNDetectFaceRectanglesRequest` and `VNDetectBarcodesRequest`.
- **Per line:**
  - Run `NSDataDetector` for `.phoneNumber`, `.address`, `.link` and `.date`. A `mailto:` link is reported as kind `email`.
  - Map each match range to a box with `candidate.boundingBox(for:)`.
- **Names:** join the lines with `\n`. Run `NLTagger(tagSchemes: [.nameType])` with `.omitWhitespace`, `.omitPunctuation` and `.joinNames` for `.personalName`, `.organizationName` and `.placeName`. Map the ranges back to their line and box.
- **Pure functions, so they can be tested:**
  - `pixelRect(normalized:imageWidth:imageHeight:)` flips Vision's bottom-left frame to a top-left origin.
  - `clampCounts` limits the output to 2,000 entities, 200 faces and 200 codes.
  - `encodePiiOutput` caps the JSON at 4 MiB; if larger, the helper exits 65.

### Step B: `image-pii-mask` operation (HLD §4.1; MP-2, MP-5, MP-7, MP-8)

| Path | Change |
|---|---|
| `officekit/engines/engine_media_models.py` | Add `ImagePiiMaskOptions(StrictModel)` with `style: Literal["partial","box","pixelate","blur"]`, `faces: StrictBool = True` and `barcodes: StrictBool = True`. Register it in the operation-options map as `"image-pii-mask"`. |
| `officekit/engines/engine_media_capabilities.py` | Add the row `("image-pii-mask", "Mask personal details", "image", True, ["png","jpg","jpeg","webp","tif","tiff","heic"])`. It is marked available only when `engine_pii_image_mask.is_available()` (helper or RapidOCR present). |
| `officekit/engines/engine_pii_image_mask.py` (new) | `mask_image(input_bytes, style, faces, barcodes) -> (bytes, ext, media_type, attributes)`. Details in the list below. |
| `officekit/engines/engine_macos_ocr.py` | Add `recognize_pii(image, faces, barcodes, ...)`, the same safe subprocess call with args `[helper, "--pii", ...]`. Add `parse_pii_output(raw)`, a strict, bounded parse that rejects wrong types, non-finite numbers and boxes outside the image. The existing `recognize_image` and `parse_vision_output` are unchanged. |
| `officekit/engines/engine_pii_redaction.py` | Expose `_mask_value` and the line-matching helper as public functions (`mask_hint`, `matches_on_lines`) for reuse. Behaviour unchanged, and the existing tests keep passing. |
| `officekit/engines/engine_media_optimizer.py` | Dispatch `image-pii-mask` to `engine_pii_image_mask.mask_image` before the generic image branch. |
| `tests/test_pii_image_mask_unittest.py` (new) | See the list below. |
| `tests/test_media_jobs_api.py` | Add: a job with `[image-pii-mask, image-optimize]` returns a masked, optimized PNG; unknown option keys give 422. |

How `mask_image` in `engine_pii_image_mask.py` works:

1. **Decode** with Pillow: EXIF transpose, single frame, at most 40 M pixels. It reuses `PiiRedactionEngine._open_image`'s limits.
2. **Detect.** Call `recognize_pii`.
   - If that raises `VisionOcrUnavailable`, run RapidOCR `recognize_observations` and set `degraded = True`.
3. **OfficeKit rules.** Rebuild the lines from the words and run `matches_on_lines` (the rules and English cues) to get word boxes.
4. **Merge.** The candidate boxes are the Apple entities, the OfficeKit matches, plus faces and codes if their switches are on. Pad each by `max(2, round(0.12 * h))` and clamp it to the image. Merge boxes that intersect (union-find). This is a pure `merge_boxes(boxes, width, height)`.
5. **Paint.**
   - `box`: solid fill `#111111`.
   - `partial`: box, then the `mask_hint(text)` in white, fitted to the box height (text matches only; faces and codes are boxed).
   - `pixelate`: block size `max(16, h // 3)`.
   - `blur`: GaussianBlur, radius `max(12, h // 2)`, applied twice.
6. **Encode** in the input format:
   - PNG: `optimize=False`, since compression is the next operation's job.
   - JPEG and WebP: quality 95.
   - TIFF: LZW.
   - HEIC: encoded as PNG, with the extension reported as `png`. Rust then converts it with `sips` (Step C).
7. **Nothing found:** return the input bytes with `{"no_op": True}`.
8. **Attributes:** `maskedText`, `maskedFaces`, `maskedCodes` and `degraded` are counts and flags only.
9. **Never logs** text or values.

`tests/test_pii_image_mask_unittest.py` covers:
- each style changes only the pixels inside the boxes (diff mask)
- partial hint text is the `mask_hint` value
- merge and padding
- the RapidOCR fallback sets `degraded`
- nothing found gives `no_op` with bytes identical to the input
- format is preserved for PNG, JPEG and WebP
- malformed helper output (wrong types, NaN, out-of-image boxes, oversize) raises `MediaOperationError` with the fixed message
- a captured `caplog` contains no fixture text

The helper is faked with a runner stub, plus one real run that is skipped when the helper is not built.

### Step C: Capture bar runtime (HLD §4.4, §5; MP-1, MP-2, MP-3, MP-8, MP-10)

| Path | Change |
|---|---|
| `src-tauri/src/capture_bar/settings.rs` | See the list below. |
| `src-tauri/src/capture_bar/media.rs` | See the list below. |
| `src-tauri/src/capture_bar/runtime.rs` | See the list below. |
| `tests/fixtures/capture-bar-operations.json` | Add the mask-prefixed cases. The media contract test reads them. |

`settings.rs`:
- Add `PrivacySettings { mask_style: MaskStyle, mask_faces: bool, mask_barcodes: bool, mask_new: bool }` with `#[serde(rename_all = "camelCase", deny_unknown_fields, default)]`.
- `MaskStyle` is `Partial | Box | Pixelate | Blur`, in kebab-case, defaulting to `Partial`.
- `CaptureBarSettings.privacy` is `#[serde(default)]`.
- Validation rejects unknown styles, through serde.

`media.rs`:
- Add `pub fn mask_operation(privacy: &PrivacySettings) -> Value`.
- Add `pub fn with_mask(mask: Option<Value>, ops: Vec<Value>) -> Vec<Value>`. It prepends the mask and keeps `ops.len() + 1 <= MAX_MEDIA_OPERATIONS` (8). A pipeline that would exceed the limit returns `None`, giving the error "Couldn't mask — original kept".
- `parse_action` stays the same. Privacy is not a `MediaAction`.
- Add `parse_privacy(action) -> Option<bool>` for `privacy:mask` and `privacy:off`.
- `JobOutput` gains `attributes: Value`, read from the artifact metadata the job already returns.

`runtime.rs`:
- **`CardInfo` gains** `privacy: bool`, `recipe: Option<MediaAction>` and `mask_summary: Option<String>`.
- **`run_auto`:** `recipe = action.clone()`, and `privacy = settings.privacy.mask_new`.
- **`handle_action`:**
  - `privacy:*` sets the flag and runs `transform(backup, recipe_or_noop)`.
  - Other transform actions set `recipe` before running.
  - `restore` clears `privacy` and `mask_summary`.
- **`transform`:**
  - `ops = with_mask(privacy.then(mask_operation), operations_for(recipe))`.
  - With no recipe, as for "Off" auto-action, the job is `[image-pii-mask]` alone.
  - For a HEIC recipe with the mask, run the job `[mask]` to a temporary file, then `convert_heic(temp)`.
- **`replace_decision`:** a new `Policy::Privacy`, which always writes, as `Menu` does. With the mask on, an AutoShrink result is always written (§5).
- **`finish`:** builds `mask_summary` from the attributes, using a pure `mask_summary(attrs, degraded) -> String`:
  - "7 items masked · 1 face, 1 code"
  - "No personal details found"
  - "… · No face or code check" (fallback; "No details found" when nothing is found there)

  As built after review round 1: the parts travel as `MaskSummary {head, detail, found}` and the card shows them on the meta line.

  On error with `privacy` set from Off to Mask in this action, it reverts `privacy` to false.
- **`card_view`** adds `privacy` and `maskSummary`. While Mask is on, the meta line shows the summary in place of the saving label.

New Rust tests, written first:
- `with_mask` ordering and the operation cap
- `mask_operation` JSON
- `mask_summary` strings
- settings defaults, round-trip, and that an old JSON without `privacy` loads
- the runtime keeps the mask through a compression change: a fake sidecar records the operations of each job, and the test asserts that every job after `privacy:mask` starts with `image-pii-mask` (MP-3)
- Off removes it
- restore clears it
- a failure reverts the flag
- `card_view` emits the fields

### Step D: Native card UI (mock §1–2; MP-1)

| Path | Change |
|---|---|
| `src-tauri/macos-capture-bar.swift` | See the list below. |
| `src-tauri/macos-capture-bar-logic.swift` | Add a pure `captureBarLegend()` text and `privacySegmentIndex(privacy:)` for tests. |
| `tests/macos-capture-bar-logic-tests.swift` | Add the index mapping and the legend fits 280 pt at 11 pt (the measured width). |
| `tests/capture-popup-format.test.mjs` | Source assertions: the Privacy control exists with actions `privacy:off` and `privacy:mask`; the button count on the detail card is still 2 counted buttons. |
| `ui-tests/screenshot-capture-bar.spec.mjs` | Not applicable: the native card has no webview. Coverage is the Swift and Node tests above. |

Changes in `macos-capture-bar.swift`:
- `CaptureBarCard` gains optional `privacy` and `maskSummary`.
- `CaptureBarMetrics.detailSize` becomes 300 × 368.
- Add `privacyControl = NSSegmentedControl(labels: ["Off", "Mask PII"])` with a "Privacy" leading label, placed at top 280. Copy and Edit move to 310, the divider to 346 and the legend to 352.
- Add `privacyPick = CaptureBarSegmentPick(actions: ["privacy:off", "privacy:mask"])`.
- ⌘M in `keyDown` sends `privacy:mask` or `privacy:off` (a toggle).
- The working overlay text is "Masking personal details…" when the pending action is `privacy:mask`.
- The working overlay (`CaptureBarWorkingOverlay`, `src-tauri/macos-capture-bar-working.swift`) shows a small spinner with that text, so a long mask does not look stuck (owner request, 2026-12-11). The spinner sits left of the text when both fit, and above it when they do not (the 176 pt older card); `captureBarWorkingLayout` decides. It runs only while the overlay is in a window and shown, and starts once per showing.
- The rows are disabled while working (existing behaviour).
- The meta label uses `maskSummary` when present, coloured `0x5fe39a` when `found` is true (as built; the first draft sniffed a leading digit).
- The legend reads "⌘C copy · ⌘E edit · ⌘M mask · right-click for more".

### Step E: Settings UI (mock §4; MP-9)

| Path | Change |
|---|---|
| `assets/officekit-capture-bar.js` | Add a `Privacy` sub-heading, a `selectRow('maskStyle', …)` (Partial (p•••@acme.com), Black box, Pixelate, Blur) and three `switchRow`s: `maskFaces`, `maskBarcodes`, `maskNew`. The labels and help text come from the mock. They read and write `settings.privacy.*` (the `applyUpdate` merge works like `sources`). |
| `tests/capture-bar-settings*.test.mjs` (the existing settings test, found by grep) | Rows render, the defaults are shown, and an update merges into `privacy`. |
| `ui-tests/screenshot-capture-bar-routing.spec.mjs` | Assert the Privacy rows and 0 buttons. CI only. |

### Step F: Contract and docs

| Path | Change |
|---|---|
| `API-CONTRACT.md` | Media operations: an `image-pii-mask` row (options, attributes, formats, errors). `capture_bar_settings`: the `privacy` block. Bump the minor version. |
| `docs/hld/screenshot-capture-bar.md` | §1a: the card is 368 pt with a Privacy row. Patch bump. |
| `docs/TESTING.md` | Mask PII manual check (AirDrop a masked shot, inspect it); fixture list. |
| `docs/VERSION-HISTORY.md` | One row per versioned edit. |

## 2. Error handling

| Where | Failure | Result |
|---|---|---|
| Helper | Exit 65 (bad input or too much output) | `MediaOperationError("Couldn't read this screenshot for masking.")`, then card "Couldn't mask — original kept", flag reverted |
| Helper | Exit 69, missing, or timeout | RapidOCR fallback, `degraded: true` |
| RapidOCR | Unavailable | Media error as above |
| Job | More than 8 operations after the prefix | Rust refuses before calling the sidecar, with the same card message |
| Commit | Decode check fails | Existing `CompressFailed` path, flag reverted |

No message includes detected text, file contents or paths.

## 3. Checkpoint commits

1. `feat(vision-ocr): PII mode with Apple Data Detectors, Natural Language, faces and barcodes` (Step A)
2. `feat(media): image-pii-mask operation` (Step B)
3. `feat(capture-bar): per-card privacy flag re-applied on every transform` (Step C)
4. `feat(capture-bar): Privacy row on the hover card` (Step D)
5. `feat(capture-bar): Privacy settings` (Step E)
6. `docs: Mask PII contract and capture bar HLD` (Step F)

## 4. Pitfalls

There are no Active pitfalls. P-001's rule, "claim only on evidence", is applied: `mask_summary` comes from committed-artifact attributes after `output_decodes` passes.
