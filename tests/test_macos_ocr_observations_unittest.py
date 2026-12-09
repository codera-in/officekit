"""Pixel boxes from Apple Vision, used for masking and the PDF editor where RapidOCR is not shipped (Intel Macs)."""

import json
import unittest
from unittest.mock import MagicMock, patch

from PIL import Image

from officekit.engines import engine_macos_ocr, engine_pdf_editor, engine_rapidocr
from officekit.engines.engine_macos_ocr import (
    OBSERVATION_PADDING,
    VisionOcrError,
    parse_vision_observations,
    recognize_observations,
)
from officekit.engines.engine_ocr import ImageTextRecognitionUnavailable
from officekit.engines.engine_pii_redaction import PiiRedactionEngine


def raw(rows):
    return json.dumps(rows).encode("utf-8")


def row(text, x=0.1, y=0.5, width=0.4, height=0.1, confidence=0.9):
    return {"text": text, "x": x, "y": y, "width": width, "height": height, "confidence": confidence}


class VisionObservationTests(unittest.TestCase):
    def test_y_is_flipped_from_bottom_left_to_top_left(self):
        # A line near the top of the image (Vision y close to 1) must land near pixel row 0.
        top = parse_vision_observations(raw([row("Top", y=0.9, height=0.05)]), 1000, 1000)[0]
        bottom = parse_vision_observations(raw([row("Low", y=0.05, height=0.05)]), 1000, 1000)[0]
        self.assertLess(top["center_y"], 100)
        self.assertGreater(bottom["center_y"], 900)
        self.assertAlmostEqual(top["center_y"], (1 - (0.9 + 0.025)) * 1000, delta=1)

    def test_boxes_are_padded_and_stay_inside_the_image(self):
        edge = parse_vision_observations(raw([row("Edge", x=0.0, y=0.0, width=1.0, height=0.1)]), 200, 100)[0]
        self.assertGreaterEqual(edge["x"], 0)
        self.assertLessEqual(edge["x"] + edge["width"], 200 + 1e-6)
        self.assertGreaterEqual(edge["center_y"] - edge["height"] / 2, -1e-6)
        self.assertLessEqual(edge["center_y"] + edge["height"] / 2, 100 + 1e-6)
        inner = parse_vision_observations(raw([row("Inner", y=0.5, height=0.1)]), 1000, 1000)[0]
        self.assertAlmostEqual(inner["height"], 100 * (1 + 2 * OBSERVATION_PADDING), delta=0.01)

    def test_a_line_is_split_into_words_that_tile_the_padded_box(self):
        words = parse_vision_observations(raw([row("Call 555 0100", x=0.2, width=0.5)]), 1000, 1000)
        self.assertEqual([word["text"] for word in words], ["Call", "555", "0100"])
        self.assertLess(words[0]["x"], 200)
        # Together the words span exactly the padded line (200 px left edge, 500 px wide, plus padding both sides),
        # and no word reuses the whole line's box.
        pad = 0.1 * OBSERVATION_PADDING * 1000
        self.assertAlmostEqual(words[0]["x"], 200 - pad, places=3)
        self.assertAlmostEqual(words[-1]["x"] + words[-1]["width"], 700 + pad, places=3)
        for left, right in zip(words, words[1:]):
            gap = right["x"] - (left["x"] + left["width"])
            self.assertTrue(0 <= gap < 60, gap)  # one space between neighbouring words
        self.assertTrue(all(word["width"] < 400 for word in words))

    def test_bad_input_is_refused(self):
        for value in (b"not json", raw({}), raw([{"text": "x"}]), raw([row("a", width=0)]), raw([row("a", x=2)])):
            with self.assertRaises(VisionOcrError):
                parse_vision_observations(value, 100, 100)
        for size in ((0, 10), (10, 0), (True, 10), (10.5, 10)):
            with self.assertRaises(VisionOcrError):
                parse_vision_observations(raw([]), *size)
        with self.assertRaises(VisionOcrError):
            parse_vision_observations("text", 10, 10)
        self.assertEqual(parse_vision_observations(raw([]), 10, 10), [])

    def test_observation_count_is_capped(self):
        many = raw([row("a b c d e f g h", width=0.5) for _ in range(2)])
        with patch.object(engine_macos_ocr, "MAX_OCR_OBSERVATIONS", 10):
            with self.assertRaises(VisionOcrError):
                parse_vision_observations(many, 100, 100)

    def test_recognize_observations_sends_the_image_to_the_helper_and_parses_the_answer(self):
        image = Image.new("RGB", (400, 200), "white")
        with patch.object(engine_macos_ocr, "_run_helper", return_value=raw([row("Hello")])) as helper:
            result = recognize_observations(image, timeout_seconds=500)
        self.assertEqual(result[0]["text"], "Hello")
        self.assertLessEqual(helper.call_args.kwargs["timeout_seconds"], engine_macos_ocr.OCR_TIMEOUT_SECONDS)


class FallbackTests(unittest.TestCase):
    def test_masking_uses_vision_only_when_rapidocr_is_unavailable(self):
        image = Image.new("RGB", (10, 10), "white")
        with patch.object(engine_rapidocr, "recognize_observations", return_value=["rapid"]), \
                patch.object(engine_macos_ocr, "recognize_observations", return_value=["vision"]):
            self.assertEqual(PiiRedactionEngine._run_ocr(image), ["rapid"])
        with patch.object(engine_rapidocr, "recognize_observations", side_effect=ImageTextRecognitionUnavailable()), \
                patch.object(engine_macos_ocr, "recognize_observations", return_value=["vision"]):
            self.assertEqual(PiiRedactionEngine._run_ocr(image), ["vision"])

    def test_masking_stops_with_the_ocr_unavailable_error_when_vision_fails_too(self):
        image = Image.new("RGB", (10, 10), "white")
        from officekit.engines.engine_pii_redaction import PiiOcrUnavailable
        for failure in (VisionOcrError(), engine_macos_ocr.VisionOcrUnavailable()):
            with patch.object(engine_rapidocr, "recognize_observations", side_effect=ImageTextRecognitionUnavailable()), \
                    patch.object(engine_macos_ocr, "recognize_observations", side_effect=failure):
                with self.assertRaises(PiiOcrUnavailable):
                    PiiRedactionEngine._run_ocr(image)

    def test_a_non_english_pdf_language_never_uses_vision(self):
        image = Image.new("RGB", (100, 50), "white")
        # A stand-in Tesseract, so the result does not depend on what the host has installed.
        tesseract = MagicMock()
        tesseract.get_languages.return_value = ["eng", "tam"]
        tesseract.Output.DICT = "dict"
        tesseract.image_to_data.return_value = {
            "left": [1], "top": [2], "width": [3], "height": [4], "text": ["வணக்கம்"]}
        with patch.object(engine_rapidocr, "is_available", return_value=False), \
                patch.object(engine_macos_ocr, "is_available", return_value=True), \
                patch.object(engine_macos_ocr, "recognize_observations") as vision, \
                patch.dict("sys.modules", {"pytesseract": tesseract}):
            words = engine_pdf_editor._default_recognizer(image, "tam")
        self.assertEqual(words, [{"left": 1, "top": 2, "width": 3, "height": 4, "text": "வணக்கம்"}])
        tesseract.image_to_data.assert_called_once()
        vision.assert_not_called()

    def test_a_missing_non_english_language_is_refused_without_vision(self):
        image = Image.new("RGB", (100, 50), "white")
        tesseract = MagicMock()
        tesseract.get_languages.return_value = ["eng"]
        with patch.object(engine_rapidocr, "is_available", return_value=False), \
                patch.object(engine_macos_ocr, "is_available", return_value=True), \
                patch.object(engine_macos_ocr, "recognize_observations") as vision, \
                patch.dict("sys.modules", {"pytesseract": tesseract}):
            with self.assertRaises(engine_pdf_editor.PdfEditorError):
                engine_pdf_editor._default_recognizer(image, "tam")
        vision.assert_not_called()

    def test_the_pdf_editor_picks_rapidocr_then_vision(self):
        image = Image.new("RGB", (100, 50), "white")
        box = [{"x": 1.0, "center_y": 10.0, "width": 20.0, "height": 8.0, "text": "Hi"}]
        with patch.object(engine_rapidocr, "is_available", return_value=True), \
                patch.object(engine_rapidocr, "recognize_observations", return_value=box) as rapid, \
                patch.object(engine_macos_ocr, "recognize_observations") as vision:
            words = engine_pdf_editor._default_recognizer(image, "eng")
        rapid.assert_called_once()
        vision.assert_not_called()
        self.assertEqual(words, [{"left": 1.0, "top": 6.0, "width": 20.0, "height": 8.0, "text": "Hi"}])
        with patch.object(engine_rapidocr, "is_available", return_value=False), \
                patch.object(engine_macos_ocr, "is_available", return_value=True), \
                patch.object(engine_macos_ocr, "recognize_observations", return_value=box) as vision:
            words = engine_pdf_editor._default_recognizer(image, "eng")
        vision.assert_called_once()
        self.assertEqual(words[0]["text"], "Hi")


if __name__ == "__main__":
    unittest.main()
