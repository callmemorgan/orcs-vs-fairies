"""Faction retinues, road wagons and neutral wildlife. Rest pose faces +X."""

from math import sin, cos, pi, tau
import bpy
import common as C
import units as U
import expansion as E
import world_expansion as W
from progression_models import remove_tree, leaf_blade

# Mantle, enamel, luminous stone, brow height, hand grip, shoulder width.
HOUSES = {
    "orcs": ("a5311c", "ed742b", "ffb83a", 1.85, (0.23, -0.49, 0.79), 0.39),
    "fairies": ("532f86", "c681df", "72fff9", 1.80, (0.23, -0.33, 0.85), 0.19),
    "dwarves": ("183e65", "469bd0", "ffb747", 1.44, (0.31, -0.35, 0.66), 0.30),
    "undead": ("3a2456", "8a52b3", "63ffbb", 1.64, (0.31, -0.35, 0.88), 0.23),
    "tideborn": ("146568", "e76844", "afffe9", 1.56, (0.32, -0.36, 0.86), 0.26),
    "automata": ("323750", "e9dfbf", "bd83ff", 1.45, (0.32, -0.36, 0.86), 0.29),
}


def palette(house="orcs"):
    cloth, enamel, glow = HOUSES[house][:3]
    colors = dict(
        mantle=cloth,
        enamel=enamel,
        light=glow,
        gold="e5ae4f",
        iron="384257",
        steel="87969c",
        copper="bb6633",
        hide="472633",
        oak="805031",
        honey="c68a4d",
        ivory="f6dfad",
        roof="216067",
        stone="666575",
        shade="21212e",
        moss="497337",
        leaf="8abc50",
        linen="e6bf7c",
        violet="764380",
        brick="b74e32",
    )
    return {
        k: C.material(
            "Guild " + k,
            v,
            metallic=0.55 if k in ("gold", "iron", "steel", "copper") else 0,
            emission=1.65 if k == "light" else 0,
        )
        for k, v in colors.items()
    }


def jewel(pos, r, h, mat):
    x, y, z = pos
    C.cone("gem pavilion", (x, y, z - h * 0.19), 0, r, h * 0.62, mat, 6)
    C.cone("gem crown", (x, y, z + h * 0.31), r, 0, h * 0.38, mat, 6)


def disc(name, pos, r, depth, mat):
    o = C.cone(name, pos, r, r, depth, mat, 24)
    o.rotation_euler.y = pi / 2
    return o


def expressions(faction, rig, m, commander=True):
    """Sculpt the faction's facial features on the animated head."""
    for obj in list(rig["head"].children):
        if obj.name.startswith(("curved protruding tusk", "heavy brow", "arched eyebrow")):
            remove_tree(obj)

    def details():
        dark = C.material("Lash", "151624")
        if faction == "automata":
            disc("iris wheel", (0.298, 0, 1.29), 0.057, 0.009, m["mantle"])
            disc("pupil", (0.305, 0, 1.29), 0.038, 0.009, m["light"])
            C.uv("reflection", (0.316, -0.033, 1.331), (0.009, 0.018, 0.018), m["ivory"])
            W.ring("objective bezel", (0.272, 0, 1.29), 0.13, 0.012, m["gold"]).rotation_euler.y = pi / 2
            for j in range(3):
                C.box(
                    "speech vent", (0.194, (j - 1) * 0.036, 1.166), (0.033, 0.012, 0.048), m["iron"], 0.006
                ).rotation_euler.y = -0.67
        if faction == "tideborn":
            C.curve(
                "sea smile",
                [
                    (0.325, -0.176, 1.307),
                    (0.365, -0.11, 1.293),
                    (0.38, 0, 1.289),
                    (0.365, 0.11, 1.293),
                    (0.325, 0.176, 1.307),
                ],
                0.009,
                m["mantle"],
            )
        if faction == "orc" and commander:
            W.ring("nose ring", (0.372, 0, 1.576), 0.052, 0.012, m["gold"]).rotation_euler.y = pi / 2
        for s in (-1, 1):
            if faction == "orc":
                U.loft(
                    "tapered ivory tusk",
                    [
                        (1.426, 0.331, 0.14 * s, 0.033, 0.033),
                        (1.487, 0.395, 0.176 * s, 0.034, 0.036),
                        (1.559, 0.412, 0.183 * s, 0.024, 0.027),
                        (1.632, 0.399, 0.164 * s, 0.002, 0.002),
                    ],
                    m["ivory"],
                )
                C.uv("nostril", (0.363, 0.042 * s, 1.613), (0.011, 0.019, 0.014), dark)
                C.uv("glint", (0.294, 0.13 * s - 0.008, 1.716), (0.007, 0.007, 0.007), m["ivory"])
                C.curve(
                    "chieftain brow",
                    [(0.269, 0.055 * s, 1.731), (0.266, 0.142 * s, 1.754), (0.206, 0.219 * s, 1.762)],
                    0.025,
                    bpy.data.materials["skinShade"],
                )
                W.ring("auric hoop", (-0.012, 0.275 * s, 1.599), 0.046, 0.012, m["gold"]).rotation_euler.y = (
                    pi / 2
                )
                for i in range(2):
                    C.beam(
                        "war paint",
                        (0.231 + i * 0.024, s * 0.207, 1.642 - i * 0.029),
                        (0.2 + i * 0.013, s * 0.234, 1.609 - i * 0.026),
                        0.011,
                        m["mantle"],
                    )
            elif faction == "fairy":
                hair = next(
                    o.active_material for o in rig["head"].children if o.name.startswith("sculpted hair cap")
                )
                C.curve(
                    "arched brow",
                    [(0.109, 0.027 * s, 1.674), (0.109, 0.064 * s, 1.686), (0.085, 0.096 * s, 1.678)],
                    0.008,
                    hair,
                )
                C.uv("iris", (0.122, 0.061 * s, 1.634), (0.008, 0.019, 0.017), m["roof"])
                C.uv("pupil", (0.129, 0.061 * s, 1.634), (0.006, 0.011, 0.013), dark)
                C.uv("catchlight", (0.135, 0.061 * s - 0.004, 1.642), (0.003, 0.006, 0.006), m["ivory"])
                C.curve(
                    "side curl",
                    [
                        (0.04, 0.112 * s, 1.737),
                        (0.04, 0.148 * s, 1.582),
                        (0.07, 0.124 * s, 1.485),
                        (0.104, 0.137 * s, 1.505),
                    ],
                    0.015,
                    hair,
                )
                C.uv("dew earring", (0.013, 0.147 * s, 1.588), (0.019, 0.02, 0.028), m["gold"])
                jewel((0.014, 0.147 * s, 1.536), 0.019, 0.081, m["light"])
                for j in range(3):
                    C.uv(
                        "cheek star",
                        (0.118 - j * 0.007, (0.069 + j * 0.011) * s, 1.597 + j * 0.008),
                        (0.006,) * 3,
                        m["gold"],
                    )
            elif faction == "dwarf":
                hair = bpy.data.materials["beard"]
                C.uv("catchlight", (0.247, 0.11 * s - 0.007, 1.249), (0.007,) * 3, m["ivory"])
                C.curve(
                    "folded brow",
                    [(0.255, s * 0.053, 1.257), (0.241, s * 0.136, 1.286), (0.195, s * 0.199, 1.269)],
                    0.024,
                    hair,
                )
                for j in range(3):
                    C.curve(
                        "moustache",
                        [
                            (0.33, 0.027 * s, 1.142 - j * 0.021),
                            (0.375, 0.106 * s, 1.148 - j * 0.016),
                            (0.349, 0.199 * s, 1.142 - j * 0.024),
                            (0.31, 0.232 * s, 1.171 - j * 0.017),
                        ],
                        0.021,
                        m["honey"] if j == 0 else hair,
                    )
                C.uv("nostril", (0.336, 0.042 * s, 1.144), (0.012, 0.015, 0.012), m["hide"])
                disc("cheek stud", (0.111, 0.238 * s, 1.222), 0.03, 0.023, m["gold"])
            elif faction == "undead":
                C.curve(
                    "orbital ridge",
                    [(0.206, 0.016 * s, 1.512), (0.191, 0.11 * s, 1.553), (0.129, 0.169 * s, 1.547)],
                    0.026,
                    bpy.data.materials["bone"],
                )
                C.curve(
                    "obsidian inlay",
                    [(0.154, 0.154 * s, 1.474), (0.195, 0.16 * s, 1.43), (0.181, 0.137 * s, 1.401)],
                    0.012,
                    m["mantle"],
                )
                C.uv("temple stud", (0.075, 0.184 * s, 1.484), (0.033,) * 3, m["gold"])
            elif faction == "tideborn":
                sea = bpy.data.materials["seaDark"]
                C.curve(
                    "sea brow",
                    [(0.252, 0.112 * s, 1.477), (0.226, 0.178 * s, 1.503), (0.168, 0.218 * s, 1.468)],
                    0.021,
                    sea,
                )
                C.uv("nostril", (0.354, 0.049 * s, 1.377), (0.011, 0.019, 0.012), m["shade"])
                C.uv("glint", (0.28, 0.17 * s - 0.009, 1.472), (0.008,) * 3, m["ivory"])
                for j in range(3):
                    C.uv(
                        "luminous scale",
                        (0.197 - 0.028 * j, (0.213 + 0.015 * j) * s, 1.39 + 0.008 * j),
                        (0.014, 0.014, 0.021 - j * 0.003),
                        m["light"],
                    )
            else:
                C.uv("porcelain ear", (0.04, 0.23 * s, 1.287), (0.097, 0.041, 0.107), m["copper"])
                C.uv("brass bolt", (0.04, 0.268 * s, 1.287), (0.056, 0.019, 0.056), m["gold"])

    if commander:
        U.group("Portrait details", rig["head"].matrix_world.translation, rig["head"], details)
    else:
        before = set(bpy.context.scene.objects)
        details()
        for obj in set(bpy.context.scene.objects) - before:
            U.parent_keep(obj, rig["head"])


def retinue(house, hero):
    faction = {"orcs": "orc", "fairies": "fairy", "dwarves": "dwarf"}.get(house, house)
    if faction in ("orc", "fairy"):
        make = U.make_orc if faction == "orc" else U.make_fairy
        rig = make(faction + "-artisan", U.palette())
        rig["body"] = rig.pop("torso")
        if "equipment" in rig:
            remove_tree(rig.pop("equipment"))
    else:
        lib = E if faction in ("dwarf", "undead") else W
        role = "melee" if faction == "dwarf" and hero else "worker"
        rig = lib.unit(faction + "-" + role, lib.palette())
        remove_tree(rig.pop("weapon"))
    # Retain the faction anatomy. Replace ordinary headgear and storage.
    for obj in list(bpy.context.scene.objects):
        if obj.name.startswith(
            (
                "swept coarse",
                "red head binding",
                "basket ",
                "gathering basket",
                "gold crown tine",
                "crown crystal",
                "mining lamp",
                "helmet crest",
            )
        ):
            remove_tree(obj)
    for obj in rig["head"].children:
        if obj.name.startswith("soul eye"):
            # Bring the light out of the opaque socket.
            obj.location.x += 0.019
            obj.scale *= 1.16
    m = palette(house)
    z, (x, y, h), w = HOUSES[house][3:]
    rad = 0.155 if faction == "fairy" else 0.247
    shoulder = rig["arm-1"].matrix_world.translation.z
    if hero:
        expressions(faction, rig, m)
        if faction == "orc":
            for s in (-1, 1):
                for obj in list(rig[f"arm{s}"].children):
                    if obj.name.startswith(
                        (
                            "overlapping shoulder cap",
                            "raised shoulder rim",
                            "shoulder rivet",
                            "forged shoulder spike",
                        )
                    ):
                        remove_tree(obj)

        def regalia():
            C.cone("diadem", (-0.03, 0, z - 0.01), rad, rad + 0.02, 0.099, m["gold"], 16)
            C.cone("enamel fillet", (-0.03, 0, z), rad + 0.018, rad + 0.022, 0.052, m["mantle"], 16)
            C.uv("velvet lining", (-0.03, 0, z + 0.03), (rad * 0.876, rad * 0.876, 0.077), m["mantle"])
            W.ring("gold fillet", (-0.03, 0, z + 0.036), rad + 0.008, 0.014, m["gold"])
            for j in range(8):
                a = j * pi / 4
                base = (-0.03 + (rad + 0.013) * cos(a), (rad + 0.013) * sin(a), z + 0.012)
                tip = (-0.03 + rad * 1.28 * cos(a), rad * 1.28 * sin(a), z + (0.23 if j % 2 == 0 else 0.135))
                U.limb(
                    "chased coronet point",
                    base,
                    tip,
                    [(0, 0.036, 0.029), (0.38, 0.053, 0.039), (1, 0.001, 0.001)],
                    m["gold"],
                )
                C.uv("diadem stud", base, (0.027,) * 3, m["gold"])
            disc("brow cabochon setting", (rad + 0.044, 0, z + 0.045), 0.064, 0.068, m["gold"])
            jewel((rad + 0.092, 0, z + 0.055), 0.06, 0.19, m["light"])
            for s in (-1, 1):
                if faction == "orc":
                    U.limb(
                        "ivory crown tusk",
                        (-0.08, s * 0.16, z),
                        (-0.23, s * 0.48, z + 0.35),
                        [(0, 0.103, 0.103), (0.54, 0.071, 0.071), (1, 0.003, 0.003)],
                        m["ivory"],
                    )
                elif faction == "tideborn":
                    # Branch in silhouette instead of stacking the coral end-on.
                    C.curve(
                        "coral fan",
                        [
                            (-0.12, 0.153 * s, z),
                            (-0.161, 0.212 * s, z + 0.24),
                            (-0.167, 0.331 * s, z + 0.371),
                            (-0.117, 0.369 * s, z + 0.549),
                        ],
                        0.042,
                        m["enamel"],
                    )
                    for sign in (-1, 1):
                        top = (-0.102 + sign * 0.047, (0.311 + sign * 0.151) * s, z + 0.459 + sign * 0.02)
                        C.curve(
                            "branching reef",
                            [
                                (-0.15, 0.235 * s, z + 0.27),
                                (-0.126 + sign * 0.064, (0.295 + sign * 0.131) * s, z + 0.349),
                                top,
                            ],
                            0.034,
                            m["enamel"],
                        )
                        C.uv("coral bud", top, (0.046,) * 3, m["ivory"])
                    C.uv("coral pearl", (-0.117, 0.369 * s, z + 0.549), (0.052,) * 3, m["light"])
                elif faction == "dwarf":
                    for i in range(3):
                        leaf_blade(
                            "winged helm",
                            (-0.28 + 0.10 * i, s * 0.34, z + 0.11 + i * 0.09),
                            (0, s * 0.22, z - 0.10),
                            0.082,
                            m["gold"],
                        )
                elif faction == "undead":
                    C.curve(
                        "obsidian thorn",
                        [(-0.12, s * 0.12, z), (-0.26, s * 0.31, z + 0.2), (-0.16, s * 0.34, z + 0.49)],
                        0.043,
                        m["iron"],
                    )
                    jewel((-0.16, s * 0.34, z + 0.49), 0.042, 0.14, m["light"])
                elif faction == "fairy":
                    for i in range(3):
                        U.leaf_panel(
                            "lily coronet",
                            (0, s * 0.11, z),
                            (-0.15 + i * 0.08, s * (0.34 - i * 0.06), z + 0.15 + i * 0.08),
                            0.055,
                            m["enamel"],
                        )
            if faction == "automata":
                W.ring("solar halo", (-0.21, 0, z - 0.012), 0.414, 0.041, m["gold"]).rotation_euler.y = pi / 2
                for i in range(12):
                    a = tau * i / 12
                    C.beam(
                        "halo ray",
                        (-0.21, 0.4 * sin(a), z + 0.4 * cos(a)),
                        (-0.21, 0.49 * sin(a), z + 0.49 * cos(a)),
                        0.028,
                        m["enamel"],
                    )

        U.group("Crown", (-0.03, 0, z), rig["head"], regalia)

        def cloak():
            # Double-curved mantle with gold piping and split train.
            rows = []
            for i in range(5):
                t = i / 4
                row = []
                for j in range(13):
                    v = (j - 6) / 6
                    row.append(
                        (
                            -0.18 - 0.43 * t - 0.092 * cos(3 * pi * v) + 0.12 * v * v,
                            (w + 0.03 + t * 0.21) * v,
                            shoulder + 0.075 - (shoulder - 0.16) * t + 0.10 * t * v * v,
                        )
                    )
                rows.extend(row)
                if i in (0, 4):
                    C.curve("braided hem", row, 0.023, m["gold"])
            o = C.mesh(
                "pleated mantle",
                rows,
                [(k, k + 1, k + 14, k + 13) for k in range(52) if k % 13 != 12],
                m["mantle"],
            )
            o.modifiers.new("woven thickness", "SOLIDIFY").thickness = 0.028
            for j in (0, 4, 8, 12):
                C.curve("mantle filigree", rows[j::13], 0.017, m["gold"])

        def pauldrons():
            for s in (-1, 1):
                span = 0.227 if faction == "orc" else 0.182
                C.uv("gilded pauldron", (-0.015, s * w, shoulder + 0.028), (0.236, span, 0.135), m["gold"])
                C.uv(
                    "lacquered pauldron",
                    (-0.025, s * w, shoulder + 0.072),
                    (0.219, span - 0.014, 0.118),
                    m["enamel"],
                )
                disc("clasp surround", (0.221, s * w, shoulder + 0.05), 0.083, 0.052, m["mantle"])
                disc("pin bezel", (0.247, s * w, shoulder + 0.05), 0.068, 0.022, m["gold"])
                C.uv("mantle cabochon", (0.261, s * w, shoulder + 0.05), (0.022, 0.05, 0.05), m["light"])
                for j in (-1, 1):
                    C.uv("pin stud", (0.248, s * w + j * 0.07, shoulder + 0.05), (0.015,) * 3, m["ivory"])
                if faction == "orc":
                    for j in (-1, 0, 1):
                        U.limb(
                            "ivory shoulder spur",
                            (0.112 * j, s * (w + 0.072), shoulder + 0.134),
                            (0.144 * j, s * (w + 0.133), shoulder + 0.339 - 0.04 * abs(j)),
                            [(0, 0.047, 0.046), (1, 0.002, 0.002)],
                            m["ivory"],
                        )

        rig["cloak"] = U.group("Mantle follow through", (-0.18, 0, shoulder), rig["body"], cloak)
        U.group("Mantle clasps", (0, 0, shoulder), rig["body"], pauldrons)
    else:

        def visor():
            C.uv("hard leather dome", (-0.02, 0, z - 0.016), (rad + 0.025, rad + 0.024, 0.156), m["copper"])
            C.cone("flared work brim", (-0.008, 0, z - 0.05), rad + 0.082, rad + 0.026, 0.065, m["gold"], 20)
            for s in (-1, 1):
                C.curve(
                    "hammered helmet ridge",
                    [(rad - 0.04, s * 0.075, z), (-0.03, s * 0.075, z + 0.132), (-rad, s * 0.075, z)],
                    0.018,
                    m["gold"],
                )
                disc("lamp bezel", (rad, s * 0.085, z + 0.019), 0.081, 0.08, m["iron"])
                disc("lamp glass", (rad + 0.044, s * 0.085, z + 0.019), 0.059, 0.018, m["light"])
            for s in (-1, 1):
                if faction == "orc":
                    C.cone(
                        "ivory boss", (-0.08, s * 0.204, z + 0.087), 0.069, 0.005, 0.24, m["ivory"], 8
                    ).rotation_euler.x = -s * 0.68
                if faction == "tideborn":
                    for i in range(3):
                        U.leaf_panel(
                            "coral fan",
                            (-0.08, s * 0.17, z),
                            (-0.26 + i * 0.065, s * 0.28, z + 0.11 + i * 0.055),
                            0.052,
                            m["brick"],
                        )
                if faction == "fairy":
                    U.leaf_panel("sprig", (-0.045, s * 0.1, z), (-0.26, s * 0.19, z + 0.18), 0.086, m["leaf"])
                if faction == "automata":
                    C.beam("antenna", (-0.1, s * 0.16, z), (-0.16, s * 0.25, z + 0.22), 0.018, m["iron"])
                    C.uv("sensor", (-0.16, s * 0.25, z + 0.22), (0.045,) * 3, m["light"])
                if faction == "undead":
                    C.curve(
                        "bone hook",
                        [(-0.08, s * 0.18, z), (-0.2, s * 0.27, z + 0.033), (-0.30, s * 0.24, z + 0.16)],
                        0.044,
                        m["ivory"],
                    )

        U.group("Twin work lamps", (0, 0, z), rig["head"], visor)

        def pack():
            px = -0.39 if faction != "fairy" else -0.30
            pz = shoulder - 0.14
            C.box("saddler pack", (px, 0, pz), (0.365, 0.49, 0.5), m["hide"], 0.055)
            C.box("tool satchel flap", (px - 0.16, 0, pz + 0.08), (0.08, 0.51, 0.23), m["enamel"])
            for s in (-1, 1):
                C.box("leather stay", (px - 0.188, 0.15 * s, pz), (0.042, 0.055, 0.5), m["honey"], 0.01)
                C.box("clasp", (px - 0.21, 0.15 * s, pz + 0.04), (0.033, 0.087, 0.075), m["gold"], 0.008)
                C.beam(
                    "folded straightedge",
                    (px - 0.1, s * 0.23, pz),
                    (px - 0.2, s * 0.23, pz + 0.45),
                    0.041,
                    m["honey"],
                )
            C.beam("blueprint roll", (px, -0.34, pz + 0.315), (px, 0.34, pz + 0.315), 0.092, m["ivory"])
            for s in (-1, 1):
                C.beam("roll tie", (px, s * 0.12, pz + 0.315), (px, s * 0.18, pz + 0.315), 0.105, m["copper"])

        U.group("Workshop on a pack", (-0.25, 0, shoulder), rig["body"], pack)

    def tool():
        length = (z - h + 0.01) if hero else 0.51
        C.beam("bound grip", (x, y, h - 0.30), (x, y, h + length), 0.038, m["honey"])
        for dz in (-0.26, 0.14, length - 0.12):
            C.cone("brass ferrule", (x, y, h + dz), 0.055, 0.055, 0.063, m["gold"])
        if hero:
            C.cone("chalice", (x, y, z), 0.06, 0.147, 0.16, m["gold"], 8)
            for s in (-1, 1):
                C.curve(
                    "orb cradle",
                    [(x, y, z), (x + s * 0.182, y, z + 0.18), (x + s * 0.126, y, z + 0.33)],
                    0.028,
                    m["gold"],
                )
            jewel((x, y, z + 0.22), 0.121, 0.29, m["light"])
        else:
            C.box("joiner mallet", (x, y, h + 0.49), (0.412, 0.176, 0.19), m["iron"], 0.028)
            for s in (-1, 1):
                C.box(
                    "bronze striking face",
                    (x + s * 0.175, y, h + 0.49),
                    (0.065, 0.196, 0.211),
                    m["copper"],
                    0.012,
                )
                C.uv("inlaid maker mark", (x, y + s * 0.09, h + 0.49), (0.052, 0.014, 0.052), m["light"])

    rig["grip"] = U.group("Wrist | sceptre" if hero else "Wrist | mallet", (x, y, h), rig["arm-1"], tool)
    if hero:
        rig["root"].scale = (1.105,) * 3
    return rig


def stride(rig, state, i, n):
    phase = tau * i / n
    hero = "cloak" in rig
    body = rig["body"]
    rig["grip"].rotation_euler.x = 0.44 if hero else 0.28
    rig["grip"].rotation_euler.y = -0.17
    body.location.z += 0.014 * sin(phase)
    rig["head"].rotation_euler.z = 0.089 * cos(phase)
    for s in (-1, 1):
        if f"wing{s}" in rig:
            rig[f"wing{s}"].rotation_euler.z = s * (0.29 * sin(phase) + 0.06)
        arm = rig[f"arm{s}"]
        arm.rotation_euler.y = -0.09 + 0.045 * cos(phase)
        if state == "walk":
            swing = s * sin(phase)
            leg = rig[f"leg{s}"]
            leg.rotation_euler.y = 0.39 * swing
            leg.location.z += 0.084 * max(0, -s * cos(phase))
            arm.rotation_euler.y = -0.22 * swing - 0.14
    if state == "walk":
        body.location.z += 0.032 * abs(sin(phase))
        body.rotation_euler.z = -0.091 * sin(phase)
    if hero:
        rig["cloak"].rotation_euler.y = 0.045 + 0.066 * sin(phase - 0.7)
    if state == "attack":
        # Indices 0-1 anticipate, 2-3 extend, 4-5 settle. All gear moves with the grip.
        lift = [0.18, 0.59, 1, 0.76, 0.28, 0][i]
        body.rotation_euler.z = [-0.09, -0.32, 0.27, 0.19, 0.08, 0][i]
        body.rotation_euler.y = [-0.03, -0.14, 0.19, 0.13, 0.04, 0][i]
        rig["arm-1"].rotation_euler.y = -0.05 - lift * (0.9 if hero else 0.72)
        rig["grip"].rotation_euler.y = (
            [-0.29, -0.63, 1.5, 1.32, 0.49, -0.17][i] if hero else [-0.48, -1, 2.1, 1.75, 0.71, -0.17][i]
        )
        rig["grip"].rotation_euler.x *= 1 - lift
        rig["arm1"].rotation_euler.x = lift * 0.61
        if hero:
            rig["cloak"].rotation_euler.y = 0.32 * lift
    if state == "death":
        t = i / (n - 1)
        t = t * t * (2 - t)
        rig["root"].rotation_euler.y = -1.54 * t
        rig["root"].location = (0.94 * t, 0, (0.52 if hero else 0.41) * t)
        rig["head"].rotation_euler.y = 0.23 * t
        rig["grip"].rotation_euler.y = -0.17 - 0.45 * t
        rig["grip"].rotation_euler.x = 0.4 + 1.56 * t
        if hero:
            rig["cloak"].rotation_euler.y = -0.24 * t
        for s in (-1, 1):
            rig[f"arm{s}"].rotation_euler.x = s * 0.66 * t
            rig[f"arm{s}"].rotation_euler.y = 0.75 * t
            if f"wing{s}" in rig:
                rig[f"wing{s}"].rotation_euler.z = -s * 0.6 * t


def crate(pos, r, m):
    x, y, z = pos
    C.box("shipping chest", pos, (2 * r,) * 3, m["honey"], 0.018)
    for s in (-1, 1):
        C.box("iron strap", (x + s * 0.68 * r, y, z), (0.21 * r, 2.08 * r, 2.08 * r), m["iron"], 0.012)
    C.beam("corner brace", (x - r, y - r, z - r), (x + r, y - r, z + r), 0.13 * r, m["oak"])


def wagon(undead):
    m = palette("undead" if undead else "dwarves")
    rig = {"root": U.pivot("Road contact", (0, 0, 0))}

    def chassis():
        C.box("timber bed", (-0.47, 0, 0.52), (1.54, 0.95, 0.15), m["oak"])
        for x in (-0.99, 0.05):
            C.beam("axle", (x, -0.65, 0.334), (x, 0.65, 0.334), 0.066, m["iron"])
            for s in (-1, 1):
                C.box("axle block", (x, s * 0.371, 0.403), (0.195, 0.154, 0.171), m["oak"], 0.027)
                W.ring("axle collar", (x, s * 0.434, 0.334), 0.068, 0.019, m["copper"]).rotation_euler.x = (
                    pi / 2
                )
        for s in (-1, 1):
            for z in (0.65, 0.83):
                C.box(
                    "oak plank rail",
                    (-0.47, s * 0.45, z),
                    (1.56, 0.075, 0.164),
                    m["iron" if undead else "honey"],
                    0.019,
                )
            for x in (-1.13, -0.48, 0.18):
                C.box("brass binding", (x, s * 0.48, 0.75), (0.08, 0.065, 0.52), m["gold"], 0.013)
            C.beam("draught pole", (0.14, s * 0.38, 0.52), (1.14, s * 0.33, 0.62), 0.045, m["oak"])
        if undead:
            bone = E.palette()
            for j in range(3):
                x = -1.03 + j * 0.52
                C.uv("burial shroud", (x, 0, 0.97), (0.23, 0.38, 0.27), m["mantle"])
                for s in (-1, 1):
                    C.curve(
                        "cage of ribs",
                        [(x, s * 0.46, 0.85), (x, s * 0.4, 1.28), (x, s * 0.12, 1.48)],
                        0.048,
                        m["ivory"],
                    )
            for x in (-1.13, -0.48, 0.18):
                E.skull((x, -0.49, 1.05), 0.63, bone)
            C.beam("lantern spar", (-1.17, 0, 0.62), (-1.17, 0, 1.71), 0.054, m["iron"])
            jewel((-1.17, 0, 1.77), 0.135, 0.36, m["light"])
            W.ring("spirit trap", (-1.17, 0, 1.77), 0.22, 0.03, m["gold"]).rotation_euler.x = pi / 2
        else:
            for x in (-0.97, -0.49, -0.01):
                crate((x, 0, 0.82), 0.22, m)
            for i in range(7):
                x = -1.24 + 0.22 * i
                pts = [
                    (x + dx, 0.48 * cos(pi * j / 12), 0.94 + 0.55 * sin(pi * j / 12))
                    for dx in (0, 0.221)
                    for j in range(13)
                ]
                o = C.mesh(
                    "striped oilcloth",
                    pts,
                    [(j, j + 1, j + 14, j + 13) for j in range(12)],
                    m["roof" if i % 2 else "linen"],
                )
                o.modifiers.new("canvas thickness", "SOLIDIFY").thickness = 0.027
                for s in (-1, 1):
                    C.uv(
                        "scalloped valance",
                        (x + 0.11, s * 0.48, 0.945),
                        (0.113, 0.045, 0.119),
                        m["roof" if i % 2 else "linen"],
                    )
            for x in (-1.24, 0.30):
                C.curve(
                    "canopy bow",
                    [(x, 0.49 * cos(pi * j / 12), 0.94 + 0.56 * sin(pi * j / 12)) for j in range(13)],
                    0.03,
                    m["gold"],
                )

    rig["cart"] = U.group("Suspension", (-0.47, 0, 0.48), rig["root"], chassis)
    for x in (-0.99, 0.05):
        for s in (-1, 1):
            y = s * 0.567

            def wheel():
                for r, thick, mat in ((0.287, 0.049, "iron"), (0.254, 0.033, "honey")):
                    W.ring("tyre", (x, y, 0.334), r, thick, m[mat]).rotation_euler.x = pi / 2
                for j in range(5):
                    a = j * tau / 5
                    C.beam(
                        "spoke",
                        (x, y, 0.334),
                        (x + 0.268 * cos(a), y, 0.334 + 0.268 * sin(a)),
                        0.033,
                        m["honey"],
                    )
                C.uv("axle boss", (x, y, 0.334), (0.093, 0.105, 0.093), m["gold"])

            rig[f"wheel{x}/{s}"] = U.group("Rolling hub", (x, y, 0.334), rig["root"], wheel)
    # Small long-eared pack animal between the shafts.
    fur = m["shade" if undead else "oak"]
    foot = m["ivory" if undead else "hide"]

    def harness():
        C.uv("mule barrel", (0.88, 0, 0.648), (0.458, 0.268, 0.29), fur)
        U.limb("arched neck", (1.12, 0, 0.65), (1.32, 0, 1.05), [(0, 0.20, 0.21), (1, 0.14, 0.135)], fur)
        for j in range(4):
            C.uv("mane", (1.006 + 0.06 * j, 0, 0.91 + j * 0.066), (0.085, 0.045, 0.112), m["shade"])
        C.curve(
            "saddle yoke",
            [
                (0.96, -0.321, 0.61),
                (0.95, -0.24, 0.83),
                (0.95, 0, 0.94),
                (0.95, 0.24, 0.83),
                (0.96, 0.321, 0.61),
            ],
            0.047,
            m["gold"],
        )
        for s in (-1, 1):
            C.curve(
                "reins",
                [(0.2, s * 0.407, 0.91), (0.82, s * 0.32, 0.73), (1.48, s * 0.154, 0.98)],
                0.016,
                m["hide"],
            )

    rig["body"] = U.group("Draught animal", (0.88, 0, 0.64), rig["root"], harness)

    def face():
        C.uv("mule face", (1.38, 0, 1.06), (0.239, 0.174, 0.21), fur)
        C.uv("velvet muzzle", (1.55, 0, 0.936), (0.136, 0.146, 0.135), m["ivory" if undead else "linen"])
        for s in (-1, 1):
            C.uv("upright ear", (1.28, s * 0.09, 1.313), (0.059, 0.053, 0.172), fur).rotation_euler.y = -0.29
            C.uv(
                "mule eye", (1.46, s * 0.159, 1.092), (0.035, 0.03, 0.043), m["light" if undead else "shade"]
            )
            C.uv("nostril", (1.661, s * 0.068, 0.949), (0.026, 0.028, 0.024), m["shade"])
            C.beam("bridle", (1.56, s * 0.143, 0.98), (1.28, s * 0.164, 1.21), 0.021, m["copper"])

    rig["head"] = U.group("Mule nod", (1.27, 0, 1.03), rig["body"], face)
    for j in range(4):
        x = 0.607 + 0.57 * (j // 2)
        y = 0.159 * (-1 if j % 2 else 1)

        def leg():
            C.uv("haunch", (x, y, 0.544), (0.129, 0.108, 0.202), fur)
            C.beam("cannon bone", (x, y, 0.47), (x - 0.04, y, 0.12), 0.06, foot)
            C.box("hoof", (x, y, 0.072), (0.17, 0.13, 0.13), m["shade"], 0.028)

        rig[f"leg{j}"] = U.group("Mule stride", (x, y, 0.59), rig["root"], leg)
    return rig


def beast(guardian):
    m = palette("dwarves" if guardian else "orcs")
    fur = m["roof" if guardian else "brick"]
    rig = {"root": U.pivot("Paw contact", (0, 0, 0))}

    def body():
        C.uv("barrel", (-0.04, 0, 0.469), (0.499, 0.293, 0.265), fur)
        C.uv("arched back", (0.099, 0, 0.595), (0.295, 0.29, 0.236), m["hide"])
        for i in range(4):
            C.cone(
                "dorsal ridge",
                (-0.33 + i * 0.12, 0, 0.759 + i * 0.021),
                0.096,
                0,
                0.243,
                m["gold" if guardian else "hide"],
                6,
            ).rotation_euler.y = -0.59

    rig["body"] = U.group("Spine", (0, 0, 0.49), rig["root"], body)

    def head():
        C.uv("lion ruff", (0.31, 0, 0.632), (0.293, 0.357, 0.352), m["honey" if guardian else "hide"])
        C.uv("face", (0.429, 0, 0.64), (0.274, 0.278, 0.26), fur)
        C.uv("muzzle", (0.639, 0, 0.56), (0.127, 0.20, 0.115), m["linen"])
        C.uv("nose", (0.739, 0, 0.6), (0.059, 0.091, 0.053), m["shade"])
        for s in (-1, 1):
            C.uv("eye", (0.642, s * 0.142, 0.704), (0.049, 0.043, 0.042), m["light"])
            C.beam("brow", (0.651, s * 0.09, 0.728), (0.546, s * 0.228, 0.808), 0.046, m["iron"])
            C.cone("fang", (0.68, s * 0.12, 0.46), 0, 0.053, 0.159, m["ivory"])
            U.limb(
                "curled horn",
                (0.36, s * 0.224, 0.77),
                (0.19, s * 0.442, 1.103),
                [(0, 0.117, 0.108), (0.45, 0.09, 0.086), (1, 0.01, 0.01)],
                m["gold" if guardian else "ivory"],
            )
        if guardian:
            disc("forehead seal", (0.588, 0, 0.819), 0.092, 0.04, m["gold"])
            jewel((0.614, 0, 0.819), 0.055, 0.148, m["light"])

    rig["head"] = U.group("Roar", (0.268, 0, 0.62), rig["body"], head)

    def tail():
        C.curve("tail", [(-0.36, 0, 0.47), (-0.65, 0, 0.54), (-0.76, 0.05, 0.783)], 0.047, fur)
        C.uv("tail brush", (-0.765, 0.054, 0.804), (0.094, 0.085, 0.134), m["honey"])

    rig["tail"] = U.group("Tail", (-0.36, 0, 0.47), rig["body"], tail)
    for j in range(4):
        x = -0.31 + 0.598 * (j // 2)
        y = 0.195 * (-1 if j % 2 else 1)

        def leg():
            C.uv("muscle", (x, y, 0.325), (0.125, 0.133, 0.22), fur)
            C.uv("paw", (x + 0.025, y, 0.113), (0.155, 0.129, 0.119), m["hide"])
            for k in (-1, 0, 1):
                C.uv("claw", (x + 0.149, y + 0.058 * k, 0.072), (0.057, 0.034, 0.034), m["ivory"])

        rig[f"leg{j}"] = U.group("Paw stride", (x, y, 0.43), rig["root"], leg)
    return rig


def trot(rig, state, i, n):
    phase = tau * i / n
    t = i / (n - 1)
    going = state == "walk"
    rig["body"].location.z += (0.028 if going else 0.012) * sin(phase * 2 if going else phase)
    rig["head"].rotation_euler.y = 0.103 * cos(phase)
    if "tail" in rig:
        rig["tail"].rotation_euler.z = 0.47 * sin(phase)
    if going:
        for j in range(4):
            leg = rig[f"leg{j}"]
            sign = 1 if j in (0, 3) else -1
            leg.rotation_euler.y = 0.488 * sin(phase) * sign
            leg.location.z += 0.071 * max(0, -cos(phase) * sign)
        if "cart" in rig:
            rig["cart"].location.z += 0.024 * sin(phase * 2)
            for key, obj in rig.items():
                if key.startswith("wheel"):
                    obj.rotation_euler.y = phase * 0.6
    if state == "attack":
        reach = [-0.08, -0.14, 0.245, 0.16, 0.06, 0][i]
        rig["head"].rotation_euler.y = reach * 1.7
        rig["body"].rotation_euler.y = reach
        rig["root"].location.x = reach
    if state == "death":
        if "cart" in rig:
            rig["cart"].rotation_euler.x = -0.53 * t
            rig["cart"].location.z -= 0.123 * t
            for key, obj in rig.items():
                if key.startswith("wheel"):
                    obj.rotation_euler.x = 1.47 * t
                    obj.location.y *= 1 + 0.66 * t
                    obj.location.z -= 0.24 * t
        else:
            # Roll the legs with the spine, keeping the fall over the paw print.
            rig["root"].rotation_euler.x = 1.5 * t
            rig["root"].location.y = 0.46 * sin(1.5 * t)
        for j in range(4):
            rig[f"leg{j}"].rotation_euler.y = (1 if j < 2 else -1) * (1.24 if "cart" in rig else 0.63) * t
