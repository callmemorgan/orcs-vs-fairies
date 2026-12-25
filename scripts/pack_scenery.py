#!/usr/bin/env python3
"""Pack the masters of art/blender/scenery.py into one sheet per biome.

    .venv/bin/python scripts/pack_scenery.py [--biome desert]

A match loads only public/assets/scenery-<biome>.avif of its own biome. The manifest gets one environment
record per model, with its biome, the sheet, and its cropped rectangle on it. Close-up pictures stay
separate files, because they load only when they are in view.
"""

import argparse
import json
from pathlib import Path

from PIL import Image

from sprite_encoding import DETAIL_QUALITY, save_sheet
from sprite_sampling import sample

ROOT = Path(__file__).resolve().parent.parent
MASTERS = ROOT / "art/blender/raw/scenery"
ASSETS = ROOT / "public/assets"
BIOMES = ["temperate", "forest", "desert", "marsh", "snow", "cavern"]
WIDTH, GUTTER = 512, 2
# A whole sheet weighs 60 to 70 KB at this setting. No channel is off by more than 23 out of 255 over grass.
SHEET_QUALITY = 78


def frame_of(name):
    """Canvas and ground anchor, as in art/blender/scenery.py."""
    if "-stump" in name:
        return (96, 96), (48, 70)
    if "-ore" in name:
        return (128, 128), (64, 100)
    if "-crystal" in name:
        return (128, 144), (64, 112)
    return (192, 256), (96, 208)


def cut(image, margin):
    """Crop to the outline, keeping a transparent margin inside the canvas."""
    box = image.getbbox()
    if not box or min(box[0], box[1], image.width - box[2], image.height - box[3]) < margin:
        raise ValueError(f"Artwork is empty or touches the edge of its canvas: {box}")
    left, top = box[0] - margin, box[1] - margin
    return (left, top), image.crop((left, top, box[2] + margin, box[3] + margin))


def shelves(frames):
    """Rows of frames sorted by height."""
    places, x, y, row = {}, 0, 0, 0
    for name, (_, crop) in sorted(frames.items(), key=lambda item: (-item[1][1].height, item[0])):
        if x + crop.width > WIDTH:
            x, y, row = 0, y + row + GUTTER, 0
        places[name] = (x, y)
        x, row = x + crop.width + GUTTER, max(row, crop.height)
    return places, y + row


def pack(biome, assets):
    names = sorted(path.stem for path in MASTERS.glob(f"{biome}-*.png"))
    if not names:
        raise ValueError(f"No scenery masters for {biome} in {MASTERS}")
    frames, detail_bytes = {}, 0
    for name in names:
        size, anchor = frame_of(name)
        with Image.open(MASTERS / f"{name}.png") as image:
            master = image.convert("RGBA")
        try:
            frames[name] = cut(sample(master, size), 1)
            (left, top), crop = cut(sample(master, (size[0] * 2, size[1] * 2)), 2)
        except ValueError as error:
            raise ValueError(f"{name}: {error}") from error
        path = ASSETS / "detail" / f"{name}-0.avif"
        save_sheet(crop, path, DETAIL_QUALITY)
        detail_bytes += path.stat().st_size
        assets[name] = {
            "kind": "environment", "biome": biome, "width": size[0], "height": size[1], "anchor": list(anchor),
            "image": f"/assets/scenery-{biome}.avif",
            "detail": [{"image": f"/assets/detail/{path.name}", "x": left, "y": top, "w": crop.width, "h": crop.height, "cols": 1}],
        }
    places, height = shelves(frames)
    sheet = Image.new("RGBA", (WIDTH, height))
    for name, (x, y) in places.items():
        (left, top), crop = frames[name]
        sheet.paste(crop, (x, y))
        assets[name]["crop"] = [x, y, crop.width, crop.height, left, top]
    path = ASSETS / f"scenery-{biome}.avif"
    save_sheet(sheet, path, SHEET_QUALITY)
    print(f"{path.name}: {len(names)} models, {WIDTH}x{height}, {path.stat().st_size / 1024:.0f} KB, close-ups {detail_bytes / 1024:.0f} KB")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--biome", action="append", choices=BIOMES)
    biomes = parser.parse_args().biome or BIOMES
    path = ASSETS / "manifest.json"
    manifest = json.loads(path.read_text())
    stale = [name for name, asset in manifest["assets"].items() if asset.get("biome") in biomes]
    for name in stale:
        del manifest["assets"][name]
    for biome in biomes:
        pack(biome, manifest["assets"])
    kept = {Path(grid["image"]).name for asset in manifest["assets"].values() for grid in asset.get("detail", ())}
    for name in stale:
        if f"{name}-0.avif" not in kept:
            (ASSETS / "detail" / f"{name}-0.avif").unlink(missing_ok=True)
    path.write_text(json.dumps(manifest, separators=(",", ":")))


if __name__ == "__main__":
    main()
