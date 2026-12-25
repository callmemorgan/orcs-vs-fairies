#!/usr/bin/env python3
"""Pack the winter festival art of art/blender/festival.py into public/assets/festival, and the close-ups into detail.

Each picture is cropped and written at both densities. index.json holds sizes, anchors and the
places of the lights. The game requests these files only while the festival is on.
"""

import json
from pathlib import Path

from PIL import Image

from sprite_encoding import DETAIL_QUALITY, PAGE_QUALITY, save_sheet
from sprite_sampling import sample

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "art/blender/raw/festival"
OUTPUT = ROOT / "public/assets/festival"
TREE_ANCHOR = (72, 160)


def main():
    known = json.loads((ROOT / "public/assets/manifest.json").read_text())["assets"]
    OUTPUT.mkdir(exist_ok=True)
    index = {}
    for path in sorted(RAW.glob("*.json")):
        name, meta = path.stem, json.loads(path.read_text())
        width, height = size = meta["width"], meta["height"]
        master = Image.open(path.with_suffix(".png")).convert("RGBA")
        if master.size != (width * 4, height * 4):
            raise ValueError(f"{name}: expected a master at four times {size}, found {master.size}")
        original = known.get(name.removeprefix("snow-"))
        anchor = original["anchor"] if original else TREE_ANCHOR
        fine, normal = sample(master, (width * 2, height * 2)), sample(master, size)
        box = (0, 0, width, height)
        if name not in known:
            # Snowed scenery keeps its canvas, because clicks use the outline of the ordinary picture.
            l, t, r, b = fine.getbbox()
            box = (l // 2 - 2, t // 2 - 2, (r + 1) // 2 + 2, (b + 1) // 2 + 2)
            if min(box[:2]) < 0 or box[2] > width or box[3] > height:
                raise ValueError(f"{name} touches the edge of its canvas")
        save_sheet(normal.crop(box), OUTPUT / f"{name}.avif", PAGE_QUALITY)
        save_sheet(fine.crop([v * 2 for v in box]), OUTPUT.parent / "detail" / f"festival-{name}.avif", DETAIL_QUALITY)
        index[name] = {"width": box[2] - box[0], "height": box[3] - box[1], "anchor": [anchor[0] - box[0], anchor[1] - box[1]]}
        if meta.get("lights"):
            index[name]["lights"] = meta["lights"]
    (OUTPUT / "index.json").write_text(json.dumps(index, separators=(",", ":")) + "\n")
    normal = sum(path.stat().st_size for path in OUTPUT.glob("*.avif"))
    fine = sum(path.stat().st_size for path in (OUTPUT.parent / "detail").glob("festival-*.avif"))
    print(f"{len(index)} pictures: {normal / 1024:.0f} KB at 1x, {fine / 1024:.0f} KB at 2x")


if __name__ == "__main__":
    main()
