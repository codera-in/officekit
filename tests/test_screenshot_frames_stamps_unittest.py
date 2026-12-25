"""Click-placed stamps (one point, sized) and gradient frames in the screenshot engine and its HTTP contract."""
import io
import json

import pytest
from fastapi.testclient import TestClient
from PIL import Image

import app as api
from officekit.engines.engine_screenshot_editor import (
    ScreenshotEditError,
    ScreenshotEditorEngine,
    ScreenshotFrameSizeError,
)

CHECK_GREEN = (31, 166, 91)


def png(size=(100, 80), colour="white", mode="RGB"):
    buffer = io.BytesIO()
    Image.new(mode, size, colour).save(buffer, format="PNG")
    return buffer.getvalue()


def render(operations, source=None, target="png"):
    output, dimensions = ScreenshotEditorEngine.edit_image(source or png(), operations, target)
    image = Image.open(io.BytesIO(output))
    image.load()
    return image, dimensions


def stamp(points, size=None, name="check", box=None):
    x, y, width, height = box or (0, 0, 100, 80)
    operation = {"type": "stamp", "stamp": name, "x": x, "y": y, "width": width, "height": height, "points": points}
    if size is not None:
        operation["size"] = size
    return operation


def coloured_extent(image, centre, colour=CHECK_GREEN, tolerance=40):
    """How far from the centre the stamp's colour reaches, in pixels (0 when it is absent)."""
    reach = 0
    rgb = image.convert("RGB")
    for x in range(rgb.width):
        for y in range(rgb.height):
            pixel = rgb.getpixel((x, y))
            if all(abs(pixel[channel] - colour[channel]) <= tolerance for channel in range(3)):
                reach = max(reach, round(((x - centre[0]) ** 2 + (y - centre[1]) ** 2) ** 0.5))
    return reach


# ---- stamps ----

def test_a_one_point_stamp_validates_with_the_default_size_and_draws_a_badge_centred_on_the_point():
    validated = ScreenshotEditorEngine.validate_operations([stamp([[50, 40]])], (100, 80))
    assert validated[0]["size"] == 24
    assert validated[0]["points"] == [[50, 40]]
    image, dimensions = render([stamp([[50, 40]])])
    assert dimensions == (100, 80)
    # The ring (radius 12) is green and nothing green reaches past it: no pointer is drawn.
    assert 11 <= coloured_extent(image, (50, 40)) <= 14
    assert image.getpixel((5, 5)) == (255, 255, 255)
    assert image.getpixel((95, 75)) == (255, 255, 255)


@pytest.mark.parametrize("size", [12, 24, 48, 96])
def test_the_stamp_size_is_the_badge_diameter(size):
    image, _ = render([stamp([[50, 40]], size=size)], source=png((140, 140)))
    reach = coloured_extent(image, (50, 40))
    assert size / 2 - 2 <= reach <= size / 2 + 2


def test_a_callout_without_a_size_draws_exactly_as_it_did_before_sizes_existed():
    callout = stamp([[60, 40], [10, 10]], box=(0, 0, 100, 80))
    default, _ = render([callout])
    explicit, _ = render([{**callout, "size": 24}])
    assert default.tobytes() == explicit.tobytes()
    # The pointer reaches the target, far past the badge.
    assert coloured_extent(default, (60, 40)) >= 50


def test_a_larger_callout_scales_its_pointer_and_badge_together():
    small, _ = render([stamp([[60, 40], [10, 10]])])
    large, _ = render([stamp([[60, 40], [10, 10]], size=48)])
    green = lambda image: sum(1 for pixel in image.convert("RGB").get_flattened_data()
                              if all(abs(pixel[c] - CHECK_GREEN[c]) <= 40 for c in range(3)))
    assert green(large) > green(small) * 2


@pytest.mark.parametrize("name", ["check", "question", "x", "alert", "heart"])
def test_every_stamp_can_be_placed_with_one_point(name):
    image, _ = render([stamp([[40, 40]], size=40, name=name)])
    colour = ScreenshotEditorEngine.STAMP_COLORS[name]
    assert coloured_extent(image, (40, 40), colour=colour) >= 15


@pytest.mark.parametrize("operation", [
    stamp([[50, 40]], size=11),
    stamp([[50, 40]], size=257),
    stamp([[50, 40]], size="24"),
    stamp([[50, 40]], size=True),
    stamp([[50, 40]], size=24.0),
    stamp([]),
    stamp([[1, 1], [2, 2], [3, 3]]),
    stamp([[50, 40], [50, 40]]),
    stamp([[50, 40]], box=(0, 0, 40, 40)),
    stamp([[50]]),
    stamp([[50, 40.5]]),
    {**stamp([[50, 40]]), "color": "#FF0000"},
])
def test_invalid_stamps_are_refused(operation):
    with pytest.raises(ScreenshotEditError):
        ScreenshotEditorEngine.validate_operations([operation], (100, 80))


def test_a_stamp_near_the_edge_is_clipped_to_its_box_without_error():
    image, _ = render([stamp([[2, 2]], size=40, box=(0, 0, 24, 24))])
    assert image.getpixel((90, 70)) == (255, 255, 255)
    assert coloured_extent(image, (2, 2)) >= 10


# ---- frames ----

def frame(preset="ocean", **fields):
    return {"type": "frame", "preset": preset, **fields}


def close(pixel, colour, tolerance=12):
    return all(abs(pixel[channel] - colour[channel]) <= tolerance for channel in range(3))


@pytest.mark.parametrize("padding, share", [("S", 0.06), ("M", 0.10), ("L", 0.16)])
def test_frame_padding_is_a_share_of_the_longer_side_on_every_side(padding, share):
    image, dimensions = render([frame(padding=padding)], source=png((200, 100)))
    pad = round(200 * share)
    assert dimensions == (200 + 2 * pad, 100 + 2 * pad)
    assert image.size == dimensions
    assert image.mode == "RGB"


def test_frame_defaults_are_medium_padding_twelve_point_corners_and_a_shadow():
    validated = ScreenshotEditorEngine.validate_operations([frame()], (100, 80))
    assert validated == [{"type": "frame", "preset": "ocean", "padding": "M", "corners": 12, "shadow": True}]


def test_frame_gradient_runs_from_the_first_stop_top_left_to_the_last_stop_bottom_right():
    image, (width, height) = render([frame("ocean", shadow=False)], source=png((200, 100), "black"))
    assert close(image.getpixel((0, 0)), (0x21, 0x93, 0xB0))
    assert close(image.getpixel((width - 1, height - 1)), (0x6D, 0xD5, 0xED))


def test_a_three_stop_preset_passes_through_its_middle_stop():
    image, (width, height) = render([frame("sunset", shadow=False, padding="L")], source=png((200, 200), "black"))
    # t = (x + y) / (width + height) is 0.55 on the anti-diagonal point below.
    x = round(0.55 * (width + height)) - (height - 1)
    assert close(image.getpixel((x, height - 1)), (0xFF, 0x6A, 0x88), tolerance=16)


@pytest.mark.parametrize("preset", sorted(ScreenshotEditorEngine.FRAME_PRESETS))
def test_every_preset_renders(preset):
    image, dimensions = render([frame(preset)])
    first = ScreenshotEditorEngine.FRAME_PRESETS[preset][0][1]
    assert close(image.getpixel((0, 0)), tuple(int(first[i:i + 2], 16) for i in (1, 3, 5)), tolerance=16)
    assert image.size == dimensions


def test_round_corners_show_the_backdrop_and_square_corners_keep_the_screenshot():
    source = png((200, 100), "black")
    pad = round(200 * 0.10)
    square, _ = render([frame(corners=0, shadow=False)], source=source)
    rounded, _ = render([frame(corners=24, shadow=False)], source=source)
    assert square.getpixel((pad, pad)) == (0, 0, 0)
    assert rounded.getpixel((pad, pad)) != (0, 0, 0)
    # The middle of the screenshot is untouched either way.
    assert rounded.getpixel((pad + 100, pad + 50)) == (0, 0, 0)


def test_the_shadow_darkens_the_backdrop_just_below_the_screenshot():
    source = png((200, 100), "white")
    pad = round(200 * 0.10)
    flat, _ = render([frame(shadow=False, corners=0)], source=source)
    shaded, _ = render([frame(shadow=True, corners=0)], source=source)
    below = (pad + 100, pad + 100 + 3)
    assert sum(shaded.getpixel(below)) < sum(flat.getpixel(below)) - 15
    # Far corners stay the plain gradient.
    assert close(shaded.getpixel((0, 0)), flat.getpixel((0, 0)), tolerance=3)


def test_corner_radius_scales_for_large_captures_and_never_passes_half_the_short_side():
    assert ScreenshotEditorEngine.frame_corner_radius(12, 1440, 900) == 12
    assert ScreenshotEditorEngine.frame_corner_radius(24, 2880, 1800) == 48
    assert ScreenshotEditorEngine.frame_corner_radius(24, 40, 30) == 15
    assert ScreenshotEditorEngine.frame_corner_radius(0, 2880, 1800) == 0


def test_a_transparent_screenshot_shows_the_backdrop_through_its_transparent_pixels():
    source = png((100, 80), (0, 0, 0, 0), mode="RGBA")
    image, _ = render([frame("graphite", shadow=False, corners=0)], source=source)
    pad = round(100 * 0.10)
    assert image.mode == "RGB"
    assert close(image.getpixel((pad + 50, pad + 40)), (0x32, 0x33, 0x35), tolerance=20)


def test_a_frame_wraps_the_image_after_crop_and_rotate():
    operations = [{"type": "crop", "x": 0, "y": 0, "width": 60, "height": 40}, {"type": "rotate"}, frame(padding="S")]
    _, dimensions = render(operations, source=png((100, 80)))
    pad = round(60 * 0.06)
    assert dimensions == (40 + 2 * pad, 60 + 2 * pad)


@pytest.mark.parametrize("target, signature", [("jpeg", b"\xff\xd8\xff"), ("webp", b"RIFF")])
def test_a_frame_saves_as_jpeg_and_webp(target, signature):
    output, dimensions = ScreenshotEditorEngine.edit_image(png(), [frame()], target)
    assert output.startswith(signature)
    assert dimensions == (120, 100)


@pytest.mark.parametrize("operations", [
    [frame(), {"type": "crop", "x": 0, "y": 0, "width": 10, "height": 10}],
    [frame(), frame()],
    [frame("rainbow")],
    [frame(padding="XL")],
    [frame(corners=10)],
    [frame(corners=True)],
    [frame(shadow="yes")],
    [frame(shadow=1)],
    [{**frame(), "colour": "#FFFFFF"}],
    [{"type": "frame"}],
])
def test_invalid_frames_are_refused(operations):
    with pytest.raises(ScreenshotEditError):
        ScreenshotEditorEngine.validate_operations(operations, (100, 80))


def test_a_frame_that_would_pass_the_pixel_limit_is_refused_with_its_own_message():
    with pytest.raises(ScreenshotFrameSizeError) as error:
        ScreenshotEditorEngine.validate_operations([frame(padding="M")], (6000, 6000))
    assert "40 million pixels" in str(error.value)
    # Small padding on the same image fits.
    assert ScreenshotEditorEngine.validate_operations([frame(padding="S")], (5000, 5000))[0]["padding"] == "S"


def test_a_frame_that_would_pass_the_side_limit_is_refused(monkeypatch):
    # The pixel and work limits are lifted, so only the side check can refuse it (QA-6).
    monkeypatch.setattr(ScreenshotEditorEngine, "MAX_PIXELS", 10**12)
    monkeypatch.setattr(ScreenshotEditorEngine, "MAX_OPERATION_PIXELS", 10**12)
    with pytest.raises(ScreenshotFrameSizeError):
        ScreenshotEditorEngine.validate_operations([frame(padding="S")], (39_000, 100))
    # 39 000 + 2 × 2 340 = 43 680 is over 40 000; 35 000 + 2 × 2 100 = 39 200 is under it and accepted.
    assert ScreenshotEditorEngine.validate_operations([frame(padding="S")], (35_000, 100))[0]["type"] == "frame"


def test_a_frame_counts_toward_the_cumulative_work_limit_with_the_general_message():
    blur = {"type": "blur", "x": 0, "y": 0, "width": 5000, "height": 5000}
    # The framed image (6600 × 6600, 43.6 MP) is over the frame limit, so use M: 6000 × 6000 = 36 MP fits.
    with pytest.raises(ScreenshotEditError) as raised:
        ScreenshotEditorEngine.validate_operations([blur, blur, frame(padding="M")], (5000, 5000))
    # The framed image itself fits, so the 40-million-pixel message would be untrue (CR-2).
    assert not isinstance(raised.value, ScreenshotFrameSizeError)
    # Without the earlier work it is accepted.
    assert ScreenshotEditorEngine.validate_operations([frame(padding="M")], (5000, 5000))[-1]["type"] == "frame"


# ---- HTTP contract ----

def post(client, operations, size=(100, 80), target="png"):
    return client.post("/api/screenshot/edit", files={"file": ("source.png", png(size), "image/png")},
                       data={"operations": json.dumps(operations), "format": target})


def test_the_http_contract_accepts_a_one_point_sized_stamp_and_a_final_frame():
    with TestClient(api.app) as client:
        response = post(client, [stamp([[50, 40]], size=32), frame("dusk", padding="L", corners=24, shadow=False)])
    assert response.status_code == 200
    with Image.open(io.BytesIO(response.content)) as image:
        pad = round(100 * 0.16)
        assert image.size == (100 + 2 * pad, 80 + 2 * pad)


@pytest.mark.parametrize("operations", [
    [stamp([[50, 40]], size=300)],
    [stamp([[50, 40]], size=8)],
    [stamp([[1, 1], [2, 2], [3, 3]])],
    [frame(), stamp([[50, 40]])],
    [frame("rainbow")],
    [frame(corners=6)],
    [frame(shadow="true")],
])
def test_the_http_contract_refuses_invalid_stamps_and_frames(operations):
    with TestClient(api.app) as client:
        response = post(client, operations)
    assert response.status_code == 422


def test_the_request_model_refuses_a_frame_before_another_operation_at_the_boundary():
    from pydantic import ValidationError

    with pytest.raises(ValidationError, match="last operation"):
        api.ScreenshotEditRequest.model_validate({"operations": [frame(), stamp([[50, 40]])]})
    with pytest.raises(ValidationError, match="last operation"):
        api.ScreenshotEditRequest.model_validate({"operations": [frame(), frame()]})
    accepted = api.ScreenshotEditRequest.model_validate({"operations": [stamp([[50, 40]], size=40), frame("mint")]})
    assert [operation.type for operation in accepted.operations] == ["stamp", "frame"]
    assert accepted.operations[1].model_dump() == {"type": "frame", "preset": "mint", "padding": "M", "corners": 12, "shadow": True}


def test_the_http_contract_names_the_frame_pixel_limit():
    with TestClient(api.app) as client:
        response = post(client, [frame(padding="L")], size=(6000, 6000))
    assert response.status_code == 422
    assert "40 million pixels" in response.json()["detail"]


def test_every_copy_of_the_frame_choices_matches_the_engine():
    # The presets, paddings and corners are listed in the engine, the request model, the Frame strip and the
    # client validator; a preset added in one place only must fail here (CR-5).
    import re
    import typing
    from pathlib import Path

    engine_presets = list(ScreenshotEditorEngine.FRAME_PRESETS)
    fields = api.ScreenshotFrameRequest.model_fields
    assert list(typing.get_args(fields["preset"].annotation)) == engine_presets
    assert sorted(typing.get_args(fields["padding"].annotation)) == sorted(ScreenshotEditorEngine.FRAME_PADDING_SHARE)
    assert sorted(typing.get_args(fields["corners"].annotation)) == sorted(ScreenshotEditorEngine.FRAME_CORNERS)

    root = Path(__file__).resolve().parents[1]
    strip = (root / "assets" / "officekit-screenshot-frame.js").read_text(encoding="utf-8")
    assert re.findall(r"\[\s*'([a-z]+)',\s*'[A-Z][a-z]+',\s*'linear-gradient", strip) == engine_presets

    # The editor's client validator ships inside the app bundle (scripts/build-app-ui.mjs takes it from the 1.0.190 page).
    page = (root / "dist-ui" / "assets" / "officekit-app.js").read_text(encoding="utf-8")
    rule = re.search(r"if \(!\[([^\]]+)\]\.includes\(operation\.preset\) \|\| !\[([^\]]+)\]\.includes\(operation\.padding \?\? 'M'\) \|\| !\[([^\]]+)\]\.includes\(operation\.corners", page)
    assert rule, "the client validator's frame rule"
    presets, paddings, corners = (re.findall(r"'?([A-Za-z0-9]+)'?", group) for group in rule.groups())
    assert presets == engine_presets
    assert sorted(paddings) == sorted(ScreenshotEditorEngine.FRAME_PADDING_SHARE)
    assert sorted(int(value) for value in corners) == sorted(ScreenshotEditorEngine.FRAME_CORNERS)


def test_the_request_model_holds_every_stamp_and_frame_bound_itself():
    # The engine repeats these checks; the DTO must refuse them on its own at the API boundary (QA-5).
    from pydantic import ValidationError

    bad = [
        stamp([[50, 40]], size=11),
        stamp([[50, 40]], size=257),
        stamp([[50, 40]], size=24.0),
        stamp([[10, 10], [20, 20], [30, 30]]),
        stamp([]),
        {"type": "frame", "preset": "rainbow"},
        {"type": "frame", "preset": "ocean", "padding": "XL"},
        {"type": "frame", "preset": "ocean", "corners": 6},
        {"type": "frame", "preset": "ocean", "shadow": "true"},
        {"type": "frame", "preset": "ocean", "colour": "#FFFFFF"},
    ]
    for operation in bad:
        with pytest.raises(ValidationError):
            api.ScreenshotEditRequest.model_validate({"operations": [operation]})
    for size in (12, 256):
        assert api.ScreenshotEditRequest.model_validate({"operations": [stamp([[50, 40]], size=size)]}).operations[0].size == size


def test_the_gradient_runs_at_135_degrees_on_a_wide_frame():
    # On a non-square frame t = (x + y) / (width + height); a fixed half-and-half blend would put the midpoint
    # colour elsewhere (QA-7). A 400 × 100 source with L padding frames to 528 × 228.
    image, dimensions = render([{"type": "frame", "preset": "ocean", "padding": "L", "corners": 0, "shadow": False}], source=png((400, 100)))
    assert dimensions == (528, 228)
    stops = [(offset, tuple(int(value[index:index + 2], 16) for index in (1, 3, 5))) for offset, value in ScreenshotEditorEngine.FRAME_PRESETS["ocean"]]

    def colour_at(t):
        for (start, low), (end, high) in zip(stops, stops[1:]):
            if t <= end:
                share = (t - start) / (end - start)
                return tuple(low[c] + (high[c] - low[c]) * share for c in range(3))
        return stops[-1][1]

    # x + y = 378 = half of 528 + 228, in the top padding (y = 10).
    pixel = image.convert("RGB").getpixel((368, 10))
    expected = colour_at(0.5)
    assert all(abs(pixel[c] - expected[c]) <= 4 for c in range(3)), (pixel, expected)
