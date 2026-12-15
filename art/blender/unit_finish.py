"""Faction dress, joint detail and character faces for the original unit rigs."""

from contextlib import contextmanager
from math import pi, sin, cos, tau
import bpy
import common as C
import units as U
from retinue import disc, expressions, jewel, palette
from world_expansion import ring


@contextmanager
def attach(parent):
    before = set(bpy.context.scene.objects)
    yield
    for part in set(bpy.context.scene.objects) - before:
        U.parent_keep(part, parent)


def orc(rig, role, m):
    with attach(rig["head"]):
        if role == "ranged":
            C.cone("oxblood cap band", (0, 0, 1.848), 0.254, 0.213, 0.081, m["hide"], 16)
            for s in (-1, 1):
                C.uv("scout cap button", (0.071, 0.227 * s, 1.858), (0.037,) * 3, m["gold"])
            U.leaf_panel("scout plume", (-0.013, -0.14, 1.884), (-0.28, -0.321, 2.191), 0.083, m["enamel"])
        if role == "melee":
            C.curve(
                "riveted brow band",
                [(0, -0.252, 1.796), (0.217, 0, 1.789), (0, 0.252, 1.796)],
                0.028,
                m["gold"],
            )
            disc("helm medallion", (0.225, 0, 1.81), 0.064, 0.03, m["copper"])
    with attach(rig.get("torso", rig.get("body"))):
        # The straps must wrap behind the broad back, especially in the
        # uphill view that the player sees when leaving the starting camp.
        for s in (-1, 1):
            C.curve(
                "crossed harness",
                [
                    (-0.136, s * 0.286, 1.361),
                    (-0.301, s * 0.179, 1.213),
                    (-0.36, 0, 1.069),
                    (-0.306, -s * 0.158, 0.904),
                    (-0.158, -s * 0.312, 0.778),
                ],
                0.05,
                m["hide"],
            )
        C.uv("harness boss", (-0.398, 0, 1.071), (0.033, 0.092, 0.092), m["copper"])
        C.uv("brass stud", (-0.423, 0, 1.071), (0.02, 0.045, 0.045), m["gold"])
        C.cone("back belt", (-0.051, 0, 0.797), 0.282, 0.283, 0.111, m["hide"], 16).scale.y = 1.27
        if role == "worker":
            C.box("gatherer's pack", (-0.344, 0, 1.067), (0.211, 0.471, 0.486), m["oak"], 0.054)
            for s in (-1, 1):
                C.box("pack strap", (-0.438, 0.14 * s, 1.062), (0.06, 0.058, 0.477), m["hide"], 0.018)
                C.beam("pack pin", (-0.331, 0.189 * s, 0.947), (-0.31, 0.245 * s, 1.404), 0.046, m["honey"])
            C.beam("shoulder yoke", (-0.34, -0.32, 1.329), (-0.34, 0.32, 1.329), 0.044, m["honey"])
        for s in (-1, 1):
            C.uv("belt boss", (0.05, 0.448 * s, 0.801), (0.059, 0.032, 0.052), m["gold"])
    for s in (-1, 1):
        with attach(rig[f"arm{s}"]):
            ring("shoulder piping", (-0.021, s * 0.37, 1.337), 0.24, 0.019, m["copper"])
            if role in ("melee", "spear", "cavalry"):
                for j in range(3):
                    C.uv("shoulder inlay", (-0.144 + j * 0.125, s * 0.59, 1.361), (0.024,) * 3, m["gold"])


def fairy(rig, role, m):
    leaf = m["enamel"] if role == "special" else bpy.data.materials["leafLight"]
    with attach(rig.get("torso", rig.get("body"))):
        C.cone("gold cinch", (0, 0, 0.937), 0.165, 0.168, 0.039, m["gold"], 16).scale.x = 0.815
        jewel((0.189, 0, 1.219), 0.048, 0.135, m["light"])
        for s in (-1, 1):
            C.curve(
                "woven stole",
                [
                    (0.182, 0.034 * s, 1.19),
                    (0.151, 0.104 * s, 1.25),
                    (0.052, 0.228 * s, 1.322),
                    (-0.084, 0.193 * s, 1.274),
                ],
                0.027,
                leaf,
            )
            C.curve(
                "petal braid",
                [(0.135, 0.021 * s, 0.877), (0.184, 0.132 * s, 0.694), (0.171, 0.23 * s, 0.517)],
                0.011,
                m["gold"],
            )
            U.leaf_panel(
                "mantle petal", (0.057, 0.161 * s, 1.255), (-0.068, 0.326 * s, 1.434), 0.072, leaf, 0.039
            )
    for s in (-1, 1):
        with attach(rig[f"wing{s}"]):
            # The eyespots live on the wing hinge with the membrane.
            top = {"worker": 1.94, "melee": 2.35, "special": 2.32}.get(role, 2.1)
            spread = {"worker": 0.54, "melee": 0.58, "special": 0.89}.get(role, 0.62)
            for i in range(3):
                t = 0.731 + i * 0.084
                pos = (-0.108 - 0.15 * t, s * (0.137 + (spread - 0.13) * t), 1.25 + (top - 1.25) * t)
                C.uv(
                    "pearl eyespot",
                    pos,
                    (0.019, 0.041 - 0.006 * i, 0.059 - 0.007 * i),
                    m["light"] if i == 2 else m["gold"],
                )
    if role == "worker":
        with attach(rig["head"]):
            for i in range(5):
                a = tau * i / 5
                C.uv(
                    "rose petal",
                    (-0.021 + 0.052 * cos(a), -0.144 + 0.032 * sin(a), 1.784 + 0.046 * sin(a)),
                    (0.045, 0.035, 0.052),
                    m["enamel"],
                )
            C.uv("flower pollen", (-0.01, -0.182, 1.779), (0.036,) * 3, m["gold"])


def dwarf(rig, role, m):
    with attach(rig["head"]):
        rim = m["gold"] if role != "worker" else m["copper"]
        if role == "worker":
            ring("miner cap binding", (0.01, 0, 1.321), 0.243, 0.021, rim)
            disc("miner glass", (0.296, 0, 1.39), 0.044, 0.025, m["light"])
        else:
            ring("tempered brow", (-0.022, 0, 1.327), 0.259, 0.019, rim)
            for s in (-1, 1):
                C.uv("hammered boss", (0.026, s * 0.264, 1.251), (0.052, 0.029, 0.053), rim)
        if role == "ranged":
            disc("scout monocle", (0.258, -0.108, 1.241), 0.073, 0.037, rim)
            disc("aquamarine glass", (0.281, -0.108, 1.241), 0.055, 0.018, m["enamel"])
        if role == "melee":
            U.profile(
                "forge crest",
                [
                    (0.127, 1.507),
                    (0.008, 1.693),
                    (-0.183, 1.748),
                    (-0.326, 1.693),
                    (-0.181, 1.614),
                    (-0.14, 1.505),
                ],
                0.084,
                m["mantle"],
            )
    with attach(rig["body"]):
        for s in (-1, 1):
            if role == "worker":
                C.beam("pack binding", (-0.20, 0.17 * s, 0.5), (-0.23, 0.175 * s, 0.951), 0.034, m["honey"])
            else:
                C.uv("blue enamel shoulder", (-0.024, 0.326 * s, 0.996), (0.184, 0.163, 0.109), m["mantle"])
                C.uv("guild stud", (0.149, 0.352 * s, 1.017), (0.041,) * 3, m["gold"])
    for s in (-1, 1):
        with attach(rig[f"arm{s}"]):
            C.beam("vanguard cuff", (0.129, 0.379 * s, 0.69), (0.21, 0.364 * s, 0.661), 0.103, m["iron"])
            C.beam("cuff gold lip", (0.193, 0.367 * s, 0.668), (0.22, 0.363 * s, 0.661), 0.109, m["gold"])


def undead(rig, role, m):
    with attach(rig["head"]):
        if role in ("ranged", "worker"):
            U.loft(
                "tattered cowl",
                [
                    (1.298, -0.074, 0, 0.106, 0.194),
                    (1.486, -0.087, 0, 0.206, 0.239),
                    (1.613, -0.038, 0, 0.235, 0.225),
                    (1.762, -0.086, 0, 0.134, 0.13),
                    (1.804, -0.254, 0, 0.017, 0.014),
                ],
                m["mantle"] if role == "ranged" else m["hide"],
            )
            for s in (-1, 1):
                C.curve(
                    "stitched cowl edge",
                    [
                        (0.191, 0, 1.612),
                        (0.135, 0.165 * s, 1.556),
                        (0.055, 0.203 * s, 1.398),
                        (0, 0.219 * s, 1.288),
                    ],
                    0.014,
                    m["enamel"],
                )
        if role in ("melee", "cavalry", "spear"):
            U.loft(
                "iron skullcap",
                [
                    (1.555, 0.007, 0, 0.227, 0.229),
                    (1.707, -0.019, 0, 0.199, 0.219),
                    (1.771, -0.044, 0, 0.079, 0.099),
                ],
                m["iron"],
            )
            ring("tarnished headband", (0.005, 0, 1.569), 0.224, 0.021, m["gold"])
            jewel((0.249, 0, 1.603), 0.043, 0.125, m["light"])
            if role == "melee":
                for s in (-1, 1):
                    U.limb(
                        "bone projection",
                        (-0.03, 0.162 * s, 1.632),
                        (-0.197, 0.314 * s, 1.971),
                        [(0, 0.082, 0.071), (0.642, 0.046, 0.043), (1, 0.002, 0.002)],
                        m["ivory"],
                    )
    with attach(rig["body"]):
        if role != "special":
            C.cone("girdle", (0, 0, 0.655), 0.201, 0.194, 0.112, m["hide"], 12)
            for i in range(5):
                a = (i - 2) * 0.906
                U.leaf_panel(
                    "torn velvet",
                    (0.16 * cos(a), 0.179 * sin(a), 0.68),
                    (0.203 * cos(a), 0.254 * sin(a), 0.448 - 0.099 * (i % 2)),
                    0.084,
                    m["mantle"],
                    0.017,
                )
            disc("waist medallion", (0.208, 0, 0.65), 0.066, 0.045, m["gold"])
        for s in (-1, 1):
            col = m["iron"] if role in ("melee", "spear", "cavalry") else m["mantle"]
            C.uv("gothic shoulder", (-0.021, 0.245 * s, 1.141), (0.154, 0.123, 0.119), col)
            C.cone("shoulder rim", (-0.021, 0.245 * s, 1.136), 0.158, 0.15, 0.039, m["enamel"], 8)
            if role == "special":
                C.cone("bone pinnacle", (-0.036, 0.271 * s, 1.297), 0.089, 0, 0.269, m["ivory"], 7)
                C.curve(
                    "ritual collar",
                    [(0, s * 0.20, 1.161), (0.242, s * 0.116, 1.123), (0.268, 0, 1.011)],
                    0.024,
                    m["gold"],
                )
        if role == "special":
            jewel((0.281, 0, 1.004), 0.075, 0.201, m["light"])


def tideborn(rig, role, m):
    sea = bpy.data.materials["seaDark"]
    shell = bpy.data.materials["shell"]
    with attach(rig["body"]):
        for s in (-1, 1):
            C.curve(
                "mariner's sash",
                [
                    (0.271, 0.046 * s, 0.659),
                    (0.246, 0.171 * s, 0.873),
                    (0.168, 0.236 * s, 1.058),
                    (-0.061, 0.244 * s, 1.158),
                ],
                0.053,
                sea,
            )
            for j in range(3):
                C.uv(
                    "cowrie trim",
                    (0.185 - 0.035 * j, (0.168 + 0.034 * j) * s, 1.091 + 0.019 * j),
                    (0.059, 0.048, 0.075),
                    shell if j % 2 == 0 else m["enamel"],
                )
            U.leaf_panel(
                "pleated kilt", (0.11, 0.203 * s, 0.59), (0.251, 0.305 * s, 0.329), 0.122, sea, 0.037
            )
        ring("woven rope belt", (0, 0, 0.566), 0.26, 0.024, m["honey"])
        disc("turquoise setting", (0.271, 0, 0.57), 0.071, 0.051, m["gold"])
        disc("sea opal", (0.304, 0, 0.57), 0.044, 0.021, m["light"])
    with attach(rig["head"]):
        if role in ("melee", "spear", "cavalry"):
            ring("helm braid", (-0.03, 0, 1.548), 0.267, 0.026, m["gold"])
            for i in range(5):
                x = -0.246 + i * 0.082
                C.uv(
                    "coral casque",
                    (x, 0, 1.677 + 0.064 * sin(i * pi / 4)),
                    (0.056, 0.053, 0.084),
                    m["enamel"],
                )
        elif role == "worker":
            C.curve(
                "kelp band", [(0.052, -0.239, 1.456), (0.179, 0, 1.572), (0.052, 0.239, 1.456)], 0.034, sea
            )
            U.leaf_panel("diver fin", (-0.053, 0, 1.558), (-0.245, 0, 1.812), 0.093, m["mantle"])
        elif role == "special":
            for s in (-1, 1):
                C.uv("oracle pearl", (-0.042, s * 0.16, 2.07), (0.054,) * 3, m["light"])
    for s in (-1, 1):
        with attach(rig[f"arm{s}"]):
            C.beam("shell cuff", (0.122, s * 0.39, 0.86), (0.241, s * 0.37, 0.865), 0.096, shell)
            C.uv("elbow scale", (0.012, 0.447 * s, 0.899), (0.079, 0.067, 0.075), m["enamel"])


def automata(rig, role, m):
    with attach(rig["body"]):
        # Tall torsos need the heart on the outside of the ceramic shell.
        front = 0.469 if role in ("melee", "spear", "cavalry") else 0.335
        disc("brass socket", (front, 0, 0.914), 0.117, 0.063, m["honey"])
        disc("enamel socket", (front + 0.035, 0, 0.914), 0.093, 0.03, m["mantle"])
        disc("glowing core", (front + 0.057, 0, 0.914), 0.069, 0.031, m["light"])
        ring("spindle trim", (0, 0, 0.589), 0.209, 0.037, m["gold"])
        for s in (-1, 1):
            C.uv("bronze shoulder pivot", (0.049, 0.344 * s, 1.029), (0.13, 0.127, 0.138), m["copper"])
            if role in ("melee", "spear", "cavalry"):
                jewel((0.231, 0.396 * s, 1.144), 0.068, 0.157, m["light"])
    with attach(rig["head"]):
        if role == "worker":
            C.beam("antenna", (-0.121, 0, 1.428), (-0.196, 0, 1.657), 0.023, m["copper"])
            C.uv("violet signal", (-0.196, 0, 1.657), (0.053,) * 3, m["light"])
        if role == "melee":
            C.cone("helmet lip", (0.02, 0, 1.396), 0.278, 0.217, 0.076, m["iron"])
            U.profile(
                "armored brow",
                [(0.243, 1.383), (0.194, 1.482), (-0.148, 1.546), (-0.199, 1.445)],
                0.067,
                m["gold"],
            )


def character(faction, role, rig):
    if "head" not in rig:
        return
    scale = rig["root"].scale.copy()
    rig["root"].scale = (1, 1, 1)
    bpy.context.view_layer.update()
    house = {"orc": "orcs", "fairy": "fairies", "dwarf": "dwarves"}.get(faction, faction)
    m = palette(house)
    for part in rig["head"].children:
        if part.name.startswith("soul eye"):
            part.location.x += 0.019
            part.scale *= 1.16
    expressions(faction, rig, m, commander=False)
    dress = {
        "orc": orc,
        "fairy": fairy,
        "dwarf": dwarf,
        "undead": undead,
        "tideborn": tideborn,
        "automata": automata,
    }
    dress[faction](rig, role, m)
    rig["root"].scale = scale
    bpy.context.view_layer.update()


def chassis(faction, role, rig):
    house = {"orc": "orcs", "fairy": "fairies", "dwarf": "dwarves"}.get(faction, faction)
    m = palette(house)
    with attach(rig["body"]):
        if faction == "automata":
            if role == "special":
                ring("edge illumination", (0, 0, 0.743), 0.458, 0.021, m["light"])
                for i in range(8):
                    a = i * pi / 4
                    C.uv(
                        "inset ceramic pad",
                        (0.472 * cos(a), 0.472 * sin(a), 0.647),
                        (0.081, 0.082, 0.099),
                        m["enamel"],
                    )
            else:
                length = 0.67 if role == "siege" else 0.383
                y = 0.479 if role == "siege" else 0.341
                for s in (-1, 1):
                    C.beam("copper seam", (-length, s * y, 1.027), (length, s * y, 1.027), 0.039, m["copper"])
                    for i in (-1, 0, 1):
                        C.uv(
                            "side lamp",
                            (length * 0.718 * i, s * (y + 0.032), 1.036),
                            (0.053, 0.037, 0.052),
                            m["light"],
                        )
        elif faction == "fairy":
            for s in (-1, 1):
                C.curve(
                    "amber cradle",
                    [
                        (-0.469, 0.374 * s, 0.487),
                        (-0.341, 0.21 * s, 0.476),
                        (-0.32, 0.144 * s, 0.576),
                        (-0.337, 0.326 * s, 0.932),
                    ],
                    0.043,
                    m["oak"],
                )
                U.leaf_panel(
                    "amber setting", (-0.331, 0, 0.433), (-0.244, 0.194 * s, 0.649), 0.081, m["leaf"]
                )
                C.curve(
                    "flowering vine",
                    [(-0.62, s * 0.462, 0.399), (-0.366, s * 0.534, 0.896), (-0.116, s * 0.37, 1.431)],
                    0.029,
                    m["leaf"],
                )
                for j in range(3):
                    C.uv(
                        "pink blossom",
                        (-0.395 + 0.072 * j, s * 0.498, 0.904 + 0.131 * j),
                        (0.094, 0.071, 0.094),
                        m["enamel"],
                    )
        elif faction == "tideborn":
            for s in (-1, 1):
                for j in range(4):
                    C.uv(
                        "shell pearl",
                        (-0.373 + 0.201 * j, s * 0.567, 0.762),
                        (0.054, 0.048, 0.064),
                        m["enamel"],
                    )
        elif faction == "undead":
            for s in (-1, 1):
                C.uv("soul light", (0.688, s * 0.371, 0.689), (0.092,) * 3, m["light"])
                C.beam(
                    "ribbed binding", (0.693, 0.367 * s, 0.442), (0.693, 0.367 * s, 0.639), 0.068, m["gold"]
                )
        else:
            y = 0.33 if role == "special" else 0.568
            for s in (-1, 1):
                C.box(
                    "house plate",
                    (0.063, s * y, 0.521 if role == "siege" else 0.401),
                    (0.243, 0.055, 0.207),
                    m["mantle"],
                    0.02,
                )
                C.uv(
                    "enamel insignia",
                    (0.063, s * (y + 0.042), 0.521 if role == "siege" else 0.401),
                    (0.059, 0.042, 0.069),
                    m["gold"],
                )
    for key, obj in rig.items():
        if not key.startswith("wheel"):
            continue
        x, y, z = obj.matrix_world.translation
        with attach(obj):
            side = -1 if y < 0 else 1
            ring(
                "wheel edge inlay", (x, y + 0.071 * side, z), z * 0.82, 0.018, m["gold"]
            ).rotation_euler.x = pi / 2


def finish(asset, rig):
    faction, role = asset.split("-")
    if "head" in rig:
        character(faction, role, rig)
    else:
        chassis(faction, role, rig)
