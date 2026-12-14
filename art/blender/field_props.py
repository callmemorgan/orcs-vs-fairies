"""Small battlefield models, animated standards and the account collection.

Model the relief facing -Y. The presentation pivot turns it toward the fixed
isometric camera, keeping the original 64 by 32 projection for all props.
"""

from math import cos, sin, pi, tau
import common as C
import units as U
from world_expansion import ring
from retinue import jewel
from companion_ids import PICKUPS, SEALS, BANNERS


def materials():
    colors = dict(
        ink="171a2d",
        iron="435065",
        ash="a4a7a2",
        silver="d6edf8",
        pearl="ffefd5",
        brass="b26326",
        gold="f3ae43",
        lemon="ffe78f",
        coal="362331",
        bone="dcc795",
        wood="73422b",
        red="b42518",
        amber="ff731a",
        snow="f6f9ff",
        cobalt="245dba",
        ice="6cd8ff",
        fern="027962",
        mint="51f6ac",
        scarlet="f3400d",
        orange="ff820e",
        yellow="ffdc3e",
    )
    shine = dict(amber=1.4, lemon=0.65, ice=0.56, mint=0.65, scarlet=0.69, orange=1.3, yellow=2.1, snow=0.22)
    return {
        k: C.material(
            "Field " + k,
            v,
            metallic=0.53 if k in ("gold", "silver", "brass", "iron") else 0,
            emission=shine.get(k, 0),
        )
        for k, v in colors.items()
    }


def face(pivot, angle=-0.39):
    pivot.rotation_euler = (angle, 0, pi / 4)
    return pivot


def plate(name, points, y, mat, thickness=0.035):
    obj = U.profile(name, points, thickness, mat)
    obj.location.y = y
    return obj


def roundel(name, pos, r, d, mat, n=24):
    obj = C.cone(name, pos, r, r, d, mat, n)
    obj.rotation_euler.x = pi / 2
    return obj


def loop_shape(obj, count, vertices):
    """One periodic set of absolute vertex positions, editable as shape keys."""
    obj.shape_key_add(name="Rest")
    for frame in range(2, count + 1):
        key = obj.shape_key_add(name=f"Phase {frame:02}", from_mix=False)
        for point, var in zip(key.data, vertices(tau * (frame - 1) / count), strict=True):
            point.co = var
        for f, value in ((frame - 1, 0), (frame, 1), (frame + 1, 0)):
            key.value = value
            key.keyframe_insert(data_path="value", frame=f)


def animate(pivot, frames, pose):
    for i in range(frames + 1):
        pose(pivot, i * tau / frames)
        for key in ("location", "rotation_euler", "scale"):
            pivot.keyframe_insert(data_path=key, frame=i + 1)


def glint(x, y, z, mat, index, frames):
    star = plate(
        "glint",
        [
            (0.014, 0.013),
            (0.086, 0),
            (0.014, -0.012),
            (0, -0.084),
            (-0.014, -0.012),
            (-0.061, 0),
            (-0.014, 0.013),
            (0, 0.106),
        ],
        0,
        mat,
        0.012,
    )
    star.location = x, y, z

    def pose(obj, p):
        obj.location.z = z + 0.05 * sin(p + index)
        obj.scale = (0.55 + 0.43 * cos(p + index),) * 3

    animate(star, frames, pose)
    return star


def pickup(asset, m, frames):
    def icon():
        if asset == "artifact-ember-blade":
            plate(
                "ember flare",
                [
                    (-0.078, -0.092),
                    (-0.104, 0.104),
                    (-0.045, 0.202),
                    (0.008, 0.347),
                    (0.106, 0.135),
                    (0.081, -0.046),
                    (0.043, -0.101),
                ],
                0,
                m["red"],
                0.064,
            )
            plate(
                "molten crystal",
                [(-0.055, -0.099), (-0.065, 0.138), (0.008, 0.343), (0.066, 0.119), (0.044, -0.099)],
                -0.037,
                m["amber"],
            )
            plate(
                "fire facet",
                [(0, -0.074), (0.006, 0.285), (0.047, 0.113), (0.019, -0.074)],
                -0.059,
                m["lemon"],
                0.016,
            )
            C.curve(
                "wing guard",
                [
                    (-0.197, 0, -0.041),
                    (-0.131, 0, -0.116),
                    (0, 0, -0.103),
                    (0.131, 0, -0.116),
                    (0.197, 0, -0.041),
                ],
                0.032,
                m["gold"],
            )
            C.beam("handle", (0, 0, -0.09), (0, 0, -0.298), 0.042, m["coal"])
            roundel("sunstone", (0, -0.041, -0.125), 0.063, 0.051, m["lemon"], 8)
            jewel((0, 0, -0.291), 0.07, 0.117, m["gold"])
        elif asset == "artifact-iron-aegis":
            outline = [
                (-0.257, 0.166),
                (0, 0.279),
                (0.257, 0.166),
                (0.234, -0.047),
                (0.139, -0.194),
                (0, -0.314),
                (-0.139, -0.194),
                (-0.234, -0.047),
            ]
            for k, (r, col) in enumerate(((1.13, "iron"), (1, "silver"), (0.794, "cobalt"))):
                plate("engraved aegis", [(x * r, z * r) for x, z in outline], -0.04 * k, m[col], 0.065)
            for s in (-1, 1):
                C.beam("heraldic rays", (s * 0.214, -0.112, 0.153), (0, -0.13, -0.036), 0.024, m["silver"])
            jewel((0, -0.134, 0), 0.093, 0.414, m["ice"])
        else:
            for s in (-1, 1):
                for i in range(3):
                    x = 0.333 - 0.048 * i
                    z = 0.245 - 0.142 * i
                    wing = [
                        (0.025, 0.043 - i * 0.053),
                        (0.183, z - 0.102),
                        (x, z),
                        (0.89 * x, z - 0.108),
                        (0.597 * x, z - 0.187),
                        (0.051, -0.135 - i * 0.028),
                    ]
                    plate(
                        "kingfisher plume",
                        [(a * s, b) for a, b in wing],
                        -0.018 * i,
                        m["pearl" if i == 0 else "mint"],
                    )
            roundel("pendant", (0, -0.055, 0.013), 0.129, 0.101, m["gold"], 8)
            roundel("malachite", (0, -0.117, 0.013), 0.093, 0.037, m["fern"], 8)
            jewel((0, -0.153, 0.024), 0.061, 0.17, m["mint"])
            jewel((0, -0.05, -0.193), 0.067, 0.155, m["gold"])

    pivot = U.group("Suspended artifact", (0, 0, 0), None, icon)

    def hover(obj, p):
        obj.location.z = 0.456 + 0.043 * sin(p)
        obj.rotation_euler = (
            -0.43 + 0.045 * cos(p),
            (0.729 if asset == PICKUPS[0] else 0) + 0.078 * sin(p),
            pi / 4 + 0.22 * cos(p),
        )

    animate(pivot, frames, hover)
    halo = U.pivot("Glints", (0, 0, 0))
    for i, s in enumerate((-1, 1)):
        star = glint(0.284 * s, -0.052, 0.427 + 0.182 * s, m["lemon"], pi * i, frames)
        # The glints share the view axis while the pendant rocks independently.
        star.parent = halo
    face(halo, 0)
    return C.setup_render(40, 44, (20, 39))


def relic(m, frames):
    # A neutral faceted stone and metal cage take the current team's Phaser tint.
    def body():
        jewel((0, 0, 0), 0.192, 0.639, m["snow"])
        for s in (-1, 1):
            C.curve(
                "silver cradle",
                [(0, 0, -0.363), (0.244 * s, 0, -0.082), (0.22 * s, 0, 0.115), (0.099 * s, 0, 0.239)],
                0.028,
                m["silver"],
            )
        ring("stone girdle", (0, 0, -0.044), 0.213, 0.021, m["iron"])
        ring("stellar ring", (0, 0, 0), 0.261, 0.014, m["snow"]).rotation_euler.y = 0.39
        jewel((0, 0, 0.387), 0.051, 0.123, m["snow"])

    pivot = U.group("Observatory", (0, 0, 0), None, body)

    def hover(obj, p):
        obj.location.z = 0.517 + 0.048 * sin(p)
        obj.rotation_euler = (-0.22, 0.12 * cos(p), pi / 4 + 0.37 * sin(p))

    animate(pivot, frames, hover)
    return C.setup_render(34, 50, (17, 46))


def fire(m, frames):
    for i in range(7):
        a = tau * i / 7
        C.beam(
            "charred splinter",
            (-0.014 * cos(a), -0.014 * sin(a), 0.117),
            (0.32 * cos(a), 0.32 * sin(a), 0.05),
            0.067,
            m["coal" if i % 2 else "wood"],
            7,
        )
        C.uv("live coal", (0.207 * cos(a), 0.207 * sin(a), 0.109), (0.083, 0.087, 0.042), m["scarlet"])

    def tongue(x, y, base, r, h, k, col):
        def vertices(p):
            verts = []
            for j in range(8):
                t = j / 7
                radius = r * (1.12 - t) * (1.01 + 0.23 * sin(t * pi) + 0.148 * cos(k + p * 2 - t * 5))
                if j == 7:
                    radius = 0.005
                center = x + 0.099 * t * sin(k + p - t * 4) + 0.032 * t * cos(2 * p + k)
                width = y + 0.056 * t * cos(k + 2 * p - 3 * t)
                high = base + h * t * (1 + 0.148 * cos(2 * p + k) + 0.083 * sin(3 * p - 0.7 * k))
                for n in range(9):
                    a = n * tau / 9
                    verts.append((center + radius * cos(a), width + radius * sin(a), high))
            return verts

        faces = [tuple(reversed(range(9))), tuple(range(63, 72))]
        for j in range(7):
            for n in range(9):
                i = j * 9 + n
                k2 = j * 9 + (n + 1) % 9
                faces.append((i, k2, k2 + 9, i + 9))
        obj = C.mesh("flame " + col, vertices(0), faces, m[col])
        for poly in obj.data.polygons:
            poly.use_smooth = True
        loop_shape(obj, frames, vertices)

    def bonfire():
        for i, (x, y, h, r, col) in enumerate(
            [
                (-0.135, 0.117, 0.61, 0.139, "scarlet"),
                (0.102, 0.121, 0.591, 0.144, "scarlet"),
                (-0.026, 0.012, 0.829, 0.151, "orange"),
                (0.159, -0.055, 0.447, 0.119, "orange"),
                (-0.156, -0.061, 0.413, 0.093, "orange"),
                (0, -0.154, 0.506, 0.12, "yellow"),
            ]
        ):
            tongue(x, y, 0.103, r, h, i * 1.431, col)
        for i in range(5):
            spark = C.uv("flying ember", (0, 0, 0), (0.021, 0.025, 0.046), m["yellow"])

            def rise(obj, p):
                t = (p / tau + i * 0.211) % 1
                obj.location = (
                    (0.238 + 0.036 * sin(3 * p)) * (-1) ** i,
                    0.071 * cos(p + i),
                    0.211 + t * 0.811,
                )
                obj.scale = (0.023 * sin(pi * t), 0.024 * sin(pi * t), 0.051 * sin(pi * t))

            animate(spark, frames, rise)

    face(U.group("Wind", (0, 0, 0), None, bonfire), 0)
    return C.setup_render(48, 61, (24, 49))


def remains(m):
    for s in (-1, 1):
        a = (-0.246 if s == 1 else 0, 0 if s == 1 else -0.246, 0.033)
        b = (0.246 if s == 1 else 0, 0 if s == 1 else 0.246, 0.033)
        C.beam("old bone", a, b, 0.024, m["bone"])
        for x, y, z in (a, b):
            C.uv("knuckle", (x, y, z), (0.043, 0.041, 0.031), m["bone"])

    def helmet():
        U.loft(
            "discarded helm",
            [
                (0.063, 0, 0, 0.143, 0.141),
                (0.131, 0, 0, 0.132, 0.125),
                (0.194, 0, 0, 0.081, 0.082),
                (0.208, 0, 0, 0.026, 0.027),
            ],
            m["iron"],
        )
        C.cone("frayed lining", (0, 0, 0.069), 0.15, 0.152, 0.038, m["brass"])
        C.curve("broken ridge", [(0, -0.147, 0.073), (0, 0, 0.21), (0, 0.147, 0.073)], 0.016, m["bone"])

    obj = U.group("fallen helm", (0, 0, 0.084), None, helmet)
    obj.rotation_euler.x = -0.526
    obj.location.z = 0.117
    return C.setup_render(34, 27, (17, 18))


def stage(asset, frames):
    m = materials()
    if asset in PICKUPS:
        return pickup(asset, m, frames)
    if asset == "world-fire":
        return fire(m, frames)
    if asset == "objective-relic":
        return relic(m, frames)
    if asset == "remains":
        return remains(m)
    if asset == "objective-banner":
        return flag(m, frames)
    if asset in BANNERS + SEALS:
        return award(asset, m, frames)
    raise ValueError(asset)


def silk(pos, mats, frames):
    """A continuous double-sided hem. The hoist is fixed and the free edge waves."""
    columns, rows = 20, 24

    def vertices(p):
        return [pos(i / columns, j / rows, p) for j in range(rows + 1) for i in range(columns + 1)]

    faces = []
    for j in range(rows):
        for i in range(columns):
            k = j * (columns + 1) + i
            faces.append((k, k + columns + 1, k + columns + 2, k + 1))
    obj = C.mesh("woven pennant", vertices(0), faces, mats[0])
    for mat in mats[1:]:
        obj.data.materials.append(mat)
    for poly in obj.data.polygons:
        j, i = divmod(poly.index, columns)
        poly.use_smooth = True
        if j in (0, rows - 1) or i in (0, columns - 1):
            poly.material_index = 1
        elif j in (2, rows - 3):
            poly.material_index = 2
    obj.modifiers.new("lined silk", "SOLIDIFY").thickness = 0.012
    loop_shape(obj, frames, vertices)
    return obj


def flag(m, frames):
    def design():
        C.cone("polished staff", (0, 0, 0.619), 0.039, 0.029, 1.229, m["iron"])
        C.cone("shoe", (0, 0, 0.073), 0.081, 0.051, 0.142, m["silver"], 8)
        for z in (0.157, 0.789, 1.217):
            C.cone("collar", (0, 0, z), 0.06, 0.06, 0.061, m["silver"], 8)
        jewel((0, 0, 1.313), 0.073, 0.192, m["snow"])

        def pos(u, v, p):
            edge = 0.681 - 0.182 * (1 - abs(v * 2 - 1)) * u**3
            x = 0.011 + u * edge
            y = u * 0.101 * sin(6 * u + 0.7 * v - p)
            z = 1.183 - 0.365 * v + u * (0.058 * sin(5 * u - p) - 0.036)
            return (x, y, z)

        silk(pos, [m["snow"], m["iron"], m["silver"]], frames)

    face(U.group("Owner's colours", (0, 0, 0), None, design), 0)
    return C.setup_render(48, 68, (9, 59))


# Deep cloth, bright enamel and a luminous stone on each house's insignia.
HERALDRY = {
    "orcs": ("842619", "ed6624", "ffb42b"),
    "fairies": ("11574f", "29a978", "9effc1"),
    "dwarves": ("173963", "3783b4", "61d5ff"),
    "undead": ("402059", "8147ac", "83f4bb"),
    "tideborn": ("0c5467", "dd633a", "97f5ff"),
    "automata": ("392e50", "a987d2", "df92ff"),
}


def emblem(house, m):
    """Raised motifs face -Y in a unit-radius local frame."""

    def inlay(points, col="gold", y=0, d=0.143):
        return plate(house + " inlay", points, y, m[col], d)

    def stroke(points, col="ink", r=0.069):
        C.curve("chasing", [(x, -0.138, z) for x, z in points], r, m[col])

    def badge(x, z, r, col):
        roundel("enamel", (x, -0.19 if col == "gem" else -0.121, z), r, 0.127, m[col], 8)

    if house == "orcs":
        inlay([(-0.73, 0.72), (0.73, 0.72), (0.73, -0.238), (0, -0.927), (-0.73, -0.238)], "gold")
        inlay(
            [(-0.57, 0.56), (0.57, 0.56), (0.57, -0.168), (0, -0.739), (-0.57, -0.168)],
            "bright",
            -0.085,
            0.059,
        )
        inlay(
            [(-0.44, 0.348), (0, 0.23), (0.44, 0.348), (0.356, 0.042), (0, -0.083), (-0.356, 0.042)],
            "ink",
            -0.161,
        )
        for s in (-1, 1):
            inlay(
                [
                    (0.414 * s, -0.577),
                    (0.74 * s, -0.21),
                    (0.934 * s, 0.296),
                    (0.513 * s, -0.098),
                    (0.259 * s, -0.231),
                ],
                "pearl",
                -0.16,
            )
        badge(0, -0.41, 0.12, "gold")
    elif house == "fairies":
        inlay(
            [
                (0, 0.943),
                (-0.48, 0.642),
                (-0.71, 0.206),
                (-0.613, -0.312),
                (0, -0.939),
                (0.613, -0.312),
                (0.71, 0.206),
                (0.48, 0.642),
            ],
            "gem",
        )
        stroke([(0, 0.64), (0, 0.104), (0, -0.764)], "cloth", 0.061)
        for s in (-1, 1):
            stroke([(0, -0.25), (0.456 * s, 0.16)], "cloth", 0.072)
            inlay([(0.411 * s, -0.72), (0.911 * s, -0.294), (0.96 * s, 0.176), (0.66 * s, -0.312)], "gold")
    elif house == "dwarves":
        inlay(
            [
                (-0.869, 0.56),
                (-0.642, 0.808),
                (0.642, 0.808),
                (0.869, 0.56),
                (0.869, 0.114),
                (0.599, 0.02),
                (0.199, 0.02),
                (0.156, -0.769),
                (0, -0.931),
                (-0.156, -0.769),
                (-0.199, 0.02),
                (-0.599, 0.02),
                (-0.869, 0.114),
            ]
        )
        for s in (-1, 1):
            inlay(
                [
                    (0.51 * s, 0.854),
                    (0.799 * s, 0.931),
                    (0.915 * s, 0.714),
                    (0.913 * s, 0.079),
                    (0.705 * s, -0.048),
                    (0.51 * s, 0.036),
                ],
                "pearl",
                -0.081,
            )
        badge(0, 0.434, 0.296, "cloth")
        inlay([(-0.211, 0.441), (0, 0.694), (0.211, 0.441), (0, 0.166)], "gem", -0.204)
    elif house == "undead":
        inlay(
            [
                (-0.735, 0.099),
                (-0.677, 0.546),
                (-0.389, 0.841),
                (0.389, 0.841),
                (0.677, 0.546),
                (0.735, 0.099),
                (0.611, -0.332),
                (0.354, -0.447),
                (0.354, -0.777),
                (-0.354, -0.777),
                (-0.354, -0.447),
                (-0.611, -0.332),
            ],
            "pearl",
        )
        for s in (-1, 1):
            badge(s * 0.342, 0.113, 0.249, "ink")
            badge(s * 0.342, 0.113, 0.106, "gem")
            stroke([(s * 0.123, -0.499), (s * 0.123, -0.783)], "ink", 0.041)
        inlay([(0, -0.104), (0.153, -0.387), (-0.153, -0.387)], "ink", -0.118)
    elif house == "tideborn":
        for i in range(5):
            a = (i - 2) * 0.485

            def point(t, v):
                return (t * sin(a) + v * cos(a), -0.633 + t * cos(a) - v * sin(a))

            inlay(
                [
                    point(0.054, 0),
                    point(0.888, -0.298),
                    point(1.27, -0.271),
                    point(1.468, 0),
                    point(1.27, 0.271),
                    point(0.888, 0.298),
                ],
                "bright" if i % 2 else "pearl",
                -0.061 + 0.033 * abs(i - 2),
            )
            stroke([point(0.326, 0), point(1.348, 0)], "gold", 0.043)
        badge(0, -0.572, 0.289, "gem")
    else:
        for i in range(8):
            a = i * pi / 4
            tooth = C.box(
                "gear tooth", (0.809 * sin(a), 0, 0.809 * cos(a)), (0.293, 0.236, 0.361), m["pearl"], 0.045
            )
            tooth.rotation_euler.y = a
        roundel("gear rim", (0, -0.047, 0), 0.813, 0.226, m["gold"])
        roundel("ceramic plate", (0, -0.122, 0), 0.613, 0.186, m["pearl"], 6)
        roundel("gear inset", (0, -0.173, 0), 0.464, 0.212, m["ink"], 6)
        roundel("power cell", (0, -0.242, 0), 0.291, 0.162, m["gem"], 6)


def seal(m):
    for s in (-1, 1):
        plate(
            "folded ribbon",
            [
                (0.019 * s, -0.139),
                (0.162 * s, -0.147),
                (0.276 * s, -0.34),
                (0.149 * s, -0.304),
                (0.113 * s, -0.423),
            ],
            0.032,
            m["bright"],
            0.033,
        )
        C.beam("gold ribbon edge", (0.018 * s, 0.017, -0.146), (0.114 * s, 0.017, -0.42), 0.013, m["gold"])
    for y, r, d, col in (
        (0, 0.323, 0.081, "brass"),
        (-0.025, 0.297, 0.052, "gold"),
        (-0.045, 0.266, 0.041, "cloth"),
    ):
        roundel("cast medallion", (0, y, 0), r, d, m[col], 32)
    for i in range(16):
        a = i * tau / 16
        C.uv("pearled bezel", (0.302 * cos(a), -0.049, 0.302 * sin(a)), (0.021, 0.019, 0.021), m["gold"])
    ring("gold wire", (0, -0.064, 0), 0.267, 0.014, m["lemon"]).rotation_euler.x = pi / 2
    for s in (-1, 1):
        plate(
            "side leaf",
            [(0.26 * s, 0), (0.314 * s, 0.062), (0.422 * s, 0), (0.314 * s, -0.062)],
            -0.07,
            m["gold"],
            0.034,
        )
        roundel("rivet", (0.314 * s, -0.112, 0), 0.032, 0.034, m["gem"], 8)


def standard(m, frames):
    C.cone("standard pole", (0, 0.169, 0.646), 0.043, 0.033, 1.252, m["wood"])
    C.cone("standard foot", (0, 0.169, 0.103), 0.093, 0.044, 0.211, m["brass"], 8)
    for z in (0.09, 0.201, 1.198, 1.305):
        C.cone("pole cuff", (0, 0.169, z), 0.064, 0.064, 0.039, m["gold"])
    jewel((0, 0.169, 1.419), 0.073, 0.203, m["gem"])
    C.beam("crossbar socket", (0, 0.169, 1.229), (0, 0, 1.229), 0.046, m["brass"])
    C.beam("gilt crossbeam", (-0.398, 0.006, 1.229), (0.398, 0.006, 1.229), 0.037, m["gold"])
    for s in (-1, 1):
        C.uv("ball finial", (0.424 * s, 0, 1.229), (0.056, 0.054, 0.056), m["gold"])
        for x in (0.103, 0.273):
            ring("suspension loop", (s * x, 0, 1.198), 0.063, 0.016, m["gold"]).rotation_euler.y = pi / 2
        C.beam("pendant cord", (s * 0.404, 0, 1.226), (s * 0.404, 0, 0.844), 0.013, m["gold"])
        C.cone("tassel", (s * 0.404, 0, 0.781), 0.064, 0.023, 0.181, m["bright"], 10)
        C.uv("tassel mount", (s * 0.404, 0, 0.887), (0.049, 0.049, 0.051), m["gold"])

    def pos(u, v, p):
        s = u * 2 - 1
        x = 0.331 * s + v**2 * 0.067 * cos(p - v * 3)
        y = -0.053 + 0.039 * cos(s * 2 * pi) * (0.29 + v) + 0.083 * v**2 * sin(p - 6 * v + 1.4 * s)
        z = 1.169 - v * (0.641 + 0.207 * (1 - abs(s))) + 0.047 * v**2 * cos(p - 4 * v + s)
        return (x, y, z)

    silk(pos, [m["cloth"], m["gold"], m["bright"]], frames)


def award(asset, m, frames):
    banner = asset in BANNERS
    house = asset.split("-")[0]
    for key, col in zip(("cloth", "bright", "gem"), HERALDRY[house]):
        m[key] = C.material(house + " " + key, col, emission=0.413 if key == "gem" else 0)
    mount = U.group(
        "Victory standard" if banner else "Honor seal",
        (0, 0, 0),
        None,
        lambda: standard(m, frames) if banner else seal(m),
    )
    mark = U.group("Insignia", (0, 0, 0), mount, lambda: emblem(house, m))
    if banner:
        mark.scale = (0.238,) * 3

        def sway(obj, p):
            obj.location = (
                0.013 * cos(p - 1.264),
                -0.143 + 0.013 * sin(p - 2.36),
                0.807 + 0.009 * cos(p - 1.711),
            )
            obj.rotation_euler = (0.073 * cos(p - 1.264), 0.039 * sin(p - 1.471), 0.077 * cos(p - 2.397))

        animate(mark, frames, sway)
        face(mount, -0.121)
        return C.setup_render(54, 78, (27, 69))
    mark.scale = (0.227,) * 3
    mark.location = (0, -0.118, 0)
    face(mount, -pi / 6)
    return C.setup_render(46, 44, (23, 20))
