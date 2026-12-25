#!/usr/bin/env python3
"""Pack the terrain sheet, public/assets/terrain-sheet.webp, from the masters of art/blender/dressing.py.

The sheet holds two texels per world pixel. Its layout is SHEET in src/game/TerrainShader.ts.
"""

from pathlib import Path

from PIL import Image, ImageChops

from sprite_encoding import save_lossless
from sprite_sampling import sample

ROOT = Path(__file__).resolve().parent.parent
MASTERS = ROOT / "art/blender/raw/terrain"
SCENERY = ROOT / "art/blender/raw/scenery"
OUTPUT = ROOT / "public/assets/terrain-sheet.webp"

# World pixels, as in SHEET. MASTER and DENSITY are texels per world pixel.
CELL, COLUMNS, WIDTH, HEIGHT, CENTER = 72, 8, 576, 328, (36, 48)
MEAN_Y, MEAN_SIZE = 216, 12
DRESSING_Y, DRESSING_CELL, DRESSING_COLUMNS = 230, (48, 32), 12
MASTER, DENSITY = 4, 2

# In the order of SHEET_SLOTS. The first ten also get a swatch of their average color.
TILES = [
    "water", "shallows", "ice", "mud", "dirt-0", "sand", "rock", "snow", "grass-0", "forest",
    "grass-1", "grass-2", "grass-3", "dirt-1", "dirt-2",
]
# In the order of DRESSING in src/game/TerrainDressing.ts.
DRESSING = [
    "tuft", "tall-grass", "dry-grass", "frost-grass", "clover", "fern", "daisies", "bluebells", "buttercups", "mushrooms",
    "glowcaps", "pebbles", "beach-stones", "shells", "leaves", "twigs", "driftwood", "bones", "skull",
    "prickly-pear", "barrel-cactus", "tumbleweed", "dry-shrub", "snowy-shrub", "snow-mound", "winter-berries",
    "cattails", "marigolds", "mossy-log", "toadstools", "foxgloves", "seedling", "stalagmites",
]
# Average color of the slab under the rock artwork, which the boulders hide.
SLAB = (139, 155, 160)
# The foot of a tree on its canvas, and the last row that belongs to its trunk rather than the plants around it.
FOOT = (96, 211)
# Small forest trees, back to front as (model, x, foot y, height) around the tile center. They mark forest as
# impassable, and four mixtures keep a large wood from repeating one stamp.
THICKETS = [
    [("spruce", -4, -6, 39), ("pine", 13, -2, 32), ("cedar", -17, 1, 34), ("pine", 2, 5, 34), ("spruce", 17, 7, 28), ("alder", -9, 11, 25), ("pine", 7, 13, 24)],
    [("cedar", 5, -6, 40), ("alder", -12, -2, 31), ("spruce", 18, 1, 33), ("elder-oak", -3, 5, 30), ("pine", -18, 7, 29), ("spruce", 10, 11, 29), ("pine", -6, 13, 23)],
    [("pine", -9, -6, 35), ("spruce", 7, -4, 38), ("alder", 19, 3, 28), ("elder-oak", -13, 5, 27), ("cedar", 4, 7, 34), ("pine", 14, 12, 25), ("spruce", -5, 13, 27)],
    [("elder-oak", 4, -4, 31), ("spruce", -15, -2, 36), ("cedar", 17, 3, 33), ("spruce", -3, 6, 37), ("alder", 9, 11, 25), ("pine", -13, 11, 27), ("pine", 19, 11, 21)],
]


def master(name):
    return Image.open(MASTERS / f"{name}.png").convert("RGBA")


def placed(image):
    """Put a tile render on a sheet cell. Flat tiles are 64x32 around their center, the others leave room above."""
    cell = Image.new("RGBA", (CELL * MASTER, CELL * MASTER))
    above = 44 if image.height > image.width / 2 else 16
    cell.paste(image, ((CENTER[0] - 32) * MASTER, (CENTER[1] - above) * MASTER))
    return cell


def tile(name):
    """Continue a flat tile past its antialiased outline, so no seam shows between tiles."""
    cell, result = placed(master(f"tile-{name}")), Image.new("RGBA", (CELL * MASTER, CELL * MASTER))
    for dx, dy in [(-2, 0), (2, 0), (0, -2), (0, 2), (-1, 0), (1, 0), (0, -1), (0, 1), (0, 0)]:
        result.alpha_composite(ImageChops.offset(cell, dx * MASTER, dy * MASTER))
    return result


def thicket(trees, folder=SCENERY):
    cell = Image.new("RGBA", (CELL * MASTER, CELL * MASTER))
    for name, x, foot, height in trees:
        path = folder / ("temperate-pine.png" if name == "pine" else f"forest-{name}.png")
        with Image.open(path) as image:
            tree = image.convert("RGBA")
        top = tree.getbbox()[1]
        reach = height * MASTER / (FOOT[1] * MASTER - top)
        tree = tree.crop((0, top, tree.width, FOOT[1] * MASTER))
        size = (round(tree.width * reach), height * MASTER)
        tree = tree.convert("RGBa").resize(size, Image.Resampling.LANCZOS).convert("RGBA")
        left, up = round((CENTER[0] + x) * MASTER - FOOT[0] * MASTER * reach), (CENTER[1] + foot - height) * MASTER
        # A crown may lean out of the cell only through its transparent border.
        if min(left + tree.getbbox()[0], up, cell.width - left - tree.getbbox()[2]) < MASTER:
            raise ValueError(f"{name} does not fit its thicket")
        layer = Image.new("RGBA", cell.size)
        layer.paste(tree, (left, up))
        cell.alpha_composite(layer)
    return cell


def main():
    sheet = Image.new("RGBA", (WIDTH * DENSITY, HEIGHT * DENSITY))
    cells = [tile(name) for name in TILES] + [placed(master("boulders"))]
    cells += [thicket(trees) for trees in THICKETS] + [placed(master(f"boulders-{i}")) for i in (1, 2)]
    for slot, cell in enumerate(cells):
        small = sample(cell, (CELL * DENSITY, CELL * DENSITY))
        sheet.paste(small, (slot % COLUMNS * CELL * DENSITY, slot // COLUMNS * CELL * DENSITY))
        if slot >= 10:
            continue
        x, y = CENTER[0] * DENSITY, CENTER[1] * DENSITY
        core = small.crop((x - 28, y - 14, x + 28, y + 14)).convert("RGB")
        mean = SLAB if TILES[slot] == "rock" else core.resize((1, 1), Image.Resampling.BOX).getpixel((0, 0))
        size = MEAN_SIZE * DENSITY
        sheet.paste((*mean, 255), (slot * size, MEAN_Y * DENSITY, (slot + 1) * size, MEAN_Y * DENSITY + size))
    width, height = (side * DENSITY for side in DRESSING_CELL)
    for slot, name in enumerate(DRESSING):
        art = sample(master(f"dressing-{name}"), (width, height))
        edge = Image.new("L", art.size, 255)
        edge.paste(0, (1, 1, width - 1, height - 1))
        if ImageChops.multiply(edge, art.getchannel("A")).getbbox():
            raise ValueError(f"{name} touches the edge of its cell")
        sheet.paste(art, (slot % DRESSING_COLUMNS * width, DRESSING_Y * DENSITY + slot // DRESSING_COLUMNS * height))
    save_lossless(sheet, OUTPUT)
    print(f"{OUTPUT.relative_to(ROOT)}: {sheet.width}x{sheet.height}, {OUTPUT.stat().st_size / 1024:.0f} KB")


if __name__ == "__main__":
    main()
