"""The Lantern Keepers. All proportions and poses are in the shared game projection."""

from math import cos, pi, sin, tau

import common as C
import units as U
from retinue import jewel


def colors():
    m = {
        "jade": "168884",
        "silk": "32b5a4",
        "teal": "10505b",
        "night": "102d36",
        "bronze": "b06832",
        "gold": "f4bc60",
        "steel": "a8bebb",
        "silver": "e7f4de",
        "mail": "48656c",
        "hide": "532f27",
        "strap": "935339",
        "ink": "121725",
        "glass": "ff921b",
        "flame": "ffda74",
        "saffron": "f4a42c",
    }
    return {
        k: C.material(
            "Keeper " + k,
            v,
            metallic=0.5 if k in ("steel", "silver", "gold", "bronze", "mail") else 0,
            emission={"glass": 1.35, "flame": 2.2}.get(k, 0),
        )
        for k, v in m.items()
    }


def lamp(center, scale, m):
    x, y, z = center
    r = scale
    for h, lower, upper, depth, metal in (
        (-0.81, 0.36, 0.74, 0.19, "bronze"),
        (-0.66, 0.81, 0.81, 0.14, "gold"),
        (0, 0.70, 0.88, 1.23, "glass"),
        (0.65, 0.98, 0.94, 0.13, "bronze"),
        (0.83, 0.98, 0.39, 0.35, "gold"),
        (1.04, 0.32, 0.25, 0.14, "bronze"),
    ):
        C.cone("lantern " + metal, (x, y, z + r * h), r * lower, r * upper, depth * r, m[metal], 8)
    for j in range(8):
        a = tau * j / 8
        v, w = cos(a), sin(a)
        C.beam(
            "lantern frame",
            (x + v * 0.72 * r, y + w * 0.72 * r, z - 0.65 * r),
            (x + v * 0.92 * r, y + w * 0.92 * r, z + 0.65 * r),
            0.061 * r,
            m["bronze"],
            6,
        )
        if j % 2 == 0:
            jewel((x + 0.8 * r * v, y + 0.8 * r * w, z - 0.09 * r), 0.14 * r, 0.76 * r, m["flame"])
    C.curve(
        "lantern loop",
        [
            (x, y + dy * r, z + dz * r)
            for dy, dz in ((-0.24, 1), (-0.25, 1.34), (0, 1.51), (0.25, 1.34), (0.24, 1))
        ],
        0.068 * r,
        m["gold"],
    )


def cloak(m, heavy):
    # The central fold and train are continuous, with a piped scalloped edge.
    rows = []
    for k in range(9):
        t = k / 8
        row = []
        for j in range(25):
            v = (j - 12) / 12
            wave = cos(3 * pi * v)
            x = -0.14 - (0.29 if heavy else 0.79) * t**1.35 + 0.13 * v * v * t - (0.025 + 0.046 * t) * wave
            # Clear the belt and skirt between the shoulders and the hem.
            if heavy:
                x -= 0.11 * sin(pi * t)
            y = (0.31 + (0.14 if heavy else 0.28) * t) * v
            z = 1.43 - (1.11 if heavy else 0.97) * t + t * t * (0.043 * wave + 0.1 * v * v)
            row.append((x, y, z))
        rows.append(row)
    cloth = C.mesh(
        "gathered mantle",
        sum(rows, []),
        [(i, i + 1, i + 26, i + 25) for i in range(8 * 25) if i % 25 < 24],
        m["teal" if heavy else "jade"],
    )
    cloth.modifiers.new("tailored cloth", "SOLIDIFY").thickness = 0.024
    for f in cloth.data.polygons:
        f.use_smooth = True
    for j in (0, 24):
        C.curve("mantle braid", [row[j] for row in rows], 0.019, m["gold"])
    for j in (4, 12, 20):
        C.curve("mantle silk", [(row[j][0] - 0.025, *row[j][1:]) for row in rows], 0.014, m["silk"])
    C.curve("mantle hem", rows[-1], 0.022, m["gold"])


def mask(m, heavy):
    U.loft(
        "faceted mask",
        [
            (1.42, 0.16, 0, 0.086, 0.09),
            (1.54, 0.115, 0, 0.20, 0.21),
            (1.78, 0.065, 0, 0.24, 0.24),
            (1.92, 0.025, 0, 0.16, 0.17),
        ],
        m["night"],
    )
    for side in (-1, 1):
        C.beam("amber eye", (0.315, 0.042 * side, 1.676), (0.278, 0.17 * side, 1.718), 0.032, m["flame"], 8)
        C.curve(
            "raised cheek guard",
            [(0.295, 0.026 * side, 1.52), (0.285, 0.166 * side, 1.579), (0.158, 0.248 * side, 1.679)],
            0.038,
            m["mail" if heavy else "teal"],
        )
    if heavy:
        U.loft(
            "fluted sallet",
            [
                (1.716, 0.004, 0, 0.344, 0.312),
                (1.83, -0.01, 0, 0.331, 0.31),
                (1.966, -0.036, 0, 0.251, 0.238),
                (2.04, -0.05, 0, 0.12, 0.12),
                (2.06, -0.061, 0, 0.045, 0.052),
            ],
            m["steel"],
            16,
        )
        C.cone("helmet rim", (0.003, 0, 1.765), 0.361, 0.345, 0.082, m["gold"], 16)
        C.cone("helmet shadow", (0.003, 0, 1.721), 0.352, 0.36, 0.022, m["bronze"], 16)
        U.profile(
            "swept sun crest",
            [(0.288, 1.795), (0.188, 2.07), (-0.091, 2.235), (-0.361, 2.17), (-0.19, 2.057), (-0.116, 1.893)],
            0.073,
            m["bronze"],
        )
        C.curve(
            "crest fillet",
            [(0.288, 0, 1.806), (0.171, 0, 2.055), (-0.086, 0, 2.2), (-0.327, 0, 2.161)],
            0.027,
            m["gold"],
        )
        for side in (-1, 1):
            C.uv("ear guard", (0.023, 0.286 * side, 1.624), (0.141, 0.051, 0.145), m["bronze"])
            C.uv("guard rivet", (0.023, 0.336 * side, 1.624), (0.061, 0.022, 0.061), m["gold"])
        jewel((0.357, 0, 1.785), 0.048, 0.148, m["glass"])
    else:
        U.loft(
            "wind hood",
            [
                (1.455, -0.088, 0, 0.18, 0.24),
                (1.629, -0.065, 0, 0.286, 0.296),
                (1.77, 0.004, 0, 0.303, 0.317),
                (1.908, 0.014, 0, 0.34, 0.271),
                (2.014, -0.119, 0, 0.249, 0.179),
                (2.044, -0.32, 0, 0.172, 0.106),
                (2.08, -0.587, 0, 0.013, 0.012),
            ],
            m["jade"],
        )
        for side in (-1, 1):
            C.curve(
                "hood edging",
                [
                    (0.374, 0, 1.864),
                    (0.302, 0.171 * side, 1.815),
                    (0.172, 0.265 * side, 1.7),
                    (0.143, 0.254 * side, 1.529),
                ],
                0.024,
                m["gold"],
            )
            C.curve(
                "hood silk",
                [(0.243, 0.183 * side, 1.9), (-0.03, 0.168 * side, 2.01), (-0.331, 0.088 * side, 2.071)],
                0.015,
                m["silk"],
            )
        jewel((0.368, 0, 1.861), 0.04, 0.132, m["flame"])


def armor(m, heavy):
    U.loft(
        "quilted tunic",
        [
            (0.56, -0.014, 0, 0.244, 0.32),
            (0.756, 0, 0, 0.209, 0.285),
            (1.19, 0, 0, 0.238, 0.295),
            (1.399, 0, 0, 0.198, 0.28),
        ],
        m["teal"],
    )
    U.loft(
        "cuirass",
        [
            (0.906, 0.025, 0, 0.213, 0.25),
            (1.05, 0.027, 0, 0.222, 0.279),
            (1.274, 0.033, 0, 0.268, 0.364),
            (1.39, 0.006, 0, 0.21, 0.32),
            (1.455, 0, 0, 0.138, 0.176),
        ],
        m["steel" if heavy else "mail"],
    )
    for z, r, d, col in (
        (0.866, 0.276, 0.158, "hide"),
        (0.966, 0.261, 0.041, "bronze"),
        (1.412, 0.302, 0.12, "teal"),
        (1.467, 0.28, 0.064, "jade"),
    ):
        o = C.cone("sash", (0.014, 0, z), r, r - 0.015, d, m[col], 14)
        o.scale.x = 0.91
    for side in (-1, 1):
        C.curve(
            "breast chevron",
            [(0.302, 0, 1.131), (0.266, 0.162 * side, 1.215), (0.146, 0.313 * side, 1.325)],
            0.033,
            m["gold" if heavy else "silk"],
        )
        C.curve(
            "crossed baldric",
            [(0.272, 0.05 * side, 0.91), (0.154, 0.225 * side, 0.798), (-0.033, 0.296 * side, 0.753)],
            0.041,
            m["strap"],
        )
    jewel((0.283, 0, 0.876), 0.094, 0.216, m["gold"])
    jewel((0.306, 0, 1.298), 0.072, 0.196, m["glass"])
    for j in range(8):
        a = tau * j / 8
        t = C.box(
            "skirt lappet",
            (0.235 * cos(a), 0.3 * sin(a), 0.684),
            (0.064, 0.171, 0.3),
            m["mail" if heavy else "jade"],
            0.025,
        )
        t.rotation_euler = (0, -0.212, a)


def boot(m, side, heavy):
    y = (0.19 if heavy else 0.166) * side
    x = 0.047 * side
    U.limb(
        "hose",
        (0, y, 0.79),
        (x, y * 1.106, 0.3),
        [(0, 0.145, 0.135), (0.54, 0.121, 0.117), (1, 0.095, 0.094)],
        m["night"],
    )
    U.loft(
        "gaiter",
        [(0.081, x, y, 0.086, 0.101), (0.283, x, y, 0.137, 0.116), (0.416, x, y, 0.14, 0.122)],
        m["mail" if heavy else "hide"],
    )
    C.cone("boot cuff", (x, y, 0.367), 0.142, 0.156, 0.054, m["bronze"], 12)
    C.uv("kneecap", (x + 0.111, y, 0.438), (0.082, 0.115, 0.106), m["steel"])
    C.box("boot sole", (x + 0.072, y, 0.044), (0.431, 0.264, 0.085), m["ink"], 0.04)
    U.loft(
        "boot",
        [
            (0.067, x + 0.073, y, 0.216, 0.134),
            (0.132, x + 0.088, y, 0.2, 0.132),
            (0.184, x + 0.034, y, 0.134, 0.114),
            (0.234, x, y, 0.094, 0.101),
        ],
        m["mail"],
    )
    C.uv("toe cap", (x + 0.195, y, 0.11), (0.106, 0.135, 0.074), m["steel" if heavy else "teal"])


def sleeve(m, side, hand, heavy):
    socket = (0, 0.318 * side, 1.33)
    elbow = (0.059, 0.46 * side, 1.036)
    U.limb(
        "upper sleeve", socket, elbow, [(0, 0.16, 0.14), (0.48, 0.148, 0.135), (1, 0.108, 0.102)], m["night"]
    )
    C.uv("elbow", elbow, (0.116, 0.117, 0.123), m["teal"])
    U.limb(
        "glove",
        elbow,
        hand,
        [(0, 0.103, 0.11), (0.24, 0.14, 0.133), (0.84, 0.105, 0.102), (1, 0.078, 0.078)],
        m["steel" if heavy else "jade"],
    )
    C.uv("gauntlet", hand, (0.126, 0.125, 0.127), m["strap"])
    C.uv("thumb", (hand[0] + 0.06, hand[1] - 0.07 * side, hand[2] + 0.055), (0.058, 0.063, 0.08), m["hide"])
    for i in range(2):
        z = 1.236 + 0.099 * i
        r = (0.248 if heavy else 0.18) - 0.018 * i
        x, y = 0.003, side * (0.394 - 0.029 * i)
        C.cone("pauldron braid", (x, y, z), r, r * 0.991, 0.04, m["gold"], 10)
        C.cone(
            "overlapping pauldron",
            (x, y, z + 0.061),
            r * 0.98,
            r * 0.655,
            0.126,
            m["bronze" if heavy else "teal"],
            10,
        )
    C.uv("pauldron crown", (x, y, z + 0.115), (r * 0.69, r * 0.67, 0.063), m["gold" if heavy else "jade"])


def crest(m, hand):
    # All relief is built in the vertical plane of the near gauntlet.
    x, y, z = hand
    contour = [
        (-0.42, 0.312),
        (-0.23, 0.481),
        (0, 0.54),
        (0.23, 0.481),
        (0.42, 0.312),
        (0.387, -0.121),
        (0.281, -0.335),
        (0, -0.556),
        (-0.281, -0.335),
        (-0.387, -0.121),
    ]
    for k, r, d, col in (
        (0.12, 1, 0.106, "bronze"),
        (0.186, 0.96, 0.052, "gold"),
        (0.22, 0.841, 0.051, "teal"),
        (0.25, 0.67, 0.024, "bronze"),
        (0.264, 0.608, 0.019, "night"),
    ):
        U.profile("watch shield", [(a * r, b * r) for a, b in contour], d, m[col]).location = (x, y - k, z)
    for a, b in [(-0.285, 0.321), (0.285, 0.321), (-0.266, -0.207), (0.266, -0.207), (0, -0.445)]:
        C.uv("bronze stud", (x + a, y - 0.253, z + b), (0.035, 0.025, 0.035), m["gold"])
    C.curve(
        "shield lantern loop",
        [(x + dx, y - 0.291, z + dz) for dx, dz in ((-0.067, 0.126), (0, 0.233), (0.067, 0.126))],
        0.022,
        m["gold"],
    )
    for pts, col in [
        ([(-0.164, 0.084), (0, 0.177), (0.164, 0.084)], "gold"),
        ([(-0.115, 0.048), (0.115, 0.048), (0.076, -0.167), (-0.076, -0.167)], "glass"),
    ]:
        U.profile("shield lantern", pts, 0.055, m[col]).location = (x, y - 0.292, z)
    C.box("shield lantern foot", (x, y - 0.291, z - 0.184), (0.224, 0.052, 0.047), m["gold"], 0.012)


def moon_arc(m, hand):
    x, y, z = hand
    # Slim contrasting layers keep the silver crescents readable edge-on.
    C.beam("bound grip", (x, y, z - 0.2), (x, y, z + 0.21), 0.047, m["hide"])
    jewel((x, y, z - 0.207), 0.065, 0.137, m["gold"])
    C.curve(
        "swept guard",
        [(x - 0.191, y, z + 0.157), (x, y, z + 0.219), (x + 0.198, y, z + 0.255)],
        0.033,
        m["gold"],
    )
    outline = [
        (-0.071, 0.202),
        (0.066, 0.202),
        (0.117, 0.433),
        (0.265, 0.774),
        (0.449, 1.003),
        (0.211, 0.908),
        (0.033, 0.661),
        (-0.047, 0.426),
    ]
    U.profile("moon crescent", outline, 0.064, m["steel"]).location = hand
    for s in (-1, 1):
        U.profile(
            "moon facet",
            [
                (0.02, 0.207),
                (0.066, 0.211),
                (0.117, 0.433),
                (0.265, 0.774),
                (0.449, 1.003),
                (0.187, 0.779),
                (0.047, 0.469),
            ],
            0.011,
            m["silver"],
        ).location = (x, y + 0.034 * s, z)
    jewel((x + 0.032, y, z + 0.191), 0.071, 0.136, m["flame"])


def keeper(heavy):
    m = colors()
    root = U.pivot("Ground", (0, 0, 0))
    body = U.group("Spine", (0, 0, 0.785), root, lambda: armor(m, heavy))
    rig = dict(
        root=root,
        body=body,
        head=U.group("Head", (0.052, 0, 1.461), body, lambda: mask(m, heavy)),
        cape=U.group("Mantle", (-0.141, 0, 1.421), body, lambda: cloak(m, heavy)),
    )
    for s in (-1, 1):
        hand = (
            ((0.26, -0.549, 0.99) if s < 0 else (0.452, 0.608, 1.053)) if heavy else (0.365, 0.536 * s, 0.946)
        )
        rig[f"leg{s}"] = U.group(f"Stride {s}", (0, 0.184 * s, 0.716), root, lambda: boot(m, s, heavy))
        arm = rig[f"arm{s}"] = U.group(
            f"Upper arm {s}", (0, 0.318 * s, 1.33), body, lambda: sleeve(m, s, hand, heavy)
        )
        if heavy and s < 0:
            rig["shield"] = U.group("Ward", hand, arm, lambda: crest(m, hand))
        elif heavy:
            rig["lamp"] = U.group(
                "Hanging light", hand, arm, lambda: lamp((hand[0], hand[1], hand[2] - 0.398), 0.264, m)
            )
        else:
            rig[f"arc{s}"] = U.group(f"Crescent {s}", hand, arm, lambda: moon_arc(m, hand))
    return rig


def pose(rig, state, i, n):
    p = tau * i / n
    heavy = "lamp" in rig
    body = rig["body"]
    walking = state == "walk"
    body.location.z += 0.033 * abs(sin(p)) if walking else 0.014 * sin(p)
    body.rotation_euler.z = -0.133 * sin(p) if walking else 0.047 * sin(p)
    rig["head"].rotation_euler.z = 0.115 * cos(p)
    rig["cape"].rotation_euler.y = 0.089 * sin(p - 0.68) + (0.164 if walking else 0.04)
    rig["cape"].rotation_euler.x = 0.08 * cos(p)
    for side in (-1, 1):
        arm = rig[f"arm{side}"]
        arm.rotation_euler.y = 0.04 * cos(p)
        if walking:
            leg = rig[f"leg{side}"]
            leg.rotation_euler.y = (0.398 if heavy else 0.521) * side * sin(p)
            leg.location.z += 0.1 * max(0, -side * cos(p))
            arm.rotation_euler.y = -0.28 * side * sin(p)
        if not heavy:
            rig[f"arc{side}"].rotation_euler.x = -side * (0.611 + 0.055 * sin(p))
            rig[f"arc{side}"].rotation_euler.y = -0.74 if side < 0 else 0.056
    if state == "attack":
        body.rotation_euler.z = [-0.154, -0.49, 0.391, 0.263, -0.153, 0][i]
        body.rotation_euler.y = [-0.069, -0.129, 0.183, 0.121, 0.049, 0][i]
        rig["head"].rotation_euler.z = -0.61 * body.rotation_euler.z
        rig["cape"].rotation_euler.y = [0.15, 0.12, 0.31, 0.443, 0.211, 0.069][i]
        rig["arm-1"].rotation_euler.y = [0.163, 0.339, -0.84, -0.69, -0.13, 0][i]
        if heavy:
            rig["arm1"].rotation_euler.y = [-0.263, -0.563, -0.981, -0.667, -0.24, 0][i]
        else:
            rig["arc-1"].rotation_euler.y = [-0.91, -1.042, 1.44, 1.926, 0.561, -0.74][i]
            rig["arm1"].rotation_euler.y = [-0.15, -0.33, 0.127, -0.71, -0.553, 0][i]
            rig["arc1"].rotation_euler.y = [0.227, 0.651, -0.395, 1.323, 1.538, 0.056][i]
    if heavy:
        rig["shield"].rotation_euler.z = 0.42 + body.rotation_euler.z * 0.53
        rig["lamp"].rotation_euler.y = -(rig["arm1"].rotation_euler.y + body.rotation_euler.y) + (
            0.18 if walking else 0.06
        ) * cos(p)
    if state == "death":
        t = i / (n - 1)
        t = t * t * (3 - 2 * t)
        rig["root"].rotation_euler.y = -1.517 * t
        rig["root"].location.x = 0.98 * t
        rig["head"].rotation_euler.y = 0.283 * t
        rig["cape"].rotation_euler.y = -(0.2 if heavy else 0.63) * t
        for s in (-1, 1):
            arm = rig[f"arm{s}"]
            arm.rotation_euler.x = s * 0.701 * t
            arm.rotation_euler.y = 0.251 * t
            if not heavy:
                rig[f"arc{s}"].rotation_euler.x = -s * (0.611 + 0.54 * t)
                rig[f"arc{s}"].rotation_euler.y -= (1.12 + rig[f"arc{s}"].rotation_euler.y) * t
                rig[f"arc{s}"].rotation_euler.z = s * 0.553 * t
        if heavy:
            rig["shield"].rotation_euler.x = 0.55 * t
            rig["lamp"].rotation_euler.y = 1.15 * t


def hall(m):
    """Three-tile lantern sanctuary. Each gallery is built before its hanging lights."""
    import bpy

    m.update(colors())
    m["enamel"], m["iron"] = m["teal"], m["bronze"]
    m["stone"] = C.material("pearl limestone", "b7b3a0")
    m["slate"] = C.material("glazed deep teal shingles", "115263", metallic=0.22)
    m["glaze"] = C.material("sea green tile lip", "1b8082", metallic=0.23)
    m["paper"] = C.material("oiled paper", "ffce78", emission=0.62)

    def ring(name, z, r1, r2, h, mat):
        obj = C.cone(name, (0, 0, z), r1, r2, h, m[mat], 8)
        obj.rotation_euler.z = pi / 8
        return obj

    def point(a, r, z):
        return (cos(a) * r, sin(a) * r, z)

    def mark(start, frame):
        for obj in set(bpy.context.scene.objects) - start:
            obj["build_frame"] = frame

    def roof(z, size):
        # Curved, upswept eaves with an alternating lip on every course.
        for i in range(5):
            t = i / 5
            r0 = size * (1 - 0.76 * t)
            r1 = size * (1 - 0.76 * (t + 0.2))
            rise = size * 0.485
            low = z + rise * t**1.86
            high = z + rise * (t + 0.2) ** 1.86
            ring("glazed roof course", (low + high) / 2, r0, r1 + 0.028, high - low + 0.038, "slate")
            ring("tile rolled edge", low - 0.016, r0 + 0.012, r0 + 0.01, 0.032, "gold" if i == 0 else "glaze")
        ring("eave soffit", z - 0.092 * size, 0.85 * size, size, 0.128 * size, "teal")
        ring("coffered beam", z - 0.152 * size, 0.854 * size, 0.863 * size, 0.066 * size, "bronze")
        for i in range(8):
            a = (i + 0.5) * pi / 4
            C.curve(
                "swept gold hip",
                [
                    point(a, size * r, z + size * h)
                    for r, h in (
                        (0.225, 0.52),
                        (0.45, 0.305),
                        (0.697, 0.158),
                        (0.92, 0.064),
                        (1.04, 0.074),
                        (1.12, 0.178),
                    )
                ],
                0.023 * size,
                m["gold"],
            )
            jewel(point(a, size * 1.12, z + 0.205 * size), 0.042 * size, 0.149 * size, m["glass"])

    start = set(bpy.context.scene.objects)
    for z, r, b, h, col in (
        (0.226, 1.52, 1.494, 0.138, "mail"),
        (0.31, 1.51, 1.407, 0.066, "gold"),
        (0.41, 1.394, 1.38, 0.15, "stone"),
        (0.495, 1.419, 1.408, 0.052, "bronze"),
        (0.542, 1.373, 1.362, 0.063, "teal"),
        (0.584, 0.686, 0.656, 0.104, "gold"),
        (0.648, 0.576, 0.564, 0.044, "paper"),
    ):
        ring("raised gallery", z, r, b, h, col)
    for j in range(4):
        # The portals are centered on the faces, between the columns.
        a = -pi / 4 + j * pi / 2
        for k in range(4):
            z = 0.063 + 0.132 * k
            step = C.box(
                "pilgrim step",
                point(a, 1.629 - 0.121 * k, z),
                (0.398, 0.899 - 0.03 * k, 0.136),
                m["stone"],
                0.024,
            )
            step.rotation_euler.z = a
            nosing = C.box(
                "inlaid tread",
                point(a, 1.814 - 0.121 * k, z + 0.054),
                (0.036, 0.901 - 0.03 * k, 0.026),
                m["bronze"],
                0.012,
            )
            nosing.rotation_euler.z = a
    for i in range(8):
        a = (i + 0.5) * pi / 4
        for z, r, s, d, col in (
            (0.616, 0.21, 0.187, 0.23, "mail"),
            (0.76, 0.173, 0.154, 0.093, "gold"),
            (1.354, 0.119, 0.095, 1.183, "teal"),
            (1.944, 0.153, 0.172, 0.119, "gold"),
            (2.066, 0.169, 0.213, 0.152, "bronze"),
        ):
            C.cone("gallery column", point(a, 1.089, z), r, s, d, m[col], 8)
        C.curve("fluted brass inlay", [point(a, 1.202, 0.783), point(a, 1.19, 1.903)], 0.021, m["gold"])
        C.beam("tie beam", point(a, 1.09, 2.088), point(a + pi / 4, 1.09, 2.088), 0.114, m["bronze"], 8)
        if i in (1, 2, 3, 4):
            # A dark backing makes the central suspended lamp read at game scale.
            center = a + pi / 8
            panel = C.box("screen", point(center, 1.006, 1.343), (0.054, 0.79, 1.458), m["night"], 0.019)
            panel.rotation_euler.z = center
            for k in (-1, 0, 1):
                pos = point(center + k * 0.186, 1.011, 1.333)
                screen = C.box("shrine window", pos, (0.071, 0.116, 1.108), m["paper"], 0.022)
                screen.rotation_euler.z = center
    mark(start, 3)
    start = set(bpy.context.scene.objects)
    roof(2.299, 1.564)
    ring("clerestory", 3.16, 0.628, 0.599, 0.575, "teal")
    for i in range(8):
        a = i * pi / 4
        window = C.box("lantern loft", point(a, 0.562, 3.172), (0.055, 0.329, 0.359), m["paper"], 0.033)
        window.rotation_euler.z = a
        C.beam("mullion", point(a, 0.601, 2.943), point(a, 0.601, 3.405), 0.019, m["gold"])
        C.beam(
            "clerestory post",
            point(a + pi / 8, 0.607, 2.916),
            point(a + pi / 8, 0.607, 3.407),
            0.045,
            m["bronze"],
        )
        center = a + pi / 8
        C.curve(
            "vaulted brace",
            [
                point(center, 1.09, 1.562),
                point(center, 1.043, 1.857),
                point(center + pi / 8, 0.999, 2.071),
                point(center + pi / 4, 1.043, 1.857),
                point(center + pi / 4, 1.09, 1.562),
            ],
            0.041,
            m["gold"],
        )
    mark(start, 4)
    start = set(bpy.context.scene.objects)
    C.beam("lamp suspension", (0, 0, 1.793), (0, 0, 2.297), 0.041, m["gold"])
    lamp((0, 0, 1.331), 0.517, m)
    for i in (0, 2, 4, 6):
        a = i * pi / 4
        C.beam("entry chain", point(a, 1.317, 1.901), point(a, 1.317, 2.349), 0.017, m["bronze"])
        lamp(point(a, 1.317, 1.693), 0.172, m)
    roof(3.498, 0.938)
    ring("tower collar", 3.968, 0.294, 0.153, 0.168, "gold")
    ring("lantern spire", 4.169, 0.122, 0.022, 0.43, "bronze")
    jewel((0, 0, 4.371), 0.116, 0.391, m["glass"])
    mark(start, 5)
