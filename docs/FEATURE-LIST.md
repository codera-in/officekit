# Feature directory

## Which Macs run what

OfficeKit runs on Apple silicon Macs (macOS 14 or later) and on Intel Macs (macOS 15 or later). The Intel app is a separate download, `OfficeKit_<version>_x64.dmg`. Every tool in the lists below is available on both (subject to its edition, see the note at the end), except these six features, which are turned off on Intel Macs and shown there as "Needs Apple silicon":

| Feature | Why it is off on Intel | What an Intel Mac does instead |
|---|---|---|
| Dictation | The speech engines are Apple silicon only. | Nothing; the Dictation page does not open. |
| Meeting Notes | Needs the speech engines. | Nothing. |
| Speech Coach | Needs the speech engines. | Nothing. |
| Parakeet and Qwen3 speech models | Built on Apple silicon-only machine-learning code. | Nothing. |
| Power and temperature readings | Read from Apple silicon sensors. | The System overview shows the other readings. |
| RapidOCR text recognition | Its runtime has no Intel Mac build. | Apple Vision reads the text instead (its boxes are padded a little, so masked regions can differ slightly). |

The same list is shown in the app under System overview › For this Mac, and is served by `GET /api/release` (`unavailable_features`); `platform-features.json` is the one source for both. The list is checked against this page by `tests/platform-features-docs.test.mjs`.

These category and tool labels were added from the supplied OneMacApp footer reference. Use this list as the public navigation source. A listed label does not by itself confirm that its implementation is available in every edition; check the [tool implementation guide](TOOL-GUIDE.md) and the app's availability state before describing a tool as ready.

## Video

- Download Video
- Compress Video
- Convert Video
- Trim Video
- Resize Video
- Crop & Rotate Video
- Change Speed
- Merge Videos
- Mute Video
- Replace Audio
- Burn In Subtitles
- Video to GIF

## Audio

- Record Audio
- Trim Audio
- Clean Up Audio
- Extract Audio
- Convert Audio

## Images

- Convert Images
- Compress Images
- Resize Images
- Rotate Images
- Remove Background
- Remove Metadata

## PDF

- Merge PDFs
- Split PDF
- Organize PDF
- Delete Pages
- Extract Pages
- Compress PDF
- Sign PDF
- Add Password
- Remove Password
- Images to PDF
- PDF to Images

## On-device AI

- Transcribe
- Extract Text
- Summarize
- Translate

## Privacy & Security

- Find & Mask Personal Information

## Files

- Batch Rename

## OneMacApp

- All tools
- Experience
- Privacy
- Pricing
- FAQ
- Download
