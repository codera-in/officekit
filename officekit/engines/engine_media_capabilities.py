"""Honest, build-specific Media Toolkit operation availability."""

from importlib.util import find_spec
from typing import Literal

from pydantic import BaseModel, ConfigDict, StrictBool, StrictInt, StrictStr

from .engine_file_converter import avif_encoder_available, jxl_encoder_available
from .engine_media_native import native_audio_format_available, native_av1_encoder_available, native_media_available, native_media_operation_available, native_video_format_available


class MediaCapabilityModel(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class MediaCapabilityOperation(MediaCapabilityModel):
    id: StrictStr
    label: StrictStr
    available: StrictBool
    formats: list[StrictStr]
    task: StrictStr
    summary: StrictStr
    inputs: list[StrictStr]
    reason: StrictStr | None


class MediaCapabilityGroup(MediaCapabilityModel):
    id: Literal["image", "video", "pdf", "audio"]
    label: StrictStr
    operations: list[MediaCapabilityOperation]


class MediaCapabilitiesResponse(MediaCapabilityModel):
    version: StrictInt
    maxInputBytes: StrictInt
    maxBatchItems: StrictInt
    media: list[MediaCapabilityGroup]

MEDIA_OPERATIONS = (
    ("image-optimize", "Optimize image", "image", True, ["jpg", "jpeg", "png", "webp"]),
    ("image-fit-size", "Fit image to size", "image", True, ["jpg", "jpeg", "png", "webp"]),
    ("image-convert", "Convert image", "image", True, ["jpg", "jpeg", "png", "webp", "bmp", "tif", "tiff", "ico", "pdf"]),
    ("image-resize", "Resize image", "image", True, ["jpg", "jpeg", "png", "webp", "bmp", "tif", "tiff", "ico"]),
    ("image-crop", "Crop image", "image", True, ["jpg", "jpeg", "png", "webp", "bmp", "tif", "tiff"]),
    ("image-strip-metadata", "Remove image metadata", "image", True, ["jpg", "jpeg", "png", "webp", "bmp", "tif", "tiff"]),
    ("image-watermark", "Add text watermark", "image", True, ["jpg", "jpeg", "png", "webp", "bmp", "tif", "tiff"]),
    ("image-watermark-overlay", "Add image watermark", "image", True, ["jpg", "jpeg", "png", "webp", "bmp", "tif", "tiff"]),
    ("video-optimize", "Optimize / convert video", "video", False, []),
    ("video-hevc-convert", "Convert video to HEVC", "video", False, []),
    ("video-fit-size", "Fit video to size", "video", False, []),
    ("video-crop", "Crop video", "video", False, []),
    ("video-resize", "Resize video", "video", False, []),
    ("video-speed", "Change video speed", "video", False, []),
    ("video-mute", "Remove video audio", "video", False, []),
    ("video-strip-metadata", "Remove video metadata", "video", False, []),
    ("video-to-gif", "Convert video to GIF", "video", False, []),
    ("video-watermark-overlay", "Add video watermark", "video", False, []),
    ("pdf-lossless-compress", "Lossless PDF compression", "pdf", True, ["pdf"]),
    ("pdf-visual-optimize", "Visual PDF compression", "pdf", True, ["pdf"]),
    ("pdf-fit-size", "Fit PDF to size", "pdf", True, ["pdf"]),
    ("pdf-crop", "Fit PDF pages", "pdf", True, ["pdf"]),
    ("pdf-uncrop", "Restore PDF crop", "pdf", True, ["pdf"]),
    ("audio-optimize", "Optimize / convert audio", "audio", False, []),
    ("audio-convert", "Convert audio", "audio", False, []),
    ("audio-fit-size", "Fit audio to size", "audio", False, []),
    ("audio-normalize", "Normalize loudness", "audio", False, []),
    ("audio-artwork", "Resize embedded artwork", "audio", False, []),
)


# What a list of tools for a file says about each operation: the job in plain words, then one line about it.
MEDIA_TASKS = {
    "image-optimize": ("Make a photo smaller", "Fewer MB, the same picture size."),
    "image-fit-size": ("Fit a photo to a file size", "Stay under a limit, like 2 MB for an upload."),
    "image-convert": ("Convert a photo", "Save it as JPG, PNG, WebP or another format."),
    "image-resize": ("Resize a photo", "Set the largest width and height."),
    "image-crop": ("Crop a photo", "Keep one part of the picture."),
    "image-strip-metadata": ("Remove location and camera details", "Save a copy without GPS, dates and camera data."),
    "image-watermark": ("Put text on a photo", "A name or note over the picture."),
    "image-watermark-overlay": ("Put a logo on a photo", "Your own picture over the photo."),
    "video-optimize": ("Make a video smaller", "Fewer MB, or another format."),
    "video-hevc-convert": ("Convert a video to HEVC", "A smaller, modern format for recent devices."),
    "video-fit-size": ("Fit a video to a file size", "Stay under a limit, like 20 MB for a message."),
    "video-crop": ("Crop a video", "Keep one part of the frame."),
    "video-resize": ("Resize a video", "Set the largest width and height."),
    "video-speed": ("Speed up or slow down a video", "From a quarter to four times the speed."),
    "video-mute": ("Remove the sound from a video", "Save a silent copy."),
    "video-strip-metadata": ("Remove location and device details", "Save a copy without place and camera data."),
    "video-to-gif": ("Turn a video into a GIF", "A short clip that plays anywhere."),
    "video-watermark-overlay": ("Put a logo on a video", "Your own picture over the video."),
    "pdf-lossless-compress": ("Make a PDF smaller, keep everything", "Text, links and forms stay as they are."),
    "pdf-visual-optimize": ("Make a PDF much smaller", "Pages become pictures, so text can no longer be selected."),
    "pdf-fit-size": ("Fit a PDF to a file size", "Stay under a limit. Pages become pictures."),
    "pdf-crop": ("Fit pages to a paper size", "A4, Letter or a phone screen."),
    "pdf-uncrop": ("Undo a page fit", "Show the full pages again."),
    "audio-optimize": ("Make a recording smaller", "Fewer MB, or another format."),
    "audio-convert": ("Convert a recording", "Save it as M4A, WAV, FLAC or another format."),
    "audio-fit-size": ("Fit a recording to a file size", "Stay under a limit."),
    "audio-normalize": ("Even out the loudness", "Quiet and loud recordings end up alike."),
    "audio-artwork": ("Resize the cover picture", "The artwork inside the audio file."),
}
# The files each kind of operation is offered for (`formats` are the ones it can write). Video is what macOS itself
# reads: MKV, WebM and AVI need an FFmpeg that is not bundled, so they are not offered.
MEDIA_INPUTS = {
    "image": ["jpg", "jpeg", "png", "webp", "bmp", "tif", "tiff", "heic", "heif", "avif", "jxl", "ico"],
    "video": ["mov", "mp4", "m4v"],
    "pdf": ["pdf"],
    "audio": ["wav", "mp3", "m4a", "aif", "aiff", "flac", "caf"],
}


def media_capabilities():
    """Return a bounded catalog including unavailable operations for discovery."""
    pdf_raster_ready = find_spec("pypdfium2") is not None and find_spec("reportlab") is not None
    pdf_crop_ready = find_spec("pypdf") is not None
    avif_ready = avif_encoder_available()
    jxl_ready = jxl_encoder_available()
    def operation_state(operation_id, available, formats):
        runtime_image_format_operations = {
            "image-convert", "image-optimize", "image-fit-size", "image-resize", "image-strip-metadata",
        }
        if avif_ready and operation_id in runtime_image_format_operations:
            formats = [*formats, "avif"]
        if jxl_ready and operation_id in runtime_image_format_operations:
            formats = [*formats, "jxl"]
        if operation_id.startswith("video-") and native_media_operation_available(operation_id):
            if operation_id == "video-hevc-convert":
                return True, ["mov"]
            if operation_id == "video-to-gif":
                return True, ["gif"]
            if operation_id in {"video-speed", "video-mute", "video-strip-metadata", "video-crop", "video-resize", "video-watermark-overlay"}:
                return True, ["mov"]
            formats = ["m4v", "mov"] if native_media_available("video") else []
            if native_av1_encoder_available() and operation_id in {"video-optimize", "video-fit-size"}:
                formats.append("av1")
            if operation_id in {"video-optimize", "video-fit-size"}:
                formats.extend(target for target in ("mp4", "webm", "x265") if native_video_format_available(target))
            return True, formats
        if operation_id.startswith("audio-") and native_media_operation_available(operation_id):
            if operation_id in {"audio-artwork", "audio-normalize"}:
                return True, ["m4a"]
            formats = ["m4a", "wav", "aiff"]
            if native_audio_format_available("flac"):
                formats.append("flac")
            if native_audio_format_available("mp3"):
                formats.append("mp3")
            return True, formats
        if operation_id in {"pdf-visual-optimize", "pdf-fit-size"} and pdf_raster_ready:
            return True, ["pdf"]
        if operation_id in {"pdf-crop", "pdf-uncrop"} and pdf_crop_ready:
            return True, ["pdf"]
        return available, formats
    return {
        "version": 1,
        "maxInputBytes": 67_108_864,
        "maxBatchItems": 30,
        "media": [
            {
                "id": media_id,
                "label": label,
                "operations": [
                    {
                        "id": operation_id,
                        "label": operation_label,
                        "available": operation_state(operation_id, available, formats)[0],
                        "formats": operation_state(operation_id, available, formats)[1],
                        "task": MEDIA_TASKS[operation_id][0],
                        "summary": MEDIA_TASKS[operation_id][1],
                        "inputs": MEDIA_INPUTS[group_id],
                        "reason": (
                            None if operation_state(operation_id, available, formats)[0]
                            else "A local engine for this operation is not packaged in this build yet."
                        ),
                    }
                    for operation_id, operation_label, group_id, available, formats in MEDIA_OPERATIONS
                    if group_id == media_id
                ],
            }
            for media_id, label in (("image", "Images"), ("video", "Video"), ("pdf", "PDF"), ("audio", "Audio"))
        ],
    }
