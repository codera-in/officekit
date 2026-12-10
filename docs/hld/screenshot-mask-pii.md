# Screenshot capture bar: one-click Mask PII

Version: 1.1.3 · Review round 1: card copy ("code", "No face or code check"), detail on the meta line, `is_available()` removed, masked HEIC original becomes PNG, 2026-12-10. Earlier: 1.1.2 · Review round 1: HEIC arrives as PNG; the masked-HEIC temporary file is stated, 2026-12-10. Earlier: 1.1.1 · Simplify pass: card `maskSummary` is `{head, detail, found}` instead of a joined string, 2026-12-10. Earlier: 1.1.0 · As built (§10): no capabilities-catalogue entry, helper entities carry their text, over-cap detections fail instead of truncating, card JSON adds `masking`, chained jobs keep the mask counts, 2026-12-10. Earlier: 1.0.1 · Owner agreed the HLD ("Agree, continue"; no cache in v1), 2026-12-10. Earlier: 1.0.0 · First draft for owner review: Apple detectors in the Vision helper, `image-pii-mask` media operation, per-card privacy flag re-applied on every transform, 2026-12-10.

Requirements and owner decisions: `review/screenshot-mask-pii/requirements.md`. Acceptance: `docs/PRD.md` → *Screenshot capture bar: Mask PII acceptance* (MP-1 … MP-11). Approved mock: `design/mocks/screenshot-capture-mask-pii.html` ("Approve as shown", 2026-12-10). ADR: `docs/ARCHITECTURE.md` → 2026-12-10. Builds on `docs/hld/screenshot-capture-bar.md`.

## 1. Problem and scope

Screenshots often hold names, emails, phone numbers, card numbers, addresses, faces and QR codes. The capture card can already compress and convert. Masking still means opening the Screenshot Editor and drawing boxes by hand, or going through the PII tool's review flow.

**In scope:**
- A `Privacy: Off | Mask PII` row on the hover card, with ⌘M.
- On-device detection that combines Apple's engines with OfficeKit's PII rules.
- Four mask styles.
- Face and barcode masking.
- A "Mask every new screenshot" setting.

**Out of scope (v1):**
- Reviewing or unticking individual matches on the card. The Screenshot Editor and the PII tool remain the place for that.
- Caching detection between transforms.
- Video and PDF captures.
- Languages beyond what Vision recognises automatically.
- Windows and Linux. The capture bar is macOS only.

No tenancy, database or hosted service is involved: this is a single-user local desktop feature, like the capture bar.

## 2. Component view

```
Swift card (macos-capture-bar.swift)                       Rust (capture_bar/)
  Privacy segment "privacy:mask" / "privacy:off"  ──────▶  runtime.handle_action
  ⌘M toggles                                               card info: privacy flag + last recipe
                                                           transform(backup, ops)
                                                             ops = [image-pii-mask{style,faces,barcodes}]? + recipe ops
                                                           commit / finish → card view {privacy, maskSummary}
                                                                │  POST /api/media-jobs (existing)
                                                                ▼
Python sidecar                                             engine_media_optimizer: image-pii-mask
  engine_pii_image_mask.py (new)                             1. officekit-vision-ocr --pii  (Apple)
    ├─ Vision helper, PII mode (Swift CLI, existing binary)   2. RapidOCR fallback
    ├─ PiiRedactionEngine rules over the same words          3. OfficeKit rules on lines → word boxes
    └─ merge boxes → paint style → encode in input format    4. union, pad, paint, encode
```

**What stays, what changes on the card** (per the approved mock):
- **Stays:** Copy, Edit, ×, Restore original, and the Format and Compression rows.
- **New:** the Privacy row.
- **Changed:** the card height (340 → 368 pt) and the legend text.
- **Not added:** no button, and no right-click item. The owner chose the segment row only.

## 3. Detection (MP-4)

All detection runs on this Mac. Each source contributes boxes in image pixels, and every box is masked.

| Source | Engine | Finds |
|---|---|---|
| Text | Apple Vision `VNRecognizeTextRequest`: accurate, `automaticallyDetectsLanguage`, latest revision, language correction off (it would "fix" IDs) | Lines and words with boxes. The base for everything below. |
| Data Detectors | `NSDataDetector` on each recognised line | Phone numbers, postal addresses, links, email addresses, dates |
| Natural Language | `NLTagger(.nameType)` on the joined text, mapped back to lines | Person names, organisations, places |
| OfficeKit rules | `PiiRedactionEngine._find_matches` plus the English entity cues, on the same lines | Email, card (Luhn), IBAN (mod-97), SSN, passport, tax ID, date of birth, labelled fields |
| Faces | `VNDetectFaceRectanglesRequest` (only when the setting is on) | Faces, including small avatars |
| Codes | `VNDetectBarcodesRequest` (only when the setting is on) | QR codes, barcodes and other symbologies |

**Mapping text to pixels:**
- Apple matches are boxed in Swift with `VNRecognizedText.boundingBox(for:)`, using the exact character range, so a name in the middle of a line is boxed precisely.
- OfficeKit's matches are mapped onto the word boxes the helper returns, using the existing `_matches_in_ocr` / `_box` logic.
- Overlapping boxes are merged. Each box gets `max(2 px, 12% of its height)` padding, so no glyph edges show.

**Fallback (MP-7):** if the helper is missing, or exits 69 (Vision unavailable), RapidOCR reads the text and the OfficeKit rules still run. Faces and codes are skipped, and the result reports `degraded: true`.

## 4. Contract surface

No new route. Two internal contracts change.

**4.1 Media operation `image-pii-mask`** (in `API-CONTRACT.md` under media jobs, and in `MEDIA_OPERATIONS`)

| Field | Type | Rule |
|---|---|---|
| `style` | `"partial" \| "box" \| "pixelate" \| "blur"` | required |
| `faces` | bool | default `true` |
| `barcodes` | bool | default `true` |

- **Input formats:** PNG, JPEG, WebP, TIFF; a HEIC screenshot reaches the operation already converted to PNG (as built), and a HEIC result is produced afterwards by `sips`. Single frame only, at most 40 M pixels (the helper's existing bound).
- **Output:** the same format as the input (PNG lossless; JPEG, WebP and HEIC re-encoded at quality 95). The next operation in the job then compresses as usual.
- **Artifact attributes:** `{maskedText: int, maskedFaces: int, maskedCodes: int, degraded: bool}`. These are counts only, never values.
- **Nothing found:** the input bytes are returned unchanged, with `no_op: true` and zero counts (the same pattern as `image-convert`).
- **Errors:** the existing media-job error shape. The message is "Couldn't read this screenshot for masking." No detected text ever appears in a message.

The operation is validated by a Pydantic options model like its neighbours: unknown keys are rejected, and `style` is an enum.

**4.2 Vision helper `officekit-vision-ocr --pii [--faces] [--barcodes]`**
- Today, with no flag, it prints a words array. That output is unchanged, so the statement parser is not affected.
- With `--pii` it prints:

```json
{
  "width": 2880,
  "height": 1800,
  "lines": [{"text": "...", "words": [{"text", "x", "y", "width", "height"}]}],
  "entities": [{"kind": "phone|address|link|email|date|person|organization|place", "x", "y", "width", "height"}],
  "faces": [{"x", "y", "width", "height"}],
  "codes": [{"x", "y", "width", "height"}]
}
```

- **Coordinates:** pixels with a top-left origin. The helper converts them from Vision's normalised bottom-left frame, so Python does no flipping.
- **Bounds:** the existing input, pixel and observation caps; 2,000 entities, 200 faces and 200 codes at most; output at most 4 MiB.
- **Exit codes:** unchanged (65 bad input, 69 unavailable).

**4.3 Capture bar settings** (`capture_bar_settings` / `capture_bar_settings_save`, contract row updated)

The settings gain `privacy`:

```json
{ "maskStyle": "partial", "maskFaces": true, "maskBarcodes": true, "maskNew": false }
```

The block uses `#[serde(default)]`, so settings files written by earlier versions load with these defaults (MP-9). The settings version stays at 1, because the change only adds a block that has defaults.

**4.4 Card JSON (Rust → Swift)**

The card gains `privacy: "off" | "mask"` and `maskSummary: {head, detail, found} | null` (structured since 1.1.1, so Swift never parses display text; `found` drives the green colour). The summary is built in Rust, reading for example "7 items masked · 1 face, 1 code", "No personal details found" or, on the fallback, "No face or code check". The card shows `head · detail` on the meta line (size appended only when it fits); the 176 pt dimensions line shows only the dimensions (review round 1, UX-3, UX-8). Masking a `.heic` original points the card at the masked `.png` and removes the `.heic` from the folder (the backup keeps the original), as format conversion already does.

Swift decodes both fields as optional, so an old card still decodes.

## 5. Flows

**Card state:** card info gains `privacy: Privacy` (Off or Mask) and `recipe: Option<MediaAction>`. The recipe is the last transform action the person chose: auto-compress sets it to the auto action, and every format or compression choice replaces it.

**Ops building:** `ops = privacy_prefix(settings, card) ++ operations_for(recipe)`. When the recipe is HEIC, which is converted natively with `sips`, the job runs `[image-pii-mask]` to a temporary file and `sips` converts that file.

**Every transform starts from the original backup** (unchanged). Because masking is the first operation of every job while the flag is on, no transform can write unmasked pixels (MP-3).

| Trigger | Effect |
|---|---|
| `privacy:mask` (segment or ⌘M) | `begin_work` (one job per card). Set the flag to Mask, then run `transform(backup, recipe, with mask)`. On success, commit and set the summary. **Nothing found:** keep the current file, summary "No personal details found", flag stays Mask so later actions stay protected. **On failure:** flag back to Off, "Couldn't mask — original kept", file untouched (MP-8). |
| `privacy:off` | Set the flag to Off and run `transform(backup, recipe, no mask)`. This returns the unmasked image at the current format and compression. |
| any format, compression or menu transform | As today, but with the mask prefix while the flag is Mask. |
| `restore` (⌘Z) | As today: the backup goes back, and the flag returns to Off. |
| New capture with `maskNew` on | `run_auto` builds `[mask] ++ auto ops`. AutoShrink's "keep only if smaller" rule is skipped when masking, because a masked result must always be written. |
| Clipboard capture | `finish` already puts the result back on the clipboard. With the flag on, that result is the masked image. |

**Busy and disabled states:** the "Masking personal details…" overlay reuses the existing working overlay, with different text when the job includes a mask. The rows are disabled by the existing one-job-per-card lock.

## 6. Data model

No database. The only state:
- the settings JSON in app data (§4.3)
- in-memory card info (§5)
- the existing private original backups (mode 0600, pruned after 1, 7 or 30 days)

Masking adds no new lasting file on disk. The unmasked original lives only in the existing backup. One exception, as built: converting a masked card to HEIC writes the already-masked image to a uniquely named file in the per-user temporary folder (`$TMPDIR`, owner-only on macOS) for `sips`, and removes it when the conversion ends.

## 7. Security and privacy

- **No network.** The helper and RapidOCR are local, and the sidecar job already runs on 127.0.0.1 with a Bearer token.
- **Nothing sensitive is recorded.** Detected text, entity values and image bytes are never logged, never put into error messages, and never sent to telemetry or Sentry. The artifact carries counts only. A unit test asserts that the helper's stderr and the sidecar's log lines contain no recognised text.
- **The helper runs safely.** It is called with fixed arguments: no shell, input on stdin, and a 20 s timeout. It is the same code-signed binary already shipped inside the sidecar bundle.
- **Masking is a best-effort aid, not a guarantee.** Text Vision cannot read (very small, rotated or styled) can slip through. The settings help text says "Check the result before sharing". The mock's Settings row carries no such line, so the wording goes to UX review. This is noted under §9.
- **Partial style leaks hints by design**, as the PII tool's Mask does. Black box leaves nothing readable.

## 8. Pitfalls check (`docs/PITFALLS.md`)

- **No Active entries today.**
- **P-001 (Completed: "say Listening only after evidence")** applies by analogy. The card says "N items masked" only after the committed file decoded (the existing `output_decodes` check), never when the job starts. The summary comes from the artifact's counts, not from the request.
- **Masking lost on a later change** is designed out (§5). A regression test for it is part of MP-11.

## 9. Risks and open items

- **Time.** Each transform with the flag on runs Vision again, about 0.3–1 s on a Retina full screen. MP-10 sets a 1.5 s p95 limit. If that is missed, the fix is to cache the helper result per card, keyed by the backup's SHA-256 (planned as a follow-up, not v1).
- **False positives.** Dates and places may black out harmless text. The owner accepted this ("Sure + possible"), and Off or Restore undoes it.
- **Settings help text.** "Check the result before sharing" is extra copy beyond the mock. It needs a UX reviewer's nod, or it gets dropped.
- **Older settings files.** An older app build that reads a settings file containing `privacy` fails, because of `deny_unknown_fields`. That matters only on a downgrade. The same applies to every settings addition so far, so it is accepted.

## 10. As built (2026-12-10)

- **Not in the media capabilities catalogue.** A catalogue entry would add a "Mask personal details" tile to the Media Toolkit and the file-intake list, which the approved mock does not include. The capture bar calls the job API directly. (An unused `is_available()` seam was removed in review round 1, CR-3; a later tile adds it back with its catalogue entry.)
- **Helper entities carry their `text`.** Partial style needs the exact value to draw its hint. The text stays in memory and never reaches attributes or logs.
- **Over-cap detections fail.** More than 2,000 entities, 200 faces or 200 codes makes the helper exit 65 and the original is kept, instead of truncating the list and leaving details unmasked (`piiCountsWithinCaps`).
- **Duplicates counted once.** When Apple and OfficeKit both find a value (boxes overlapping ≥ 60 %), it counts once in `maskedText`; every box is still painted.
- **Chained jobs keep the counts.** The four mask attributes survive to the final artifact of `[image-pii-mask, …]`; a later step's `no_op` is dropped when the mask changed pixels.
- **Card state.** The privacy flag, recipe and summary are committed only when a file is written; card JSON adds `masking` (job in flight) so the row and "Masking personal details…" show while it runs. Restore also clears the recipe. Off with no recipe restores the original without a job. A failure in any masked transform reports "Couldn't mask — original kept". Edit on a masked card never falls back to the unmasked backup.
- **No `Policy::Privacy`.** Masked auto-compress uses the existing keep-larger rule, which still refuses to overwrite a file changed meanwhile.
- **Settings help text.** "Check the result before sharing" was left out (not in the mock; §9).
- **Measured speed** (2880 × 1800, warm, loaded machine): helper 0.43 s median; whole mask 0.51–0.53 s median, p95 ≤ 0.67 s. RapidOCR fallback 1.37 s median, p95 up to 1.75 s, over MP-10 on the fallback path only.
