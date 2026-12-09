# Approved screens — Intel Mac support

**Version:** 1.0.0 · Owner approval "approved", 2026-12-09, then "leave the speech for intel now", same day.

The mock HTML was removed after approval, as `AGENTS.md` requires. This is the approved behaviour.

## System overview, Intel Mac on a supported macOS

Replaces "On-device dictation needs Apple silicon" and "This Mac is below OfficeKit's requirements" with:

- A positive card: **OfficeKit runs on this Mac** — "macOS <version> · Intel".
- A neutral card: **6 features need Apple silicon**, a list (Dictation; Meeting Notes; Speech Coach; Parakeet and
  Qwen3 speech models; Power and temperature readings; RapidOCR text recognition (Apple Vision is used instead)),
  then "Everything else works on this Mac." The count and list come from the masked-feature table.

An Intel Mac below the minimum macOS still gets the "below requirements" warning. No buttons.

## Search, launcher and the Tools page

Masked tools are removed from the Tools page. Search still returns them as a row with the tool's catalogue name and
"Needs Apple silicon"; the row is not selectable and opens nothing. No buttons.

## Dictation screen

Not shown on Intel. The approved mock's third frame (a Whisper-only model picker behind a speech switch) is **not**
built, because speech is left out on Intel for now.

## Unchanged

Update dialog, OCR screens, every Apple Silicon screen. No screen gains a button.
