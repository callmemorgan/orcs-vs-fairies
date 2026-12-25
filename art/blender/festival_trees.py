"""One festival tree for each faction. Each returns the places and colors of its lights."""

import math

import bpy
from mathutils import Vector

import common as C
from scenery_forms import branch, frond, leafy_cluster

# Share of the upward faces that snow covers.
SNOW = {"orcs": 0.41, "fairies": 0.34, "dwarves": 0.42, "undead": 0.5, "tideborn": 0.3, "automata": 0.42}


def around(angle, radius, height):
    return Vector((math.cos(angle) * radius, math.sin(angle) * radius, height))


def bulb(point, radius, color, lights, strength=1.15):
    name = f"festival light {color}"
    material = bpy.data.materials.get(name) or C.material(name, color, 0.35, 0, strength)
    material["festival"] = True
    C.uv("festival light", point, (radius, radius, radius * 1.15), material)
    lights.append((Vector(point), color))


def ornament(point, radius, material):
    material["festival"] = True
    C.uv("ornament", point, (radius, radius, radius), material)


def gift(x, y, size, box, ribbon, angle, height=0.75):
    base = C.box("festival gift", (0, 0, size * height / 2), (size, size, size * height), box, 0.012)
    for scale in ((size * 1.03, size * 0.2, size * height * 1.03), (size * 0.2, size * 1.03, size * height * 1.03)):
        band = C.box("gift ribbon", (0, 0, 0), scale, ribbon, 0.004)
        band.parent = base
    for sign in (-1, 1):
        loop = C.uv("gift bow", (sign * size * 0.17, 0, size * (height / 2 + 0.07)), (size * 0.19, size * 0.09, size * 0.1), ribbon)
        loop.rotation_euler.y = sign * -0.5
        loop.parent = base
    base.location = (x, y, size * height / 2)
    base.rotation_euler.z = angle


def star(point, radius, material, points=5, depth=0.05, facing=-math.pi / 4):
    """A faceted star that faces the camera."""
    rim = [(math.sin(i * math.pi / points) * (radius if i % 2 == 0 else radius * 0.44), math.cos(i * math.pi / points) * (radius if i % 2 == 0 else radius * 0.44)) for i in range(points * 2)]
    vertices = [(0, -depth, 0), (0, depth, 0)] + [(x, 0, z) for x, z in rim]
    count = len(rim)
    faces = [(0, 2 + (i + 1) % count, 2 + i) for i in range(count)] + [(1, 2 + i, 2 + (i + 1) % count) for i in range(count)]
    material["festival"] = True
    shape = C.mesh("festival star", vertices, faces, material)
    shape.location = point
    shape.rotation_euler = (-0.35, 0, facing + math.pi / 2)
    return shape


def conifer(rng, needles, bark, height=2.75, spread=0.82, tiers=7, base=0.45):
    """A dense, even fir. Returns its radius at a height, for things that hang on it."""
    branch("fir trunk", [(0, 0, 0), (0.01, 0, height * 0.5), (0, 0, height * 0.97)], [0.13, 0.08, 0.01], bark, 12)
    for tier in range(tiers):
        share = tier / (tiers - 1)
        level, reach = base + (height - base - 0.32) * share, spread * (1 - share * 0.86)
        count = max(6, round(12 - 6 * share))
        for j in range(count):
            angle = j * math.tau / count + tier * 0.7
            length = reach * rng.uniform(0.92, 1.08)
            frond("fir bough", (0, 0, level + 0.16), angle, length, length * 0.27 + 0.03, needles[(j + tier) % len(needles)])
            for side in (-1, 1):
                start = around(angle, length * 0.4, level + 0.12)
                frond("fir side bough", start, angle + side * 0.55, length * 0.6, length * 0.15 + 0.02, needles[(j + tier + 1) % len(needles)])
    for j in range(6):
        frond("fir crown", (0, 0, height - 0.36), j * math.tau / 6, 0.2, 0.06, needles[j % len(needles)])
    return lambda z: spread * (1 - (z - base) / (height - base - 0.32) * 0.86) if z > base else spread


def spiral(radius_at, low, high, turns, steps, start=0.0, out=1.0):
    """Points of a garland that winds up a cone, sagging between boughs."""
    path = []
    for i in range(steps + 1):
        t = i / steps
        z = low + (high - low) * t
        path.append(around(start + t * turns * math.tau, radius_at(z) * out + 0.02, z + 0.035 * math.sin(i * 1.9)))
    return path


def string_lights(path, every, colors, lights, radius=0.045, visible_only=True):
    for i, point in enumerate(path[::every]):
        # The camera looks from +x, -y. Lights behind the tree would be wasted.
        if visible_only and point.x - point.y < -0.12:
            continue
        bulb(point, radius, colors[i % len(colors)], lights)


def orcs(rng, lights):
    """A soot-dark fir in iron hoops, with skulls, shields and a burning brazier on top."""
    needles = [C.material("war fir", "2c4a33"), C.material("war fir dark", "22392c"), C.material("war fir light", "47603a")]
    bark, iron = C.material("war bark", "4a382a"), C.material("black iron", "3c4147", 0.5, 0.75)
    bone, red = C.material("trophy bone", "ded3b2", 0.6), C.material("war cloth", "a5342b", 0.8)
    wood, gold = C.material("crate wood", "8a5d38"), C.material("dull brass", "b98a42", 0.45, 0.7)
    radius = conifer(rng, needles, bark, spread=0.86)
    for z in (0.62, 1.32, 1.98):
        r = radius(z) * 0.9
        C.curve("iron hoop", [around(i * math.tau / 28, r, z) for i in range(29)], 0.026, iron)
        for j in range(9):
            angle = j * math.tau / 9 + z
            C.beam("hoop spike", around(angle, r, z), around(angle, r + 0.15, z + 0.05), 0.026, iron, 8)
    for angle, z in ((-0.95, 0.86), (-0.1, 1.05), (-1.35, 1.6), (-0.45, 1.72)):
        point = around(angle, radius(z) * 0.98 + 0.05, z)
        C.uv("trophy skull", point, (0.085, 0.085, 0.09), bone)
        C.box("skull jaw", point + Vector((0.02, -0.02, -0.08)), (0.09, 0.09, 0.05), bone, 0.01)
        for side in (-0.4, 0.4):
            C.beam("skull horn", point + around(angle + side * 2.4, 0.06, 0.04), point + around(angle + side * 3.2, 0.16, 0.13), 0.022, bone, 8)
            C.uv("eye socket", point + around(angle + side, 0.077, 0.01), (0.02, 0.02, 0.024), iron)
    for angle, z in ((-0.55, 0.78), (-1.5, 1.02), (0.12, 1.55), (-0.85, 2.05)):
        point = around(angle, radius(z) + 0.03, z)
        shield = C.cone("war shield", point, 0.12, 0.1, 0.035, red, 20)
        shield.rotation_euler = (0, 1.15, angle)
        boss = C.uv("shield boss", point + around(angle, 0.03, 0.01), (0.045, 0.045, 0.045), gold)
        boss["trophy"] = True
    string_lights(spiral(radius, 0.55, 2.35, 3.4, 60, 0.4), 2, ["ff9a3c", "ff5a2e", "ffc24a"], lights)
    C.cone("brazier bowl", (0, 0, 2.72), 0.06, 0.2, 0.15, iron, 16)
    for j in range(5):
        C.beam("brazier spike", around(j * math.tau / 5, 0.17, 2.76), around(j * math.tau / 5, 0.24, 2.92), 0.018, iron, 8)
    flame = C.material("festival flame", "ff7a1f", 0.5, 0, 1.3)
    core = C.material("festival flame core", "ffd465", 0.5, 0, 1.5)
    flame["festival"] = core["festival"] = True
    for j in range(5):
        angle = j * math.tau / 5 + 0.4
        C.cone("brazier flame", around(angle, 0.075, 2.92 + 0.03 * (j % 2)), 0.07, 0, 0.3, flame, 12)
    C.cone("brazier flame core", (0, 0, 2.98), 0.09, 0, 0.42, core, 12)
    lights.append((Vector((0, 0, 2.98)), "ff9a3c"))
    # Powder kegs and a crate instead of parcels.
    for x, y, s in ((0.62, -0.36, 0.15), (0.38, -0.66, 0.13)):
        C.cone("festive keg", (x, y, s * 1.15), s, s, s * 2.3, wood, 18)
        for z in (0.5, 1.8):
            C.cone("keg hoop", (x, y, s * z), s * 1.05, s * 1.05, 0.04, iron, 18)
    gift(0.12, -0.86, 0.27, C.material("ox hide", "6f3a2c"), C.material("bone cord", "e4d9b8"), 0.4)
    gift(0.88, 0.02, 0.24, red, gold, 0.9)


def fairies(rng, lights):
    """A pale tree in winter bloom, wound with ribbon and hung with glowing fruit."""
    bark = C.material("silver bark", "c9c6d6", 0.6)
    leaves = [C.material("mint leaf dark", "3f8a7c"), C.material("mint leaf", "62b59b"), C.material("mint leaf light", "a4ddc0")]
    petals = [C.material("petal", "f3a9d6"), C.material("petal light", "ffd9ef"), C.material("petal deep", "b98cf0")]
    ribbon, gold = C.material("court ribbon", "b56ee0", 0.5), C.material("court gold", "f0c868", 0.35, 0.6)
    trunk = [(0, 0, 0), (0.1, -0.03, 0.42), (-0.04, 0.04, 0.88), (0.06, 0, 1.35), (0, 0, 1.9)]
    branch("winter bloom trunk", trunk, [0.21, 0.13, 0.105, 0.085, 0.04], bark, 14)
    for j in range(7):
        angle = j * math.tau / 7
        branch("winter bloom root", [(0, 0, 0.18), around(angle, 0.24, 0.07), around(angle, 0.46, 0.01)], [0.09, 0.05, 0.008], bark, 8)
    crowns = [(around(-0.8, 0.46, 1.38), 0.44), (around(0.75, 0.48, 1.52), 0.42), (around(2.3, 0.44, 1.62), 0.42), (around(3.9, 0.44, 1.42), 0.42), (Vector((0, 0, 2.02)), 0.5), (Vector((0.02, 0, 2.38)), 0.3)]
    for index, (center, size) in enumerate(crowns):
        branch("winter bloom limb", [(0.02, 0, 0.95 + index * 0.08), center * 0.55 + Vector((0, 0, 0.5)), center], [0.06, 0.04, 0.012], bark, 8)
        leafy_cluster("winter bloom crown", center, size, leaves, rng, count=70, leaf_scale=0.52)
        for k in range(11):
            angle = k * 2.399
            spot = center + around(angle, size * (0.3 + 0.075 * k), size * 0.42 - k * 0.022)
            for petal in range(5):
                C.uv("winter blossom", spot + around(petal * math.tau / 5, 0.05, 0), (0.046, 0.046, 0.02), petals[(k + index) % 3])
            ornament(spot + Vector((0, 0, 0.014)), 0.02, gold)
    colors = ["ffd66b", "ff9ede", "9dffd9"]
    drops = [(-1.35, 0.55, 1.02), (-0.85, 0.74, 1.12), (-0.35, 0.62, 0.98), (0.15, 0.72, 1.2), (0.6, 0.6, 1.12), (-1.9, 0.62, 1.16), (-0.6, 0.34, 0.86), (-0.75, 0.62, 1.72), (0.1, 0.52, 1.88), (-1.5, 0.52, 1.82)]
    for i, (angle, r, z) in enumerate(drops):
        point = around(angle, r, z)
        C.beam("silk thread", point, point + Vector((0, 0, 0.26)), 0.007, gold, 6)
        C.cone("lantern cap", point + Vector((0, 0, 0.075)), 0.045, 0.012, 0.04, gold, 12)
        bulb(point, 0.066, colors[i % 3], lights)
    C.curve("winding court ribbon", [around(0.3 + i * 0.52, 0.2 - i * 0.005, 0.1 + i * 0.062) for i in range(18)], 0.026, ribbon)
    crystal = C.material("festival crystal", "ffdc84", 0.3, 0, 0.8)
    star((0, 0, 2.86), 0.24, crystal, 6)
    lights.append((Vector((0, 0, 2.86)), "fff0b0"))
    cap, stem = C.material("toadstool", "e06a9a", 0.4), C.material("toadstool stem", "f1e8d6")
    for angle, r, h in ((-1.2, 0.6, 0.17), (-0.2, 0.62, 0.21), (-0.75, 0.74, 0.12), (0.5, 0.6, 0.14)):
        point = around(angle, r, 0)
        C.beam("toadstool stem", point, point + Vector((0, 0, h)), 0.034, stem, 10)
        C.uv("toadstool cap", point + Vector((0, 0, h)), (h * 0.62, h * 0.62, h * 0.38), cap)
    gift(0.52, -0.62, 0.22, petals[2], gold, 0.5)
    gift(0.2, -0.82, 0.17, leaves[1], petals[1], 1.0)


def dwarves(rng, lights):
    """A trim fir in a stone tub, with chains of gold, blue bows and a golden anvil."""
    needles = [C.material("hold fir", "2f6147"), C.material("hold fir dark", "234d3b"), C.material("hold fir light", "4f8058")]
    stone, pale = C.material("tub stone", "5d6b7a", 0.8), C.material("tub trim", "8593a1", 0.75)
    gold, blue = C.material("hold gold", "f2b83c", 0.3, 0.75), C.material("hold ribbon", "2f62ad", 0.55)
    wood, iron = C.material("ale oak", "8f5f36"), C.material("ale iron", "474e57", 0.5, 0.7)
    C.box("stone tub", (0, 0, 0.17), (0.74, 0.74, 0.34), stone, 0.05)
    C.box("stone tub rim", (0, 0, 0.36), (0.84, 0.84, 0.09), pale, 0.03)
    for x, y in ((0.43, 0), (0, -0.43)):
        rune = C.box("tub rune", (x * 0.88, y * 0.88, 0.18), (0.16, 0.16, 0.16), gold, 0.02)
        rune.rotation_euler = (math.pi / 4, 0, 0) if x else (0, math.pi / 4, 0)
        rune.scale = (0.3, 0.8, 0.8) if x else (0.8, 0.3, 0.8)
    radius = conifer(rng, needles, wood, height=2.72, spread=0.78, base=0.62)
    chain = spiral(radius, 0.72, 2.32, 3.2, 96, 0.2, 1.02)
    C.curve("gold chain", chain, 0.017, gold)
    string_lights(chain, 4, ["ffc24d", "ffe49a", "7cc4ff"], lights, 0.046)
    for i, (angle, z) in enumerate(((-0.3, 0.84), (-1.25, 0.95), (-0.8, 1.22), (0.1, 1.38), (-1.6, 1.44), (-0.5, 1.7), (-1.15, 1.98), (0, 2.02))):
        point = around(angle, radius(z) * 0.96 + 0.05, z)
        if i % 2:
            for side in (-1, 1):
                loop = C.uv("festival bow", point + around(angle + math.pi / 2, side * 0.075, 0.01), (0.03, 0.075, 0.048), blue)
                loop.rotation_euler.z = angle
                C.beam("bow tail", point, point + around(angle + math.pi / 2, side * 0.06, -0.15), 0.018, blue, 8)
            C.uv("bow knot", point + around(angle, 0.02, 0), (0.032,) * 3, gold)
        else:
            C.uv("gold bauble", point, (0.075,) * 3, gold)
    # Its long side faces the camera.
    anvil = C.box("anvil face", (0, 0, 2.87), (0.36, 0.16, 0.11), gold, 0.015)
    horn = C.cone("anvil horn", (0.27, 0, 0.005), 0.052, 0.004, 0.2, gold, 14)
    horn.rotation_euler.y = math.pi / 2
    for part in (horn, C.box("anvil waist", (0, 0, -0.1), (0.11, 0.1, 0.12), gold, 0.01), C.box("anvil foot", (0, 0, -0.18), (0.24, 0.17, 0.06), gold, 0.012)):
        part.parent = anvil
    anvil.rotation_euler.z = math.pi / 4
    spark = C.material("festival spark", "ffe08a", 0.3, 0, 0.9)
    star((0, 0, 3.06), 0.15, spark, 4)
    lights.append((Vector((0, 0, 3.02)), "ffd98a"))
    for x, y, s in ((0.76, -0.25, 0.14), (0.62, -0.58, 0.14)):
        keg = C.cone("ale keg", (x, y, s * 1.1), s, s, s * 2.2, wood, 18)
        keg["cask"] = True
        for z in (0.45, 1.75):
            C.cone("ale hoop", (x, y, s * z), s * 1.06, s * 1.06, 0.035, gold if z > 1 else iron, 18)
    gift(0.18, -0.78, 0.26, blue, gold, 0.15)
    gift(-0.16, -0.88, 0.18, C.material("ruby parcel", "a83a3a"), gold, 0.7)


def undead(rng, lights):
    """A leafless tree of dark wood and ribs. Ghost candles burn on its boughs."""
    bark, bone = C.material("grave bark", "4a4256"), C.material("grave bone", "e2d8bd", 0.6)
    cloth, dark = C.material("shroud", "6d3f99", 0.85), C.material("tomb stone", "565d6b")
    silver = C.material("tarnished silver", "a9b4c4", 0.35, 0.7)
    trunk = [(0, 0, 0), (-0.07, 0.03, 0.5), (0.06, -0.02, 1.05), (-0.03, 0, 1.65), (0.02, 0, 2.5)]
    branch("grave trunk", trunk, [0.2, 0.15, 0.12, 0.08, 0.012], bark, 12)
    for j in range(6):
        angle = j * math.tau / 6 + 0.2
        branch("grave root", [(0, 0, 0.2), around(angle, 0.26, 0.08), around(angle, 0.5, 0.0)], [0.1, 0.055, 0.006], bark, 8)
    colors, count = ["7ef5ea", "b98cff", "a8ffe0"], 0
    for tier in range(6):
        level, reach = 0.72 + tier * 0.29, 0.82 - tier * 0.105
        for j in range(5):
            angle = j * math.tau / 5 + tier * 0.63
            material = bone if (tier + j) % 4 == 0 else bark
            tip = around(angle, reach, level + 0.2)
            elbow = around(angle, reach * 0.55, level - 0.02)
            branch("grave bough", [(0, 0, level), elbow, tip], [0.055, 0.036, 0.012], material, 8)
            for side in (-1, 1):
                branch("grave twig", [elbow, around(angle + side * 0.42, reach * 0.86, level + 0.14)], [0.024, 0.005], material, 6)
            if tip.x - tip.y > -0.1:
                C.cone("grave candle dish", tip, 0.05, 0.07, 0.022, silver, 14)
                C.cone("grave candle", tip + Vector((0, 0, 0.055)), 0.026, 0.024, 0.09, bone, 10)
                bulb(tip + Vector((0, 0, 0.145)), 0.042, colors[count % 3], lights, 1.4)
                count += 1
            if j % 2 == 0:
                drop = elbow.lerp(tip, 0.55)
                C.beam("ornament thread", drop, drop - Vector((0, 0, 0.14)), 0.006, silver, 6)
                ornament(drop - Vector((0, 0, 0.18)), 0.052, silver if tier % 2 else cloth)
    for turn in range(2):
        path = [around(0.6 + turn * math.pi + i * 0.42, 0.74 - i * 0.027, 0.66 + i * 0.077) for i in range(22)]
        C.curve("tattered shroud garland", path, 0.02, cloth)
    crystal = C.material("festival soulstone", "62e8dc", 0.3, 0, 0.9)
    crystal["festival"] = True
    C.cone("soulstone point", (0.02, 0, 2.78), 0.1, 0, 0.3, crystal, 6)
    C.cone("soulstone foot", (0.02, 0, 2.55), 0.0, 0.1, 0.16, crystal, 6)
    for j in range(4):
        angle = j * math.tau / 4 + 0.6
        branch("soulstone claw", [around(angle, 0.03, 2.4), around(angle, 0.16, 2.56), around(angle, 0.12, 2.74)], [0.03, 0.026, 0.006], bone, 8)
    lights.append((Vector((0.02, 0, 2.7)), "8ffcf0"))
    for x, y, r in ((0.56, -0.5, 0.0), (0.78, -0.12, 0.25)):
        slab = C.box("small tombstone", (x, y, 0.16), (0.09, 0.24, 0.32), dark, 0.05)
        slab.rotation_euler = (0.06, 0.05, r - 0.4)
    C.uv("festive skull", (0.22, -0.74, 0.1), (0.1, 0.1, 0.1), bone)
    C.box("festive skull jaw", (0.245, -0.765, 0.035), (0.1, 0.1, 0.06), bone, 0.015)
    gift(-0.08, -0.84, 0.22, cloth, silver, 0.3)


def tideborn(rng, lights):
    """A coral tree dressed with pearls, shells and glass floats under a starfish."""
    coral, light_coral = C.material("festival coral", "e2745c", 0.6), C.material("coral tip", "f7b396", 0.6)
    pearl, teal = C.material("festival pearl shell", "f7efe2", 0.25), C.material("sea glass", "2b8f93", 0.25)
    rope, sand = C.material("net rope", "cdb98a", 0.9), C.material("reef stone", "a79c83")
    weed = [C.material("kelp", "2f7d5f"), C.material("kelp light", "58a878")]
    for j in range(8):
        angle = j * math.tau / 8
        C.uv("reef stone", around(angle, 0.42, 0.06), (0.2 + 0.03 * (j % 3), 0.17, 0.11 + 0.02 * (j % 2)), sand)
    branch("coral stem", [(0, 0, 0), (0.05, 0, 0.6), (-0.03, 0, 1.3), (0, 0, 2.35)], [0.2, 0.15, 0.11, 0.035], coral, 14)
    for tier in range(6):
        level, reach = 0.5 + tier * 0.31, 0.84 - tier * 0.105
        for j in range(6):
            angle = j * math.tau / 6 + tier * 0.55
            elbow, tip = around(angle, reach * 0.62, level + 0.02), around(angle, reach, level + 0.24)
            branch("coral arm", [(0, 0, level), elbow, tip], [0.075, 0.055, 0.034], coral, 10)
            C.uv("coral bud", tip, (0.045, 0.045, 0.05), light_coral)
            for side in (-1, 1):
                fork = around(angle + side * 0.36, reach * 0.92, level + 0.2)
                branch("coral fork", [elbow, fork], [0.042, 0.026], coral, 8)
                C.uv("coral bud", fork, (0.034, 0.034, 0.04), light_coral)
    radius = lambda z: 0.93 - (z - 0.5) * 0.36
    path = spiral(radius, 0.62, 2.3, 3.3, 88, 0.3)
    C.curve("net rope garland", path, 0.014, rope)
    for i, point in enumerate(path[::2]):
        if i % 4 and point.x - point.y > -0.15:
            C.uv("festival pearl", point, (0.03,) * 3, pearl)
    string_lights(path, 6, ["fff2d8", "ff9c82", "74efe6"], lights, 0.054)
    for i, (angle, z) in enumerate(((-0.4, 0.74), (-1.3, 0.92), (-0.85, 1.3), (0.05, 1.42), (-1.5, 1.72), (-0.4, 1.9))):
        point = around(angle, radius(z) + 0.03, z)
        if i % 2:
            for k in range(5):
                rib = C.uv("scallop rib", point + around(angle + math.pi / 2, (k - 2) * 0.03, 0.02 - abs(k - 2) * 0.014), (0.03, 0.024, 0.075), pearl)
                rib.rotation_euler = (0, 0, angle)
        else:
            C.uv("glass float", point, (0.085,) * 3, teal)
            C.curve("float net", [point + around(k * math.tau / 12, 0.088, 0) for k in range(13)], 0.008, rope)
    for j in range(9):
        angle = j * math.tau / 9
        frond("festival kelp", around(angle, 0.45, 0.06), angle, 0.34, 0.06, weed[j % 2])
    sun = C.material("festival starfish", "ffa53a", 0.5, 0, 0.45)
    star((0, 0, 2.62), 0.27, sun, 5, 0.075)
    lights.append((Vector((0, 0, 2.62)), "ffc86a"))
    gift(0.6, -0.5, 0.23, teal, pearl, 0.5)
    gift(0.26, -0.82, 0.19, coral, rope, 1.0)


def automata(rng, lights):
    """A clockwork tree: a stack of toothed wheels wound with pipe and arc lamps."""
    brass, dark = C.material("clockwork brass", "c08d45", 0.35, 0.75), C.material("gunmetal", "3e4350", 0.45, 0.7)
    white, green = C.material("festival ceramic", "e9e6e6", 0.35), C.material("verdigris", "4f9a83", 0.5, 0.35)
    copper = C.material("festival copper", "c4683e", 0.35, 0.8)
    C.cone("clockwork plinth", (0, 0, 0.08), 0.5, 0.46, 0.16, dark, 24)
    C.cone("clockwork plinth trim", (0, 0, 0.18), 0.4, 0.38, 0.06, brass, 24)
    C.beam("clockwork shaft", (0, 0, 0.1), (0, 0, 2.62), 0.07, dark, 14)
    levels = [(0.46, 0.8), (0.82, 0.7), (1.16, 0.59), (1.48, 0.48), (1.78, 0.38), (2.06, 0.28), (2.3, 0.18)]
    for tier, (z, r) in enumerate(levels):
        metal = green if tier % 2 == 0 else brass
        C.cone("tree wheel", (0, 0, z), r * 0.93, r * 0.72, 0.13, metal, 28)
        C.cone("tree wheel rim", (0, 0, z - 0.075), r * 0.97, r * 0.97, 0.05, brass if metal is green else green, 28)
        teeth = max(8, round(r * 26))
        for j in range(teeth):
            angle = j * math.tau / teeth + tier * 0.2
            tooth = C.box("wheel tooth", around(angle, r * 1.01, z - 0.075), (0.09, 0.07, 0.055), brass if metal is green else green, 0.008)
            tooth.rotation_euler.z = angle
        for j in range(4):
            angle = j * math.tau / 4 + tier * 0.4
            C.uv("wheel rivet", around(angle, r * 0.6, z + 0.07), (0.035, 0.035, 0.03), white)
    radius = lambda z: 0.88 - (z - 0.46) * 0.335
    path = spiral(radius, 0.56, 2.24, 3.4, 84, 0.1, 1.0)
    C.curve("copper steam pipe", path, 0.021, copper)
    string_lights(path, 4, ["c79bff", "ffcf7a", "f3e8ff"], lights, 0.05)
    C.cone("lamp seat", (0, 0, 2.5), 0.1, 0.06, 0.12, white, 16)
    crystal = C.material("festival arc crystal", "b67dff", 0.3, 0, 1.0)
    crystal["festival"] = True
    C.cone("arc crystal top", (0, 0, 2.83), 0.105, 0, 0.26, crystal, 6)
    C.cone("arc crystal foot", (0, 0, 2.64), 0.03, 0.105, 0.13, crystal, 6)
    for tilt in (0.35, -0.35):
        ring = [Vector((math.cos(i * math.tau / 28) * 0.22, math.sin(i * math.tau / 28) * 0.22, math.cos(i * math.tau / 28) * 0.22 * tilt)) + Vector((0, 0, 2.74)) for i in range(29)]
        C.curve("arc orbit", ring, 0.014, brass)
    lights.append((Vector((0, 0, 2.76)), "cfa6ff"))
    gift(0.62, -0.42, 0.24, white, copper, 0.4)
    gift(0.28, -0.76, 0.2, C.material("violet enamel", "7b53b5", 0.35), brass, 0.9)
    gift(0.84, 0.0, 0.17, green, white, 0.1)


def build(faction, rng):
    lights = []
    {"orcs": orcs, "fairies": fairies, "dwarves": dwarves, "undead": undead, "tideborn": tideborn, "automata": automata}[faction](rng, lights)
    return lights
