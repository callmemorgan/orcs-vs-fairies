#!/usr/bin/env python3
"""Check all Blender selection images, faction art, collection items and orders."""

import json
import sys
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "art/blender"))
from companion_ids import BANNERS, HOUSES, SEALS

assets = ROOT / "public/assets"
manifest = json.loads((assets / "manifest.json").read_text())
files = [assets / f"portrait-{house}.png" for house in HOUSES]
files += [
    assets / f"selection-{aid.replace(':', '-')}.png"
    for aid, asset in manifest["assets"].items()
    if asset["kind"] in ("unit", "building")
]
files += [assets / f"cosmetic-{name}.png" for name in BANNERS + SEALS]
files += [assets / f"cosmetic-{house}-commander.png" for house in HOUSES]
files += [assets / f"ui-{name}.png" for name in ("halt", "hold")]
results = []
for path in files:
    with Image.open(path) as im:
        im.load()
        assert im.mode == "RGBA", path
        bounds = im.getchannel("A").getbbox()
        assert bounds, path
        # The six close-ups have an opaque enamel background.
        if not (path.name.startswith("cosmetic-") and path.name.endswith("-commander.png")):
            assert im.getchannel("A").getextrema()[0] == 0, path
        if path.name.startswith("cosmetic-"):
            assert im.size == (160, 160), path
        results.append({"file": str(path.relative_to(ROOT)), "size": list(im.size), "alphaBounds": bounds})
print(json.dumps({"passed": len(results), "images": results}, indent=2))
