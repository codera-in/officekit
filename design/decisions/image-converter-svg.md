# SVG image conversion decision

**Status:** Approved by the product owner on 2026-10-17.

The image converter accepts SVG files and presents the supported image outputs:
PNG, JPEG, WebP, BMP, ICO, TIFF, and PDF. SVG defaults to PNG. The primary
action names the selected output (for example, “Convert to PNG”), and the
format controls expose the selected state accessibly.

OfficeKit sanitizes SVG markup locally before rasterizing it at the declared
dimensions. It removes script-capable, embedded, and externally linked content,
limits input size to 10 MiB and output dimensions to 40 megapixels, then passes
the generated PNG through the existing local image conversion engine. PNG keeps
transparency; JPEG and BMP are composited onto white by the existing engine.

No external SVG resources are fetched. The source file remains unchanged.

## Approved source preview

**Status:** Approved by the product owner on 2026-10-17.

When an image is selected, the converter shows a contained source preview on a
theme-aware checkerboard so transparent pixels are visible. Raster previews
use a local object URL; SVG previews reuse the sanitizer and rasterizer above.
The preview reports the source dimensions, updates when another file is
selected, and releases temporary object URLs when replaced or when leaving the
converter. If a file cannot be previewed, the converter explains that and
keeps conversion available. Non-image files do not show an image preview.

## The redesigned window

**Status:** Approved by the product owner on 2026-12-25 (mock `images-convert-svg`, with the recommended answers).

2026-12-25: the redesigned window converts an SVG again. It is a layout of the Convert a picture page that one SVG
opens, not a separate tool, and it takes one SVG at a time. The seven outputs, PNG first chosen, the button that
names the output, the white-background note for JPEG and BMP and the preview on a checkerboard are kept. What
changed: the formats are one segmented choice; one press converts and asks where to save (1.0.190 needed Convert
and then Download); the two notes are shorter; a file that cannot be used goes back to the drop zone with the
reason. The drawing code is 1.0.190's, copied by the build from `legacy/index.html` letter for letter, with the
same limits (10 MiB, 8,192 px on a side, 40 megapixels); a second pass was added that only removes or refuses. The
page, its words and the rules for an untrusted SVG are in `DESIGN_SYSTEM.md` (Images › Convert a picture, for one
SVG); the tests are `tests/app-convert-svg.test.mjs` and `ui-tests/convert-svg.spec.mjs`.
