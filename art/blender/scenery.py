"""Trees, stumps and mineral deposits for every biome.

    blender -b --factory-startup --python-exit-code 1 -P art/blender/scenery.py -- [--biome desert] [--asset desert-palm] [--draft] [--save]

The models are built here from the shared scenery forms and rendered with the calibrated camera and
lights of every other sprite. Masters go to art/blender/raw/scenery/, and scripts/pack_scenery.py turns
them into one sheet per biome. The first oak, pine, ore, crystal and stump come from their saved scenes.
--draft renders quick previews to work/scenery/, --save also writes editable scenes there.
"""
import argparse
import math
import random
import sys
from pathlib import Path

import bpy
from mathutils import Vector

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))
import common as C
import environment as E
from scenery_forms import blade, branch, fissure, forest_floor, frond, leafy_cluster, weathered_stone

OUT = ROOT / "raw" / "scenery"
WORK = ROOT.parent.parent / "work" / "scenery"
TAU = math.tau
R = random.Random()

TREE = (192, 256, (96, 208))
ORE = (128, 128, (64, 100))
CRYSTAL = (128, 144, (64, 112))
STUMP = (96, 96, (48, 70))

UP = Vector((0, 0, 1))


def color(name, value, **options):
    return C.material("scenery " + name, value, **options)


def leaves(name, *values):
    """Dark, middle and light leaf colors, as leafy_cluster expects them."""
    return [color(f"{name} leaf {i}", value) for i, value in enumerate(values)]


def around(count, radius, squash=1.0, turn=0.0):
    for i in range(count):
        a = turn + i * TAU / count
        yield math.cos(a) * radius, math.sin(a) * radius * squash, a


# Foliage -----------------------------------------------------------------------------------------

def foliage(name, center, size, mats, count=110, leaf=0.27, droop=0.5, slim=0.34, floor=-0.35, core=True):
    """A rounded crown of folded, pointed leaves that shingle outward and down."""
    center, size = Vector(center), Vector(size)
    verts, faces, shades = [], [], []
    for j in range(count):
        z = 1 - (1 - floor) * (j + 0.5) / count
        a, ring = j * 2.39996, math.sqrt(max(0, 1 - z * z))
        d = Vector((math.cos(a) * ring, math.sin(a) * ring, z))
        p = center + Vector(d[i] * size[i] for i in range(3)) * R.uniform(0.86, 1.06)
        normal = (d + UP * 0.45).normalized()
        out = Vector((d.x, d.y, -droop))
        u = out - normal * out.dot(normal)
        u = u.normalized() if u.length > 0.01 else Vector((1, 0, 0))
        v = normal.cross(u)
        turn = R.uniform(-0.6, 0.6)
        u, v = u * math.cos(turn) + v * math.sin(turn), v * math.cos(turn) - u * math.sin(turn)
        length = leaf * R.uniform(0.8, 1.2)
        width, base = length * slim, len(verts)
        lift = normal * width * 0.4
        for x, y, h in ((-0.5, 0, 0), (-0.1, 1, 0), (0.6, 0, -0.5), (-0.1, -1, 0), (0, 0, 1)):
            verts.append(tuple(p + u * x * length + v * y * width + lift * h))
        faces += [(base + 4, base, base + 3), (base + 4, base + 1, base), (base + 4, base + 2, base + 1), (base + 4, base + 3, base + 2)]
        shade = 0 if z < 0.05 or R.random() < 0.12 else 2 if z > 0.25 and R.random() < 0.34 else 1
        shades += [shade] * 4
    obj = C.mesh(name, verts, faces, mats[0])
    for mat in mats[1:]:
        obj.data.materials.append(mat)
    for face, shade in zip(obj.data.polygons, shades):
        face.material_index = shade
    if core:
        # Deep shade inside the crown, so that no ground shows between the leaves.
        C.uv(name + " shade", tuple(center - UP * size.z * 0.04), tuple(size * 0.8), mats[0])
    return obj


def boughs(trunk, tips, mat, thick=0.1, start=0.5):
    """Limbs leave the trunk on its way up and bend toward each tip."""
    for tip in tips:
        tip = Vector(tip)
        root = Vector(trunk[0]).lerp(Vector(trunk[-1]), start)
        root.z = min(root.z, tip.z - 0.25)
        elbow = root.lerp(tip, 0.55) - UP * 0.08
        branch("scaffold limb", [tuple(root), tuple(elbow), tuple(tip)], [thick, thick * 0.65, thick * 0.2], mat, 9)


def limbs(origin, direction, length, radius, depth, mat, snow=None, spread=0.62, rise=0.16, tips=None):
    """Bare forked branches, with snow lying along the upper side of the thicker ones."""
    tips = [] if tips is None else tips
    origin, direction = Vector(origin), Vector(direction).normalized()
    side = Vector((R.uniform(-1, 1), R.uniform(-1, 1), R.uniform(-0.3, 0.3))) * length * 0.13
    middle = origin + direction * length * 0.5 + side
    end = origin + direction * length + UP * length * rise * 0.5
    points = [tuple(origin), tuple(middle), tuple(end)]
    branch("bare limb", points, [radius, radius * 0.8, radius * 0.58], mat, 8)
    if snow and abs(direction.z) < 0.88 and radius > 0.012:
        lift = UP * radius * 0.8
        branch("snow on limb", [tuple(Vector(p) + lift) for p in points], [radius * 0.7, radius * 0.85, radius * 0.4], snow, 8)
    if depth == 0:
        tips.append(end)
        return tips
    turn = R.uniform(0, TAU)
    forks = 3 if depth > 1 else 2
    for k in range(forks):
        a = turn + k * TAU / forks + R.uniform(-0.3, 0.3)
        axis = direction.orthogonal().normalized()
        tilt = axis * math.cos(a) + direction.cross(axis) * math.sin(a)
        new = (direction + tilt * spread * R.uniform(0.75, 1.2) + UP * rise).normalized()
        limbs(end, new, length * R.uniform(0.62, 0.78), radius * 0.56, depth - 1, mat, snow, spread, rise, tips)
    return tips


def conifer(m, height, radius, tiers, mats, snow=None, base=0.7, lean=0.0, needles=1.0, bare=0.0):
    """Tiers of ridged needle fans around a straight leader."""
    top = (lean, 0, height)
    branch("conifer leader", [(0, 0, 0), (lean * 0.2, 0.01, height * 0.35), (lean * 0.6, 0, height * 0.7), top], [0.21, 0.15, 0.08, 0.008], m["bark"], 12)
    for tier in range(tiers):
        t = tier / (tiers - 1)
        h = base + (height - base - 0.28) * t
        r = radius * (1 - 0.8 * t ** 1.05) * R.uniform(0.94, 1.06)
        count = 8 if t < 0.55 else 6
        x0 = lean * h / height
        for j in range(count):
            a = j * TAU / count + tier * 0.61 + R.uniform(-0.1, 0.1)
            if bare and R.random() < bare * (1 - t):
                continue
            reach = r * R.uniform(0.86, 1.1)
            tone = mats[2] if (j + tier) % 4 == 0 else mats[tier % 2]
            sag = -0.10 - 0.10 * (1 - t)
            tip = (x0 + math.cos(a) * reach, math.sin(a) * reach, h + sag)
            branch("needle bough", [(x0, 0, h + 0.12), (x0 + (tip[0] - x0) * 0.5, tip[1] * 0.5, h + 0.05), tip], [0.045, 0.025, 0.006], m["bark"], 7)
            for k in range(3):
                s = 0.12 + k * 0.24
                p = (x0 + (tip[0] - x0) * s, tip[1] * s, h + 0.11 - 0.16 * s)
                for side in (-1, 1):
                    frond("needle fan", p, a + side * (0.62 - 0.12 * k), reach * (0.66 - 0.08 * k), reach * 0.16 * needles, tone)
            start = (x0 + (tip[0] - x0) * 0.6, tip[1] * 0.6, h + 0.05)
            frond("needle tip", start, a, reach * 0.47, reach * 0.13 * needles, mats[2] if j % 2 else tone)
            if snow:
                # Snow lies on the outer half of a bough and leaves its dark underside visible.
                s = R.uniform(0.34, 0.5)
                p = (x0 + (tip[0] - x0) * s, tip[1] * s, h + 0.15 - 0.10 * s)
                frond("snow on bough", p, a + R.uniform(-0.2, 0.2), reach * R.uniform(0.5, 0.62), reach * 0.17, snow)
    for j in range(7):
        a = j * 2.4
        tip = (top[0] + math.cos(a) * 0.11, math.sin(a) * 0.11, height - 0.18)
        blade("needle crown", [(top[0], 0, height - 0.38), tip, (top[0], 0, height + 0.1)], [0.03, 0.06, 0], snow if snow and j % 2 else mats[2 if j % 3 else 1])


# Bark and ground ---------------------------------------------------------------------------------

def bark_seams(trunk, radii, mat, count=9, width=0.009):
    for j in range(count):
        a = j * TAU / count + R.uniform(-0.12, 0.12)
        points = [(p[0] + math.cos(a + 0.1 * i) * r, p[1] + math.sin(a + 0.1 * i) * r, p[2]) for i, (p, r) in enumerate(zip(trunk, radii))]
        fissure("bark seam", points, mat, width)


def pale_bark(trunk, radii, mat, count=20):
    """The dark crossways marks of birch bark, on the sides the camera can see."""
    for _ in range(count):
        i = R.randrange(len(trunk) - 1)
        t, a = R.random(), R.uniform(-2.5, 0.9)
        p, r = Vector(trunk[i]).lerp(Vector(trunk[i + 1]), t), radii[i] + (radii[i + 1] - radii[i]) * t
        width = R.uniform(0.2, 0.55)
        points = [(p.x + math.cos(a + w) * (r + 0.002), p.y + math.sin(a + w) * (r + 0.002), p.z) for w in (-width, 0, width)]
        blade("birch mark", points, [0.004, R.uniform(0.012, 0.024), 0.003], mat)


def grass_tuft(x, y, mats, blades=9, height=0.2, lean=0.09):
    for i in range(blades):
        a, h = i * 2.4 + R.uniform(-0.3, 0.3), height * R.uniform(0.65, 1.1)
        dx, dy = math.cos(a) * lean, math.sin(a) * lean
        blade("grass blade", [(x, y, 0), (x + dx * 0.4, y + dy * 0.4, h * 0.65), (x + dx, y + dy, h)], [0.012, 0.016, 0], mats[i % len(mats)])


def drifts(snow, radius, size=0.13):
    """Small heaps of snow between the roots. Starting places are green even in winter, so no wide bank."""
    for x, y, _ in around(9, radius, turn=0.3):
        reach, s = R.uniform(0.62, 0.98), size * R.uniform(0.6, 1.15)
        for shift in (0, 1, 2):
            dx, dy = R.uniform(-0.9, 0.9) * s, R.uniform(-0.9, 0.9) * s
            part = s * (1, 0.72, 0.55)[shift]
            C.uv("heap of snow", (x * reach + dx, y * reach + dy, 0), (part * 1.15, part, part * 0.5), snow, 20, 12)


def snow_cap(rock, snow):
    """Follows the shoulders and the top of one boulder."""
    rings = [[v.co + rock.location for v in rock.data.vertices[start:start + 7]] for start in (14, 21)]
    middle = sum(rings[1], Vector()) / 7
    verts, faces = [], []
    for shoulder, top in zip(*rings):
        sag = R.uniform(0.35, 0.7)
        edge = top.lerp(shoulder, sag)
        out = Vector((edge.x - middle.x, edge.y - middle.y, 0)).normalized()
        verts += [tuple(edge + out * 0.012), tuple(edge + out * 0.035 + UP * 0.05), tuple(top + out * 0.02 + UP * 0.055)]
    verts.append(tuple(middle + UP * 0.08))
    for i in range(7):
        a, b = i * 3, (i + 1) % 7 * 3
        faces += [(a, b, b + 1, a + 1), (a + 1, b + 1, b + 2, a + 2), (a + 2, b + 2, 21)]
    cap = C.mesh("snow cap", verts, faces, snow)
    for face in cap.data.polygons:
        face.use_smooth = True


def ground(biome, m, radius):
    """What grows and lies at the foot of a tree, by biome."""
    if biome in ("temperate", "forest"):
        forest_floor(m, R, radius, cones=biome == "forest")
    elif biome == "desert":
        straw = [color("dry straw", "a8955a"), color("pale straw", "c4b27c"), color("dry root", "80693f")]
        for x, y, _ in around(5, radius * 1.05, turn=0.5):
            grass_tuft(x, y, straw, 8, 0.19)
        for x, y, _ in around(6, radius * 1.15):
            s = R.uniform(0.03, 0.065)
            C.uv("desert pebble", (x, y, s * 0.4), (s * 1.6, s * 1.2, s), m["stone" if R.random() < 0.5 else "stoneLight"])
    elif biome == "marsh":
        reed = [color("marsh blade", "6f8248"), color("fresh marsh blade", "92a35e")]
        seed = color("cattail head", "6b4e31")
        for i, (x, y, _) in enumerate(around(7, radius * 1.1, turn=0.2)):
            C.uv("sodden moss", (x, y, 0.0), (0.13, 0.11, 0.035), m["grassDark"])
            grass_tuft(x, y, reed, 8, 0.32, 0.11)
            if i % 3 == 0:
                branch("cattail stalk", [(x, y, 0), (x + 0.01, y, 0.3), (x + 0.03, y, 0.5)], [0.011, 0.01, 0.007], reed[0], 6)
                C.uv("cattail", (x + 0.03, y, 0.5), (0.028, 0.028, 0.08), seed)
    elif biome == "snow":
        drifts(m["snow"], radius)
        rime = [color("frosted blade", "a9b8b2"), color("cold blade", "71877f")]
        for x, y, _ in around(3, radius * 1.15, turn=4.6):
            grass_tuft(x, y, rime, 7, 0.17)
    else:
        glow, stalk = color("glowing cap", "76d8cf", emission=0.9), color("pale stalk", "9fb8b6")
        for i, (x, y, _) in enumerate(around(7, radius * 1.08, turn=4.4)):
            if i % 2:
                C.uv("cave pebble", (x, y, 0.02), (0.08, 0.06, 0.045), m["stoneDark"])
                continue
            h = R.uniform(0.10, 0.2)
            C.beam("glowcap stem", (x, y, 0), (x + 0.02, y, h), 0.02, stalk)
            C.uv("glowcap", (x + 0.02, y, h), (0.075, 0.075, 0.045), glow)


# Trees -------------------------------------------------------------------------------------------

def birch(m, biome):
    bark, mark = color("birch bark", "d8d2c2"), color("birch mark", "3d3a35")
    mats = leaves("birch", "586b2f", "86993f", "a9b75a")
    for trunk, radii, crowns in (
        ([(0.05, 0, 0), (0.12, 0.03, 1.2), (0.02, 0.05, 2.4), (0.10, 0, 3.6)], [0.15, 0.115, 0.075, 0.02],
         [((0.10, 0, 3.55), 0.46), ((-0.33, 0.12, 2.95), 0.47), ((0.48, -0.04, 2.8), 0.49), ((0.0, -0.4, 2.45), 0.46), ((0.14, 0.42, 2.55), 0.44)]),
        ([(-0.06, 0.05, 0), (-0.36, 0.0, 0.9), (-0.58, -0.05, 1.7), (-0.66, 0, 2.4)], [0.11, 0.085, 0.055, 0.015],
         [((-0.68, 0, 2.38), 0.44), ((-0.9, -0.2, 1.95), 0.36)]),
    ):
        branch("birch stem", trunk, radii, bark, 12)
        pale_bark(trunk, radii, mark)
        boughs(trunk, [Vector(p) - UP * 0.15 for p, _ in crowns], bark, 0.045, 0.62)
        for p, size in crowns:
            foliage("birch crown", p, (size, size, size * 0.86), mats, 105, 0.22, droop=1.1, floor=-0.6)
    E.roots(dict(m, bark=bark, barkLight=bark), 0.42)
    ground(biome, m, 0.52)


def beech(m, biome):
    bark = color("beech bark", "7f7a68")
    mats = leaves("beech", "2f5432", "4d7a40", "739a52")
    trunk, radii = [(0, 0, 0), (0.05, 0, 0.8), (-0.04, 0.02, 1.6), (0, 0, 2.9)], [0.27, 0.2, 0.16, 0.05]
    E.roots(dict(m, bark=bark, barkLight=bark), 0.72)
    branch("beech trunk", trunk, radii, bark, 14)
    tiers = [(5, 0.70, 1.75, 0.55), (5, 0.62, 2.35, 0.55), (4, 0.42, 2.95, 0.52), (1, 0, 3.4, 0.5)]
    tips = [(x, y, h, s) for n, r, h, s in tiers for x, y, _ in around(n, r, turn=h)]
    boughs(trunk, [(x, y, h - 0.15) for x, y, h, _ in tips], bark, 0.075, 0.35)
    for x, y, h, s in tips:
        foliage("beech crown", (x, y, h), (s, s, s * 0.7), mats, 95, 0.25, droop=0.8)
    ground(biome, m, 0.6)


def hawthorn(m, biome):
    mats = leaves("hawthorn", "33583f", "4f7a4e", "6d9558")
    bloom = [color("shaded blossom", "cbbfae"), color("blossom", "efe6d8"), color("rose blossom", "e8c4bb")]
    trunk, radii = [(0, 0, 0), (-0.14, 0, 0.5), (0.06, 0.05, 1.0), (0.02, 0, 1.7)], [0.23, 0.18, 0.14, 0.06]
    E.roots(m, 0.6)
    branch("twisted hawthorn trunk", trunk, radii, m["bark"], 12)
    bark_seams(trunk, radii, m["barkLight"], 7)
    crowns = [(x, y, 1.6, 0.56) for x, y, _ in around(5, 0.68, turn=0.4)] + [(x, y, 2.1, 0.55) for x, y, _ in around(3, 0.36, turn=1)] + [(0, 0, 2.5, 0.5)]
    boughs(trunk, [(x, y, h - 0.2) for x, y, h, _ in crowns], m["bark"], 0.075, 0.4)
    for x, y, h, s in crowns:
        foliage("hawthorn crown", (x, y, h), (s, s, s * 0.78), mats, 90, 0.22)
        foliage("hawthorn blossom", (x, y, h + 0.03), (s * 1.03, s * 1.03, s * 0.82), bloom, 30, 0.13, slim=0.55, floor=0.0, core=False)
    ground(biome, m, 0.52)


def elder_oak(m, biome):
    mats = leaves("elder oak", "1f463a", "2f6148", "4f7f50")
    trunk = [(0, 0, 0.1), (0.12, 0, 0.55), (0.05, 0.05, 1.05), (-0.12, 0.06, 1.6), (-0.05, 0, 2.6)]
    radii = [0.42, 0.34, 0.29, 0.25, 0.08]
    E.roots(m, 1.02)
    branch("elder oak trunk", trunk, radii, m["bark"], 16)
    bark_seams(trunk, radii, m["barkLight"], 12, 0.011)
    for x, y, a in around(6, 0.40, turn=2.7):
        C.uv("moss on root", (x, y, 0.2), (0.15, 0.13, 0.08), m["moss"])
    tips = [(math.cos(i * 2.4) * r, math.sin(i * 2.4) * r, h) for i, (r, h) in enumerate([(1.0, 1.95), (0.92, 2.2), (1.02, 2.05), (0.85, 2.5), (0.95, 1.9), (0.62, 2.9), (0.55, 2.8)])]
    boughs(trunk, tips, m["bark"], 0.14, 0.45)
    for tip in tips + [(0, 0, 3.25)]:
        leafy_cluster("elder oak crown", tip, 0.72, mats, R, count=170, proportions=(1.1, 1.08, 0.8), leaf_scale=0.4)
    ground(biome, m, 0.72)


def spruce(m, biome):
    conifer(m, 4.4, 0.86, 12, leaves("spruce", "2c5245", "3b6650", "648a5c"), base=0.62, needles=1.05)
    E.roots(m, 0.5)
    ground(biome, m, 0.5)


def cedar(m, biome):
    """Tall bare trunk with flat shelves of foliage."""
    bark, light = color("cedar bark", "6e4632"), color("cedar bark light", "94664a")
    mats = leaves("cedar", "2b4f3c", "42694a", "6c8d55")
    trunk, radii = [(0, 0, 0), (0.05, 0, 1.3), (-0.05, 0.03, 2.8), (0.03, 0, 4.4)], [0.3, 0.19, 0.12, 0.02]
    E.roots(dict(m, bark=bark, barkLight=light), 0.78)
    branch("cedar trunk", trunk, radii, bark, 14)
    bark_seams(trunk[:3], radii[:3], light, 10, 0.012)
    for i, (h, r) in enumerate([(1.75, 0.86), (2.2, 0.74), (2.7, 0.84), (3.15, 0.62), (3.6, 0.58), (4.0, 0.4), (4.35, 0.24)]):
        for k in range(3 if i < 5 else 2):
            a = i * 1.25 + k * TAU / (3 if i < 5 else 2)
            x, y = math.cos(a) * r * 0.72, math.sin(a) * r * 0.72
            branch("cedar shelf limb", [(0, 0, h - 0.18), (x * 0.6, y * 0.6, h - 0.09), (x, y, h)], [0.06, 0.04, 0.015], bark, 8)
            foliage("cedar shelf", (x, y, h + 0.02), (r * 0.62, r * 0.62, 0.17), mats, 62, 0.25, droop=0.35, slim=0.3, floor=-0.2)
    ground(biome, m, 0.6)


def maple(m, biome):
    mats = leaves("maple", "8a4d1f", "bd7a2c", "d8a548")
    trunk, radii = [(0, 0, 0.05), (-0.06, 0, 0.7), (0.05, 0.03, 1.4), (0, 0, 2.6)], [0.27, 0.21, 0.17, 0.05]
    E.roots(m, 0.75)
    branch("maple trunk", trunk, radii, m["bark"], 14)
    bark_seams(trunk, radii, m["barkLight"], 9)
    tips = [(math.cos(i * 2.4) * r, math.sin(i * 2.4) * r, h) for i, (r, h) in enumerate([(0.72, 1.8), (0.7, 2.05), (0.74, 1.9), (0.55, 2.55), (0.6, 2.4), (0.25, 3.0)])]
    boughs(trunk, tips, m["bark"], 0.1, 0.4)
    for tip in tips:
        leafy_cluster("maple crown", tip, 0.6, mats, R, count=130, proportions=(1.05, 1.05, 1.0), leaf_scale=0.44)
    ground(biome, m, 0.6)
    for x, y, a in around(9, 0.75, turn=0.2):
        x, y = x * R.uniform(0.9, 1.4), y * R.uniform(0.9, 1.4)
        blade("fallen maple leaf", [(x - 0.06, y, 0.01), (x, y, 0.03), (x + 0.06, y + 0.02, 0.012)], [0.01, 0.045, 0], mats[1 + (a > 3)])


def alder(m, biome):
    """Several slim leaning stems under small dark crowns."""
    bark = color("alder bark", "5a5240")
    mats = leaves("alder", "34523a", "527248", "7c9558") if biome == "marsh" else leaves("alder", "36573a", "567a45", "83a05a")
    for i, (x, y, h, s) in enumerate([(0.55, 0.1, 2.9, 0.52), (-0.45, 0.35, 3.3, 0.52), (0.0, -0.5, 2.5, 0.5), (-0.62, -0.35, 2.2, 0.42)]):
        trunk, radii = [(x * 0.15, y * 0.15, 0), (x * 0.4, y * 0.4, h * 0.4), (x * 0.8, y * 0.8, h * 0.75), (x, y, h)], [0.12, 0.09, 0.06, 0.02]
        branch("alder stem", trunk, radii, bark, 10)
        bark_seams(trunk, radii, m["barkLight"], 5, 0.006)
        foliage("alder top", (x, y, h), (s, s, s * 0.75), mats, 95, 0.23, droop=0.7, floor=-0.5)
        side = (x * 0.8 + 0.3 * math.cos(i * 2), y * 0.8 + 0.3 * math.sin(i * 2), h - 0.68)
        boughs(trunk, [side], bark, 0.035, 0.6)
        foliage("alder side crown", side, (s * 0.72, s * 0.72, s * 0.5), mats, 60, 0.21, droop=0.7, floor=-0.5)
    E.roots(dict(m, bark=bark), 0.5)
    ground(biome, m, 0.55)


def acacia(m, biome):
    bark, light = color("acacia bark", "6b5038"), color("acacia bark light", "94714c")
    mats = leaves("acacia", "4f5c2c", "76843c", "99a355")
    E.roots(dict(m, bark=bark, barkLight=light), 0.55)
    trunk, radii = [(0, 0, 0), (0.10, 0, 0.6), (0.02, 0, 1.1)], [0.2, 0.15, 0.13]
    branch("acacia trunk", trunk, radii, bark, 12)
    bark_seams(trunk, radii, light, 7)
    for i, (x, y, h, s) in enumerate([(0.85, 0.1, 2.35, 0.78), (-0.75, 0.4, 2.65, 0.8), (-0.15, -0.8, 2.25, 0.72), (0.1, 0.85, 2.5, 0.66), (0.05, 0.0, 2.95, 0.7)]):
        middle = (x * 0.5, y * 0.5, 1.1 + (h - 1.1) * 0.42)
        branch("acacia limb", [(0.02, 0, 1.0), middle, (x, y, h - 0.05)], [0.095, 0.06, 0.02], bark, 9)
        for side in (-0.7, 0.7):
            branch("acacia fork", [middle, (x * 0.8 + math.cos(i + side) * 0.25, y * 0.8 + math.sin(i + side) * 0.25, h - 0.06)], [0.04, 0.012], light, 7)
        # The umbrella: thin, flat and dense above, open below.
        foliage("acacia umbrella", (x, y, h), (s, s, 0.2), mats, 120, 0.19, droop=0.25, slim=0.4, floor=-0.1)
    ground(biome, m, 0.5)


def palm(m, biome):
    bark, scar = color("palm bark", "8d6f4a"), color("palm scar", "5d4630")
    green = [color("palm leaf shade", "47652f"), color("palm leaf", "6a8a3d"), color("palm leaf light", "8fa851")]
    dry, date = color("dry palm leaf", "a88b52"), color("date cluster", "b06a2c")
    for x, y, h, size in ((0.42, 0.18, 3.3, 1.0), (-0.52, -0.42, 2.25, 0.8)):
        points = [(x * 0.2, y * 0.2, 0), (x * 0.45, y * 0.45, h * 0.35), (x * 0.8, y * 0.8, h * 0.7), (x, y, h)]
        radii = [0.19 * size, 0.125 * size, 0.105 * size, 0.09 * size]
        branch("palm trunk", points, radii, bark, 12)
        for k in range(1, round(h * 5.2)):
            t = k / (h * 5.2) * 3
            i = min(2, int(t))
            p, r = Vector(points[i]).lerp(Vector(points[i + 1]), t - i), radii[i] + (radii[i + 1] - radii[i]) * (t - i)
            C.cone("palm ring", tuple(p), r * 1.17, r * 1.02, 0.05, scar if k % 2 else bark, 12)
        for k in range(17):
            layer = k % 3
            a = k * 2.399 + R.uniform(-0.15, 0.15)
            length = size * (1.22, 1.12, 0.85)[layer] * R.uniform(0.92, 1.08)
            lift = (0.02, 0.30, 0.62)[layer] * size
            fall = (0.62, 0.40, 0.08)[layer] * size
            spine = []
            for s in (0, 0.25, 0.5, 0.75, 1):
                spine.append(Vector((x + math.cos(a) * length * s, y + math.sin(a) * length * s, h + lift * math.sin(math.pi * min(1, s * 0.9)) - fall * s * s)))
            mat = green[(k + layer) % 3]
            C.curve("palm rib", [tuple(p) for p in spine], 0.016, dry)
            side = Vector((-math.sin(a), math.cos(a), 0))
            for n in range(11):
                s = 0.12 + n * 0.082
                i = min(3, int(s * 4))
                p = spine[i].lerp(spine[i + 1], s * 4 - i)
                ahead = (spine[i + 1] - spine[i]).normalized()
                reach = 0.36 * size * math.sin(math.pi * (0.16 + 0.78 * s)) + 0.05
                for sign in (-1, 1):
                    tip = p + side * sign * reach + ahead * reach * 0.75 - UP * reach * 0.28
                    blade("palm leaflet", [tuple(p), tuple(p.lerp(tip, 0.45) + UP * 0.025), tuple(tip)], [0.018, 0.034, 0], mat)
        for k in range(3):
            a = 4.4 + k * 0.9
            for n in range(7):
                C.uv("dates", (x + math.cos(a) * 0.17 + R.uniform(-0.05, 0.05), y + math.sin(a) * 0.17 + R.uniform(-0.05, 0.05), h - 0.1 - n * 0.035), (0.035, 0.035, 0.045), date, 12, 8)
    ground(biome, m, 0.42)


def olive(m, biome):
    bark, light = color("olive bark", "786a52"), color("olive bark light", "a39272")
    mats = leaves("olive", "55614a", "7e8b68", "a5ad88")
    E.roots(dict(m, bark=bark, barkLight=light), 0.78)
    for turn in (0, 2.2, 4.1):
        # Two or three grown-together stems make the hollow, twisted trunk.
        points = [(math.cos(turn) * 0.16, math.sin(turn) * 0.16, 0), (math.cos(turn + 1.1) * 0.13, math.sin(turn + 1.1) * 0.13, 0.55), (math.cos(turn + 2.1) * 0.12, math.sin(turn + 2.1) * 0.12, 1.05), (math.cos(turn + 2.6) * 0.42, math.sin(turn + 2.6) * 0.42, 1.65)]
        branch("twisted olive stem", points, [0.21, 0.17, 0.14, 0.05], bark, 12)
        bark_seams(points, [0.21, 0.17, 0.14, 0.05], light, 6, 0.01)
    crowns = [(x, y, 1.75 + 0.2 * (i % 2), 0.55) for i, (x, y, _) in enumerate(around(6, 0.72, turn=0.2))] + [(x, y, 2.25, 0.5) for x, y, _ in around(3, 0.34, turn=1)]
    for x, y, h, s in crowns:
        foliage("olive crown", (x, y, h), (s, s, s * 0.68), mats, 115, 0.2, slim=0.24, droop=0.9)
    ground(biome, m, 0.6)


def baobab(m, biome):
    bark, light = color("baobab bark", "8f7459"), color("baobab bark light", "b39877")
    mats = leaves("baobab", "4c5f30", "6f8440", "94a457")
    E.roots(dict(m, bark=bark, barkLight=light), 0.85)
    trunk, radii = [(0, 0, 0), (0.02, 0, 0.45), (0, 0.02, 1.2), (0, 0, 1.75), (0, 0, 2.0)], [0.46, 0.47, 0.42, 0.33, 0.2]
    branch("baobab trunk", trunk, radii, bark, 20)
    bark_seams(trunk[:4], radii[:4], light, 14, 0.013)
    for i in range(7):
        a = i * TAU / 7 + 0.2
        r = 0.98 if i % 2 else 0.8
        tip = (math.cos(a) * r, math.sin(a) * r, 2.55 + 0.22 * (i % 3))
        branch("baobab limb", [(math.cos(a) * 0.16, math.sin(a) * 0.16, 1.7), (tip[0] * 0.55, tip[1] * 0.55, 2.2), tip], [0.15, 0.08, 0.025], bark, 9)
        foliage("baobab tuft", tip, (0.42, 0.42, 0.22), mats, 58, 0.2, droop=0.5, floor=-0.2)
        limbs(tip, (math.cos(a + 0.8), math.sin(a + 0.8), 0.7), 0.3, 0.022, 1, bark)
    foliage("baobab top", (0, 0, 2.85), (0.5, 0.5, 0.24), mats, 70, 0.2, droop=0.5, floor=-0.2)
    ground(biome, m, 0.72)


def willow(m, biome):
    mats = leaves("willow", "4c6337", "728a47", "9bac62")
    bark = color("willow bark", "62553f")
    trunk, radii = [(0, 0, 0), (0.12, 0, 0.7), (-0.04, 0.02, 1.5), (0, 0, 2.3)], [0.32, 0.24, 0.2, 0.09]
    E.roots(dict(m, bark=bark), 0.8)
    branch("willow trunk", trunk, radii, bark, 14)
    bark_seams(trunk, radii, m["barkLight"], 10)
    foliage("willow dome", (0, 0, 2.62), (0.95, 0.95, 0.62), mats, 210, 0.27, droop=1.4, slim=0.24, floor=-0.2)
    # Long hanging strands, shorter at the front so that the trunk stays in sight.
    for k in range(58):
        a = k * 2.399
        r = R.uniform(0.86, 1.04) if k % 3 else R.uniform(0.6, 0.8)
        x, y = math.cos(a) * r, math.sin(a) * r
        front = (x - y) / 1.42 * 0 + max(0, (math.cos(a) * 0.5 - math.sin(a) * 0.5))
        z = 2.62 + 0.1 * math.sin(k)
        length = R.uniform(1.25, 1.75) - front * 1.0
        steps = max(4, round(length / 0.13))
        sway = R.uniform(-0.1, 0.1)
        points = [(x * (1 + 0.16 * math.sin(math.pi * j / steps * 0.7)) + sway * j / steps, y * (1 + 0.16 * math.sin(math.pi * j / steps * 0.7)), z - length * j / steps) for j in range(steps + 1)]
        C.curve("willow whip", [points[0], points[steps // 2], points[-1]], 0.008, mats[0])
        for j, p in enumerate(points[1:]):
            for side in (-1, 1):
                b = a + side * 1.25 + j * 0.3
                tip = (p[0] + math.cos(b) * 0.10, p[1] + math.sin(b) * 0.10, p[2] - 0.17)
                blade("willow leaf", [p, ((p[0] + tip[0]) / 2 + math.cos(b) * 0.02, (p[1] + tip[1]) / 2 + math.sin(b) * 0.02, p[2] - 0.07), tip], [0.012, 0.036, 0], mats[(k + j // 2) % 3])
    ground(biome, m, 0.68)


def cypress(m, biome):
    """Bald cypress: a fluted, swollen foot, feathery shelves and hanging moss."""
    bark, light = color("cypress bark", "75614a"), color("cypress bark light", "9c8565")
    mats, moss = leaves("cypress", "38553c", "557548", "7f985a"), color("hanging moss", "9aa588")
    trunk, radii = [(0, 0, 0), (0, 0, 0.4), (0.03, 0, 1.1), (-0.03, 0, 2.6), (0.02, 0, 4.2)], [0.44, 0.27, 0.18, 0.11, 0.015]
    branch("cypress trunk", trunk, radii, bark, 16)
    for x, y, a in around(9, 0.62):
        branch("cypress flute", [(x * 1.25, y * 1.25, 0), (x * 0.62, y * 0.62, 0.24), (x * 0.3, y * 0.3, 1.0)], [0.02, 0.085, 0.02], light if a % 2 < 1 else bark, 8)
    for x, y, a in around(5, 0.95, turn=0.4):
        h = R.uniform(0.16, 0.34)
        branch("cypress knee", [(x, y, 0), (x + 0.02, y, h)], [0.075, 0.03], bark, 9)
    for i in range(8):
        h, r = 1.7 + i * 0.36, 0.92 - i * 0.092
        for k in range(3):
            a = i * 1.1 + k * TAU / 3
            x, y = math.cos(a) * r * 0.66, math.sin(a) * r * 0.66
            branch("cypress limb", [(0, 0, h - 0.1), (x * 1.2, y * 1.2, h)], [0.05, 0.015], bark, 8)
            foliage("cypress shelf", (x, y, h + 0.03), (r * 0.56, r * 0.56, 0.17), mats, 60, 0.22, droop=0.7, slim=0.22, floor=-0.4)
            if (i + k) % 2 == 0 and i < 6:
                for n in range(3):
                    b = a + (n - 1) * 0.3
                    mx, my, drop = math.cos(b) * r * 0.95, math.sin(b) * r * 0.95, R.uniform(0.25, 0.45)
                    blade("hanging moss", [(mx, my, h + 0.02), (mx * 1.02, my * 1.02, h - drop * 0.5), (mx, my, h - drop)], [0.03, 0.035, 0], moss)
    ground(biome, m, 0.82)


def mangrove(m, biome):
    bark, light = color("mangrove bark", "6d5140"), color("mangrove bark light", "967560")
    mats = leaves("mangrove", "255741", "3c7a50", "66995a")
    for i, (x, y, a) in enumerate(around(9, 0.82, turn=0.2)):
        top = 0.9 + 0.22 * (i % 3)
        reach = R.uniform(0.85, 1.12)
        branch("stilt root", [(x * reach, y * reach, 0), (x * 0.78 * reach, y * 0.78 * reach, top * 0.55), (x * 0.3, y * 0.3, top)], [0.045, 0.055, 0.075], light if i % 3 == 0 else bark, 9)
    trunk, radii = [(0, 0, 0.7), (0.06, 0, 1.3), (-0.05, 0, 2.0), (0, 0, 2.6)], [0.17, 0.19, 0.14, 0.05]
    branch("mangrove trunk", trunk, radii, bark, 12)
    bark_seams(trunk, radii, light, 7)
    tips = [(x, y, 2.15, 0.6) for x, y, _ in around(5, 0.68, turn=0.5)] + [(x, y, 2.62, 0.55) for x, y, _ in around(3, 0.34)] + [(0, 0, 3.0, 0.45)]
    boughs(trunk, [(x, y, h - 0.2) for x, y, h, _ in tips], bark, 0.08, 0.3)
    for x, y, h, s in tips:
        foliage("mangrove crown", (x, y, h), (s, s, s * 0.66), mats, 82, 0.27, slim=0.42, droop=0.4)
    ground(biome, m, 0.9)


def snag(m, biome):
    """A dead trunk, broken off at the top. Mossy in the marsh, bleached in the desert."""
    dry = biome == "desert"
    bark = color("weathered wood", "94795a" if dry else "6d6350")
    light = color("weathered grain", "bfa57f" if dry else "938a72")
    E.roots(dict(m, bark=bark, barkLight=light), 0.72)
    trunk, radii = [(0, 0, 0), (0.1, 0.02, 0.8), (-0.04, 0, 1.7), (0.1, 0, 2.6)], [0.27, 0.2, 0.16, 0.10]
    branch("dead trunk", trunk, radii, bark, 12)
    bark_seams(trunk, radii, light, 9, 0.011)
    for k in range(6):
        a = k * TAU / 6
        blade("splintered top", [(0.1 + math.cos(a) * 0.07, math.sin(a) * 0.07, 2.5), (0.1 + math.cos(a) * 0.06, math.sin(a) * 0.06, 2.7), (0.1 + math.cos(a) * 0.03, math.sin(a) * 0.03, 2.8 + 0.2 * (k % 3))], [0.05, 0.04, 0], light)
    for a, h, length in ((-0.5, 1.35, 0.72), (1.9, 1.7, 0.66), (3.6, 1.15, 0.6), (5.0, 2.1, 0.5), (0.7, 2.35, 0.42)):
        limbs((0, 0, h), (math.cos(a), math.sin(a), 0.62), length, 0.085, 2, bark, None, 0.7, 0.2)
    if dry:
        ground(biome, m, 0.5)
        return
    moss = leaves("snag moss", "49602f", "6d8440", "93a557")
    drape = color("hanging moss", "9aa588")
    for x, y, h, s in ((0.42, -0.22, 1.72, 0.2), (-0.2, 0.52, 2.15, 0.2), (-0.5, -0.24, 1.5, 0.2), (0.1, 0, 2.55, 0.16)):
        foliage("moss cushion", (x, y, h), (s, s, s * 0.5), moss, 40, 0.13, droop=1)
        for n in range(5):
            a = n * 1.3
            mx, my, drop = x + math.cos(a) * s * 0.8, y + math.sin(a) * s * 0.8, R.uniform(0.25, 0.5)
            blade("hanging moss", [(mx, my, h), (mx + 0.01, my, h - drop * 0.55), (mx, my, h - drop)], [0.025, 0.032, 0], drape)
    for a, h in ((-1.0, 0.7), (-0.4, 0.95), (-1.3, 1.2)):
        C.uv("shelf fungus", (math.cos(a) * 0.25, math.sin(a) * 0.25, h), (0.13, 0.13, 0.035), color("shelf fungus", "c98d4e"))
    ground(biome, m, 0.62)


def snow_pine(m, biome):
    conifer(m, 3.75, 1.06, 8, leaves("winter pine", "2f5348", "406a58", "5f8a6c"), m["snow"], base=0.66)
    E.roots(m, 0.6)
    ground(biome, m, 0.62)


def snow_spruce(m, biome):
    conifer(m, 4.45, 0.8, 12, leaves("winter spruce", "2a4a47", "3a6058", "587f70"), m["snow"], base=0.6, needles=1.1)
    E.roots(m, 0.48)
    ground(biome, m, 0.5)


def bare_birch(m, biome):
    bark, mark = color("birch bark", "d3cec2"), color("birch mark", "3d3a35")
    E.roots(dict(m, bark=bark, barkLight=bark), 0.42)
    for trunk, radii in (
        ([(0.06, 0, 0), (0.14, 0, 1.1), (0.05, 0.02, 2.1), (0.12, 0, 3.0)], [0.16, 0.125, 0.09, 0.05]),
        ([(-0.05, 0.04, 0), (-0.34, 0.02, 0.8), (-0.52, 0, 1.6), (-0.6, 0, 2.2)], [0.12, 0.09, 0.065, 0.04]),
    ):
        branch("birch stem", trunk, radii, bark, 12)
        pale_bark(trunk, radii, mark, 22)
        top = Vector(trunk[-1])
        limbs(top, (0.05, 0, 1), 0.55, radii[-1], 2, color("birch twig", "6d5747"), m["snow"], 0.6, 0.12)
        for k in range(6):
            t = 0.42 + k * 0.095
            i = min(2, int(t * 3))
            p, a = Vector(trunk[i]).lerp(Vector(trunk[i + 1]), t * 3 - i), k * 2.4
            limbs(p, (math.cos(a), math.sin(a), 0.75), 0.62 - k * 0.04, 0.045, 2, color("birch twig", "6d5747"), m["snow"], 0.55, 0.12)
    ground(biome, m, 0.5)


def larch(m, biome):
    """Keeps its golden needles into the winter, under a dusting of snow."""
    conifer(m, 4.0, 0.92, 8, leaves("larch", "8a6a2e", "ad8a3f", "c9a959"), m["snow"], base=0.85, needles=0.85, bare=0.22)
    E.roots(m, 0.55)
    ground(biome, m, 0.55)


def winter_oak(m, biome):
    trunk, radii = [(0, 0, 0.05), (-0.1, 0, 0.6), (0.03, 0.02, 1.2), (0, 0, 1.6)], [0.32, 0.25, 0.21, 0.17]
    E.roots(m, 0.85)
    branch("winter oak trunk", trunk, radii, m["bark"], 14)
    bark_seams(trunk, radii, m["barkLight"], 11, 0.011)
    rust = leaves("winter oak", "6b3f22", "8e5a2f", "a87741")
    for k in range(7):
        a = k * 2.399
        tips = limbs((0, 0, 1.15 + 0.08 * k), (math.cos(a), math.sin(a), 0.75 if k < 5 else 2.0), 0.72, 0.12, 2, m["bark"], m["snow"], 0.62, 0.2)
        for tip in tips[::3]:
            foliage("clinging leaves", tip, (0.17, 0.17, 0.12), rust, 14, 0.17, core=False)
        for tip in tips[1::4]:
            C.uv("snow in a fork", tuple(tip), (0.075, 0.065, 0.05), m["snow"])
    ground(biome, m, 0.66)


def gloomwood(m, biome):
    """A pale cave tree with sparse, faintly blue leaves."""
    bark, light = color("gloomwood bark", "8b7f78"), color("gloomwood bark light", "b3a69c")
    mats = leaves("gloomwood", "2f5a63", "4a8488", "7ab5ae")
    E.roots(dict(m, bark=bark, barkLight=light), 0.85)
    trunk, radii = [(0, 0, 0.05), (0.18, 0, 0.7), (-0.12, 0.04, 1.4), (0.08, 0, 2.1)], [0.3, 0.22, 0.18, 0.11]
    branch("gloomwood trunk", trunk, radii, bark, 14)
    bark_seams(trunk, radii, light, 10, 0.012)
    for k in range(6):
        a = k * 2.399
        for tip in limbs((0, 0, 1.3 + 0.13 * k), (math.cos(a), math.sin(a), 0.6 + k * 0.18), 0.62, 0.1, 1, bark, None, 0.7, 0.25):
            foliage("gloomwood spray", tip, (0.36, 0.36, 0.2), mats, 42, 0.2, droop=1)
    ground(biome, m, 0.66)


def sporewood(m, biome):
    """A woody trunk under layered caps, as tall as a small tree."""
    bark, light = color("sporewood bark", "7c6550"), color("sporewood bark light", "a78d70")
    cap, rim, gill = color("sporewood cap", "8a5636"), color("sporewood rim", "b98258"), color("sporewood gill", "d2bfa8")
    E.roots(dict(m, bark=bark, barkLight=light), 0.72)
    for points, radii, size in (
        ([(0, 0, 0), (0.1, 0, 0.9), (0, 0, 2.6)], [0.27, 0.18, 0.13], 0.98),
        ([(-0.05, 0.1, 0.6), (-0.6, 0.35, 1.0), (-0.72, 0.4, 1.7)], [0.12, 0.09, 0.07], 0.52),
        ([(0.05, -0.05, 0.9), (0.55, -0.35, 1.15), (0.66, -0.42, 1.55)], [0.09, 0.07, 0.06], 0.42),
    ):
        branch("sporewood stem", points, radii, bark, 14)
        bark_seams(points, radii, light, 9, 0.01)
        x, y, h = points[-1]
        C.cone("gills", (x, y, h - 0.02), size * 0.92, size * 0.35, 0.09, gill, 28).rotation_euler.x = math.pi
        C.uv("cap", (x, y, h + 0.02), (size, size, size * 0.42), cap, 28, 16)
        C.cone("cap rim", (x, y, h + 0.015), size * 1.01, size * 0.97, 0.05, rim, 28)
        for k in range(11):
            a, r = k * 2.4, size * math.sqrt((k + 0.3) / 13)
            z = h + 0.02 + size * 0.42 * math.sqrt(max(0, 1 - (r / size) ** 2))
            C.uv("cap spot", (x + math.cos(a) * r, y + math.sin(a) * r, z), (size * 0.1, size * 0.085, 0.018), gill)
    ground(biome, m, 0.62)


# Deposits ----------------------------------------------------------------------------------------

# Position, height and girth of each boulder.
ORE_LAYOUTS = [
    [(-0.3, 0.15, 1.15, 1), (0.25, 0.08, 1.5, 1), (0.02, -0.32, 0.8, 1), (0.6, 0.25, 0.55, 1), (-0.65, -0.1, 0.45, 1)],
    [(-0.12, 0.14, 1.45, 1.25), (0.42, -0.08, 0.72, 1.05), (-0.42, -0.34, 0.6, 1), (0.2, 0.52, 0.95, 0.9), (-0.68, 0.2, 0.42, 0.8)],
    [(-0.6, 0.28, 0.72, 1.05), (-0.18, 0.12, 1.05, 1.1), (0.3, -0.02, 0.92, 1.1), (0.68, -0.2, 0.5, 0.95), (-0.05, -0.42, 0.48, 0.95), (0.2, 0.5, 0.6, 0.9)],
]


def ore(m, biome, variant):
    """Dark host rock with bright ore chips and flat veins, whatever the biome."""
    host = [m["host"], m["hostLight"], m["hostDark"]]
    for i, (x, y, h, girth) in enumerate(ORE_LAYOUTS[variant]):
        o = E.rock("split mineral rock", (x, y, 0), (0.35 * girth, 0.3 * girth, h), host[i % 3])
        for face in list(o.data.polygons)[8:15:2]:
            a, b, c = [o.data.vertices[v].co.copy() + o.location for v in list(face.vertices)[:3]]
            lift = (b - a).cross(c - a).normalized() * 0.004
            outline = [(0.15, 0.15), (0.43, 0.19), (0.50, 0.10), (0.75, 0.11), (0.73, 0.2), (0.50, 0.22), (0.44, 0.33), (0.15, 0.27)]
            C.mesh("flush ore vein", [a + (b - a) * u + (c - a) * v + lift for u, v in outline], [(0, 1, 6, 7), (1, 2, 5, 6), (2, 3, 4, 5)], m["ore"])
        for k in range(2):
            E.rock("ore shard", (x + 0.14 * k, y - 0.20 * girth, h * 0.15), (0.10, 0.08, 0.24), m["ore"]).rotation_euler.y = 0.25 * (k + 1)
        for j in range(3):
            a = j * 2.2 + i
            E.rock("exposed ore", (x + math.cos(a) * 0.2 * girth, y + math.sin(a) * 0.2 * girth, h * (0.17 + j * 0.13)), (0.07, 0.055, min(0.17, h * 0.3)), m["ore"])
        if biome == "snow":
            snow_cap(o, m["snow"])
    rubble(m, biome, 0.8)


def rubble(m, biome, radius):
    for j in range(9):
        a, s = j * 2.4 + R.uniform(-0.2, 0.2), R.uniform(0.05, 0.085)
        E.rock("fallen chip", (math.cos(a) * radius * R.uniform(0.9, 1.1), math.sin(a) * radius * 0.86, 0), (s, s * 0.8, s * 1.2), m["host" if j % 3 else "hostLight"])
    feet(m, biome, radius)


def feet(m, biome, radius):
    if biome in ("temperate", "forest"):
        weathered_stone(m, R, radius * 1.02)
        if biome == "forest":
            for x, y, _ in around(5, radius * 0.62, turn=4.2):
                C.uv("moss on stone", (x, y, 0.12), (0.17, 0.14, 0.09), m["moss"])
    elif biome == "desert":
        straw = [color("dry straw", "a8955a"), color("pale straw", "c4b27c")]
        for x, y, _ in around(3, radius * 1.05, turn=4.4):
            grass_tuft(x, y, straw, 7, 0.17)
    elif biome == "marsh":
        for x, y, _ in around(5, radius, turn=4.0):
            C.uv("sodden moss", (x, y, 0.0), (0.15, 0.12, 0.035), m["grassDark"])
            grass_tuft(x, y, [color("marsh blade", "6f8248"), color("fresh marsh blade", "92a35e")], 7, 0.24)
    elif biome == "snow":
        drifts(m["snow"], radius, 0.1)
    else:
        for x, y, _ in around(3, radius, turn=4.6):
            C.cone("stalagmite", (x, y, 0.12), 0.09, 0.008, 0.26, m["hostLight"], 12)


# Turn, distance, height and thickness of each crystal.
CRYSTAL_LAYOUTS = [
    None,
    [(0.4, 0.0, 1.28, 0.17), (1.9, 0.30, 0.74, 0.12), (3.3, 0.34, 0.92, 0.125), (4.7, 0.36, 0.6, 0.12), (5.8, 0.40, 0.8, 0.11), (2.6, 0.55, 0.42, 0.09), (0.7, 0.56, 0.46, 0.09)],
    [(0.0, 0.34, 0.95, 0.15), (3.1, 0.34, 1.06, 0.14), (1.6, 0.16, 0.72, 0.13), (4.7, 0.30, 0.55, 0.13), (0.5, 0.62, 0.52, 0.10), (3.7, 0.62, 0.58, 0.10), (5.5, 0.55, 0.36, 0.09), (2.4, 0.60, 0.38, 0.09)],
]


def crystal(m, biome, variant):
    """Six-sided violet spires, always taller than the rock they grow from."""
    faces_of = [color("amethyst", "9675cc", roughness=0.28), color("amethyst light", "c3a4ef", roughness=0.3), color("amethyst shade", "684c99", roughness=0.35)]
    for i, (a, r, h, radius) in enumerate(CRYSTAL_LAYOUTS[variant]):
        x, y = math.cos(a) * r, math.sin(a) * r
        host = E.rock("crystal host rock", (x, y, 0), (0.27, 0.23, 0.2 + 0.05 * (i % 2)), m["host" if i % 2 else "hostDark"])
        verts = []
        for z, share, shift in ((0, 0.84, 0), (h * 0.7, 1, 0.02), (h * 0.9, 0.54, 0.035)):
            verts += [(math.cos(k * TAU / 6) * radius * share + shift, math.sin(k * TAU / 6) * radius * share, z) for k in range(6)]
        verts.append((0.05, 0, h))
        faces = [tuple(range(5, -1, -1))] + [(12 + k, 12 + (k + 1) % 6, 18) for k in range(6)]
        faces += [(row * 6 + k, row * 6 + (k + 1) % 6, row * 6 + 6 + (k + 1) % 6, row * 6 + 6 + k) for row in range(2) for k in range(6)]
        obj = C.mesh("terminated crystal", verts, faces, faces_of[0])
        for mat in faces_of[1:]:
            obj.data.materials.append(mat)
        for face in obj.data.polygons:
            face.material_index = (face.index + i) % 3
        obj.location, tilt = (x, y, 0.08), min(0.4, r * 0.62)
        obj.rotation_euler = (-math.sin(a) * tilt, math.cos(a) * tilt, a * 0.7)
        if biome == "snow":
            snow_cap(host, m["snow"])
    for j in range(8):
        a = j * 2.4
        E.rock("crystal splinter", (math.cos(a) * 0.68, math.sin(a) * 0.58, 0.01), (0.045, 0.036, 0.12), faces_of[j % 3])
    feet(m, biome, 0.72)


def spent(m, biome):
    """A worked-out ore deposit: a low ring of split stone without any bright ore."""
    for j in range(11):
        a, r = j * 2.399, 0.16 + 0.5 * math.sqrt(j / 11)
        s = R.uniform(0.13, 0.22) * (1.15 - 0.35 * j / 11)
        o = E.rock("split waste rock", (math.cos(a) * r, math.sin(a) * r * 0.9, 0), (s, s * 0.85, s * R.uniform(0.6, 1.0)), [m["host"], m["hostLight"], m["hostDark"]][j % 3])
        if biome == "snow" and j % 2:
            snow_cap(o, m["snow"])
    rubble(m, biome, 0.66)


def stump(m, biome, bark="59472c", light="87704a", wood="be9961", size=1.0, moss=False, pale=False):
    bark, light, wood = color("stump bark", bark), color("stump bark light", light), color("stump wood", wood)
    E.roots(dict(m, bark=bark, barkLight=light), 0.55 * size)
    r = 0.26 * size
    trunk, radii = [(0, 0, 0.04), (0, 0, 0.2), (0, 0.01, 0.43)], [r * 1.25, r * 1.08, r]
    branch("stump", trunk, radii, bark, 14)
    if pale:
        pale_bark(trunk, radii, color("birch mark", "3d3a35"), 9)
    else:
        bark_seams(trunk, radii, light, 9, 0.013)
    C.cone("cut wood", (0, 0.01, 0.435), r * 0.93, r * 0.93, 0.02, wood, 24)
    for share in (0.24, 0.48, 0.72):
        points = [(math.cos(a) * r * share, 0.01 + math.sin(a) * r * share, 0.448) for a in [i * TAU / 30 for i in range(31)]]
        C.curve("growth ring", points, 0.0045, light)
    # Two cut lengths beside it, so that a felled tree leaves the same mark in every biome.
    for x, y, a, length in ((0.42, -0.1, 0.9, 0.34), (0.12, -0.44, 0.35, 0.28)):
        dx, dy = math.cos(a) * length / 2, math.sin(a) * length / 2
        C.beam("cut length", (x - dx, y - dy, 0.06), (x + dx, y + dy, 0.06), 0.062 * size, bark, 12)
        for s in (-1, 1):
            C.beam("cut end", (x + dx * s, y + dy * s, 0.06), (x + dx * s * 1.04, y + dy * s * 1.04, 0.06), 0.052 * size, wood, 12)
    if moss:
        for x, y, a in around(4, r, turn=2):
            C.uv("moss on stump", (x, y, 0.3), (0.10, 0.09, 0.12), m["moss"])
    if biome == "snow":
        C.uv("snow on stump", (-0.05, 0.05, 0.45), (r * 0.72, r * 0.62, 0.07), m["snow"])
    ground(biome, m, 0.44)


# Every biome -------------------------------------------------------------------------------------

HOST = {
    "temperate": ("555e58", "6c766c", "414b47"),
    "forest": ("4c574c", "66745f", "37433b"),
    "desert": ("6e4836", "8f6248", "4c3127"),
    "marsh": ("4c5149", "646b5b", "363b36"),
    "snow": ("4d5965", "6b7a88", "38424d"),
    "cavern": ("4a4a55", "64636f", "34343e"),
}
SAVED = {"temperate-oak": "tree-oak", "temperate-pine": "tree-pine", "temperate-ore-0": "ore", "temperate-crystal-0": "crystal", "temperate-stump-oak": "stump"}
CONIFER_STUMP = dict(bark="4f3a2b", light="7d5f45", wood="c99f68")

MODELS = {
    "temperate-oak": None, "temperate-pine": None, "temperate-birch": birch, "temperate-beech": beech, "temperate-hawthorn": hawthorn,
    "temperate-stump-oak": None, "temperate-stump-pine": dict(CONIFER_STUMP), "temperate-stump-birch": dict(bark="d8d2c2", light="a89f8c", wood="dcc290", size=0.82, pale=True),
    "forest-elder-oak": elder_oak, "forest-spruce": spruce, "forest-cedar": cedar, "forest-maple": maple, "forest-alder": alder,
    "forest-stump-broad": dict(moss=True, size=1.1), "forest-stump-pine": dict(CONIFER_STUMP, moss=True),
    "desert-acacia": acacia, "desert-palm": palm, "desert-olive": olive, "desert-baobab": baobab, "desert-snag": snag,
    "desert-stump-dry": dict(bark="7a6248", light="a88a66", wood="d9bb84"), "desert-stump-palm": dict(bark="8d6f4a", light="5d4630", wood="d6bd8c", size=0.85),
    "marsh-willow": willow, "marsh-cypress": cypress, "marsh-mangrove": mangrove, "marsh-snag": snag, "marsh-alder": alder,
    "marsh-stump-wet": dict(bark="5a4d3a", light="8a785a", wood="b3935f", moss=True), "marsh-stump-cypress": dict(bark="75614a", light="9c8565", wood="c7a56f", size=1.15),
    "snow-pine": snow_pine, "snow-spruce": snow_spruce, "snow-larch": larch, "snow-birch": bare_birch, "snow-oak": winter_oak,
    "snow-stump-pine": dict(CONIFER_STUMP), "snow-stump-birch": dict(bark="d3cec2", light="a89f8c", wood="dcc290", size=0.82, pale=True),
    "cavern-gloomwood": gloomwood, "cavern-sporewood": sporewood, "cavern-stump": dict(bark="7c6f66", light="b3a69c", wood="cbb596"),
}
for _biome in HOST:
    for _n in range(2 if _biome == "cavern" else 3):
        MODELS[f"{_biome}-ore-{_n}"] = ore
    MODELS[f"{_biome}-ore-spent"] = spent
    # The first layout only exists as the saved scene of the classic crystal.
    for _n in ((0, 1, 2) if _biome == "temperate" else (1, 2)):
        MODELS[f"{_biome}-crystal-{_n}"] = crystal


def frame_of(asset):
    return STUMP if "-stump" in asset else ORE if "-ore" in asset else CRYSTAL if "-crystal" in asset else TREE


def build(asset):
    biome, model = asset.split("-")[0], MODELS[asset]
    seed = 47 + sum(map(ord, asset))
    R.seed(seed)
    E.R.seed(seed)
    C.reset_scene()
    m = E.palette()
    m["ore"] = color("ore", "e0a03c")
    m["host"], m["hostLight"], m["hostDark"] = (color(f"host {biome} {i}", value) for i, value in enumerate(HOST[biome]))
    m["snow"] = color("lying snow", "e3ebf0")
    if biome == "desert":
        m["stone"], m["stoneLight"] = color("warm stone", "a4835f"), color("cream stone", "c7ab83")
    if isinstance(model, dict):
        stump(m, biome, **model)
    elif model is spent:
        spent(m, biome)
    elif model in (ore, crystal):
        model(m, biome, int(asset[-1]))
    else:
        model(m, biome)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--biome", action="append", choices=list(HOST))
    parser.add_argument("--asset", action="append", choices=list(MODELS))
    parser.add_argument("--draft", action="store_true")
    parser.add_argument("--save", action="store_true")
    options = parser.parse_args(sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else [])
    chosen = options.asset or [asset for asset in MODELS if not options.biome or asset.split("-")[0] in options.biome]
    for name in chosen:
        width, height, anchor = frame_of(name)
        if name in SAVED:
            bpy.ops.wm.open_mainfile(filepath=str(ROOT / "scenes" / f"environment-{SAVED[name]}.blend"))
            # Some scenes were saved at their preview size, which would skip the export settings.
            bpy.context.scene.render.resolution_percentage = 100
        else:
            build(name)
            C.setup_render(width, height, anchor)
            if options.save:
                C.save(str(WORK / "scenes" / f"{name}.blend"))
        if options.draft:
            from sprite_render import prepare
            prepare(bpy.context.scene, scale=2, preview=True)
        C.render(str((WORK / "draft" if options.draft else OUT) / f"{name}.png"))
        print("rendered", name, flush=True)
