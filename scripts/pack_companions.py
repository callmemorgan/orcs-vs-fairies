"""Add trimmed Phaser pages to an existing game export without repacking base art.

The pages are lossless PNG. Run repack-atlases.mjs next to turn them into the
AVIF sheets that the game loads.
"""

from collections import defaultdict
import json
from pathlib import Path
import sys
from PIL import Image
from pack_assets import building_mounts
from sprite_encoding import save_lossless
from sprite_sampling import SpriteSheets, tile_sample

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "art/blender"))
from companion_ids import UNITS, BUILDINGS, PROPS, BANNERS, SEALS, LOOPS, HOUSES

OUT = ROOT / "public/assets"
RAW = ROOT / "art/blender/raw/companions"
LIMIT = 2048


def page_group(asset):
    if asset.startswith("lantern:"):
        return "lantern"
    if asset.startswith("core:") and asset != "core:field-barricade":
        return asset[5:].split("-")[0]
    return "shared"


def save_pages(manifest, group, items):
    # Descending height shelves. Each crop retains a transparent border and
    # the untrimmed source offset Phaser uses for placement and hit testing.
    pages = []
    x = y = bottom = LIMIT
    for name, crop, source in sorted(items, key=lambda item: -item[1].height):
        w, h = crop.size
        if x + w + 1 > LIMIT:
            x, y = 1, bottom + 2
        if y + h + 1 > LIMIT:
            x = y = bottom = 1
            key = f"retinue-{group}-{len(pages)}"
            sheet = Image.new("RGBA", (LIMIT, LIMIT))
            frames = {}
            pages.append((key, sheet, frames))
        asset = manifest["assets"][name.split("/")[0]]
        if key not in asset["pages"]:
            asset["pages"].append(key)
        sheet.paste(crop, (x, y))
        frames[name] = dict(
            frame=dict(x=x, y=y, w=w, h=h),
            rotated=False,
            trimmed=True,
            spriteSourceSize=dict(x=source[0], y=source[1], w=w, h=h),
            sourceSize=dict(w=asset["width"], h=asset["height"]),
        )
        bottom = max(bottom, y + h)
        x += w + 2
    for key, sheet, frames in pages:
        w, h = sheet.getbbox()[2:]
        sheet = sheet.crop((0, 0, w + 2, h + 2))
        sheet.save(OUT / f"{key}.png", compress_level=1)
        atlas = dict(
            frames=frames,
            meta=dict(
                image=f"{key}.png", format="RGBA8888", size=dict(w=sheet.width, h=sheet.height), scale="1"
            ),
        )
        (OUT / f"{key}.json").write_text(json.dumps(atlas, separators=(",", ":")))
        manifest["atlases"].append(dict(key=key, image=f"/assets/{key}.png", data=f"/assets/{key}.json"))


def pack():
    manifest = json.loads((OUT / "manifest.json").read_text())
    manifest["atlases"] = [a for a in manifest["atlases"] if not a["key"].startswith("retinue-")]
    groups = defaultdict(list)
    for asset in UNITS + BUILDINGS + PROPS:
        slug = asset.replace(":", "-")
        folder = RAW / slug
        data = json.loads((folder / "meta.json").read_text())
        if data.pop("id") != asset:
            raise ValueError(f"Wrong asset metadata in {folder}")
        manifest["assets"][asset] = data
        w, h = data["width"], data["height"]
        detail = SpriteSheets((w, h))

        def read(direction, frame):
            path = folder / f"{direction}-{frame:04}.png"
            with Image.open(path) as src:
                scale = src.width // w
                assert scale in (2, 4, 6) and src.size == (w * scale, h * scale), path
                im = src.convert("RGBA")
            bounds = im.getbbox()
            assert bounds and (
                asset.startswith("tile-")
                or min(*bounds[:2], im.width - bounds[2], im.height - bounds[3]) >= 2 * scale
            ), (path, bounds)
            if frame == 1 and direction == 0 and asset not in PROPS:
                portrait = im.crop(bounds)
                portrait.thumbnail((128, 128), Image.Resampling.LANCZOS)
                save_lossless(portrait, OUT / f"selection-{slug}.webp")
            if frame == 1 and asset in BANNERS + SEALS:
                # Keep the original proportions in square inventory slots.
                portrait = im.crop(bounds)
                portrait.thumbnail((146, 146), Image.Resampling.LANCZOS)
                card = Image.new("RGBA", (160, 160))
                card.paste(portrait, ((160 - portrait.width) // 2, (160 - portrait.height) // 2))
                save_lossless(card, OUT / f"cosmetic-{slug}.webp")
            return (
                tile_sample(im, (w, h), data["anchor"])
                if asset.startswith("tile-")
                else detail.add(direction, im)
            )

        if asset in PROPS:
            animations = data.pop("animations")
            data.update(id=asset, file=f"{asset}.webp", image=f"/assets/{asset}.webp")
            if asset in LOOPS:
                frames, fps = LOOPS[asset]
                assert animations == {"idle": dict(frames=frames, fps=fps, loop=True)}, asset
                data.update(frames=frames, fps=fps)
                strip = Image.new("RGBA", (w * frames, h))
                for i in range(frames):
                    strip.paste(read(0, i + 1), (i * w, 0))
                save_lossless(strip, OUT / data["file"])
            else:
                save_lossless(read(0, 1), OUT / data["file"])
            if not asset.startswith("tile-"):
                detail.write(OUT, asset, data)
            continue
        data.update(pages=[], visualTop=h)
        start = 1
        for state, anim in data["animations"].items():
            anim["directions"] = {}
            for d in range(8 if asset in UNITS else 1):
                names = anim["directions"][str(d)] = []
                for i in range(anim["frames"]):
                    name = f"{asset}/{state}/{d}/{i}"
                    names.append(name)
                    im = read(d, start + i)
                    if asset in BUILDINGS and state == "idle":
                        data["mounts"] = building_mounts(im, data["anchor"])
                    l, t, r, b = im.getbbox()
                    if state != "death":
                        data["visualTop"] = min(t, data["visualTop"])
                    groups[page_group(asset)].append(
                        (name, im.crop((l - 1, t - 1, r + 1, b + 1)), (l - 1, t - 1))
                    )
            start += anim["frames"]
        detail.write(OUT, asset, data)
    for group, items in groups.items():
        save_pages(manifest, group, items)
    for house in HOUSES:
        with Image.open(RAW / f"core-{house}-commander" / "portrait.png") as src:
            portrait = src.convert("RGBA").resize((160, 160), Image.Resampling.LANCZOS)
            save_lossless(portrait, OUT / f"cosmetic-{house}-commander.webp")
    (OUT / "manifest.json").write_text(json.dumps(manifest, separators=(",", ":")) + "\n")
    print(f"Packed {sum(map(len, groups.values()))} actor frames and {len(PROPS)} environment images")


if __name__ == "__main__":
    pack()
