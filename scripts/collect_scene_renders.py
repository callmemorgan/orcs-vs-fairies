"""Collect a complete Blender scene export for the existing atlas packers.

The checked-in manifest supplies the canvas dimensions, anchors, and clip
timing. The editable Blender scenes supply every pixel. Run through
generate_assets.sh --from-scenes after editing those scenes by hand.
"""

import json
import shutil
import sys
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
RAW = ROOT / "art/blender/raw"
ASSETS = ROOT / "public/assets"
RENDERS = ROOT / "work/base-qa/renders"
sys.path.insert(0, str(ROOT / "art/blender"))
from companion_ids import UNITS, BUILDINGS, PROPS, LOOPS, BANNERS, SEALS

SUPPLEMENTAL = set(UNITS + BUILDINGS + PROPS)


def store(path, target, size, scale=4):
    """Reject stale preview frames and retain the master for both densities."""
    with Image.open(path) as image:
        if image.size != (size[0] * scale, size[1] * scale):
            raise ValueError(f"Unexpected render size for {path}: {image.size}")
    shutil.copyfile(path, target)


def clips(aid, asset):
    if asset["kind"] == "environment":
        if aid not in LOOPS:
            return {}
        count, fps = LOOPS[aid]
        return {"idle": dict(frames=count, fps=fps, loop=True)}
    # Timeline order is independent of the order of keys in the JSON file.
    states = (
        ("idle", "walk", "attack", "death")
        if asset["kind"] == "unit"
        else ("idle", "construction", "death", "open")
    )
    return {
        state: {k: asset["animations"][state][k] for k in ("frames", "fps", "loop")}
        for state in states
        if state in asset["animations"]
    }


def collect():
    assets = json.loads((ASSETS / "manifest.json").read_text())["assets"]
    environment = RAW / "environment"
    environment.mkdir(parents=True, exist_ok=True)
    entries = []
    total = 0
    for aid, asset in assets.items():
        if "biome" in asset:
            # Built by art/blender/scenery.py, which writes its own masters.
            continue
        slug = aid.replace(":", "-")
        kind = asset["kind"]
        size = (asset["width"], asset["height"])
        if kind == "environment" and aid not in SUPPLEMENTAL:
            filename = aid + ".png"
            entries.append(dict(id=aid, file=filename, width=size[0], height=size[1], anchor=asset["anchor"]))
            store(RENDERS / filename, environment / filename, size)
            total += 1
            continue
        folder = RAW / ("companions" if aid in SUPPLEMENTAL else kind + "s") / slug
        folder.mkdir(exist_ok=True, parents=True)
        animations = clips(aid, asset)
        meta = dict(
            id=aid, kind=kind, width=size[0], height=size[1], anchor=asset["anchor"], animations=animations
        )
        (folder / "meta.json").write_text(json.dumps(meta, indent=2) + "\n")
        start = 1
        for state, clip in (animations or {"idle": {"frames": 1}}).items():
            for direction in range(8 if kind == "unit" else 1):
                for i in range(clip["frames"]):
                    index = start + i
                    filename = f"{direction}-{index:04}.png"
                    if kind == "unit":
                        src = RENDERS / slug / filename
                    else:
                        src = RENDERS / (f"{aid}-{index}.png" if index > 1 else f"{aid}.png")
                    if aid in SUPPLEMENTAL:
                        store(src, folder / filename, size, 6 if aid in BANNERS + SEALS else 4)
                    else:
                        store(src, folder / f"{state}-{direction}-{i:02}.png", size)
                    total += 1
            start += clip["frames"]
    (environment / "manifest.json").write_text(json.dumps({"assets": entries}, indent=2) + "\n")
    for icon in ("ui-halt.png", "ui-hold.png"):
        store(RENDERS / icon, RAW / icon, (128, 128))
        total += 1
    print(f"Collected {total:,} frames from {len(assets) + 2} saved scenes")


if __name__ == "__main__":
    collect()
