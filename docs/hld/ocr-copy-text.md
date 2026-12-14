# Copy text (OCR) — high-level design

**Version:** 1.0.2 · Copy text reads HEIC and HEIF photos, converted on this Mac by the system codec, 2026-12-14. Earlier: 1.0.1 · Review round 1: images PNG cannot hold go to Vision as RGB, and one too large for the helper passes to the next reader; the capture bar waits for a running mask and allows 120 s; the strip and rail name only Copy text while it is on; the Images status shows in the shared bar, 2026-12-13. Earlier: 1.0.0 · New: read the text in an image on this Mac, in the Screenshot editor, the capture bar and Images, 2026-12-13.

## Problem and scope

OfficeKit could recognise text in images (the Vision helper did it for PII masking and bank statements), but nothing gave that text back to the user. Best-in-class Mac screenshot tools copy the text in a capture. This adds that, on this Mac only.

Owner decisions, 2026-12-13: one local API route (option 1 of 3), used by all three surfaces the owner picked: "Screenshot editor, Capture bar, Images tool". The mock `ocr-copy-text` was approved ("approved"); the icon is a scan frame around lines of text, after the owner asked whether the first icon was widely used ("do it").

In scope: plain text in reading order, line boxes to choose from, automatic language detection, copy and download. Out of scope: tables, translation, PDFs, a global "capture a region and copy its text" shortcut, HEIC input.

## Contract surface

- `POST /api/image-texts`, multipart `file`, at most 64 MiB plus multipart overhead. Response `ImageText`: `text`, `lines[]` (`text`, `x`, `y`, `width`, `height` in whole image pixels from the top left), `width`, `height`, `language` (BCP 47 or `null`) and `engine` (`vision`, `rapidocr` or `tesseract`). Errors: 413, 415 `UNSUPPORTED_MEDIA`, 422 `INVALID_IMAGE`, 503 `TEXT_READING_UNAVAILABLE` ("Text reading isn't available on this Mac."). Listed in `API-CONTRACT.md`.
- MCP action `image read-text` (registry `officekit/mcp/registry.py`), so agents can read text through the same route.

No stored data, no tenant data: the route is stateless and nothing is written to disk.

## Flow

1. **Reader chain** (`officekit/engines/engine_image_text.py`). Apple Vision through the bundled `officekit-vision-ocr --text` helper (accurate mode, language correction, automatic language), then RapidOCR, then Tesseract. A reader that is unavailable passes to the next; a reader that fails stops the chain with 422. No reader at all is 503. Vision takes the image as PNG: a mode PNG cannot hold (CMYK, float) is converted to RGB first, and an image whose PNG is over the helper's 64 MiB budget counts as unavailable to Vision, so RapidOCR reads it. Vision keeps its own line order (it follows columns); the other two readers sort by row. RapidOCR and Tesseract words are grouped into lines by vertical overlap.
2. **Bounds.** 40 million pixels, 10,000 lines, 4,096 characters a line, 1 MiB of text, EXIF orientation applied first. The helper's output is capped at 4 MiB and parsed strictly; every box must lie inside the image.
3. **Screenshot editor** (`assets/officekit-screenshot-text.js`). Copy text (G, last in the rail) reads a fresh render of the current edits, so a mask or crop is honoured and masked text is never copied. It outlines each line; a click, ⇧-click or drag box chooses lines; Copy text or ⌘C copies the chosen lines in reading order, or all of them. The image is never changed. An undo or another edit after reading makes Copy text read again instead of copying stale text. While it is on, the strip names Copy text (the drawing tool's hint is cleared), only Copy text is pressed in the rail, and the dock shows its state through `officekitScreenshotModeHint`; a failed read stays on the dock after the tool leaves. At short windows (860 px tall or less) the rail's tools are 34 px, so Copy text fits above the dock at the 1100 × 760 minimum.
4. **Images › Image to text** (`assets/officekit-slice-image.js`). Choose, drop or paste (⌘V) an image; reading starts at once; the text appears in an editable box with Copy text and Download .txt. The status is in the shared bottom bar (a docked group no longer keeps a backdrop blur that pushed fixed status text out of the window). A read that finishes after the user moved to another Images view is kept for when they come back and shows nothing elsewhere.
5. **Capture bar** (`src-tauri/src/capture_bar/`). File › Copy text (⌘T while hovered) sends the card's image to the same route from Rust and puts the text on the clipboard; the card says "Reading text…", then "Copied N lines of text", "No text found", "Text reading isn't available", "Couldn't read the text" or "Couldn't copy the text". A card in a format the route refuses reads its unmasked original instead; a masked card never does. While a mask is being applied the card says "Wait for masking to finish" and reads nothing, since the current file is still the unmasked capture. A note too long to share the 176 pt dimensions line with the dimensions is shown on its own (P-003). The request allows 120 s, longer than the server's whole reader chain.
6. **Shared client** (`assets/officekit-image-text.js`) posts the image and checks the reply against the contract before either web surface uses it.

## Pitfalls check

- Local-first: the image goes only to the local sidecar; the helper runs on this Mac. Text is never logged (Swift writes nothing recognised to stderr, Python and JS log no content; tests check both).
- Untrusted helper output: parsed with size, key and box checks; anything else is a failed read.
- Button limit: Images › Image to text shows one button empty and two loaded. The editor is exempt; Copy text adds one primary action while it is on and Save steps down to outline.
- Agent coverage: the route is an MCP action, with the skill and tool table updated (AGENTS.md "AI agent tools").

## Departures from the mock

- Shortcut G, not R: R already chooses Shapes and cycles them.
- HEIC and HEIF: the bundled Pillow cannot read them, so the route converts them with the macOS system codec (`sips`, the same step batch image work uses) before reading. The temporary files are removed at once. The Screenshot Editor does not open them.
- The capture bar item has ⌘T while hovered, matching the bar's other hover keys.
