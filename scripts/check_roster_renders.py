"""Compare fresh Blender renders with the full roster at actual game anchors.

Run art/blender/audit_roster.py first. Coordinates stay in the original canvas,
so a good-looking crop placed at the wrong offset will still fail the check.
"""

import argparse
import json
from pathlib import Path

from check_sprite_detail import alpha_error, check_detail
from PIL import Image, ImageChops, ImageStat
from sprite_encoding import ALPHA_TOLERANCE
from sprite_sampling import sample, tile_sample

ROOT = Path(__file__).resolve().parents[1]

OUT = ROOT / "work/base-qa"
ASSETS = ROOT / "public/assets"
SAMPLES = {"idle": 0, "walk": 2, "attack": 2, "death": 5}


def silhouette(image):
    # Ignore faint fringes introduced by subpixel sampling and downscaling.
    return image.getchannel("A").point(lambda value: 255 if value > 96 else 0)


def compare(sprite, label, colors, exact, tile_anchor=None, lossy=False):
    with Image.open(OUT / "renders" / (label + ".png")) as render:
        assert render.size in [tuple(factor * v for v in sprite.size) for factor in (2, 4, 6)], label
        reference = (
            tile_sample(render, sprite.size, tile_anchor) if tile_anchor else sample(render, sprite.size)
        )
        if exact and lossy:
            assert alpha_error(reference, sprite) <= ALPHA_TOLERANCE, f"Outline changed for {label}"
        elif exact and reference.tobytes() != sprite.tobytes():
            raise AssertionError(f"RGBA pixels differ from the source render for {label}")
        original = silhouette(reference)
    packed = silhouette(sprite)
    overlap = ImageChops.darker(original, packed)
    common = overlap.histogram()[255]
    combined = ImageChops.lighter(original, packed).histogram()[255]
    assert common, label
    # Separate foreground colour from placement, so an incorrect material on
    # an otherwise identical mesh is detectable even with a perfect outline.
    delta = ImageChops.difference(reference, sprite)
    colors[label] = round(sum(ImageStat.Stat(delta, mask=overlap).mean[:3]) / 3, 3)
    return round(common / combined, 5) if combined else 0


def check(full=False, exact=False):
    manifest = json.loads((ASSETS / "manifest.json").read_text())
    scores = {}
    colors = {}
    samples = {}
    for name, asset in manifest["assets"].items():
        if "biome" in asset:
            continue
        if asset["kind"] == "environment":
            with Image.open(ASSETS / Path(asset["image"]).name) as sprite:
                w, h = asset["width"], asset["height"]
                for i in range(asset.get("frames", 1)):
                    label = name if i == 0 else f"{name}-{i + 1}"
                    scores[label] = compare(
                        sprite.crop((i * w, 0, (i + 1) * w, h)).convert("RGBA"),
                        label,
                        colors,
                        exact,
                        asset["anchor"] if name.startswith("tile-") else None,
                    )
            continue
        if full and asset["kind"] == "unit":
            start = 1
            for state in SAMPLES:
                clip = asset["animations"][state]
                for d in range(8):
                    for i, frame in enumerate(clip["directions"][str(d)]):
                        samples[frame] = f"{name.replace(':', '-')}/{d}-{start + i:04}"
                start += clip["frames"]
            assert start == 25, name
            continue
        for state, index in (SAMPLES if asset["kind"] == "unit" else {"idle": 0}).items():
            frame = asset["animations"][state]["directions"]["0"][index]
            samples[frame] = name + "-" + state if asset["kind"] == "unit" else name
        if asset["kind"] == "building":
            for index, frame in enumerate(asset["animations"]["construction"]["directions"]["0"], 2):
                samples[frame] = f"{name}-{index}"
            samples[asset["animations"]["death"]["directions"]["0"][0]] = f"{name}-5"
            if "open" in asset["animations"]:
                samples[asset["animations"]["open"]["directions"]["0"][0]] = f"{name}-6"
    for page in manifest["atlases"]:
        frames = json.loads((ROOT / "public" / page["data"].lstrip("/")).read_text())["frames"]
        needed = frames.keys() & samples.keys()
        if not needed:
            continue
        with Image.open(ROOT / "public" / page["image"].lstrip("/")) as sheet:
            for name in needed:
                record = frames[name]
                r = record["frame"]
                box = (r["x"], r["y"], r["x"] + r["w"], r["y"] + r["h"])
                pos = record["spriteSourceSize"]
                size = record["sourceSize"]
                canvas = Image.new("RGBA", (size["w"], size["h"]))
                canvas.paste(sheet.crop(box), (pos["x"], pos["y"]))
                label = samples.pop(name)
                scores[label] = compare(canvas, label, colors, exact, lossy=True)
    assert not samples, f"Missing samples: {samples}"
    for name in ("ui-halt", "ui-hold"):
        with Image.open(ASSETS / (name + ".webp")) as sprite:
            scores[name] = compare(sprite.convert("RGBA"), name, colors, exact)
    (OUT / "silhouettes.json").write_text(json.dumps(scores, sort_keys=True, indent=2) + "\n")
    print(f"{len(scores)} silhouette comparisons, minimum overlap {min(scores.values()):.2%}")
    (OUT / "colors.json").write_text(json.dumps(colors, sort_keys=True, indent=2) + "\n")
    print(f"Maximum mean foreground RGB error {max(colors.values()):.3f}/255")
    # Cycles sampling varies, but large silhouette and registration changes are defects.
    failures = {key: value for key, value in scores.items() if value < 0.95}
    assert not failures, failures
    limit = 10 if exact else 20
    color_failures = {key: value for key, value in colors.items() if value > limit}
    assert not color_failures, color_failures
    if exact:
        print("Detail grids", check_detail({k: v for k, v in manifest["assets"].items() if "biome" not in v}, ASSETS, OUT / "renders"))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--full", action="store_true", help="Compare every frame from audit_roster.py -- --full"
    )
    parser.add_argument(
        "--exact",
        action="store_true",
        help="Check pictures exactly, and sheets for outline, registration and RGB error, against --from-scenes",
    )
    args = parser.parse_args()
    if args.exact and not args.full:
        parser.error("--exact needs --full and its corresponding scene renders")
    check(args.full, args.exact)
