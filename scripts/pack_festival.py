#!/usr/bin/env python3
"""Pack the winter festival art of art/blender/festival.py into public/assets, and the close-ups into detail.

    .venv/bin/python scripts/pack_festival.py [--only scenery | ground | pictures] [--picture snow-orc-gate]

Snowed trees, stumps and deposits fill one sheet per biome with the layout of the ordinary sheet, so
manifest.json serves both: run scripts/pack_scenery.py first. Boulders and thickets go into
festival/ground.avif, in the order of the terrain sheet. Everything else is cropped and written as a
picture of its own, with sizes, anchors and the places of the lights in festival/index.json. The game
requests all of these only while the festival is on.
"""

import argparse
import json
from pathlib import Path

from PIL import Image, ImageChops

from pack_scenery import SHEET_QUALITY
from pack_terrain import CELL, DENSITY, THICKETS, placed, thicket
from sprite_encoding import DETAIL_QUALITY, PAGE_QUALITY, save_sheet
from sprite_sampling import sample

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "art/blender/raw"
SNOWED = RAW / "festival"
ASSETS = ROOT / "public/assets"
OUTPUT, DETAIL = ASSETS / "festival", ASSETS / "detail"
BIOMES = ("temperate", "forest", "marsh", "snow", "desert")
TREE_ANCHOR = (72, 160)
# How far the average coverage of a model may move, out of 255. Snow only changes colors.
OUTLINE_TOLERANCE = 0.25


def picture(path):
    with Image.open(path) as image:
        return image.convert("RGBA")


def snowed_master(plain, snowed):
    """The snowed render with the exact outline of the ordinary one, which also decides about clicks."""
    before, after = picture(plain), picture(snowed)
    if before.size != after.size:
        raise ValueError(f"{snowed.name}: expected {before.size}, found {after.size}")
    change = ImageChops.difference(before.getchannel("A"), after.getchannel("A"))
    moved = sum(level * count for level, count in enumerate(change.histogram())) / (change.width * change.height)
    if moved > OUTLINE_TOLERANCE:
        raise ValueError(f"{snowed.name} has another outline than {plain.name}: {moved:.2f}")
    after.putalpha(before.getchannel("A"))
    return after


def pack_scenery(known):
    for biome in BIOMES:
        models = {name: asset for name, asset in known.items() if asset.get("biome") == biome}
        with Image.open(ASSETS / f"scenery-{biome}.avif") as plain:
            sheet = Image.new("RGBA", plain.size)
        fine = 0
        for name, asset in models.items():
            master = snowed_master(RAW / "scenery" / f"{name}.png", SNOWED / "scenery" / f"{name}.png")
            size = asset["width"], asset["height"]
            x, y, w, h, left, top = asset["crop"]
            sheet.paste(sample(master, size).crop((left, top, left + w, top + h)), (x, y))
            grid = asset["detail"][0]
            close = sample(master, (size[0] * 2, size[1] * 2)).crop((grid["x"], grid["y"], grid["x"] + grid["w"], grid["y"] + grid["h"]))
            path = DETAIL / f"festival-{name}.avif"
            save_sheet(close, path, DETAIL_QUALITY)
            fine += path.stat().st_size
        path = ASSETS / f"scenery-{biome}-snowed.avif"
        save_sheet(sheet, path, SHEET_QUALITY)
        print(f"{path.name}: {len(models)} models, {path.stat().st_size / 1024:.0f} KB, close-ups {fine / 1024:.0f} KB")


def pack_ground():
    """The cells of the terrain sheet from its first boulders to its last."""
    boulders = {name: placed(snowed_master(RAW / "terrain" / f"{name}.png", SNOWED / "terrain" / f"{name}.png"))
                for name in ("boulders", "boulders-1", "boulders-2")}
    cells = [boulders["boulders"], *(thicket(trees, SNOWED / "scenery") for trees in THICKETS), boulders["boulders-1"], boulders["boulders-2"]]
    side = CELL * DENSITY
    sheet = Image.new("RGBA", (side * len(cells), side))
    for slot, cell in enumerate(cells):
        sheet.paste(sample(cell, (side, side)), (slot * side, 0))
    path = OUTPUT / "ground.avif"
    save_sheet(sheet, path, SHEET_QUALITY)
    print(f"{path.name}: {len(cells)} cells, {path.stat().st_size / 1024:.0f} KB")


def pack_pictures(known, names=()):
    index = json.loads((OUTPUT / "index.json").read_text()) if names else {}
    for path in sorted(SNOWED.glob("*.json")):
        if names and path.stem not in names:
            continue
        name, meta = path.stem, json.loads(path.read_text())
        width, height = size = meta["width"], meta["height"]
        master = picture(path.with_suffix(".png"))
        if master.size != (width * 4, height * 4):
            raise ValueError(f"{name}: expected a master at four times {size}, found {master.size}")
        art = name.removeprefix("snow-").removesuffix("-open")
        # Additional content has a namespace in front, which file names join with a hyphen.
        original = known.get(art) or known.get(art.replace("-", ":", 1))
        anchor = original["anchor"] if original else meta.get("anchor", TREE_ANCHOR)
        fine, normal = sample(master, (width * 2, height * 2)), sample(master, size)
        box = (0, 0, width, height)
        if name not in known:
            # A snowed prop keeps its canvas, because clicks use the outline of the ordinary picture.
            l, t, r, b = fine.getbbox()
            box = (l // 2 - 2, t // 2 - 2, (r + 1) // 2 + 2, (b + 1) // 2 + 2)
            if min(box[:2]) < 0 or box[2] > width or box[3] > height:
                raise ValueError(f"{name} touches the edge of its canvas")
        save_sheet(normal.crop(box), OUTPUT / f"{name}.avif", PAGE_QUALITY)
        save_sheet(fine.crop([v * 2 for v in box]), DETAIL / f"festival-{name}.avif", DETAIL_QUALITY)
        index[name] = {"width": box[2] - box[0], "height": box[3] - box[1], "anchor": [anchor[0] - box[0], anchor[1] - box[1]]}
        if meta.get("lights"):
            index[name]["lights"] = meta["lights"]
    (OUTPUT / "index.json").write_text(json.dumps(dict(sorted(index.items())), separators=(",", ":")) + "\n")
    normal = sum((OUTPUT / f"{name}.avif").stat().st_size for name in index)
    fine = sum((DETAIL / f"festival-{name}.avif").stat().st_size for name in index)
    print(f"{len(index)} pictures: {normal / 1024:.0f} KB at 1x, {fine / 1024:.0f} KB at 2x")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--only", choices=("scenery", "ground", "pictures"))
    parser.add_argument("--picture", nargs="+", default=(), help="only these pictures, such as snow-orc-gate")
    options = parser.parse_args()
    only = "pictures" if options.picture else options.only
    known = json.loads((ASSETS / "manifest.json").read_text())["assets"]
    OUTPUT.mkdir(exist_ok=True)
    if only in (None, "scenery"):
        pack_scenery(known)
    if only in (None, "ground"):
        pack_ground()
    if only in (None, "pictures"):
        pack_pictures(known, options.picture)


if __name__ == "__main__":
    main()
