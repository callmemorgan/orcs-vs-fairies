"""One-tile signal towers, faction landmarks and trade infrastructure."""

from math import cos, sin, pi, tau
import random
import bpy
from mathutils import Vector
import common as C
import units as U
import expansion as E
import world_expansion as W
from retinue import palette, jewel, crate, disc
from scenery_forms import blade, branch


def radial(n, r):
    for j in range(n):
        a = tau * j / n
        yield a, r * cos(a), r * sin(a)


def course(radius, z, m, n=12, height=0.148):
    for a, x, y in radial(n, radius):
        o = C.box("dressed stone", (x, y, z), (0.235, radius * 2.05 * sin(pi / n), height), m["stone"], 0.019)
        o.rotation_euler.z = a


def lantern(pos, m):
    x, y, z = pos
    C.cone("glass lantern", pos, 0.068, 0.083, 0.18, m["light"], 8)
    C.cone("hood", (x, y, z + 0.12), 0.119, 0.029, 0.086, m["gold"], 8)
    C.cone("foot", (x, y, z - 0.102), 0.082, 0.078, 0.038, m["iron"], 8)


def beacon(house, m):
    body, trim = {
        "orcs": ("oak", "iron"),
        "fairies": ("moss", "gold"),
        "dwarves": ("stone", "copper"),
        "undead": ("iron", "ivory"),
        "tideborn": ("roof", "linen"),
        "automata": ("ivory", "copper"),
    }[house]
    C.cone("lantern shaft", (0, 0, 0.868), 0.286, 0.14, 1.52, m[body], 8)
    for z, r in ((0.25, 0.366), (0.42, 0.318), (1.38, 0.228), (1.64, 0.39)):
        C.cone("corbel", (0, 0, z), r, r * 0.91, 0.105, m[trim], 8)
    for a, x, y in radial(4, 0.316):
        C.beam("battered strut", (x, y, 0.2), (0.48 * x, 0.48 * y, 1.56), 0.073, m[trim], 8)
        jewel((0.91 * x, 0.91 * y, 0.91), 0.067, 0.345, m["enamel"])
    C.cone("signal basin", (0, 0, 1.55), 0.23, 0.411, 0.17, m["gold"], 12)
    jewel((0, 0, 1.99), 0.229, 0.69, m["light"])
    if house == "orcs":
        for s in (-1, 1):
            branch(
                "mammoth ivory",
                [(0, 0.31 * s, 1.55), (0, 0.52 * s, 1.95), (0, 0.46 * s, 2.38)],
                [0.104, 0.069, 0.002],
                m["ivory"],
            )
            C.mesh(
                "torn pennant",
                [(0, 0.33 * s, 1.56), (0, 0.12 * s, 1.56), (0.04, 0.31 * s, 0.73), (0.05, 0.39 * s, 1.03)],
                [(0, 1, 2, 3)],
                m["mantle"],
            )
    elif house == "fairies":
        for a, x, y in radial(7, 0.541):
            blade(
                "star lily",
                [(0, 0, 1.48), (0.65 * x, 0.65 * y, 1.71), (x, y, 2.14)],
                [0.02, 0.156, 0.001],
                m["enamel"],
            )
            blade("leaf", [(0, 0, 0.5), (0.75 * x, 0.75 * y, 0.73), (x, y, 1.02)], [0.01, 0.13, 0], m["leaf"])
    elif house == "dwarves":
        for a, x, y in radial(4, 0.337):
            C.box("lamp upright", (x, y, 1.94), (0.085, 0.085, 0.59), m["gold"])
        for z, r in ((2.25, 0.55), (2.40, 0.357)):
            C.cone("stepped copper roof", (0, 0, z), r, r * 0.52, 0.17, m["copper"], 4)
        jewel((0, 0, 2.58), 0.073, 0.283, m["light"])
    elif house == "undead":
        bone = E.palette()
        for a, x, y in radial(5, 0.353):
            branch(
                "crooked thorn",
                [(x * 0.75, y * 0.75, 1.53), (x * 1.33, y * 1.33, 1.99), (x, y, 2.48)],
                [0.077, 0.058, 0],
                m["iron"],
            )
        E.skull((0.22, -0.22, 1.45), 0.847, bone)
    elif house == "tideborn":
        sea = W.palette()
        for s in (-1, 1):
            W.coral("reef arms", (0, s * 0.317, 1.544), 0.703, sea)
        W.shell("nautilus", (0.215, -0.155, 0.68), 0.492, sea)
    else:
        for a in (-0.49, 0.49):
            o = W.ring("armillary", (0, 0, 1.985), 0.452, 0.034, m["gold"])
            o.rotation_euler = (pi / 2, a, pi / 4 + a)
        for a, x, y in radial(4, 0.454):
            jewel((x, y, 1.98), 0.062, 0.182, m["light"])


def standard(m):
    C.beam("standard staff", (0, 0, 0), (0, 0, 2.54), 0.081, m["oak"])
    C.beam("brass crosspiece", (-0.45, -0.45, 2.22), (0.45, 0.45, 2.22), 0.059, m["gold"])
    for s in (-1, 1):
        C.beam("brace", (0.33 * s, -0.33 * s, 0.154), (0, 0, 1.01), 0.093, m["iron"])
        C.cone("gilded finial", (0.434 * s, 0.434 * s, 2.266), 0.082, 0, 0.26, m["gold"], 6)
    verts = []
    for i in range(11):
        d = (i - 5) * 0.076
        v = 0.066 * sin(i * 1.69)
        verts.extend([(d + v, d - v, 2.22), (d + v + 0.044, d - v, 1.23 + 0.41 * abs(i - 5) / 5)])
    banner = C.mesh("war banner", verts, [(i, i + 1, i + 3, i + 2) for i in range(0, 20, 2)], m["mantle"])
    banner.modifiers.new("woven face", "SOLIDIFY").thickness = 0.028
    C.curve("gold braid", verts[1::2], 0.026, m["gold"])
    for s in (-1, 1):
        branch(
            "victory horns",
            [
                (0.13, -0.14, 1.93),
                (0.18 + s * 0.242, -0.18 + s * 0.242, 2.11),
                (0.16 + s * 0.333, -0.16 + s * 0.333, 2.48),
            ],
            [0.091, 0.068, 0.004],
            m["ivory"],
        )
    U.group(
        "Trophy", (0.173, -0.17, 1.908), None, lambda: E.skull((0.173, -0.17, 1.908), 1.25, E.palette())
    ).rotation_euler.z = -pi / 4


def grove(m):
    for a, x, y in radial(5, 0.617):
        if x > 0 and y < -0.20:
            continue
        h = 1.411 + 0.376 * sin(2 * a)
        branch(
            "spiral heartwood",
            [(x, y, 0.08), (0.92 * x - y * 0.26, 0.92 * y + x * 0.26, h * 0.54), (0.68 * x, 0.68 * y, h)],
            [0.172, 0.109, 0.079],
            m["oak"],
        )
        for i in range(4):
            b = a + i * 2.4
            xx, yy = x * 0.79 + 0.185 * cos(b), y * 0.79 + 0.185 * sin(b)
            C.uv("leaf cloud", (xx, yy, h + 0.112 * i), (0.316, 0.308, 0.285), m["leaf" if i % 2 else "moss"])
            for j in range(3):
                C.uv(
                    "bloom",
                    (xx + 0.247 * cos(b + j), yy + 0.247 * sin(b + j), h + 0.113 * i + 0.124),
                    (0.055,) * 3,
                    m["enamel"],
                )
        jewel((x * 1.22, y * 1.22, h - 0.274), 0.059, 0.223, m["light"])
    W.ring("pool", (0, 0, 0.219), 0.393, 0.073, m["gold"])
    C.cone("still water", (0, 0, 0.21), 0.388, 0.388, 0.045, m["light"])
    jewel((0, 0, 0.69), 0.217, 0.78, m["light"])


def tunnel(m):
    C.box("hillside", (-0.242, 0, 0.56), (1.09, 1.57, 1.05), m["stone"], 0.167)
    for j in range(4):
        for k in range(3):
            C.box(
                "masonry",
                (-0.586 + k * 0.27 + 0.064 * (j % 2), -0.74, 0.279 + j * 0.213),
                (0.26, 0.17, 0.20),
                m["stone"],
                0.03,
            )
        C.box("vault rib", (-0.65 + j * 0.191, 0, 1.055), (0.17, 1.27, 0.129), m["steel"], 0.024)
    for x in (-0.685, -0.095):
        C.box("brass brace", (x, -0.83, 0.63), (0.073, 0.041, 0.865), m["gold"], 0.012)
    disc("inner lintel", (0.386, 0, 0.86), 0.389, 0.046, m["shade"])
    C.box("shadowed opening", (0.319, 0, 0.506), (0.11, 0.86, 0.85), m["shade"])
    disc("arch shadow", (0.312, 0, 0.875), 0.462, 0.103, m["shade"])
    for i in range(11):
        a = pi * i / 10
        o = C.box(
            "arch voussoir",
            (0.244, 0.578 * cos(a), 0.82 + 0.578 * sin(a)),
            (0.633, 0.246, 0.178),
            m["copper" if i == 5 else "stone"],
            0.023,
        )
        o.rotation_euler.x = a
    for s in (-1, 1):
        C.box("pier", (0.29, s * 0.579, 0.51), (0.588, 0.238, 0.749), m["stone"])
        for z in (0.28, 0.829):
            C.box("rib", (0.323, s * 0.58, z), (0.627, 0.289, 0.091), m["gold"])
        lantern((0.626, s * 0.58, 0.693), m)
        C.beam("rail", (0.32, s * 0.203, 0.168), (1.07, s * 0.203, 0.168), 0.037, m["steel"])
    for j in range(4):
        C.box("sleeper", (0.461 + 0.186 * j, 0, 0.137), (0.091, 0.67, 0.084), m["oak"])
    jewel((0.588, 0, 1.414), 0.108, 0.329, m["light"])


def necropolis(m):
    bone = E.palette()
    for a, x, y in radial(6, 0.62):
        C.cone("obsidian pinnacle", (x, y, 0.754), 0.167, 0.106, 1.24, m["iron"], 6)
        C.cone("pointed spire", (x, y, 1.612), 0.199, 0.0, 0.664, m["mantle"], 6)
        W.ring("bone collar", (x, y, 1.286), 0.159, 0.034, m["ivory"])
        C.curve(
            "flying arch",
            [(x, y, 0.571), (x * 0.6, y * 0.6, 0.988), (x * 0.263, y * 0.263, 1.468)],
            0.09,
            m["stone"],
        )
        jewel((x, y, 1.97), 0.056, 0.221, m["light"])
    C.cone("ossuary", (0, 0, 0.963), 0.452, 0.246, 1.763, m["iron"], 8)
    for z in (0.345, 1.611, 1.876):
        C.cone("course", (0, 0, z), 0.375, 0.402, 0.112, m["violet"], 8)
    U.group(
        "Death mask", (0.207, -0.208, 1.738), None, lambda: E.skull((0.207, -0.208, 1.738), 1.25, bone)
    ).rotation_euler.z = -pi / 4
    jewel((0, 0, 2.279), 0.243, 0.935, m["light"])
    for s in (-1, 1):
        branch(
            "antler",
            [(0, 0.284 * s, 1.89), (0, 0.518 * s, 2.29), (0, 0.431 * s, 2.73)],
            [0.11, 0.057, 0],
            m["ivory"],
        )


def reactor(m, relay):
    for z, r, mat in ((0.214, 0.773, "iron"), (0.378, 0.664, "gold"), (0.532, 0.544, "iron")):
        C.cone("stepped drum", (0, 0, z), r, r * 0.934, 0.188, m[mat], 12)
    jewel((0, 0, 1.345), 0.337, 1.54, m["light"])
    for a, x, y in radial(4 if relay else 3, 0.682):
        C.box("foot", (x, y, 0.379), (0.346, 0.315, 0.606), m["iron"]).rotation_euler.z = a
        C.beam(
            "pylon", (x, y, 0.561), (x * 0.708, y * 0.708, 1.723), 0.107, m["ivory" if relay else "copper"], 8
        )
        for i in range(4):
            k = 0.947 - i * 0.049
            C.cone("coil", (x * k, y * k, 0.825 + i * 0.187), 0.143, 0.152, 0.072, m["gold"], 10)
        jewel((x * 0.694, y * 0.694, 1.798), 0.103, 0.41, m["light"])
    if relay:
        for a in (0, pi * 0.5):
            W.ring("prism gimbal", (0, 0, 1.701), 0.759, 0.059, m["gold"]).rotation_euler = (1.26, 0, a)
        W.ring("equator", (0, 0, 1.71), 0.665, 0.041, m["ivory"])
    else:
        for a, x, y in radial(7, 0.722):
            jewel((x, y, 0.37), 0.108, 0.504, m["violet"])
            C.curve(
                "intake cable",
                [(x, y, 0.32), (x * 0.868, y * 0.868, 0.72), (x * 0.49, y * 0.49, 0.821)],
                0.043,
                m["iron"],
            )


def house(m):
    C.box("stucco hall", (0, 0, 0.636), (1.55, 1.36, 1.022), m["linen"], 0.033)
    for s in (-1, 1):
        for x in (-0.735, 0, 0.735):
            C.box("timber post", (x, s * 0.681, 0.68), (0.117, 0.096, 1.16), m["oak"])
        for x in (-0.367, 0.367):
            C.box("window inset", (x, s * 0.691, 0.774), (0.289, 0.044, 0.374), m["hide"])
            C.box("lit pane", (x, s * 0.722, 0.774), (0.205, 0.026, 0.285), m["light"])
            C.box("mullion", (x, s * 0.742, 0.774), (0.028, 0.029, 0.29), m["oak"], 0.003)
        for i in range(5):
            z = 1.12 + i * 0.129
            y = s * (0.752 - 0.164 * i)
            o = C.box("tile course", (0, y, z), (1.869, 0.296, 0.108), m["roof"], 0.016)
            o.rotation_euler.x = -s * 0.667
            for j in range(9):
                x = (j - 4) * 0.208
                C.beam(
                    "pantile ridge",
                    (x, y + 0.099 * s, z - 0.022),
                    (x, y - 0.099 * s, z + 0.131),
                    0.031,
                    m["roof"],
                )
        for x in (-0.776, 0.776):
            C.beam("gable trim", (x, 0, 1.78), (x, s * 0.848, 1.088), 0.059, m["honey"])
    C.mesh(
        "plaster gable",
        [(0.769, -0.703, 1.10), (0.769, 0.703, 1.10), (0.769, 0, 1.747)],
        [(0, 1, 2)],
        m["linen"],
    )
    C.beam("ridge cap", (-0.948, 0, 1.748), (0.948, 0, 1.748), 0.08, m["gold"])
    C.box("barn door", (0.793, 0, 0.59), (0.086, 0.752, 0.966), m["hide"])
    for i in range(6):
        C.box("door slat", (0.841, (i - 2.5) * 0.109, 0.559), (0.05, 0.096, 0.827), m["oak"], 0.01)
    for s in (-1, 1):
        C.beam("door brace", (0.886, s * 0.31, 0.204), (0.886, s * 0.025, 0.844), 0.033, m["honey"])
        lantern((0.841, s * 0.512, 0.931), m)
    crate((0.538, -0.831, 0.345), 0.181, m)
    crate((0.172, -0.865, 0.31), 0.149, m)
    disc("guild medallion", (0.824, 0, 1.334), 0.141, 0.088, m["gold"])


def mine(m):
    C.cone("shaft", (0, 0, 0.146), 0.673, 0.673, 0.036, m["shade"])
    course(0.62, 0.224, m)
    for s in (-1, 1):
        for x in (-0.459, 0.459):
            C.beam("headframe", (x, s * 0.586, 0.21), (x * 0.449, s * 0.38, 1.882), 0.107, m["oak"], 8)
        C.beam("cap", (-0.429, s * 0.38, 1.9), (0.429, s * 0.38, 1.9), 0.103, m["honey"])
        C.beam("cross tie", (-0.38, s * 0.487, 0.802), (0.32, s * 0.392, 1.609), 0.057, m["gold"])
        lantern((0.363, s * 0.487, 1.24), m)
    C.beam("winch axle", (0, -0.722, 1.822), (0, 0.722, 1.822), 0.104, m["iron"])
    for y in (-0.586, 0.586):
        W.ring("pulley", (0, y, 1.824), 0.318, 0.061, m["copper"]).rotation_euler.x = pi / 2
        for j in range(8):
            a = j * pi / 4
            C.beam("spoke", (0, y, 1.824), (0.317 * cos(a), y, 1.824 + 0.317 * sin(a)), 0.03, m["gold"])
    C.beam("rope", (0, 0, 0.733), (0, 0, 1.863), 0.03, m["linen"])
    C.cone("ore bucket", (0, 0, 0.645), 0.21, 0.274, 0.336, m["iron"])
    W.ring("bucket rim", (0, 0, 0.794), 0.267, 0.027, m["gold"])
    for a, x, y in radial(5, 0.134):
        C.uv("ore", (x, y, 0.825), (0.119, 0.123, 0.113), m["steel"])


def barricade(m):
    for j in range(5):
        x = (j - 2) * 0.166
        h = 0.66 + 0.21 * (j % 2)
        C.beam("stake", (x + 0.086, x - 0.086, 0.08), (x - 0.088, x + 0.088, h), 0.114, m["oak"], 8)
        C.cone("cut end", (x - 0.09, x + 0.09, h + 0.081), 0.104, 0.0, 0.225, m["honey"], 8)
    for z in (0.276, 0.554):
        C.beam("crossbar", (-0.316, -0.51, z), (0.52, 0.314, z), 0.071, m["iron"])
        for s in (-1, 1):
            C.uv("bolt", (0.154 + s * 0.284, -0.156 + s * 0.284, z), (0.036,) * 3, m["gold"])


def stage(asset):
    """Visibility keys retain the complete building, scaffolds and debris in one scene."""
    size = 0.46 if asset.endswith(("beacon", "standard", "barricade")) else 0.934
    if asset == "lantern:hall":
        size = 1.458
    faction = asset.split(":")[1].split("-")[0]
    m = palette(faction if asset.startswith("core:") and faction != "field" else "dwarves")
    if asset.endswith("extractor"):
        m["light"] = C.material("amethyst", "a578ff", emission=0.84)
        m["violet"] = C.material("amethyst chips", "9564df", emission=0.32)
    C.cone("foundation", (0, 0, 0.076), size * 1.03, size, 0.152, m["stone"], 8)
    course(size * 0.83, 0.136, m, 8 if size < 0.5 else 12, 0.133)
    base = set(bpy.context.scene.objects)
    if asset == "lantern:hall":
        import lantern

        lantern.hall(m)
    elif asset.endswith("beacon"):
        beacon(faction, m)
    elif asset.endswith("relay"):
        reactor(m, True)
    elif asset.endswith("extractor"):
        reactor(m, False)
    else:
        build = {
            "core:orcs-trophy-standard": standard,
            "core:fairies-enchanted-grove": grove,
            "core:dwarves-tunnel": tunnel,
            "core:undead-necropolis-outpost": necropolis,
            "core:field-barricade": barricade,
            "economy:warehouse": house,
            "economy:deep-mine": mine,
        }
        build[asset](m)
    scene = (
        C.setup_render(256, 288, (128, 224))
        if asset == "lantern:hall"
        else C.setup_render(192, 224, (96, 166))
    )
    parts = set(scene.objects) - base
    bounds = {
        o: [(o.matrix_world @ Vector(v)).z for v in o.bound_box] for o in parts if o.type in ("MESH", "CURVE")
    }
    height = max(max(z) for z in bounds.values())

    def show(obj, frames):
        for f in range(1, 6):
            obj.hide_render = obj.hide_viewport = f not in frames
            for attr in ("hide_viewport", "hide_render"):
                obj.keyframe_insert(data_path=attr, frame=f)

    for obj, z in bounds.items():
        if "build_frame" in obj:
            show(obj, [1, *range(obj["build_frame"], 5)])
            continue
        fraction = (min(z) + max(z)) * 0.5 / height
        if asset.endswith("deep-mine") and obj.name.startswith(
            ("ore", "rope", "bucket", "pulley", "spoke", "winch")
        ):
            fraction = 0.95
        if asset.endswith("trophy-standard") and obj.name.startswith(("standard staff", "brace")):
            fraction = 0.38
        show(obj, [1] + [f for f, limit in [(3, 0.46), (4, 0.765)] if fraction < limit])
    for f in (2, 3, 4):
        old = set(scene.objects)
        h = height * (0.225 + 0.244 * (f - 2))
        r = size * 0.818
        for s in (-1, 1):
            for x in (-r, r):
                C.beam("scaffold post", (x, s * r, 0.041), (x, s * r, h + 0.149), 0.04, m["oak"])
            C.beam("rail", (-r, s * r, h), (r, s * r, h), 0.055, m["honey"])
            C.beam("raking brace", (-r, s * r, 0.13), (r, s * r, h), 0.029, m["oak"])
            C.beam("rail", (s * r, -r, h), (s * r, r, h), 0.041, m["oak"])
        for obj in set(scene.objects) - old:
            show(obj, [f])
    old = set(scene.objects)
    rng = random.Random(asset)
    for i in range(23):
        r = size * rng.uniform(0.12, 0.91)
        a = i * 2.4
        o = C.box(
            "broken masonry",
            (r * cos(a), r * sin(a), 0.194 + rng.random() * 0.134),
            (size * 0.413, size * 0.238, 0.156),
            m[rng.choice(["stone", "iron", "oak", "enamel"])],
            0.024,
        )
        o.rotation_euler = (rng.random(), rng.random(), a)
    for obj in set(scene.objects) - old:
        show(obj, [5])
    scene.timeline_markers.clear()
    for i, label in enumerate(("Complete", "Foundation", "Frame", "Finishing", "Rubble"), 1):
        scene.timeline_markers.new(label, frame=i)
    scene.frame_start = 1
    scene.frame_end = 5
    scene.frame_set(1)
    return scene


def terrain(kind):
    colors = {
        "sand": ("ab8753", "c29f63"),
        "snow": ("93a4b3", "a4b6be"),
        "forest": ("334a32", "527340"),
        "ice": ("6298b7", "abcada"),
    }
    base, trim = colors[kind]
    ground = C.material(kind + " ground", base, roughness=0.32 if kind == "ice" else 0.85)
    detail = C.material(kind + " relief", trim)
    C.mesh("tile", [(-0.5, -0.5, 0), (0.5, -0.5, 0), (0.5, 0.5, 0), (-0.5, 0.5, 0)], [(0, 1, 2, 3)], ground)
    rng = random.Random(kind)
    if kind == "ice":
        for s in (-1, 1):
            C.curve(
                "frost seam",
                [
                    (-0.44 * s, 0.08 * s, 0.004),
                    (-0.19 * s, 0.131 * s, 0.004),
                    (-0.12 * s, -0.02 * s, 0.004),
                    (0.07 * s, 0.014 * s, 0.004),
                ],
                0.008,
                detail,
            )
            C.beam("crack", (-0.19 * s, 0.125 * s, 0.004), (-0.14 * s, 0.29 * s, 0.004), 0.006, detail)
    elif kind == "sand":
        for j in range(3):
            blade(
                "wind ripple",
                [
                    (x, 0.108 * j + 0.073 * sin(7 * x) - 0.113, 0.006)
                    for x in (-0.37, -0.21, -0.047, 0.133, 0.30)
                ],
                [0.001, 0.016, 0.039, 0.015, 0],
                detail,
            )
    else:
        for i in range(17):
            x, y = rng.uniform(-0.34, 0.34), rng.uniform(-0.35, 0.35)
            if kind == "forest":
                angle = i * 2.4
                blade(
                    "ground cover",
                    [
                        (x, y, 0.004),
                        (x + 0.047 * cos(angle), y + 0.047 * sin(angle), 0.044),
                        (x + 0.105 * cos(angle), y + 0.105 * sin(angle), 0.057),
                    ],
                    [0.001, 0.037, 0],
                    detail,
                )
            else:
                # Low snow banks meet the ground in a soft lip, without the
                # dark cast shadows left by a floating sheet of snow.
                drift = C.uv("snow drift", (x, y, -0.023), (0.128, 0.073, 0.036), detail)
                drift.rotation_euler.z = 0.25 * sin(i * 0.628)


def stall(m):
    """Curved striped canvas, scalloped hem and a counter visible beneath it."""
    for s in (-1, 1):
        for x, height in ((-0.46, 1.31), (0.427, 0.981)):
            y = s * 0.517
            C.beam("awning post", (x, y, 0), (x, y, height), 0.045, m["oak"])
            C.cone("awning ferrule", (x, y, 0.11), 0.077, 0.061, 0.168, m["iron"], 8)
            C.beam(
                "diagonal brace", (x, y, 0.537), (x * 0.33, y, 0.978 if x > 0 else 1.112), 0.03, m["honey"]
            )
        C.curve(
            "header",
            [
                (-0.48, s * 0.517, 1.297),
                (-0.16, s * 0.517, 1.086),
                (0.16, s * 0.517, 0.935),
                (0.46, s * 0.517, 0.914),
            ],
            0.033,
            m["honey"],
        )
    C.beam("awning ridge", (-0.48, -0.658, 1.31), (-0.48, 0.658, 1.31), 0.04, m["oak"])
    for s in (-1, 1):
        C.uv("golden cap", (-0.48, s * 0.66, 1.31), (0.055,) * 3, m["gold"])
    for i in range(7):
        y = (i - 3) * 0.177
        cloth = m["violet" if i % 2 else "linen"]
        verts = []
        for j in range(10):
            t = j / 9
            for offset in (-0.089, 0, 0.089):
                verts.append(
                    (
                        -0.561 + 1.095 * t,
                        y + offset,
                        1.363 - 0.433 * t - 0.111 * sin(pi * t) + (0.014 if offset == 0 else 0),
                    )
                )
        canvas = C.mesh(
            "striped canvas", verts, [(k, k + 3, k + 4, k + 1) for k in range(27) if k % 3 != 2], cloth
        )
        canvas.modifiers.new("canvas thickness", "SOLIDIFY").thickness = 0.018
        C.uv("scalloped fringe", (0.531, y, 0.889), (0.033, 0.089, 0.139), cloth)
        C.uv("stud on hem", (0.565, y, 0.854), (0.012, 0.022, 0.019), m["gold"])
    C.box("counter", (0.324, 0, 0.212), (0.394, 1.04, 0.401), m["oak"])
    for i in range(8):
        C.box("counter board", (0.527, (i - 3.5) * 0.129, 0.23), (0.043, 0.122, 0.385), m["honey"], 0.009)
    for z in (0.079, 0.397):
        C.box("barred counter lip", (0.543, 0, z), (0.067, 1.064, 0.047), m["oak"], 0.008)
    C.box("countertop", (0.37, 0, 0.433), (0.54, 1.10, 0.055), m["linen"], 0.009)
    for i in range(3):
        y = (i - 1) * 0.321
        C.box("fruit tray", (0.404, y, 0.483), (0.396, 0.315, 0.073), m["oak"], 0.013)
        for u, v, z in (
            (0, 0, 0.592),
            (0, 0.077, 0.538),
            (0, -0.079, 0.538),
            (0.11, -0.071, 0.545),
            (0.11, 0.07, 0.562),
        ):
            C.uv("produce", (0.386 + u, y + v, z), (0.081, 0.081, 0.096), m[("brick", "leaf", "gold")[i]])
    crate((-0.145, -0.627, 0.178), 0.178, m)
    # A second, lower basket breaks up the long edge facing the camera.
    C.cone("bushel", (0.51, -0.683, 0.142), 0.142, 0.187, 0.284, m["honey"], 10)
    for z in (0.073, 0.244):
        W.ring("basket band", (0.51, -0.683, z), 0.146 + 0.14 * z, 0.017, m["hide"])
    for a, x, y in radial(5, 0.096):
        C.uv("orange", (0.51 + x, -0.683 + y, 0.287), (0.077,) * 3, m["brick" if x > 0 else "gold"])
    C.beam("lantern arm", (-0.444, -0.494, 1.112), (-0.444, -0.82, 1.112), 0.03, m["iron"])
    lantern((-0.444, -0.819, 0.95), m)


def village(m):
    """Three roundhouses on a common patch of cobbles with a village green."""
    from scenery_forms import leafy_cluster

    rng = random.Random("hamlet")
    C.cone("village green", (-0.038, 0.035, 0.012), 0.909, 0.88, 0.035, m["moss"], 16)
    for j in range(4):
        C.box(
            "cobble",
            (0.272 + 0.139 * j, -0.197 - 0.076 * j, 0.034),
            (0.213, 0.231, 0.066),
            m["stone" if j % 2 == 0 else "steel"],
            0.021,
        ).rotation_euler.z = -0.5
    warm = C.material("lit window", "ffb654", emission=1.42)
    for i, (x, y, s) in enumerate([(-0.44, 0.06, 0.77), (0.269, 0.31, 0.62), (0.05, -0.429, 0.51)]):

        def at(a, b, c):
            return x + a * s, y + b * s, c * s

        C.cone("limewashed roundhouse", at(0, 0, 0.36), 0.48 * s, 0.465 * s, 0.689 * s, m["linen"], 12)
        for z, mat in [(0.09, "stone"), (0.159, "oak"), (0.591, "oak")]:
            C.cone(
                "foundation course",
                at(0, 0, z),
                0.508 * s,
                0.51 * s,
                (0.118 if mat == "stone" else 0.048) * s,
                m[mat],
                12,
            )
        for a, dx, dy in radial(8, 0.451):
            if abs(dx * dy) > 0.02:
                C.beam("timber frame", at(dx, dy, 0.09), at(dx, dy, 0.649), 0.049 * s, m["oak"])
        # Staggered overlapping courses and a bound ridge. The tallest roof
        # serves as the seat of the live ownership flag.
        C.cone("roof underside", at(0, 0, 0.615), 0.655 * s, 0.608 * s, 0.094 * s, m["hide"], 12)
        roof = m[("brick", "roof", "honey")[i]]
        for j in range(3):
            r = 0.674 - j * 0.186
            C.cone("bell roof", at(0, 0, 0.728 + j * 0.191), r * s, (r - 0.24) * s, 0.242 * s, roof, 16)
            W.ring("timber eave", at(0, 0, 0.606 + j * 0.191), (r - 0.02) * s, 0.019 * s, m["oak"])
        for a, dx, dy in radial(12, 1):
            C.beam(
                "roof binding",
                at(dx * 0.67, dy * 0.67, 0.614),
                at(dx * 0.071, dy * 0.071, 1.246),
                0.012 * s,
                m["copper" if i != 1 else "gold"],
            )
        C.cone("chimney", at(0, 0, 1.271), 0.101 * s, 0.088 * s, 0.215 * s, m["iron"], 8)
        C.cone("chimney collar", at(0, 0, 1.371), 0.132 * s, 0.117 * s, 0.079 * s, m["brick"], 8)
        C.cone("chimney opening", at(0, 0, 1.412), 0.074 * s, 0.074 * s, 0.006 * s, m["shade"], 8)
        C.box("porch", at(0.448, 0, 0.246), (0.127 * s, 0.289 * s, 0.468 * s), m["oak"], 0.019)
        C.box("door", at(0.509, 0, 0.232), (0.032 * s, 0.194 * s, 0.411 * s), m["hide"], 0.014)
        C.box("sill", at(0.56, 0, 0.061), (0.231 * s, 0.32 * s, 0.089 * s), m["steel"], 0.021)
        C.box(
            "door canopy", at(0.512, 0, 0.487), (0.229 * s, 0.386 * s, 0.071 * s), m["oak"], 0.017
        ).rotation_euler.y = 0.233
        C.box("window frame", at(0, -0.45, 0.387), (0.327 * s, 0.081 * s, 0.337 * s), m["oak"], 0.018)
        C.box("lit window", at(0, -0.49, 0.384), (0.221 * s, 0.031 * s, 0.233 * s), warm, 0.009)
        C.box("mullion", at(0, -0.512, 0.381), (0.034 * s, 0.035 * s, 0.267 * s), m["oak"], 0.004)
        C.box("window ledge", at(0, -0.502, 0.248), (0.366 * s, 0.153 * s, 0.055 * s), m["oak"], 0.009)
    for x, y in ((-0.654, -0.422), (-0.414, -0.582), (0.039, 0.738), (0.683, 0.253), (0.633, 0.479)):
        leafy_cluster("village shrub", (x, y, 0.14), 0.174, [m["roof"], m["moss"], m["leaf"]], rng, 25)
    last = None
    for i in range(5):
        a = 0.69 - i * 0.183
        x = 0.876 * cos(a)
        y = 0.876 * sin(a)
        C.beam("picket", (x, y, 0.02), (x, y, 0.19 + i % 2 * 0.031), 0.035, m["honey"])
        if last is not None:
            C.beam("rail", last, (x, y, 0.109), 0.024, m["oak"])
        last = (x, y, 0.109)


def cavern(m):
    """A recessed entrance framed by a weathered stone arch and a pair of tusks."""
    from scenery_forms import leafy_cluster

    rng = random.Random("lair")

    def point(side, depth, z):
        return (side - depth) * 0.7071, (side + depth) * 0.7071, z

    C.cone("cavern floor", (0, 0, 0.039), 0.644, 0.616, 0.078, m["iron"], 12)
    for i in range(8):
        a = -pi * 0.25 + (i - 3.5) * 0.354
        C.box(
            "weathered curb",
            (0.549 * cos(a), 0.549 * sin(a), 0.068),
            (0.222, 0.177, 0.119),
            m["stone" if i % 3 else "iron"],
            0.027,
        ).rotation_euler.z = a
    C.uv("cave mouth", point(0, 0.247, 0.323), (0.544, 0.224, 0.39), m["shade"]).rotation_euler.z = pi * 0.25
    for i in range(9):
        a = (i - 4) * 0.357
        x = 0.569 * sin(a)
        z = 0.171 + 0.576 * cos(a)
        o = C.uv("basalt arch", point(x, 0.255, z), (0.215, 0.376, 0.256), m["stone" if i % 3 else "iron"])
        o.rotation_euler = (0.07, a, pi * 0.25)
        if i % 2 == 0:
            leafy_cluster(
                "patch of lichen",
                point(x, 0.165, z + 0.186),
                0.122,
                [m["roof"], m["moss"], m["leaf"]],
                rng,
                18,
            )
        if i in (2, 3, 5, 6):
            C.cone(
                "stalactite",
                point(x * 0.771, 0.004, z - 0.174),
                0,
                0.073,
                0.285 if i in (2, 6) else 0.18,
                m["ivory"],
                7,
            )
    ember = C.material("ember gaze", "ff5225", emission=2.68)
    for s in (-1, 1):
        o = C.uv("watchful eye", point(s * 0.114, 0.001, 0.312), (0.078, 0.051, 0.033), ember)
        o.rotation_euler = (0, -s * 0.303, pi * 0.25)
        C.uv("slit pupil", point(s * 0.115, -0.043, 0.316), (0.011, 0.011, 0.032), m["hide"])
        branch(
            "curving ivory tusk",
            [
                point(s * x, d, z)
                for x, d, z in (
                    (0.478, -0.178, 0.109),
                    (0.506, -0.201, 0.344),
                    (0.559, -0.156, 0.57),
                    (0.595, 0.004, 0.762),
                )
            ],
            [0.107, 0.095, 0.053, 0.004],
            m["ivory"],
        )
        W.ring("horn binding", point(s * 0.484, -0.191, 0.191), 0.106, 0.019, m["copper"])
        for j in range(4):
            C.uv(
                "fallen rock",
                point(s * (0.521 + j * 0.057), rng.uniform(-0.289, 0.018), 0.089),
                (0.121, 0.145, 0.11 + j * 0.013),
                m["iron" if j % 2 else "stone"],
            )


def passage(m):
    C.cone("hollow", (0, 0, 0.028), 0.526, 0.511, 0.038, m["shade"])
    course(0.536, 0.082, m)
    W.ring("glowing threshold", (0, 0, 0.151), 0.433, 0.024, m["light"])
    W.ring("threshold inlay", (0, 0, 0.158), 0.609, 0.013, m["gold"])
    for i in range(4):
        x = 0.389 - i * 0.161
        C.box(
            "descending stair",
            (x, 0, 0.142 - 0.034 * i),
            (0.168, 0.524, 0.063),
            m["steel" if i % 2 == 0 else "stone"],
            0.009,
        )
        C.box("stair nosing", (x + 0.067, 0, 0.174 - 0.034 * i), (0.018, 0.528, 0.025), m["iron"], 0.004)
    for s in (-1, 1):
        x, y = -0.271, 0.423 * s
        C.cone("waystone", (x, y, 0.419), 0.128, 0.093, 0.666, m["iron"], 6)
        for z, r, mat in (
            (0.231, 0.164, "stone"),
            (0.306, 0.136, "gold"),
            (0.687, 0.117, "copper"),
            (0.773, 0.143, "gold"),
        ):
            C.cone("obelisk band", (x, y, z), r, r - 0.008, 0.069, m[mat], 6)
        jewel((x, y, 0.883), 0.108, 0.302, m["light"])
        C.beam("inlaid rune", (x + 0.079, y - 0.066, 0.351), (x + 0.065, y - 0.054, 0.659), 0.016, m["light"])
        C.cone("finial", (0.186, s * 0.467, 0.219), 0.062, 0.032, 0.209, m["gold"], 6)
    C.curve(
        "portal arc",
        [(-0.274, 0.417 * cos(a * pi / 16), 0.831 + 0.406 * sin(a * pi / 16)) for a in range(17)],
        0.041,
        m["gold"],
    )
    C.curve(
        "portal light",
        [(-0.257, 0.382 * cos(a * pi / 16), 0.832 + 0.341 * sin(a * pi / 16)) for a in range(17)],
        0.018,
        m["light"],
    )
    jewel((-0.262, 0, 1.211), 0.116, 0.304, m["light"])


def prop(asset):
    m = palette("fairies")
    if asset.startswith("tile-"):
        terrain(asset[5:])
        scene = C.setup_render(64, 32, (32, 16))
    else:
        if asset == "sapling":
            C.uv("new earth", (0, 0, 0.014), (0.246, 0.226, 0.058), m["oak"])
            for a, x, y in radial(5, 0.203):
                branch(
                    "rootlet",
                    [(0.011, 0, 0.157), (x * 0.43, y * 0.43, 0.061), (x, y, 0.023)],
                    [0.027, 0.021, 0.007],
                    m["honey"],
                )
            branch(
                "sapling", [(0, 0, 0), (0.043, 0, 0.316), (-0.026, 0, 0.689)], [0.046, 0.025, 0.009], m["oak"]
            )
            for i in range(12):
                radius = 0.203 + 0.127 * sin(i * 0.291)
                x, y, z = radius * cos(i * 2.4), radius * sin(i * 2.4), 0.158 + i * 0.045
                branch(
                    "fresh stem",
                    [
                        (0.036 - 0.005 * i, 0, z),
                        (x * 0.61, y * 0.61, z + 0.127),
                        (x * 0.93, y * 0.93, z + 0.176),
                    ],
                    [0.015, 0.009, 0.005],
                    m["moss"],
                )
                blade(
                    "new growth",
                    [(0, 0, z), (x * 0.59, y * 0.59, z + 0.121), (x, y, z + 0.187)],
                    [0.009, 0.114, 0.002],
                    m["leaf" if i % 2 else "moss"],
                )
        elif asset == "market":
            stall(m)
        elif asset == "cargo":
            crate((0, 0, 0.227), 0.214, m)
            for s in (-1, 1):
                C.box("end batten", (0.218, s * 0.167, 0.221), (0.031, 0.047, 0.414), m["oak"], 0.006)
                for z in (0.072, 0.386):
                    C.uv("brass tack", (0.239, s * 0.167, z), (0.014, 0.022, 0.022), m["gold"])
            C.beam("diagonal batten", (0.231, 0.144, 0.071), (0.231, -0.144, 0.387), 0.026, m["oak"], 6)
            C.box("parcel tag", (0.046, -0.092, 0.449), (0.142, 0.177, 0.022), m["ivory"], 0.005)
            C.beam("shipping twine", (-0.218, 0, 0.466), (0.224, 0, 0.466), 0.013, m["gold"])
            C.cone("wax seal", (0.04, -0.055, 0.471), 0.052, 0.047, 0.024, m["brick"], 8)
        elif asset == "salvage":
            for i in range(4):
                C.box(
                    "scrap",
                    (0.061 * i - 0.12, 0.105 * sin(i * 4), 0.061 + i * 0.044),
                    (0.319, 0.171, 0.096),
                    m["steel" if i % 2 else "oak"],
                ).rotation_euler.z = i * 0.85
            gear = U.pivot("salvaged cog", (0.028, 0, 0.212))
            for a, x, y in radial(8, 0.179):
                tooth = C.box("cog tooth", (x, y, 0), (0.096, 0.062, 0.091), m["copper"], 0.008)
                tooth.parent = gear
                tooth.rotation_euler.z = a
            W.ring("salvaged rim", (0, 0, 0), 0.162, 0.042, m["gold"]).parent = gear
            for a, x, y in radial(4, 0.151):
                C.beam("old spoke", (0, 0, 0), (x, y, 0), 0.021, m["copper"]).parent = gear
            C.cone("hub", (0, 0, 0), 0.068, 0.061, 0.092, m["iron"], 8).parent = gear
            gear.rotation_euler = (0.671, 0.157, -0.21)
        elif asset == "village":
            village(m)
        elif asset == "monster-den":
            cavern(m)
        elif asset == "passage":
            passage(m)
        else:
            raise ValueError(asset)
        scene = C.setup_render(144, 144, (72, 99))
    scene.frame_start = scene.frame_end = 1
    scene.frame_set(1)
    return scene
