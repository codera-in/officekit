"""Bounded local screenshot editing for selected image bytes."""

from __future__ import annotations

import io
import json
import math
import re
import unicodedata
from typing import Any


class ScreenshotEditError(ValueError):
    """An image or requested edit cannot be applied safely."""

    public_message = "The image or edit request is invalid. Check the image and selected regions."

    def __str__(self) -> str:
        return self.public_message


class ScreenshotWebpSizeError(ScreenshotEditError):
    """WebP cannot encode a side longer than its format limit."""

    public_message = "WebP supports up to 16,383 px per side. Choose PNG or JPEG."


class ScreenshotOutputLimitError(ScreenshotEditError):
    """The encoded image exceeded its bounded output budget."""

    public_message = "Edited PNG exceeds the 64 MiB output limit."
    _messages = {
        "png": "Edited PNG exceeds the 64 MiB output limit.",
        "jpeg": "Edited JPEG exceeds the 64 MiB output limit.",
        "webp": "Edited WebP exceeds the 64 MiB output limit.",
    }

    def __init__(self, target_format: str = "png"):
        self.public_message = self._messages.get(target_format, self._messages["png"])


class BoundedImageBuffer(io.BytesIO):
    """An in-memory image target that rejects bytes before the cap is crossed."""

    def __init__(self, max_bytes: int, target_format: str = "png"):
        super().__init__()
        self.max_bytes = max_bytes
        self.target_format = target_format

    def write(self, data: bytes) -> int:
        if self.tell() + len(data) > self.max_bytes:
            raise ScreenshotOutputLimitError(self.target_format)
        return super().write(data)

    def truncate(self, size: int | None = None) -> int:
        target = self.tell() if size is None else size
        if target > self.max_bytes:
            raise ScreenshotOutputLimitError(self.target_format)
        return super().truncate(size)


BoundedPngBuffer = BoundedImageBuffer


class ScreenshotFrameSizeError(ScreenshotEditError):
    """The frame's padding would take the saved image past the pixel limit."""

    public_message = "The framed image would exceed 40 million pixels. Choose a smaller padding or crop first."


class ScreenshotEditorEngine:
    MAX_INPUT_BYTES = 64 * 1024 * 1024
    MAX_OUTPUT_BYTES = 64 * 1024 * 1024
    MAX_PIXELS = 40_000_000
    MAX_OPERATION_PIXELS = 60_000_000
    MAX_OPERATION_JSON_BYTES = 32_768
    MAX_DIMENSION = 40_000
    MAX_OPERATIONS = 50
    MAX_BLUR_RADIUS = 100
    MAX_PIXEL_BLOCK_SIZE = 64
    FIXED_BLUR_RADIUS = 24
    MAX_PATH_POINTS = 512
    MAX_TOTAL_POINTS = 1024
    MAX_TEXT_CHARACTERS = 200
    MAX_TEXT_LINES = 20
    TEXT_LINE_HEIGHT = 1.2
    MAX_WEBP_SIDE = 16_383
    SUPPORTED_FORMATS = ("png", "jpeg", "webp")
    _MASK_COLOR = re.compile(r"^#[0-9A-Fa-f]{6}$")
    # Stamps: a badge on its own (one point) or a callout pointing from the badge to a target (two points).
    # size is the badge diameter in image pixels; 24 is the size every stamp had before sizes existed.
    STAMP_COLORS = {
        "check": (31, 166, 91), "question": (45, 115, 221), "x": (218, 48, 57),
        "alert": (238, 108, 44), "heart": (226, 67, 125),
    }
    STAMP_DEFAULT_SIZE = 24
    STAMP_MIN_SIZE = 12
    STAMP_MAX_SIZE = 256
    # Frames: a gradient backdrop drawn last, around the finished image. Each preset is its CSS 135° stops.
    FRAME_PRESETS = {
        "sunset": ((0.0, "#FF9A8B"), (0.55, "#FF6A88"), (1.0, "#FF99AC")),
        "ocean": ((0.0, "#2193B0"), (1.0, "#6DD5ED")),
        "mint": ((0.0, "#43E97B"), (1.0, "#38F9D7")),
        "amber": ((0.0, "#F7971E"), (1.0, "#FFD200")),
        "sky": ((0.0, "#A1C4FD"), (1.0, "#C2E9FB")),
        "peach": ((0.0, "#FFECD2"), (1.0, "#FCB69F")),
        "graphite": ((0.0, "#232526"), (1.0, "#414345")),
        "dusk": ((0.0, "#667EEA"), (1.0, "#764BA2")),
    }
    # Padding is a share of the image's longer side, so a frame looks the same on a small crop and a full screen.
    FRAME_PADDING_SHARE = {"S": 0.06, "M": 0.10, "L": 0.16}
    FRAME_CORNERS = (0, 12, 24)
    # Corner radii are points at 1x; a capture wider than this many pixels is treated as a 2x (or larger) capture.
    FRAME_CORNER_REFERENCE_SIDE = 1440
    FRAME_SHADOW_ALPHA = 90
    FRAME_SHADOW_WORK_SIDE = 1024

    @classmethod
    def parse_operations_json(cls, value: Any) -> list[Any]:
        if not isinstance(value, str):
            raise ScreenshotEditError()
        try:
            if len(value.encode("utf-8")) > cls.MAX_OPERATION_JSON_BYTES:
                raise ScreenshotEditError()
        except UnicodeEncodeError as error:
            raise ScreenshotEditError() from error
        try:
            operations = json.loads(value)
        except (json.JSONDecodeError, RecursionError, UnicodeError) as error:
            raise ScreenshotEditError() from error
        if (
            not isinstance(operations, list)
            or not 1 <= len(operations) <= cls.MAX_OPERATIONS
            or any(not isinstance(operation, dict) for operation in operations)
        ):
            raise ScreenshotEditError()
        return operations

    @classmethod
    def validate_operations(cls, operations: Any, image_size: tuple[int, int]) -> list[dict[str, Any]]:
        if (
            not isinstance(image_size, tuple)
            or len(image_size) != 2
            or any(type(value) is not int or value <= 0 or value > cls.MAX_DIMENSION for value in image_size)
            or image_size[0] * image_size[1] > cls.MAX_PIXELS
        ):
            raise ScreenshotEditError()
        if (
            not isinstance(operations, list)
            or not 1 <= len(operations) <= cls.MAX_OPERATIONS
        ):
            raise ScreenshotEditError()

        canvas_width, canvas_height = image_size
        validated: list[dict[str, Any]] = []
        processed_pixels = 0
        total_points = 0
        for operation in operations:
            if not isinstance(operation, dict):
                raise ScreenshotEditError()
            action = operation.get("type")
            allowed_fields = {
                "crop": {"type", "x", "y", "width", "height"},
                "blur": {"type", "x", "y", "width", "height", "radius"},
                "pixelate": {"type", "x", "y", "width", "height", "block_size"},
                "mask": {"type", "x", "y", "width", "height", "color"},
                "rectangle": {"type", "x", "y", "width", "height", "color"},
                "rounded_rectangle": {"type", "x", "y", "width", "height", "color"},
                "highlight": {"type", "x", "y", "width", "height", "color"},
                "circle": {"type", "x", "y", "width", "height", "color"},
                "text": {"type", "x", "y", "width", "height", "color", "text"},
                "line": {"type", "x", "y", "width", "height", "color", "points"},
                "arrow": {"type", "x", "y", "width", "height", "color", "points"},
                "freehand": {"type", "x", "y", "width", "height", "color", "points"},
                "stamp": {"type", "stamp", "x", "y", "width", "height", "points", "size"},
                "rotate": {"type"},
            }.get(action)
            if validated and validated[-1]["type"] == "frame":
                # The frame wraps the finished image, so nothing may follow it.
                raise ScreenshotEditError()
            if action == "frame":
                frame = cls._validate_frame(operation)
                pad = cls.frame_padding(frame["padding"], canvas_width, canvas_height)
                framed_width, framed_height = canvas_width + 2 * pad, canvas_height + 2 * pad
                if (
                    framed_width > cls.MAX_DIMENSION
                    or framed_height > cls.MAX_DIMENSION
                    or framed_width * framed_height > cls.MAX_PIXELS
                ):
                    raise ScreenshotFrameSizeError()
                processed_pixels += framed_width * framed_height
                # Past the total work budget the frame is refused like any other edit; the framed-size message
                # above would be untrue here, since the framed image itself fits.
                if processed_pixels > cls.MAX_OPERATION_PIXELS:
                    raise ScreenshotEditError()
                validated.append(frame)
                canvas_width, canvas_height = framed_width, framed_height
                continue
            if action == "rotate":
                # quarter_turns counts clockwise 90° steps (1-3); one rotation pass costs the work of one full image.
                turns = operation.get("quarter_turns", 1)
                if set(operation) - {"type", "quarter_turns"} or type(turns) is not int or not 1 <= turns <= 3:
                    raise ScreenshotEditError()
                processed_pixels += canvas_width * canvas_height
                if processed_pixels > cls.MAX_OPERATION_PIXELS:
                    raise ScreenshotEditError()
                validated.append({"type": "rotate", "quarter_turns": turns})
                if turns % 2:
                    canvas_width, canvas_height = canvas_height, canvas_width
                continue
            if allowed_fields is not None and action in (
                "rectangle", "rounded_rectangle", "highlight", "circle", "text", "line", "arrow", "freehand"
            ):
                allowed_fields |= {"outer_color", "stroke_width", "outer_width"}
                if action == "text":
                    allowed_fields |= {"font_size"}
            required_fields = {"type", "x", "y", "width", "height"}
            if (
                allowed_fields is None
                or set(operation) - allowed_fields
                or required_fields - set(operation)
            ):
                raise ScreenshotEditError()

            x, y, width, height = (operation.get(key) for key in ("x", "y", "width", "height"))
            if (
                any(type(value) is not int for value in (x, y, width, height))
                or x < 0
                or y < 0
                or width <= 0
                or height <= 0
                or width > cls.MAX_DIMENSION
                or height > cls.MAX_DIMENSION
                or x + width > canvas_width
                or y + height > canvas_height
            ):
                raise ScreenshotEditError()
            processed_pixels += width * height
            if processed_pixels > cls.MAX_OPERATION_PIXELS:
                raise ScreenshotEditError()

            normalized = dict(operation)
            if action == "blur":
                radius = operation.get("radius", cls.FIXED_BLUR_RADIUS)
                if type(radius) is not int or not 1 <= radius <= cls.MAX_BLUR_RADIUS:
                    raise ScreenshotEditError()
                normalized["radius"] = radius
            elif action == "pixelate":
                block_size = operation.get("block_size", 12)
                if type(block_size) is not int or not 2 <= block_size <= cls.MAX_PIXEL_BLOCK_SIZE:
                    raise ScreenshotEditError()
                normalized["block_size"] = block_size
            elif action == "stamp":
                stamp = operation.get("stamp")
                if not isinstance(stamp, str) or stamp not in cls.STAMP_COLORS:
                    raise ScreenshotEditError()
                size = operation.get("size", cls.STAMP_DEFAULT_SIZE)
                if type(size) is not int or not cls.STAMP_MIN_SIZE <= size <= cls.STAMP_MAX_SIZE:
                    raise ScreenshotEditError()
                normalized["size"] = size
                # One point places the badge there; two points draw a callout from the badge to the target.
                points = operation.get("points")
                if not isinstance(points, list) or len(points) not in (1, 2):
                    raise ScreenshotEditError()
                for point in points:
                    if (not isinstance(point, list) or len(point) != 2
                        or any(type(value) is not int for value in point)
                        or not x <= point[0] < x + width or not y <= point[1] < y + height):
                        raise ScreenshotEditError()
                if len(points) == 2 and points[0] == points[1]:
                    raise ScreenshotEditError()
                total_points += len(points)
                if total_points > cls.MAX_TOTAL_POINTS:
                    raise ScreenshotEditError()
            elif action in (
                "mask", "rectangle", "rounded_rectangle", "highlight", "circle", "text", "line", "arrow", "freehand"
            ):
                color = operation.get("color", "#000000")
                if not isinstance(color, str) or not cls._MASK_COLOR.fullmatch(color):
                    raise ScreenshotEditError()
                normalized["color"] = color.upper()
                if action != "mask":
                    for field, default in (("stroke_width", 3), ("outer_width", 2)):
                        value = operation.get(field, default)
                        if type(value) is not int or not 1 <= value <= 32:
                            raise ScreenshotEditError()
                        normalized[field] = value
                    if "outer_color" in operation:
                        outer = operation["outer_color"]
                        if not isinstance(outer, str) or not cls._MASK_COLOR.fullmatch(outer):
                            raise ScreenshotEditError()
                        normalized["outer_color"] = outer.upper()
                if action in ("line", "arrow", "freehand"):
                    points = operation.get("points")
                    if not isinstance(points, list) or not 2 <= len(points) <= (2 if action in ("line", "arrow") else cls.MAX_PATH_POINTS):
                        raise ScreenshotEditError()
                    for point in points:
                        if (not isinstance(point, list) or len(point) != 2
                            or any(type(value) is not int for value in point)
                            or not x <= point[0] < x + width or not y <= point[1] < y + height):
                            raise ScreenshotEditError()
                    total_points += len(points)
                    if total_points > cls.MAX_TOTAL_POINTS:
                        raise ScreenshotEditError()
                    if action in ("line", "arrow") and points[0] == points[1]:
                        raise ScreenshotEditError()
                if action == "text":
                    font_size = operation.get("font_size", 24)
                    if type(font_size) is not int or not 8 <= font_size <= 96:
                        raise ScreenshotEditError()
                    normalized["font_size"] = font_size
                    text = operation.get("text")
                    # Line breaks are the only control character a text mark may hold; every other one is refused.
                    if (
                        not isinstance(text, str)
                        or not text.strip()
                        or len(text) > cls.MAX_TEXT_CHARACTERS
                        or text.count("\n") + 1 > cls.MAX_TEXT_LINES
                        or any(unicodedata.category(character) == "Cc" and character != "\n" for character in text)
                    ):
                        raise ScreenshotEditError()
            validated.append(normalized)

            if action == "crop":
                canvas_width, canvas_height = width, height
        return validated

    @classmethod
    def _validate_frame(cls, operation: dict[str, Any]) -> dict[str, Any]:
        if set(operation) - {"type", "preset", "padding", "corners", "shadow"}:
            raise ScreenshotEditError()
        preset = operation.get("preset")
        padding = operation.get("padding", "M")
        corners = operation.get("corners", 12)
        shadow = operation.get("shadow", True)
        if (
            not isinstance(preset, str) or preset not in cls.FRAME_PRESETS
            or not isinstance(padding, str) or padding not in cls.FRAME_PADDING_SHARE
            or type(corners) is not int or corners not in cls.FRAME_CORNERS
            or type(shadow) is not bool
        ):
            raise ScreenshotEditError()
        return {"type": "frame", "preset": preset, "padding": padding, "corners": corners, "shadow": shadow}

    @classmethod
    def frame_padding(cls, padding: str, width: int, height: int) -> int:
        """Padding in pixels on every side: the preset's share of the image's longer side."""
        return round(cls.FRAME_PADDING_SHARE[padding] * max(width, height))

    @classmethod
    def frame_corner_radius(cls, corners: int, width: int, height: int) -> int:
        """Corner radius in pixels: the 1x value, scaled up for 2x captures, never past half the shorter side."""
        scale = max(1.0, max(width, height) / cls.FRAME_CORNER_REFERENCE_SIDE)
        return min(round(corners * scale), min(width, height) // 2)

    @classmethod
    def _frame_gradient(cls, preset: str, size: tuple[int, int], image_module: Any) -> Any:
        """The preset's 135° gradient (top left to bottom right) at full size, built from two resized ramps."""
        width, height = size
        ramp = image_module.linear_gradient("L")
        vertical = ramp.resize(size, image_module.Resampling.BILINEAR)
        # The ramp runs dark to light from top to bottom; swapping its axes makes it run left to right.
        horizontal = ramp.transpose(image_module.Transpose.TRANSPOSE).resize(size, image_module.Resampling.BILINEAR)
        # t = (x + y) / (width + height): a CSS 135° line, whatever the aspect ratio.
        position = image_module.blend(horizontal, vertical, height / (width + height))
        stops = [(offset, tuple(int(hex_colour[index:index + 2], 16) for index in (1, 3, 5)))
                 for offset, hex_colour in cls.FRAME_PRESETS[preset]]

        def colour_at(t: float) -> tuple[float, float, float]:
            for (start, low), (end, high) in zip(stops, stops[1:]):
                if t <= end:
                    share = (t - start) / (end - start)
                    return tuple(low[channel] + (high[channel] - low[channel]) * share for channel in range(3))
            return stops[-1][1]

        table = [colour_at(level / 255) for level in range(256)]
        channels = [position.point([round(entry[channel]) for entry in table]) for channel in range(3)]
        return image_module.merge("RGB", channels)

    @classmethod
    def _rounded_mask(cls, size: tuple[int, int], radius: int, image_module: Any, draw_module: Any) -> Any:
        """An opaque mask with anti-aliased round corners; only the corner tile is supersampled."""
        mask = image_module.new("L", size, 255)
        if radius <= 0:
            return mask
        supersample = 4
        tile = image_module.new("L", (radius * supersample, radius * supersample), 0)
        draw_module.Draw(tile).pieslice((0, 0, 2 * radius * supersample - 1, 2 * radius * supersample - 1), 180, 270, fill=255)
        tile = tile.resize((radius, radius), image_module.Resampling.LANCZOS)
        width, height = size
        mask.paste(tile, (0, 0))
        mask.paste(tile.transpose(image_module.Transpose.FLIP_LEFT_RIGHT), (width - radius, 0))
        mask.paste(tile.transpose(image_module.Transpose.FLIP_TOP_BOTTOM), (0, height - radius))
        mask.paste(tile.transpose(image_module.Transpose.ROTATE_180), (width - radius, height - radius))
        return mask

    @classmethod
    def apply_frame(cls, image: Any, frame: dict[str, Any], image_module: Any, draw_module: Any, filter_module: Any) -> Any:
        """Puts the finished image on the preset's gradient, padded, with round corners and an optional shadow."""
        width, height = image.size
        pad = cls.frame_padding(frame["padding"], width, height)
        size = (width + 2 * pad, height + 2 * pad)
        backdrop = cls._frame_gradient(frame["preset"], size, image_module)
        radius = cls.frame_corner_radius(frame["corners"], width, height)
        if frame["shadow"] and pad > 0:
            # The soft shadow is blurred at a reduced size, then scaled up: the blur is cheap on any image size.
            reduce = max(1, math.ceil(max(size) / cls.FRAME_SHADOW_WORK_SIDE))
            small = (max(1, size[0] // reduce), max(1, size[1] // reduce))
            shadow = image_module.new("L", small, 0)
            offset = pad * 0.12
            box = ((pad) / reduce, (pad + offset) / reduce, (pad + width) / reduce, (pad + height + offset) / reduce)
            draw_module.Draw(shadow).rounded_rectangle(box, radius=radius / reduce, fill=cls.FRAME_SHADOW_ALPHA)
            shadow = shadow.filter(filter_module.GaussianBlur(max(1, pad * 0.3 / reduce)))
            shadow = shadow.resize(size, image_module.Resampling.BILINEAR)
            backdrop.paste((0, 0, 0), (0, 0), shadow)
        mask = cls._rounded_mask(image.size, radius, image_module, draw_module)
        if image.mode == "RGBA":
            # A transparent screenshot keeps its own transparency inside the round corners.
            from PIL import ImageChops

            mask = ImageChops.multiply(mask, image.getchannel("A"))
        backdrop.paste(image.convert("RGB"), (pad, pad), mask)
        return backdrop

    @classmethod
    def _draw_stamp(cls, draw: Any, operation: dict[str, Any], scale: int, rgba: bool, font_module: Any) -> None:
        """A badge at the first point; with a second point, a pointer from the badge to that target.

        The glyph geometry is the 24 px badge's, scaled by size / 24, so the default size draws exactly as before.
        """
        x, y = operation["x"], operation["y"]
        colour = cls.STAMP_COLORS[operation["stamp"]]
        colour = (*colour, 255) if rgba else colour
        white = (255, 255, 255, 255) if rgba else (255, 255, 255)
        unit = operation.get("size", cls.STAMP_DEFAULT_SIZE) / cls.STAMP_DEFAULT_SIZE * scale
        points = [(round((px - x) * scale), round((py - y) * scale)) for px, py in operation["points"]]
        anchor_x, anchor_y = points[0]
        if len(points) == 2:
            tip_x, tip_y = points[1]
            draw.line([(anchor_x, anchor_y), (tip_x, tip_y)], fill=colour, width=max(1, round(4 * unit)))
            angle = math.atan2(tip_y - anchor_y, tip_x - anchor_x)
            wings = [(tip_x - 8 * unit * math.cos(angle + offset), tip_y - 8 * unit * math.sin(angle + offset)) for offset in (-0.55, 0.55)]
            draw.polygon([wings[0], (tip_x, tip_y), wings[1]], fill=colour)
        radius = 12 * unit
        draw.ellipse((anchor_x - radius, anchor_y - radius, anchor_x + radius, anchor_y + radius),
                     fill=white, outline=colour, width=max(1, round(3 * unit)))
        stroke = max(1, round(3 * unit))
        if operation["stamp"] == "check":
            draw.line([(anchor_x - 5 * unit, anchor_y), (anchor_x - 1 * unit, anchor_y + 4 * unit), (anchor_x + 6 * unit, anchor_y - 5 * unit)], fill=colour, width=stroke)
        elif operation["stamp"] == "x":
            draw.line([(anchor_x - 4 * unit, anchor_y - 4 * unit), (anchor_x + 4 * unit, anchor_y + 4 * unit)], fill=colour, width=stroke)
            draw.line([(anchor_x + 4 * unit, anchor_y - 4 * unit), (anchor_x - 4 * unit, anchor_y + 4 * unit)], fill=colour, width=stroke)
        elif operation["stamp"] == "heart":
            draw.polygon([(anchor_x, anchor_y + 6 * unit), (anchor_x - 7 * unit, anchor_y - 1 * unit),
                          (anchor_x - 5 * unit, anchor_y - 6 * unit), (anchor_x, anchor_y - 3 * unit),
                          (anchor_x + 5 * unit, anchor_y - 6 * unit), (anchor_x + 7 * unit, anchor_y - 1 * unit)], fill=colour)
        else:
            glyph = "?" if operation["stamp"] == "question" else "!"
            draw.text((anchor_x, anchor_y), glyph, fill=colour, font=font_module.load_default(size=max(1, round(15 * unit))), anchor="mm")

    @classmethod
    def edit_image(cls, image_bytes: bytes, operations: Any, target_format: str = "png") -> tuple[bytes, tuple[int, int]]:
        if (
            not isinstance(image_bytes, bytes)
            or not image_bytes
            or len(image_bytes) > cls.MAX_INPUT_BYTES
            or target_format not in cls.SUPPORTED_FORMATS
        ):
            raise ScreenshotEditError()
        try:
            from PIL import Image, ImageDraw, ImageFilter, ImageFont, ImageOps, UnidentifiedImageError
        except ImportError as error:
            raise ScreenshotEditError() from error

        try:
            with Image.open(io.BytesIO(image_bytes)) as source:
                if (
                    source.width <= 0
                    or source.height <= 0
                    or source.width > cls.MAX_DIMENSION
                    or source.height > cls.MAX_DIMENSION
                    or source.width * source.height > cls.MAX_PIXELS
                ):
                    raise ScreenshotEditError()
                source.seek(0)
                source_is_png = source.format == "PNG"
                image = ImageOps.exif_transpose(source.copy())
                if (
                    image.width > cls.MAX_DIMENSION
                    or image.height > cls.MAX_DIMENSION
                    or image.width * image.height > cls.MAX_PIXELS
                ):
                    raise ScreenshotEditError()
                image.load()

            has_transparency = (
                image.mode in ("RGBA", "LA")
                or (image.mode == "P" and "transparency" in image.info)
            )
            image = image.convert("RGBA" if has_transparency else "RGB")
            image.info.clear()
            validated = cls.validate_operations(operations, image.size)
            for operation in validated:
                if operation["type"] == "rotate":
                    # PIL rotates counter-clockwise for positive angles, so clockwise turns use negative angles.
                    image = image.rotate((-90 * operation["quarter_turns"]) % 360, expand=True)
                    continue
                if operation["type"] == "frame":
                    # Always the last operation (validate_operations): it wraps the finished image.
                    image = cls.apply_frame(image, operation, Image, ImageDraw, ImageFilter)
                    continue
                x, y, width, height = (operation[key] for key in ("x", "y", "width", "height"))
                box = (x, y, x + width, y + height)
                rgb = tuple(int(operation["color"][index:index + 2], 16) for index in (1, 3, 5)) if "color" in operation else (0, 0, 0)
                color = (*rgb, 255) if image.mode == "RGBA" else rgb
                if operation["type"] == "crop":
                    image = image.crop(box)
                elif operation["type"] == "blur":
                    region = image.crop(box).filter(ImageFilter.GaussianBlur(operation["radius"]))
                    image.paste(region, (x, y))
                elif operation["type"] == "pixelate":
                    region = image.crop(box)
                    small_size = (max(1, math.ceil(width / operation["block_size"])),
                                  max(1, math.ceil(height / operation["block_size"])))
                    region = region.resize(small_size, Image.Resampling.BOX).resize((width, height), Image.Resampling.NEAREST)
                    image.paste(region, (x, y))
                elif operation["type"] == "highlight":
                    region = image.crop(box).convert("RGBA")
                    overlay = Image.new("RGBA", region.size, (*rgb, 88))
                    region = Image.alpha_composite(region, overlay)
                    if "outer_color" in operation:
                        ImageDraw.Draw(region).rectangle((0, 0, width - 1, height - 1), outline=operation["outer_color"], width=operation["outer_width"])
                    image.paste(region if image.mode == "RGBA" else region.convert("RGB"), (x, y))
                else:
                    if operation["type"] == "text":
                        region = image.crop(box)
                        outline = operation.get("outer_color")
                        padding = int(operation.get("outer_width", 2)) if outline else 0
                        font_size = int(operation.get("font_size", 24))
                        font = ImageFont.load_default(size=font_size)
                        line_height = round(font_size * cls.TEXT_LINE_HEIGHT)
                        draw = ImageDraw.Draw(region)
                        # One pass per line keeps the outline and the 1.2 line spacing identical for every line.
                        for line_index, line in enumerate(operation["text"].split("\n")):
                            if not line:
                                continue
                            draw.text((padding, padding + line_index * line_height), line, fill=color,
                                font=font, anchor="lt", stroke_width=padding, stroke_fill=outline or color)
                        image.paste(region, (x, y))
                    else:
                        region = image.crop(box)
                        coords = (0, 0, width - 1, height - 1)
                        stroke = operation.get("stroke_width", 3)
                        outer = operation.get("outer_color")
                        if operation["type"] == "mask":
                            draw = ImageDraw.Draw(region)
                            draw.rectangle(coords, fill=color)
                            image.paste(region, (x, y))
                        else:
                            # 1) Base 1x raster pass (preserves exact test colors and centroid pixels)
                            base_draw = ImageDraw.Draw(region)
                            if operation["type"] == "stamp":
                                cls._draw_stamp(base_draw, operation, 1, image.mode == "RGBA", ImageFont)
                            elif operation["type"] in ("line", "arrow", "freehand"):
                                points = [(px - x, py - y) for px, py in operation["points"]]
                                if operation["type"] == "arrow":
                                    start, end = points
                                    angle = math.atan2(end[1] - start[1], end[0] - start[0])
                                    length = min(math.dist(start, end) / 2, max(8, stroke * 4))
                                    wings = [(end[0] - length * math.cos(angle + offset), end[1] - length * math.sin(angle + offset)) for offset in (-0.5, 0.5)]
                                    paths = [points, [wings[0], end, wings[1]]]
                                else:
                                    paths = [points]
                                if outer:
                                    for path in paths:
                                        base_draw.line(path, fill=outer, width=stroke + 2 * operation["outer_width"], joint="curve")
                                for path in paths:
                                    base_draw.line(path, fill=color, width=stroke, joint="curve")
                            else:
                                if operation["type"] == "circle":
                                    shape = base_draw.ellipse
                                elif operation["type"] == "rounded_rectangle":
                                    shape = base_draw.rounded_rectangle
                                else:
                                    shape = base_draw.rectangle
                                shape_options = {"radius": min(12, width // 4, height // 4)} if operation["type"] == "rounded_rectangle" else {}
                                if outer:
                                    shape(coords, outline=outer, width=stroke + 2 * operation["outer_width"], **shape_options)
                                    inset = operation["outer_width"]
                                    if width > 2 * inset and height > 2 * inset:
                                        shape((inset, inset, width - 1 - inset, height - 1 - inset), outline=color, width=stroke, **shape_options)
                                else:
                                    shape(coords, outline=color, width=stroke, **shape_options)

                            # 2) Anti-aliasing overlay pass (smooths diagonal lines, curves, corners)
                            scale = 3
                            overlay = Image.new("RGBA", (width * scale, height * scale), (0, 0, 0, 0))
                            draw = ImageDraw.Draw(overlay)
                            s_coords = (0, 0, width * scale - 1, height * scale - 1)
                            s_stroke = stroke * scale
                            s_outer_width = operation.get("outer_width", 2) * scale
                            color_rgba = (*rgb, 255)
                            outer_rgba = (*tuple(int(outer[i:i+2], 16) for i in (1, 3, 5)), 255) if outer else None
                            if operation["type"] == "stamp":
                                cls._draw_stamp(draw, operation, scale, True, ImageFont)
                            elif operation["type"] in ("line", "arrow", "freehand"):
                                points = [(round((px - x) * scale), round((py - y) * scale)) for px, py in operation["points"]]
                                if operation["type"] == "arrow":
                                    start, end = points
                                    angle = math.atan2(end[1] - start[1], end[0] - start[0])
                                    length = min(math.dist(start, end) / 2, max(8 * scale, s_stroke * 4))
                                    wings = [(end[0] - length * math.cos(angle + offset), end[1] - length * math.sin(angle + offset)) for offset in (-0.5, 0.5)]
                                    paths = [points, [wings[0], end, wings[1]]]
                                else:
                                    paths = [points]
                                if outer_rgba:
                                    for path in paths:
                                        draw.line(path, fill=outer_rgba, width=s_stroke + 2 * s_outer_width, joint="curve")
                                for path in paths:
                                    draw.line(path, fill=color_rgba, width=s_stroke, joint="curve")
                            else:
                                if operation["type"] == "circle":
                                    shape = draw.ellipse
                                elif operation["type"] == "rounded_rectangle":
                                    shape = draw.rounded_rectangle
                                else:
                                    shape = draw.rectangle
                                shape_options = {"radius": min(12, width // 4, height // 4) * scale} if operation["type"] == "rounded_rectangle" else {}
                                if outer_rgba:
                                    shape(s_coords, outline=outer_rgba, width=s_stroke + 2 * s_outer_width, **shape_options)
                                    inset = s_outer_width
                                    if width * scale > 2 * inset and height * scale > 2 * inset:
                                        shape((inset, inset, width * scale - 1 - inset, height * scale - 1 - inset), outline=color_rgba, width=s_stroke, **shape_options)
                                else:
                                    shape(s_coords, outline=color_rgba, width=s_stroke, **shape_options)

                            smooth = overlay.resize((width, height), Image.Resampling.BILINEAR)
                            region_orig_mode = region.mode
                            if region.mode != "RGBA":
                                region = region.convert("RGBA")
                            region = Image.alpha_composite(region, smooth)
                            if region_orig_mode != "RGBA":
                                region = region.convert(region_orig_mode)
                            image.paste(region, (x, y))

            if target_format == "jpeg" and image.mode == "RGBA":
                background = Image.new("RGB", image.size, "white")
                background.paste(image, mask=image.getchannel("A"))
                image = background
            if target_format == "webp" and max(image.size) > cls.MAX_WEBP_SIDE:
                raise ScreenshotWebpSizeError()
            output = BoundedImageBuffer(cls.MAX_OUTPUT_BYTES, target_format)
            image.info.clear()
            if target_format == "jpeg":
                image.save(output, format="JPEG", quality=92, optimize=False)
            elif target_format == "webp":
                # Lossless only when the source was a PNG; other sources get a high-quality lossy encode.
                if source_is_png:
                    image.save(output, format="WEBP", lossless=True)
                else:
                    image.save(output, format="WEBP", quality=90)
            else:
                image.save(output, format="PNG")
            result = output.getvalue()
            return result, image.size
        except ScreenshotOutputLimitError:
            raise
        except ScreenshotEditError:
            raise
        except (UnidentifiedImageError, OSError, EOFError, SyntaxError, ValueError, Image.DecompressionBombError) as error:
            raise ScreenshotEditError() from error
