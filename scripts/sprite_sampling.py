"""Filter a Cycles master once for each game density and pack on-demand sheets."""

from collections import defaultdict
from math import ceil

from PIL import Image

from sprite_encoding import DETAIL_QUALITY, save_lossless, save_sheet


def sample(image, size, resample=Image.Resampling.LANCZOS):
    """Resize premultiplied RGBA to keep dark fringes off the cutout edges."""
    image = image if image.mode == "RGBA" else image.convert("RGBA")
    if image.size == size:
        return image
    if not any(image.size == (size[0] * n, size[1] * n) for n in (2, 3, 4, 6)):
        raise ValueError(f"Unexpected sprite resolution {image.size} for {size}")
    result = image.resize(size, resample)
    # Lanczos can leave an isolated, almost transparent ring two pixels
    # outside the outline. Clear all four channels before trimming the atlas.
    fringe = result.getchannel("A").point(lambda a: 255 if a <= 5 else 0)
    result.paste((0, 0, 0, 0), (0, 0, *size), fringe)
    return result


def tile_sample(image, size, anchor):
    """Keep all pixels inside the 64×32 ground diamond opaque.

    Two antialiased half-edges blended separately show the underlay through
    a seam. A pixel center always belongs to exactly one diamond. Retain the
    exterior antialiasing and geometry extending beyond the tile (e.g. rocks).
    """
    # A non-ringing filter avoids a repeated bright band just inside the edge.
    result = sample(image, size, Image.Resampling.HAMMING)
    cx, cy = map(int, anchor)
    pixels = result.load()
    for y in range(cy - 16, cy + 16):
        radius = 32 - abs(2 * (y - cy) + 1)
        for x in range(cx - radius, cx + radius):
            r, g, b, a = pixels[x, y]
            if a < 128:
                raise ValueError(f"Gap in ground coverage at {(x, y)}")
            pixels[x, y] = (r, g, b, 255)
    return result


class SpriteSheets:
    """One compact grid per facing. All clips share the same crop and anchor."""

    def __init__(self, size):
        self.size = size
        self.frames = defaultdict(list)
        self.complete = True

    def add(self, direction, image):
        """Return the normal game frame and retain the high-density cutout."""
        frame = sample(image, self.size)
        if image.size == self.size:
            # Legacy or partial 1x exports must never advertise stale detail.
            self.complete = False
        if self.complete:
            detail = sample(image, (self.size[0] * 2, self.size[1] * 2))
            box = detail.getbbox()
            if not box:
                raise ValueError("Empty detail frame")
            self.frames[int(direction)].append((box, detail.crop(box)))
        return frame

    def write(self, out, asset_id, asset):
        if not self.complete:
            return
        folder = out / "detail"
        folder.mkdir(exist_ok=True)
        asset["detail"] = []
        for direction in range(len(self.frames)):
            frames = self.frames[direction]
            # Include a transparent gutter inside each cell. The common crop
            # avoids a second per-frame atlas index or any jitter during motion.
            x = min(box[0] for box, _ in frames) - 2
            y = min(box[1] for box, _ in frames) - 2
            w = max(box[2] for box, _ in frames) - x + 2
            h = max(box[3] for box, _ in frames) - y + 2
            if min(x, y) < 0 or x + w > 2 * self.size[0] or y + h > 2 * self.size[1]:
                raise ValueError(f"Missing transparent margin for {asset_id} facing {direction}")
            count = len(frames)
            # Prefer grids with no unused cells, then the shortest long edge.
            choices = []
            for cols in range(1, count + 1):
                rows = ceil(count / cols)
                longest = max(w * cols, h * rows)
                if longest <= 2048:
                    choices.append((cols * rows, longest, cols, rows))
            if not choices:
                raise ValueError(f"Oversized detail sheet for {asset_id}")
            _, _, cols, rows = min(choices)
            sheet = Image.new("RGBA", (w * cols, h * rows))
            for i, (box, crop) in enumerate(frames):
                sheet.paste(crop, (i % cols * w + box[0] - x, i // cols * h + box[1] - y))
            # Fine heraldry and colored glints dominate the small props. The
            # whole scenery set is about a megabyte, so keep it lossless.
            lossless = asset["kind"] == "environment"
            name = f"{asset_id.replace(':', '-')}-{direction}.{'webp' if lossless else 'avif'}"
            if lossless:
                save_lossless(sheet, folder / name)
            else:
                save_sheet(sheet, folder / name, DETAIL_QUALITY)
            asset["detail"].append(
                {"image": f"/assets/detail/{name}", "x": x, "y": y, "w": w, "h": h, "cols": cols}
            )
