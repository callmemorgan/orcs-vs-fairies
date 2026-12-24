"""Verify optional 2× Phaser grids, including offsets, gutters and alpha."""

from math import ceil

from PIL import Image, ImageChops, ImageStat
from sprite_encoding import ALPHA_TOLERANCE
from sprite_sampling import sample


def alpha_error(reference, image):
    return ImageChops.difference(reference.getchannel("A"), image.getchannel("A")).getextrema()[1]


def check_detail(assets, directory, renders=None):
    """An exact production review also compares each cell with its Cycles master."""
    pages = frames = disk = peak = 0
    errors = {}
    for name, asset in assets.items():
        if name.startswith("tile-"):
            assert "detail" not in asset, name
            continue
        if "detail" not in asset and renders is None:
            # A legacy 1x export can still be packed and played.
            continue
        kind = asset["kind"]
        directions = 8 if kind == "unit" else 1
        assert len(asset.get("detail", ())) == directions, name
        width, height = asset["width"] * 2, asset["height"] * 2
        slug = name.replace(":", "-")
        if kind == "environment":
            count = asset.get("frames", 1)
        else:
            clips = (
                ["idle", "walk", "attack", "death"] if kind == "unit" else ["idle", "construction", "death"]
            )
            if name.endswith("-gate"):
                clips.append("open")
            assert list(asset["animations"]) == clips, f"Unexpected clip order for {name}"
            count = sum(asset["animations"][state]["frames"] for state in clips)
        for direction, grid in enumerate(asset["detail"]):
            lossless = kind == "environment" and "biome" not in asset
            path = directory / "detail" / f"{slug}-{direction}.{'webp' if lossless else 'avif'}"
            assert grid["image"] == f"/assets/detail/{path.name}", name
            x, y, w, h, cols = [grid[key] for key in ("x", "y", "w", "h", "cols")]
            assert 0 <= x <= width - w and 0 <= y <= height - h and 1 <= cols <= count, name
            with Image.open(path) as sheet:
                assert sheet.format == ("WEBP" if lossless else "AVIF") and sheet.mode == "RGBA", path
                assert sheet.size == (w * cols, h * ceil(count / cols)) and max(sheet.size) <= 2048, path
                disk += path.stat().st_size
                peak = max(peak, sheet.width * sheet.height * 4)
                pages += 1
                for index in range(count):
                    sx, sy = index % cols * w, index // cols * h
                    cell = sheet.crop((sx, sy, sx + w, sy + h))
                    # Lossy alpha may leave a trace just outside the outline.
                    floor = 0 if lossless else ALPHA_TOLERANCE
                    bounds = cell.getchannel("A").point(lambda a: 255 if a > floor else 0).getbbox()
                    assert bounds and min(*bounds[:2], w - bounds[2], h - bounds[3]) >= 2, (path, index)
                    frames += 1
                    if renders is None:
                        continue
                    if kind == "unit":
                        source = f"{slug}/{direction}-{index + 1:04}.png"
                    else:
                        source = f"{name}-{index + 1}.png" if index else f"{name}.png"
                    with Image.open(renders / source) as master:
                        reference = sample(master, (width, height))
                    canvas = Image.new("RGBA", reference.size)
                    canvas.paste(cell, (x, y))
                    delta = ImageChops.difference(reference, canvas)
                    assert delta.getchannel("A").getextrema()[1] <= floor, (
                        f"Detail alpha or registration changed: {source}"
                    )
                    if lossless:
                        assert not delta.getbbox(alpha_only=False), f"Scenery colors changed: {source}"
                    opaque = reference.getchannel("A").point(lambda a: 255 if a > 128 else 0)
                    error = sum(ImageStat.Stat(delta, mask=opaque).mean[:3]) / 3
                    assert error < 10, (source, error)
                    errors[source] = error
    return {
        "sheets": pages,
        "frames": frames,
        "downloadMiB": round(disk / 1048576, 2),
        "largestSheetMiB": round(peak / 1048576, 2),
        **({"maxMeanRGBError": round(max(errors.values()), 3)} if errors else {}),
    }
