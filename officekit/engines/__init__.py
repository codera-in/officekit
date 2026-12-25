"""Local processing engines used by the OfficeKit API and desktop app."""

from PIL import Image, JpegImagePlugin

# A phone JPEG with a second picture inside (HDR, depth) is one photo to a person. Pillow's own opener
# would call it "MPO" with several frames, and every tool here would refuse it.
Image.register_open("JPEG", JpegImagePlugin.JpegImageFile, JpegImagePlugin._accept)
