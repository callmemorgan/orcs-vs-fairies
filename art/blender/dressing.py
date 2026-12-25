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
import environment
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
    elif name == "prickly-pear":
        green, pale_green, fruit = color("cactus pad", "6f8a4a"), color("cactus pad light", "8ea55c"), color("cactus fruit", "b5523f")
        for x, y, h, turn in [(0, 0, 0.11, 0.7), (0.08, 0.06, 0.25, 0.9), (-0.08, -0.05, 0.24, 0.4), (0.13, 0.11, 0.11, 1.0), (0.01, 0.01, 0.35, 0.8)]:
            pad = C.uv("cactus pad", (x, y, h), (0.085, 0.035, 0.105), green if h > 0.2 else pale_green, 18, 12)
            pad.rotation_euler.z = turn
        for x, y, h in [(0.01, 0.01, 0.46), (0.11, 0.08, 0.35), (-0.11, -0.07, 0.34)]:
            C.uv("cactus fruit", (x, y, h), (0.025, 0.025, 0.035), fruit)
        pebbles([color("warm stone", "a4835f")], [(0.2, -0.06, 0.4), (-0.17, 0.09, 0.35)])
    elif name == "barrel-cactus":
        green, spine, bloom = color("barrel cactus", "66813f"), color("cactus spine", "cdbf8a"), color("cactus bloom", "d9763f")
        for x, y, r, h in [(0, 0, 0.12, 0.2), (0.19, -0.08, 0.075, 0.12), (-0.15, -0.11, 0.06, 0.1)]:
            C.uv("barrel", (x, y, h * 0.8), (r, r, h), green, 24, 14)
            for k in range(9):
                a = k * math.tau / 9
                points = [(x + math.cos(a) * r * s, y + math.sin(a) * r * s, h * 0.8 + h * t) for s, t in ((0.55, -0.75), (1.0, 0.0), (0.7, 0.72), (0.2, 0.98))]
                C.curve("cactus rib", points, 0.009, spine)
            C.uv("cactus bloom", (x, y, h * 1.8), (r * 0.35, r * 0.35, 0.022), bloom)
    elif name == "tumbleweed":
        dry, dark = color("tumbleweed", "a98a58"), color("tumbleweed shade", "7d6440")
        for k in range(26):
            a, tilt = k * 2.399, (k % 7) / 7 * math.pi
            points = [(math.cos(a + t) * 0.17 * math.cos(tilt + t), math.sin(a + t) * 0.17 * math.cos(tilt + t), 0.17 + 0.16 * math.sin(tilt + t)) for t in (0, 0.5, 1.0, 1.5)]
            C.curve("tangled twig", points, 0.008, dry if k % 3 else dark)
    elif name == "dry-shrub":
        dark = color("dry shrub stem", "7b6546")
        for k in range(13):
            a, h = k * 2.399, R.uniform(0.2, 0.38)
            x, y = math.cos(a) * R.uniform(0.1, 0.2), math.sin(a) * R.uniform(0.1, 0.2)
            branch("dry stem", [(0, 0, 0), (x * 0.6, y * 0.6, h * 0.55), (x, y, h)], [0.014, 0.01, 0.003], dark, 6)
            for side in (-1, 1):
                b = a + side * 0.9
                blade("dry shrub leaf", [(x, y, h), (x + math.cos(b) * 0.04, y + math.sin(b) * 0.04, h + 0.025), (x + math.cos(b) * 0.09, y + math.sin(b) * 0.09, h)], [0.004, 0.024, 0], straw if k % 2 else pale)
    elif name == "snowy-shrub":
        snow, twig, green = color("lying snow", "dfe8ee"), color("bare twig", "6d5747"), color("winter leaf", "4a6b5c")
        for k in range(11):
            a, h = k * 2.399, R.uniform(0.18, 0.34)
            x, y = math.cos(a) * 0.19, math.sin(a) * 0.17
            branch("winter twig", [(0, 0, 0), (x * 0.6, y * 0.6, h * 0.6), (x, y, h)], [0.013, 0.01, 0.004], twig, 6)
            frond("winter leaf", (x * 0.5, y * 0.5, h * 0.55), a, 0.17, 0.045, green)
            C.uv("snow on twig", (x * 0.8, y * 0.8, h * 0.88), (0.05, 0.045, 0.026), snow)
    elif name == "snow-mound":
        snow, stone = color("lying snow", "cfdbe3"), color("cold stone", "68757f")
        pebbles([stone], [(0.02, 0.03, 2.1), (0.2, -0.03, 1.2), (-0.17, -0.05, 1.3)])
        for x, y, s, h in [(0.02, 0.05, 0.13, 0.085), (0.2, -0.02, 0.075, 0.05), (-0.17, -0.04, 0.08, 0.055)]:
            C.uv("snow on stone", (x, y, h), (s, s * 0.8, 0.03), snow, 24, 12)
    elif name == "winter-berries":
        twig, berry, frost = color("berry twig", "5b4a3f"), color("winter berry", "b8392f"), color("rime", "dce5e4")
        for k in range(12):
            a, h = k * 2.399, R.uniform(0.2, 0.36)
            x, y = math.cos(a) * R.uniform(0.08, 0.2), math.sin(a) * R.uniform(0.08, 0.18)
            branch("berry twig", [(0, 0, 0), (x * 0.5, y * 0.5, h * 0.6), (x, y, h)], [0.012, 0.009, 0.004], twig, 6)
            for n in range(3):
                C.uv("berry", (x + R.uniform(-0.035, 0.035), y + R.uniform(-0.035, 0.035), h - n * 0.035), (0.022, 0.022, 0.022), berry)
            C.uv("frost on twig", (x, y, h + 0.02), (0.028, 0.025, 0.014), frost)
    elif name == "cattails":
        reed, fresh, seed = color("marsh blade", "7d8f50"), color("fresh marsh blade", "a0ad68"), color("cattail head", "6b4327")
        tuft([reed, fresh], 20, 0.13, 0.36, 0.12)
        for x, y, h in [(0.02, 0.0, 0.46), (-0.09, 0.05, 0.38), (0.11, -0.05, 0.36), (0.05, 0.12, 0.42)]:
            C.curve("cattail stalk", [(x, y, 0), (x + 0.01, y, h * 0.6), (x + 0.02, y, h)], 0.009, reed)
            C.uv("cattail", (x + 0.02, y, h), (0.024, 0.024, 0.065), seed)
    elif name == "marigolds":
        for x, y in ring(9, 0.24):
            C.uv("marigold leaf", (x, y, 0.035), (0.075, 0.065, 0.016), m["leafLight" if x > 0 else "moss"], 16, 8)
        flowers(m, color("marigold petal", "e2b23a"), color("marigold heart", "b67a1e"), 7, 0.13, 5, 0.047)
    elif name == "mossy-log":
        bark, cut = m["bark"], color("cut wood", "b3935f")
        branch("mossy log", [(-0.33, 0.1, 0.075), (0.0, 0.0, 0.08), (0.31, -0.1, 0.075)], [0.075, 0.08, 0.07], bark, 14)
        C.beam("log end", (0.305, -0.098, 0.075), (0.325, -0.105, 0.075), 0.056, cut, 14)
        for x, y, s in [(-0.2, 0.05, 0.10), (0.02, 0.02, 0.12), (0.17, -0.03, 0.07)]:
            C.uv("moss on log", (x, y, 0.13), (s, 0.06, 0.03), m["moss"])
        mushrooms(color("russet cap", "a5623f"), stem, [(0.1, -0.13, 0.6), (-0.03, -0.12, 0.45)])
    elif name == "toadstools":
        red, spot = color("scarlet cap", "b23a2c"), color("cap spot", "ece2cc")
        places = [(0, 0, 1.35), (0.15, -0.05, 0.9), (-0.12, -0.09, 0.75), (0.02, 0.15, 0.6)]
        mushrooms(red, stem, places)
        for x, y, s in places[:3]:
            for k in range(5):
                a = k * 1.257
                C.uv("cap spot", (x + 0.01 + math.cos(a) * 0.045 * s, y + math.sin(a) * 0.045 * s, 0.173 * s), (0.011 * s, 0.011 * s, 0.006), spot, 12, 8)
        tuft([m["moss"], m["grassLight"]], 10, 0.18, 0.1, 0.07)
    elif name == "foxgloves":
        bell, bud = color("foxglove bell", "a86aa8"), color("foxglove bud", "c99bc4")
        tuft([m["moss"], m["leafLight"]], 16, 0.15, 0.13, 0.11)
        for x, y, h in [(0, 0, 0.5), (0.14, 0.03, 0.4), (-0.12, -0.04, 0.36), (0.03, -0.14, 0.3)]:
            C.curve("foxglove stem", [(x, y, 0), (x, y, h * 0.6), (x + 0.02, y, h)], 0.009, m["moss"])
            for k in range(9):
                a, t = k * 2.1, 0.4 + k * 0.068
                C.uv("foxglove bell", (x + math.cos(a) * 0.033, y + math.sin(a) * 0.033, h * t), (0.026 - k * 0.0015, 0.026 - k * 0.0015, 0.03), bell if k < 6 else bud, 12, 8)
    elif name == "seedling":
        C.beam("seedling stem", (0, 0, 0), (0, 0, 0.42), 0.016, m["bark"])
        for tier in range(5):
            h, r = 0.09 + tier * 0.078, 0.19 - tier * 0.031
            for k in range(6):
                frond("seedling fan", (0, 0, h + 0.03), k * math.tau / 6 + tier * 0.5, r, r * 0.3, m["pineLight" if (k + tier) % 3 == 0 else "pine"])
        blade("seedling tip", [(0, 0, 0.4), (0.012, 0, 0.47), (0, 0, 0.54)], [0.008, 0.02, 0], m["pineLight"])
    elif name == "stalagmites":
        rock_mats = [color("cave stone", "78747f"), color("cave stone light", "9a95a0"), color("cave stone dark", "5a5763")]
        for i, (x, y, r, h) in enumerate([(0, 0.03, 0.095, 0.46), (0.15, -0.03, 0.07, 0.29), (-0.14, -0.02, 0.075, 0.33), (0.04, -0.13, 0.05, 0.17), (-0.06, 0.15, 0.055, 0.24)]):
            branch("stalagmite", [(x, y, 0), (x + 0.005, y, h * 0.45), (x, y, h)], [r, r * 0.55, r * 0.1], rock_mats[i % 3], 9)
        pebbles(rock_mats, [(0.22, 0.08, 0.4), (-0.21, -0.1, 0.4), (0.13, -0.15, 0.3)])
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
    "prickly-pear", "barrel-cactus", "tumbleweed", "dry-shrub", "snowy-shrub", "snow-mound", "winter-berries",
    "cattails", "marigolds", "mossy-log", "toadstools", "foxgloves", "seedling", "stalagmites",
]


def crag(variant, render=True):
    """Boulder groups beside the one of the rock tile, so that a cliff does not repeat one stamp."""
    R.seed(71 + variant)
    environment.R.seed(71 + variant)
    C.reset_scene()
    m = palette()
    mats = [C.material("crag " + key, value) for key, value in (("middle", "697980"), ("light", "7f8f96"), ("dark", "56646b"))]
    layouts = (
        [(-0.05, 0.08, 0.52, 0.34), (0.29, -0.12, 0.27, 0.23), (-0.31, -0.2, 0.21, 0.2), (0.22, 0.31, 0.25, 0.19), (-0.34, 0.24, 0.24, 0.19), (0.02, -0.36, 0.15, 0.14)],
        [(-0.26, 0.05, 0.33, 0.28), (0.2, 0.16, 0.39, 0.27), (0.13, -0.24, 0.25, 0.24), (-0.18, -0.33, 0.16, 0.16), (-0.08, 0.37, 0.27, 0.2), (0.38, -0.08, 0.17, 0.15), (-0.41, -0.18, 0.13, 0.12)],
    )
    for i, (x, y, h, r) in enumerate(layouts[variant]):
        rock("crag boulder", (x, y, 0), (r, r * 0.88, h), mats[i % 3])
    if variant:
        for x, y in ring(4, 0.4):
            C.uv("crag moss", (x, y, 0.015), (0.09, 0.07, 0.025), m["grassDark"])
    C.setup_render(64, 64, (32, 44))
    if render:
        C.render(str(OUT / f"boulders-{variant + 1}.png"))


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
        for variant in range(2):
            crag(variant)
