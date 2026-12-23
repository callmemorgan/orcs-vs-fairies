#!/usr/bin/env python3
"""Shared image encoders for sprite sheets, scenery and interface pictures.

Run directly to convert one sheet for a non-Python tool:
    sprite_encoding.py SOURCE.png SHEET.avif   (or any image to .png to decode)
"""

from pathlib import Path
import sys

from PIL import Image

# Chosen by comparing each frame with its lossless master over terrain colors.
# See "Sheet encoding" in docs/REGENERATING_ASSETS.md before changing these.
PAGE_QUALITY = 60
DETAIL_QUALITY = 68
# AV1 quantizer for the alpha plane, 0 (lossless) to 63. 6 equals quality 90.
ALPHA_QUANTIZER = 6
# The largest alpha change allowed anywhere on a sheet, out of 255.
ALPHA_TOLERANCE = 20


def bleed(image):
    """Continue the sprite colors under fully transparent pixels.

    The hidden color costs nothing at runtime, but a hard step to black at
    each outline wastes bits and leaves dark ringing on the visible edge.
    """
    levels = [image.convert("RGBA")]
    while max(levels[-1].size) > 1:
        # RGBA reduction weighs colors by alpha. Raising the coverage lets a
        # thin outline fill the empty space next to it.
        half = levels[-1].reduce(2)
        half.putalpha(half.getchannel("A").point(lambda a: min(255, a * 4)))
        levels.append(half)
    fill = levels.pop()
    fill.putalpha(255)
    for level in reversed(levels):
        fill = Image.alpha_composite(fill.resize(level.size, Image.Resampling.BILINEAR), level)
        fill.putalpha(255)
    source = image.convert("RGBA")
    alpha = source.getchannel("A")
    result = Image.composite(source, fill, alpha.point(lambda a: 255 if a else 0))
    result.putalpha(alpha)
    return result


def save_sheet(image, path, quality=PAGE_QUALITY):
    """Write an actor sheet as AVIF with full-resolution color."""
    bleed(image).save(
        path,
        "AVIF",
        quality=quality,
        subsampling="4:4:4",
        speed=3,
        codec="aom",
        # The default still-image tuning smears low-contrast armor detail.
        advanced={"color:tune": "ssim", "alpha:cq-level": str(ALPHA_QUANTIZER)},
    )


def save_lossless(image, path):
    """Write a small picture as lossless WebP."""
    image.save(path, "WEBP", lossless=True, exact=True, quality=100, method=6)


def find_picture(folder, name):
    """Locate a picture by name. Review baselines can predate the WebP files."""
    for suffix in (".webp", ".avif", ".png"):
        path = Path(folder) / (name + suffix)
        if path.exists():
            return path
    raise FileNotFoundError(f"No picture named {name} in {folder}")


if __name__ == "__main__":
    source, target = map(Path, sys.argv[1:])
    with Image.open(source) as sheet:
        if target.suffix == ".avif":
            save_sheet(sheet, target)
        elif target.suffix == ".png":
            sheet.convert("RGBA").save(target, compress_level=1)
        else:
            raise SystemExit(f"Unsupported output type: {target}")
