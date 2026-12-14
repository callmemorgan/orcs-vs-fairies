"""Architectural trim and silhouettes, modeled for the two visible isometric facades."""

from math import atan2, cos, hypot, sin, pi, tau
import bpy
import common as C
from scenery_forms import blade
from world_expansion import ring, crystal


def line(name, points, r, mat):
    ob = C.curve(name, points, r, mat)
    for v in ob.data.splines[0].bezier_points:
        v.handle_left_type = v.handle_right_type = "VECTOR"
    return ob


def standard(x, y, z, width, length, cloth, trim, house, side=False):
    """A pole-mounted, folded standard. The rod is fixed into the wall."""
    before = set(bpy.context.scene.objects)

    def p(u, v, d=0):
        return (x + d, y + u * width, z - v * length) if side else (x + u * width, y - d, z - v * length)

    C.beam("heraldic spar", p(-0.63, 0), p(0.63, 0), 0.036, trim)
    for s in (-1, 1):
        C.beam("wall bracket", p(0.46 * s, 0, -0.154), p(0.46 * s, 0, 0.019), 0.029, trim)
        C.uv("end button", p(0.65 * s, 0), (0.048,) * 3, trim)
    pts = []
    for v in range(5):
        for i in range(9):
            u = (i - 4) / 8
            pts.append(p(u, v / 4 * (1 - 0.28 * abs(u)), 0.033 * sin(11 * u + v * 0.33) + v * 0.015))
    flag = C.mesh(
        "pointed house standard", pts, [(i, i + 9, i + 10, i + 1) for i in range(36) if i % 9 != 8], cloth
    )
    flag.modifiers.new("embossed cloth", "SOLIDIFY").thickness = 0.024
    for index in (0, 8):
        C.curve("gilt selvedge", pts[index::9], 0.013, trim)
    line("bottom braid", pts[-9:], 0.012, trim)

    def symbol(u, v):
        return p(u, v, 0.093)

    if house == "tideborn":
        C.curve(
            "tide spiral",
            [
                symbol((0.335 - i * 0.012) * cos(i * 0.417), 0.453 + (0.162 - i * 0.0059) * sin(i * 0.417))
                for i in range(23)
            ],
            0.022,
            trim,
        )
    elif house == "dwarf":
        for u in (-0.19, 0.19):
            line("silver rune", [symbol(0, 0.237), symbol(u, 0.384), symbol(0, 0.557)], 0.028, trim)
        C.beam("rune staff", symbol(0, 0.16), symbol(0, 0.81), 0.022, trim)
    elif house == "automata":
        line(
            "trident circuit",
            [symbol(-0.251, 0.22), symbol(-0.217, 0.449), symbol(0.217, 0.449), symbol(0.251, 0.22)],
            0.022,
            trim,
        )
        C.beam("circuit trace", symbol(0, 0.164), symbol(0, 0.766), 0.022, trim)
    else:
        line("chief's sigil", [symbol(-0.274, 0.27), symbol(0, 0.682), symbol(0.274, 0.27)], 0.041, trim)

    for obj in set(bpy.context.scene.objects) - before:
        obj["join_height"] = z


def lantern(pos, metal, light):
    x, y, z = pos
    C.cone("lit sconce", pos, 0.082, 0.109, 0.236, light, 8)
    C.cone("sconce roof", (x, y, z + 0.16), 0.144, 0.029, 0.1, metal, 8)
    C.cone("sconce base", (x, y, z - 0.15), 0.079, 0.118, 0.082, metal, 8)
    for s in (-1, 1):
        C.beam(
            "sconce rib",
            (x + s * 0.081, y - 0.041, z - 0.121),
            (x + s * 0.098, y - 0.057, z + 0.124),
            0.013,
            metal,
            6,
        )


def stairs(r, m):
    for i in range(3):
        C.box(
            "split threshold",
            (0, -r - 0.38 + i * 0.13, 0.045 + 0.058 * i),
            (1.02 - 0.071 * i, 0.235, 0.108 + 0.113 * i),
            m,
            0.022,
        )


def deepforge(role, r, h, m):
    brass, iron = m["brass"], m["steel"]
    blue = C.material("dwarven blue wool", "184777")
    fire = C.material("amber glow", "ff9227", emission=1.41)
    # Lintel and sockets set the entrance apart from the dark window recesses.
    for s in (-1, 1):
        x = s * 0.369
        line(
            "heavy door surround",
            [
                (x, -r - 0.114, 0.212),
                (x, -r - 0.114, 1.142),
                (s * 0.191, -r - 0.114, 1.31),
                (0, -r - 0.114, 1.31),
            ],
            0.062,
            iron,
        )
        C.box("door jamb foot", (x, -r - 0.127, 0.451), (0.184, 0.177, 0.397), m["stone"], 0.021)
        lantern((s * (r - 0.18), -r - 0.194, 1.405), iron, fire)
        for j in (-1, 0, 1):
            y = j * r * 0.62
            C.box("forge slit", (s * (r + 0.077), y, 0.792), (0.025, 0.086, 0.47), fire, 0.012)
        # Shallow courses break up the visible expanse of the side wall.
        for k in range(1, int(h / 0.315)):
            C.box(
                "dressed stone seam",
                (s * (r + 0.034), 0, 0.20 + 0.293 * k),
                (0.015, 2 * r, 0.023),
                iron,
                0.004,
            )
        for t in (-1, 1):
            px, py = s * r, t * r
            C.box("brass plinth", (px, py, h + 0.336), (0.334, 0.333, 0.069), iron, 0.012)
            C.cone(
                "hammered corner finial", (px, py, h + 0.713), 0.188, 0.041, 0.173, brass, 4
            ).rotation_euler.z = pi / 4
    C.box("keystone", (0, -r - 0.147, 1.263), (0.203, 0.115, 0.17), brass, 0.021)
    if role in ("hq", "tower", "barracks"):
        standard(r + 0.115, 0, h + 0.112, 0.584, 1.046, blue, brass, "dwarf", True)
    if role == "hq":
        for s in (-1, 1):
            x = s * 0.83
            C.box("turret cornice", (x, 0.55, 2.748), (0.692, 0.769, 0.084), iron, 0.019)
            for y in (0.393, 0.686):
                C.box("turret light", (x + s * 0.318, y, 2.363), (0.032, 0.132, 0.291), fire, 0.012)
            C.box("front turret light", (x, 0.19, 2.364), (0.131, 0.051, 0.276), fire, 0.012)
            C.cone("copper needle", (x, 0.55, 3.303), 0.066, 0.012, 0.265, brass, 8)
        for z, w in ((2.45, 1.193), (2.566, 1.344), (2.755, 0.808)):
            C.box("copper hip course", (0, 0.3, z), (w, w, 0.052), iron, 0.013)
        C.box("lantern cupola", (0, 0.30, 3.02), (0.31, 0.31, 0.258), fire, 0.031)
        C.cone("slate spire", (0, 0.30, 3.31), 0.314, 0.022, 0.392, iron, 4).rotation_euler.z = pi / 4
        standard(-0.66, -r - 0.12, 1.686, 0.322, 0.82, blue, brass, "dwarf")
    elif role == "depot":
        # Vaulted copper-and-slate lid over the stored cargo.
        C.uv("curved vault lining", (0, 0.09, 1.069), (0.903, 0.73, 0.571), m["dark"])
        for j in range(8):
            a = (j + 0.5) * pi / 8
            span = 2 * sin(pi / 16) * hypot(0.914 * sin(a), 0.588 * cos(a))
            slate = C.box(
                "vault plate",
                (0.914 * cos(a) * cos(pi / 16), 0.092, 1.063 + 0.588 * sin(a) * cos(pi / 16)),
                (span + 0.018, 1.41, 0.116),
                iron,
                0.024,
            )
            slate.rotation_euler.y = atan2(0.588 * cos(a), 0.914 * sin(a))
        for y in (-0.593, -0.057, 0.726):
            C.curve(
                "vault copper band",
                [(0.962 * cos(a * pi / 12), y, 1.066 + 0.677 * sin(a * pi / 12)) for a in range(13)],
                0.052,
                brass,
            )
        C.uv("vault gable", (0, -0.55, 1.042), (0.879, 0.071, 0.586), m["dark"])
        for i in range(-3, 4):
            C.box(
                "vent grille",
                (i * 0.185, -0.645, 1.346 - abs(i) * 0.047),
                (0.061, 0.064, 0.515 - abs(i) * 0.088),
                brass,
                0.011,
            )
    elif role == "barracks":
        for z in (2.36, 2.587):
            C.box("chimney iron collar", (-0.7, 0.5, z), (0.511, 0.511, 0.078), iron, 0.011)
        for j in (-1, 1):
            C.box("forge window", (j * 0.674, -r - 0.093, 0.872), (0.278, 0.063, 0.432), fire, 0.019)
            for u in (-0.065, 0.065):
                C.box("grating", (j * 0.674 + u, -r - 0.131, 0.871), (0.043, 0.049, 0.423), iron, 0.011)
    else:
        for i in range(4):
            C.box(
                "rear battlement",
                (-r + 0.091, -0.595 + 0.39 * i, 2.204),
                (0.278, 0.23, 0.372),
                m["stone"],
                0.018,
            )
        for y in (-r, r):
            for x in (-0.451, 0, 0.451):
                C.box("merlon", (x, y, 2.176), (0.269, 0.24, 0.23), m["stone"], 0.022)


def ashen(role, r, h, m):
    bone, soul, slate = m["bone"], m["soul"], m["dark"]
    violet = C.material("dark purple slate", "49275d")
    for sign in (-1, 1):
        # The second arch, steps and side windows follow the pointed crypt roof.
        x = sign * 0.464
        line(
            "portico rib",
            [(x, -r - 0.056, 0.167), (x, -r - 0.056, 1.054), (0, -r - 0.056, 1.523)],
            0.043,
            slate,
        )
        C.beam(
            "entry glow", (0.227 * sign, -r - 0.037, 0.429), (0.227 * sign, -r - 0.037, 1.081), 0.025, soul
        )
        for y in (-r * 0.45, r * 0.45):
            c = sign * r * 0.955
            line(
                "lancet surround",
                [
                    (c, y - 0.161, 0.478),
                    (c, y - 0.161, 1.134),
                    (c, y, 1.365),
                    (c, y + 0.161, 1.134),
                    (c, y + 0.161, 0.478),
                ],
                0.027,
                bone,
            )
            C.box("stone sill", (c, y, 0.469), (0.13, 0.401, 0.062), slate, 0.014)
        if role != "depot":
            # Stepped roof courses and hip flashing, attached to the roof corners.
            for z, factor in ((h + 0.19, 1.067), (h + 0.379, 0.861), (h + 0.602, 0.602)):
                C.box("shadow eave", (0, 0, z), (factor * r * 2, factor * r * 2, 0.048), violet, 0.012)
            for y in (-1, 1):
                C.beam(
                    "carved hip rib",
                    (sign * r * 1.065, y * r * 1.065, h + 0.201),
                    (sign * r * 0.33, y * r * 0.33, h + 0.84),
                    0.032,
                    slate,
                )
        if role in ("hq", "barracks"):
            tower = (sign * r * 0.902, -r * 0.864)
            C.cone("outer shrine", (*tower, 1.03), 0.159, 0.101, 1.769, slate, 6)
            C.cone("shrine crown", (*tower, 1.955), 0.179, 0.118, 0.18, bone, 6)
            C.cone("shrine flame", (*tower, 2.152), 0.102, 0.012, 0.28, soul, 6)
            C.beam(
                "shrine slit",
                (tower[0], tower[1] - 0.151, 0.66),
                (tower[0], tower[1] - 0.119, 1.395),
                0.024,
                soul,
                6,
            )
    if role in ("hq", "tower"):
        for z, rad in ((h + 0.796, 0.279), (h + 1.104, 0.213), (h + 1.332, 0.27)):
            C.cone("reliquary collar", (0, 0, z), rad + 0.059, rad, 0.09, bone, 6)
        for i in range(6):
            a = tau * i / 6
            C.beam(
                "high sanctuary light",
                (0.279 * cos(a), 0.279 * sin(a), h + 0.849),
                (0.224 * cos(a), 0.224 * sin(a), h + 1.151),
                0.022,
                soul,
                6,
            )
    if role == "hq":
        for x in (-0.94, 0.94):
            for z in (2.474, 2.837):
                C.cone("spire fillet", (x, 0.48, z), 0.236, 0.245, 0.085, bone, 6)
            C.cone("burial needle", (x, 0.48, 3.536), 0.053, 0, 0.312, bone, 6)
        for i in range(3):
            C.box("rose light", ((i - 1) * 0.196, -0.221, 2.326), (0.085, 0.04, 0.273), soul, 0.02)
    if role == "depot":
        for i in (-1, 0, 1):
            y = 0.41 * i
            C.curve(
                "ossuary vault",
                [(0.874 * cos(a * pi / 10), y, 0.861 + 0.69 * sin(a * pi / 10)) for a in range(11)],
                0.047,
                bone,
            )
        C.beam("memorial rail", (-0.727, -r - 0.088, 0.62), (0.727, -r - 0.088, 0.62), 0.038, bone)


def tide_sail(r, m):
    """Four ribbed, tensioned canvas panels with a dyed tide spiral."""
    for side in range(4):
        a = side * pi / 2

        def pos(u, v, out=0):
            x = r * u * (1 - v)
            y = -r * (1 - v**0.76) - out
            z = 1.374 + v * 0.985 + 0.166 * u * u * (1 - v) + 0.062 * cos(4 * pi * u) * (1 - v)
            return (x * cos(a) - y * sin(a), x * sin(a) + y * cos(a), z)

        rows = 9
        pts = [pos(j / 12 - 1, k / rows) for k in range(rows) for j in range(25)] + [pos(0, 1)]
        faces = [(i, i + 1, i + 26, i + 25) for i in range(25 * (rows - 1)) if i % 25 != 24]
        faces.extend([((rows - 1) * 25 + j, (rows - 1) * 25 + j + 1, len(pts) - 1) for j in range(24)])
        sheet = C.mesh("scalloped canvas", pts, faces, m["shell"])
        sheet.modifiers.new("oilcloth hem", "SOLIDIFY").thickness = 0.019
        for p in sheet.data.polygons:
            p.use_smooth = True
        C.curve("teal piping", [pos(j / 12 - 1, 0, 0.014) for j in range(25)], 0.034, m["seaDark"])
        C.curve("corner cord", [pos(1, j / 10) for j in range(11)], 0.025, m["wood"])
        if side == 1:
            spiral = []
            for j in range(38):
                t = 0.285 * j
                v = 0.326 + (0.222 - j * 0.005) * sin(t)
                u = (0.349 - 0.0082 * j) * cos(t)
                spiral.append(pos(u, v, 0.054))
            C.curve("dyed wave", spiral, 0.037, m["seaDark"])
    C.cone("sail cap", (0, 0, 2.382), 0.137, 0.041, 0.212, m["coral"], 8)


def reef(role, r, m):
    rope, coral, flag = m["shell"], m["coral"], m["seaDark"]

    def weed(x, y, h):
        C.uv("damp stone", (x, y, 0.158), (0.214, 0.151, 0.157), m["rock"])
        for j in range(4):
            a = j * 2.421
            blade(
                "kelp frond",
                [
                    (x, y, 0.093),
                    (x + 0.091 * cos(a), y + 0.091 * sin(a), h * 0.61),
                    (x + 0.188 * cos(a), y + 0.188 * sin(a), h * (0.86 + 0.147 * cos(a))),
                ],
                [0.014, 0.071, 0.004],
                m["kelp"],
            )

    for d in (-1, 1):
        weed(r + 0.063, d * r * 0.776, 0.487)
        weed(d * r * 0.708, -r - 0.127, 0.371)
    if role in ("hq", "barracks"):
        stairs(r, m["sand"])
        for s in (-1, 1):
            for j in (-1, 0, 1):
                y = r * 0.566 * j
                C.uv("porthole rim", (s * (r + 0.026), y, 0.709), (0.07, 0.184, 0.184), m["shellShade"])
                C.uv("blue glass", (s * (r + 0.077), y, 0.709), (0.051, 0.122, 0.122), flag)
            if role == "hq":
                for t in (-1, 1):
                    C.uv("coral tip", ((r - 0.05) * 0.6 * s, t * (r - 0.05) * 0.6, 1.802), (0.116,) * 3, rope)
        standard(r + 0.129, 0.341, 1.537, 0.49, 0.908, flag, rope, "tideborn", True)
        C.beam("signal staff", (r + 0.09, 0.341, 0.113), (r + 0.09, 0.341, 1.683), 0.033, m["wood"])
        if role == "hq":
            C.box("terraced shell seat", (0, 0, 1.095), (2.29, 2.29, 0.204), m["sand"], 0.081)
            standard(-0.809, -r - 0.111, 1.481, 0.414, 0.757, flag, rope, "tideborn")
            C.beam("signal staff", (-0.809, -r - 0.044, 0.111), (-0.809, -r - 0.044, 1.592), 0.032, m["wood"])
            for i in range(3):
                ring(
                    "seashell tier",
                    (0, 0.15, 1.281 + i * 0.081),
                    0.918 - 0.051 * i,
                    0.044,
                    coral if i == 1 else rope,
                )
        else:
            tide_sail(r, m)
    if role == "depot":
        for i in range(4):
            C.box("jetty board", (0, -0.697 - i * 0.111, 0.343), (0.788, 0.104, 0.075), m["wood"], 0.018)
        for s in (-1, 1):
            for y in (-0.713, -1.04):
                C.cone("jetty mooring", (s * 0.36, y, 0.253), 0.06, 0.05, 0.5, m["wood"], 8)
                C.cone("mooring line", (s * 0.36, y, 0.429), 0.07, 0.07, 0.057, rope, 8)
            C.curve(
                "shell awning",
                [(s * 0.728, 0.507, 0.323), (s * 0.622, 0.513, 0.742), (s * 0.377, 0.515, 0.961)],
                0.052,
                coral,
            )
        for s in (-1, 1):
            C.uv("canopy pearl", (0.377 * s, 0.515, 0.961), (0.076,) * 3, rope)
        C.beam("drying rack", (-0.377, 0.515, 0.961), (0.377, 0.515, 0.961), 0.041, m["wood"])
        for j in (-1, 0, 1):
            C.beam("hanging cord", (0.19 * j, 0.515, 0.961), (0.19 * j, 0.515, 0.719), 0.014, rope)
            C.uv("cowrie", (0.19 * j, 0.515, 0.701), (0.05, 0.05, 0.071), rope)
        ring("inner pool", (0, 0, 0.378), 0.563, 0.022, m["shallow"])
        ring("pool ripple", (0.098, -0.041, 0.377), 0.264, 0.017, m["shallow"])
    if role == "tower":
        standard(0, -0.69, 1.545, 0.397, 0.831, flag, rope, "tideborn")
        for i in range(6):
            a = tau * i / 6
            C.beam(
                "sea wall rib",
                (0.74 * cos(a), 0.74 * sin(a), 0.163),
                (0.49 * cos(a), 0.49 * sin(a), 0.879),
                0.101,
                coral,
                8,
            )
            C.uv("coral nodule", (0.54 * cos(a), 0.54 * sin(a), 0.76), (0.09,) * 3, rope)
        for s in (-1, 1):
            C.beam("conch crest", (-0.117, 0.11 * s, 2.419), (-0.097, 0.23 * s, 2.761), 0.036, coral)
            C.uv("spire pearl", (-0.097, 0.23 * s, 2.756), (0.073,) * 3, rope)


def foundry(role, r, h, m):
    bronze, ceramic, iron = m["bronze"], m["ceramic"], m["dark"]
    flag = C.material("plum insignia", "57346f")
    if role != "tower":
        stairs(r, iron)
        for s in (-1, 1):
            for y in (-r * 0.693, r * 0.693):
                C.box("housing stay", (s * (r + 0.043), y, h * 0.48 + 0.21), (0.115, 0.112, h), bronze, 0.029)
                C.box(
                    "conduit glow",
                    (s * (r + 0.109), y, h * 0.54 + 0.193),
                    (0.032, 0.034, h * 0.412),
                    m["glow"],
                    0.004,
                )
            for t in (-1, 1):
                x, y = s * r, t * r
                C.box("machine footing", (x, y, 0.408), (0.321, 0.31, 0.618), iron, 0.054)
                C.box("bronze gasket", (x, y, 0.674), (0.342, 0.33, 0.106), bronze, 0.017)
                C.uv("porcelain bolt", (x + s * 0.155, y, 0.413), (0.044, 0.083, 0.083), ceramic)
        for i in (-1, 0, 1):
            C.box(
                "lit grille",
                (i * 0.157, -r - 0.071, 0.57),
                (0.054, 0.045, min(h * 0.416, 0.526)),
                m["glow"],
                0.01,
            )
    if role == "hq":
        for z, rad, mat in (
            (1.728, 0.759, bronze),
            (1.876, 0.699, ceramic),
            (2.283, 0.538, bronze),
            (2.571, 0.356, bronze),
        ):
            ring("core containment", (0, 0.1, z), rad, 0.043, mat)
        for a in (0, pi):
            C.curve(
                "induction arch",
                [
                    (0.71 * sin(a), 0.834 * cos(a), 1.61),
                    (0.52 * sin(a), 0.721 * cos(a), 2.082),
                    (0.19 * sin(a), 0.342 * cos(a), 2.589),
                ],
                0.058,
                bronze,
            )
        C.cone("crown insulator", (0, 0.1, 2.643), 0.382, 0.18, 0.164, iron, 8)
        crystal("keystone", (0, 0.1, 2.7), 0.133, 0.31, m)
        for s in (-1, 1):
            standard(0.714 * s, -r - 0.111, 1.32, 0.401, 0.816, flag, ceramic, "automata")
            C.cone("smokestack rim", (0.85 * s, 0.77, 2.197), 0.172, 0.172, 0.127, ceramic, 16)
            C.cone("dark flue", (0.85 * s, 0.77, 2.263), 0.119, 0.119, 0.03, iron, 16)
    elif role == "tower":
        for j in range(8):
            a = j * tau / 8
            x, y = 0.551 * cos(a), 0.551 * sin(a)
            t = C.box("flared foot", (x, y, 0.44), (0.272, 0.268, 0.607), iron, 0.035)
            t.rotation_euler = (0, -0.345, a)
            C.uv("collar pin", (x * 1.252, y * 1.252, 0.43), (0.055,) * 3, m["glow"])
        standard(0, -0.491, 1.621, 0.36, 0.82, flag, ceramic, "automata")
        ring("prism cradle", (0, 0, 1.861), 0.478, 0.062, bronze)
        ring("prism orbit", (0, 0, 2.102), 0.54, 0.021, bronze)
    elif role == "depot":
        for s in (-1, 1):
            for z in (0.42, 1.24, 1.678):
                C.cone("silo band", (0.53 * s, 0.69, z), 0.236, 0.236, 0.058, iron, 16)
            C.cone("sealed tank", (0.53 * s, 0.69, 1.796), 0.206, 0.132, 0.089, ceramic, 12)
            C.box("ore basket", (0.526 * s, -0.939, 0.195), (0.518, 0.47, 0.281), iron, 0.038)
            C.box("copper rail", (0.526 * s, -0.981, 0.333), (0.563, 0.466, 0.08), bronze, 0.027)
            for i in range(4):
                crystal(
                    "crystal stockpile",
                    ((0.372 + 0.104 * i) * s, -0.951, 0.344),
                    0.089,
                    0.262 + 0.081 * (i % 3),
                    m,
                )
        for j in range(-2, 3):
            C.box(
                "roof slat",
                (j * 0.338, 0, 1.109),
                (0.318, 1.628, 0.088),
                ceramic if not j % 2 else bronze,
                0.017,
            ).rotation_euler.x = 0.18
    else:
        for s in (-1, 1):
            x, y = 0.7 * s, 0.77
            for z in (1.691, 2.074, 2.327):
                C.cone("pipe ring", (x, y, z), 0.176, 0.176, 0.068, iron, 12)
            C.cone("box-flue recess", (x, y, 2.441), 0.111, 0.111, 0.045, iron, 12)
            C.box("engine pod", (s * (r + 0.084), 0.074, 0.584), (0.344, 1.33, 1.054), iron, 0.047)
            for j in range(5):
                C.box(
                    "radiator fin",
                    (s * (r + 0.24), -0.48 + 0.271 * j, 0.669),
                    (0.147, 0.133, 0.831),
                    bronze,
                    0.025,
                )
        standard(0.515, -r - 0.17, 1.623, 0.473, 0.926, flag, ceramic, "automata")
        for j in range(4):
            C.box("vent louvre", (0, -0.42 + j * 0.199, 1.701), (1.465, 0.06, 0.055), bronze, 0.015)


def battlements(house, gate, m):
    """Stone piers carry trim on the side face as well as over the doorway."""
    r = 1.03 if gate else 0.48
    h = 1.75 if gate else 1.399
    if house == "fairy" and gate:
        for s in (-1, 1):
            x = 0.794 * s
            C.curve(
                "living arch bracket",
                [(x, -0.593, 0.687), (x, -0.821, 0.852), (x, -0.749, 1.363)],
                0.078,
                m["wood"],
            )
            C.uv("carved leaf support", (x, -0.78, 1.084), (0.188, 0.092, 0.253), m["flag"])
            C.curve(
                "binding root", [(x, -0.58, 1.266), (x, 0.005, 1.557), (x, 0.593, 1.266)], 0.083, m["wood"]
            )
            for y in (-0.62, -0.25, 0.21, 0.53):
                for t in (-1, 1):
                    blade(
                        "gate canopy sprig",
                        [
                            (x, y, 1.798),
                            (x + 0.174 * s, y + 0.086 * t, 2.034),
                            (x + 0.381 * s, y + 0.114 * t, 2.103),
                        ],
                        [0.043, 0.155, 0.014],
                        m["leaf"],
                    )
                C.uv("golden bud", (x + 0.114 * s, y, 1.928), (0.053, 0.061, 0.069), m["ivory"])
        return
    for s in (-1, 1):
        y = s * (0.688 if gate else 0.359)
        C.box("corner quoins", (r + 0.017, y, h * 0.51), (0.093, 0.153, h - 0.19), m["trim"], 0.018)
        for z in (0.261, h - 0.176):
            C.box("corner cap", (r + 0.048, y, z), (0.107, 0.196, 0.078), m["stone"], 0.012)
        if house == "dwarf":
            x = s * (0.971 if gate else 0.38)
            C.beam(
                "battered pier",
                (x, -0.935 if gate else -0.714, 0.21),
                (x, -0.859 if gate else -0.509, 1.293),
                0.087,
                m["stone"],
                8,
            )
        if house == "tideborn":
            C.uv("pier pearl", (r + 0.09, y, h * 0.621), (0.045, 0.072, 0.078), m["ivory"])
    if gate:
        for j in (-1, 0, 1):
            C.box("stepped battlement", (j * 0.393, 0.612, 2.132), (0.263, 0.313, 0.268), m["stone"], 0.038)
        for s in (-1, 1):
            x = 0.762 * s
            C.box("portal lamp bracket", (x, -0.902, 1.433), (0.156, 0.318, 0.077), m["trim"], 0.015)
            lantern(
                (x, -1.001, 1.611), m["trim"], m["light"] if house in ("automata", "undead") else m["ivory"]
            )
    if house in ("dwarf", "orc", "automata", "tideborn"):
        standard(
            r + 0.075,
            0,
            h - 0.09,
            0.54 if gate else 0.396,
            0.957 if gate else 0.742,
            m["flag"],
            m["ivory"] if house in ("tideborn", "orc") else m["trim"],
            house,
            True,
        )
    else:
        for s in (-1, 1):
            x = r + 0.053
            if house == "undead":
                C.curve(
                    "pointed lancet",
                    [(x, s * 0.201, 0.345), (x, s * 0.178, 1.033), (x, 0, 1.233)],
                    0.039,
                    m["ivory"],
                )
                C.beam("ghost light", (x, s * 0.057, 0.482), (x, s * 0.057, 0.996), 0.026, m["light"])
            else:
                C.curve(
                    "wall ivy",
                    [(x, s * 0.306, 0.069), (x, s * 0.172, 0.486), (x, -s * 0.203, 1.458)],
                    0.037,
                    m["wood"],
                )
                for j in range(3):
                    y = s * (0.165 - j * 0.129)
                    blade(
                        "ivy spray",
                        [
                            (x, y, 0.573 + j * 0.28),
                            (x + 0.091, y + s * 0.182, 0.689 + j * 0.28),
                            (x + 0.095, y + s * 0.228, 0.873 + j * 0.28),
                        ],
                        [0.026, 0.123, 0.006],
                        m["leaf"],
                    )


def ironclad(role, m):
    if role in ("hq", "barracks"):
        for s in (-1, 1):
            lantern((0.577 * s, -1.576, 1.062), m["iron"], m["amber"])
        if role == "hq":
            standard(1.32, -0.158, 1.562, 0.61, 1.114, m["red"], m["ivory"], "orc", True)
        else:
            for j in range(5):
                C.box(
                    "foundry grate",
                    (1.561, -0.36 + j * 0.241, 0.627),
                    (0.044, 0.111, 0.609),
                    m["amber"],
                    0.014,
                )
            for z in (0.408, 0.847):
                C.box("furnace rail", (1.588, 0.108, z), (0.053, 1.241, 0.048), m["iron"], 0.011)
    elif role == "tower":
        standard(0.797, 0.103, 2.917, 0.591, 0.958, m["red"], m["ivory"], "orc", True)
        lantern((0.727, -0.727, 3.249), m["iron"], m["amber"])
        for z in (0.693, 1.587, 2.416):
            C.beam("side rail", (0.579, -0.575, z), (0.579, 0.575, z), 0.058, m["woodlight"])
        C.beam("cross brace", (0.579, -0.575, 0.706), (0.579, 0.575, 1.613), 0.06, m["iron"])
    else:
        for y in (-0.643, 0.103):
            C.curve(
                "log tie",
                [(-0.666, y, 0.101), (-0.333, y, 0.783), (0.028, y, 0.783), (0.377, y, 0.104)],
                0.027,
                m["gold"],
            )


def woodland(role, m):
    glow = C.material("fae heartlight", "6effe8", emission=1.056)
    if role == "hq":
        for i in range(9):
            a = 2.4 * i
            r = 0.6 + (i % 3) * 0.24
            x, y, z = r * cos(a), r * sin(a), 2.45 + (i % 3) * 0.28
            for j in range(3):
                v = a + 1.153 * j
                C.uv(
                    "lilac blossom",
                    (x + 0.116 * cos(v), y + 0.116 * sin(v), z + 0.19),
                    (0.131, 0.092, 0.082),
                    m["purple" if j else "pink"],
                )
            if i % 2:
                for k in range(3):
                    v = a + 0.218 * (k - 1)
                    drop = (x + 0.206 * cos(v), y + 0.206 * sin(v), z - 0.294 - 0.14 * (k % 2))
                    C.beam("cascading vine", (x, y, z), drop, 0.012, m["leaf"])
                    C.uv("dew drop", drop, (0.041, 0.041, 0.072), glow)
        for side in (-1, 1):
            C.curve(
                "living arch",
                [(side * 0.429, -0.582, 0.22), (side * 0.393, -0.641, 1.069), (0, -0.611, 1.501)],
                0.048,
                m["gold"],
            )
    elif role == "tower":
        pts = []
        for i in range(39):
            t = i / 38
            a = t * tau * 1.83
            pts.append(((0.779 - t * 0.383) * cos(a), (0.779 - t * 0.383) * sin(a), 0.28 + t * 2.048))
        C.curve("luminous creeper", pts, 0.024, m["gold"])
        for p in pts[2::4]:
            C.uv("fae berry", p, (0.052, 0.052, 0.085), glow)
    elif role == "barracks":
        for j in range(8):
            a = tau * j / 8
            C.curve(
                "gold vein",
                [
                    (1.156 * cos(a), 1.156 * sin(a), 1.752),
                    (0.572 * cos(a), 0.572 * sin(a), 2.382),
                    (0, 0, 2.542),
                ],
                0.023,
                m["gold"],
            )
            C.uv("petal cabochon", (1.149 * cos(a), 1.149 * sin(a), 1.753), (0.071, 0.071, 0.108), glow)
    else:
        for j in range(8):
            a = tau * j / 8
            C.uv("luminous seed", (0.602 * cos(a), 0.602 * sin(a), 0.259), (0.057, 0.057, 0.074), glow)
