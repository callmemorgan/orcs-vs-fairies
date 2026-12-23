"""Small ground dressing and 2x masters of the terrain tiles, for the terrain sheet.

    blender -b --factory-startup --python-exit-code 1 -P art/blender/dressing.py [-- --asset daisies]

Dressing models are rebuilt here and saved to art/blender/scenes/dressing-*.blend. The tiles, their
boulders and the thicket's conifer come from the saved environment scenes, which are not changed.
Masters go to art/blender/raw/terrain/. scripts/pack_terrain.py turns them into one sheet.
"""
import argparse
import math
import random
import sys
from pathlib import Path

import bpy

sys.path.insert(0, str(Path(__file__).resolve().parent))
import common as C
from environment import palette, rock
from scenery_forms import blade, branch, frond

SCENES = Path(__file__).resolve().parent / "scenes"
OUT = Path(__file__).resolve().parent / "raw" / "terrain"
SIZE, ANCHOR = (48, 32), (24, 24)
TILES = [
    "water", "shallows", "ice", "mud", "sand", "rock", "snow", "forest",
    "grass-0", "grass-1", "grass-2", "grass-3", "dirt-0", "dirt-1", "dirt-2",
]
R = random.Random()


def ring(count, radius, squash=0.8):
    """Evenly turned, unevenly spaced positions around the origin."""
    for i in range(count):
        angle, reach = i * 2.399 + R.uniform(-0.3, 0.3), radius * math.sqrt((i + 0.4) / count)
        yield math.cos(angle) * reach, math.sin(angle) * reach * squash


def tuft(mats, blades=22, spread=0.12, height=0.26, lean=0.13):
    for i, (x, y) in enumerate(ring(blades, spread)):
        angle, h = math.atan2(y, x) + R.uniform(-0.6, 0.6), height * R.uniform(0.6, 1.1)
        dx, dy = math.cos(angle) * lean, math.sin(angle) * lean
        points = [(x, y, 0), (x + dx * 0.35, y + dy * 0.35, h * 0.62), (x + dx, y + dy, h)]
        blade("grass blade", points, [0.013, 0.015, 0], mats[i % len(mats)])


def flowers(m, petals, heart, count, height, petal_count=6, size=0.05):
    tuft([m["moss"], m["grassLight"]], 14, 0.17, 0.13, 0.09)
    for x, y in ring(count, 0.24):
        h = height * R.uniform(0.75, 1.1)
        C.curve("stem", [(x, y, 0), (x + 0.01, y, h * 0.6), (x + 0.02, y, h)], 0.007, m["moss"])
        for k in range(petal_count):
            a = k * math.tau / petal_count
            points = [(x + 0.02 + math.cos(a) * size * t, y + math.sin(a) * size * t, h + 0.012 * t) for t in (0.1, 0.65, 1.15)]
            blade("petal", points, [0.006, size * 0.48, size * 0.12], petals)
        C.uv("flower heart", (x + 0.02, y, h + 0.012), (size * 0.36, size * 0.36, 0.014), heart)


def mushrooms(caps, stem, places):
    for x, y, s in places:
        C.beam("mushroom stem", (x, y, 0), (x + 0.01, y, 0.13 * s), 0.024 * s, stem)
        C.uv("mushroom cap", (x + 0.01, y, 0.135 * s), (0.075 * s, 0.075 * s, 0.05 * s), caps, 20, 12)


def pebbles(mats, places):
    for i, (x, y, s) in enumerate(places):
        # Rounded river stones rather than the split faces of ore and cliffs.
        C.uv("pebble", (x, y, 0.012 * s), (0.075 * s, 0.06 * s, 0.035 * s), mats[i % len(mats)], 16, 10)


def fallen_leaves(m, mats, count):
    for i, (x, y) in enumerate(ring(count, 0.30)):
        a, s = R.uniform(0, math.tau), R.uniform(0.05, 0.075)
        dx, dy = math.cos(a) * s, math.sin(a) * s
        blade("fallen leaf", [(x - dx, y - dy, 0.006), (x, y, 0.022), (x + dx, y + dy, 0.008)], [0.004, 0.032, 0], mats[i % len(mats)])


def stick(mat, a, b, radius):
    middle = tuple((p + q) / 2 + R.uniform(-0.03, 0.03) for p, q in zip(a, b))
    branch("fallen stick", [a, (middle[0], middle[1], max(radius, middle[2])), b], [radius, radius * 0.85, radius * 0.35], mat, 9)


def long_bone(mat, x, y, angle, length):
    dx, dy = math.cos(angle) * length / 2, math.sin(angle) * length / 2
    C.beam("bone", (x - dx, y - dy, 0.024), (x + dx, y + dy, 0.024), 0.017, mat)
    for sign in (-1, 1):
        for side in (-1, 1):
            C.uv("bone end", (x + dx * sign - dy / length * 0.03 * side, y + dy * sign + dx / length * 0.03 * side, 0.026), (0.026, 0.026, 0.022), mat)


def build(name):
    R.seed(sum(map(ord, name)))
    C.reset_scene()
    m = palette()
    color = lambda key, value, **options: C.material(f"dressing {key}", value, **options)
    straw, pale = color("straw", "a39557"), color("pale straw", "bdb079")
    bone, stem = color("weathered bone", "c9c3a8"), color("mushroom stem", "cfc4a4")
    if name == "tuft":
        tuft([m["grassLight"], m["moss"], m["grassLight"], straw])
    elif name == "tall-grass":
        tuft([m["moss"], m["grassLight"], m["leafLight"]], 30, 0.17, 0.36, 0.17)
    elif name == "dry-grass":
        tuft([straw, pale, color("dry root", "7d6c43")], 22, 0.12, 0.27, 0.16)
    elif name == "frost-grass":
        tuft([color("frosted blade", "a9b8b2"), color("cold blade", "71877f"), color("rime", "dce5e4")], 18, 0.11, 0.21, 0.12)
    elif name == "clover":
        for x, y in ring(17, 0.27):
            for k in range(3):
                a = k * math.tau / 3 + x * 9
                points = [(x + math.cos(a) * t, y + math.sin(a) * t, 0.045 + t * 0.1) for t in (0.004, 0.034, 0.06)]
                blade("clover leaf", points, [0.006, 0.030, 0.012], m["grassLight"] if k else m["moss"])
    elif name == "fern":
        for k in range(8):
            frond("fern frond", (0, 0, 0.03), k * math.tau / 8 + R.uniform(-0.2, 0.2), R.uniform(0.27, 0.35), 0.085, m["leafLight" if k % 3 else "moss"])
    elif name == "daisies":
        flowers(m, color("white petal", "e6e4d6"), color("yolk", "d9a93c"), 8, 0.18, 7)
    elif name == "bluebells":
        flowers(m, color("blue petal", "7d86c9"), color("pale heart", "cfd0e8"), 9, 0.23, 5, 0.043)
    elif name == "buttercups":
        flowers(m, color("yellow petal", "dcb94e"), color("amber heart", "a87429"), 9, 0.17, 5, 0.043)
    elif name == "mushrooms":
        mushrooms(color("russet cap", "a5623f"), stem, [(0, 0, 1.15), (0.13, -0.03, 0.8), (-0.09, -0.11, 0.7), (0.05, 0.14, 0.62)])
        tuft([m["moss"]], 9, 0.17, 0.09, 0.07)
    elif name == "glowcaps":
        glow = color("glowing cap", "76d8cf", emission=0.9)
        mushrooms(glow, color("pale stalk", "9fb8b6"), [(0, 0, 1.2), (0.13, 0.02, 0.8), (-0.10, -0.08, 0.9), (0.03, -0.17, 0.6), (-0.15, 0.08, 0.55)])
    elif name == "pebbles":
        pebbles([m["stone"], m["stoneLight"], m["stoneDark"]], [(0, 0, 1), (0.13, 0.05, 0.7), (-0.12, 0.05, 0.8), (0.04, -0.13, 0.6), (-0.2, -0.05, 0.45), (0.21, -0.06, 0.4)])
    elif name == "beach-stones":
        sand = [color("warm stone", "a4917a"), color("cream stone", "cbbf9f"), color("slate stone", "7f8783")]
        pebbles(sand, [(-0.05, 0, 0.8), (0.1, 0.07, 0.65), (0.09, -0.09, 0.8), (-0.17, 0.05, 0.5), (0.22, -0.02, 0.45), (-0.10, -0.14, 0.42)])
    elif name == "shells":
        cream, rose = color("cream shell", "e3d3b6"), color("rose shell", "cf9f8e")
        for x, y, turn, mat in [(-0.10, 0.03, -1.1, cream), (0.12, -0.03, -0.3, rose)]:
            for k in range(9):
                a = turn + (k - 4) * 0.25
                points = [(x + math.cos(a) * t, y + math.sin(a) * t, h) for t, h in ((0, 0.03), (0.07, 0.065), (0.13, 0.01))]
                C.curve("scallop rib", points, 0.016, mat)
        pebbles([cream], [(0.02, 0.13, 0.3), (-0.17, -0.10, 0.25)])
    elif name == "leaves":
        fallen_leaves(m, [color("rust leaf", "9b6236"), color("ochre leaf", "b08a43"), color("brown leaf", "6f5232")], 15)
    elif name == "twigs":
        stick(m["bark"], (-0.24, 0.03, 0.02), (0.22, -0.05, 0.025), 0.021)
        stick(m["barkLight"], (-0.02, 0.0, 0.03), (0.13, 0.17, 0.05), 0.013)
        fallen_leaves(m, [m["moss"], color("rust leaf", "9b6236")], 4)
    elif name == "driftwood":
        gray, light = color("bleached wood", "a1937c"), color("bleached grain", "bfb299")
        stick(gray, (-0.36, 0.06, 0.035), (0.33, -0.09, 0.04), 0.047)
        stick(light, (0.02, 0.0, 0.06), (0.17, 0.16, 0.13), 0.022)
        stick(gray, (-0.15, -0.14, 0.02), (0.08, -0.19, 0.02), 0.02)
    elif name == "bones":
        for x, y, angle, length in [(-0.06, 0.05, 0.3, 0.33), (0.08, -0.08, 1.5, 0.26), (-0.17, -0.12, 2.6, 0.2)]:
            long_bone(bone, x, y, angle, length)
    elif name == "skull":
        C.uv("skull dome", (0, 0, 0.085), (0.10, 0.10, 0.085), bone, 20, 14)
        C.box("skull jaw", (0.055, -0.055, 0.035), (0.085, 0.085, 0.06), bone, 0.012).rotation_euler.z = math.pi / 4
        for side in (-1, 1):
            C.uv("eye socket", (0.066 + side * 0.034, -0.066 + side * 0.034, 0.088), (0.024, 0.024, 0.027), color("socket", "2b2a2a"))
        long_bone(bone, -0.18, -0.08, 0.9, 0.2)
    else:
        raise ValueError(name)
    C.setup_render(*SIZE, ANCHOR)
    # Keep these files small: they are quick to rebuild and hold no hand edits.
    bpy.data.orphans_purge(do_recursive=True)
    C.save(str(SCENES / f"dressing-{name}.blend"))
    C.render(str(OUT / f"dressing-{name}.png"))


DRESSING = [
    "tuft", "tall-grass", "dry-grass", "frost-grass", "clover", "fern", "daisies", "bluebells", "buttercups", "mushrooms",
    "glowcaps", "pebbles", "beach-stones", "shells", "leaves", "twigs", "driftwood", "bones", "skull",
]


def render_scene(asset, output, hide=()):
    bpy.ops.wm.open_mainfile(filepath=str(SCENES / f"environment-{asset}.blend"))
    for item in bpy.context.scene.objects:
        if item.type == "MESH" and any(item.name.startswith(name) for name in hide):
            item.hide_render = True
    # Some scenes were saved at their preview size, which would skip the export settings.
    bpy.context.scene.render.resolution_percentage = 100
    C.render(str(OUT / f"{output}.png"))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--asset", action="append", help="render only this dressing model")
    options = parser.parse_args(sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else [])
    for dressing in options.asset or DRESSING:
        build(dressing)
    if not options.asset:
        for tile in TILES:
            render_scene(f"tile-{tile}", f"tile-{tile}")
        # The slab hides the boulders' outline, so they are rendered on their own.
        render_scene("tile-rock", "boulders", hide=["terrain tile"])
        render_scene("tree-pine", "pine")
