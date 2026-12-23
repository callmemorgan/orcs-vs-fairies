"""Optional Cycles studio renders that bring the actual saved models together.

blender -b --factory-startup --python-exit-code 1 -P art/blender/faction_gallery.py
No source file is edited. The plinth and lights exist only for this review.
"""

import argparse
import random
import sys
from math import cos, sin, pi, tau, sqrt
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector

BASE = Path(__file__).resolve().parent
ROOT = BASE.parents[1]
sys.path.insert(0, str(BASE))
import common as C
from scenery_forms import blade, leafy_cluster
from retinue import jewel

# Internal unit prefix, soil, stone, enamel, foliage, highlights.
HOUSES = {
    "orcs": ("orc", "665234", "7a6d53", "a13620", "636f31", "cb9233"),
    "fairies": ("fairy", "465936", "697868", "206953", "368567", "bf7fcb"),
    "dwarves": ("dwarf", "504634", "756356", "284968", "50663d", "d79d43"),
    "undead": ("undead", "302937", "524853", "613073", "52646a", "529e8a"),
    "tideborn": ("tideborn", "957848", "a89a73", "126d75", "457e56", "df7654"),
    "automata": ("automata", "48424c", "766b60", "493d78", "485b61", "a780cc"),
    "lantern": ("lantern", "3b5443", "6c7873", "126869", "386c67", "e09045"),
}


def point(x, depth, z):
    return ((x - depth) / sqrt(2), (x + depth) / sqrt(2), z)


def place(source, x, depth, z=0, scale=1, turn=0):
    """Append objects under a display parent, keeping the authored transforms."""
    path = BASE / "scenes" / (source + ".blend")
    with bpy.data.libraries.load(str(path), link=False) as (data, take):
        take.objects = data.objects
    group = bpy.data.objects.new(source, None)
    group["model_source"] = source
    scene = bpy.context.scene
    scene.collection.objects.link(group)
    group.location = point(x, depth, z)
    group.scale = (scale,) * 3
    group.rotation_euler.z = turn
    for obj in take.objects:
        if obj.type not in ("EMPTY", "CURVE", "MESH"):
            continue
        scene.collection.objects.link(obj)
        if not obj.parent:
            obj.parent = group
    return group


def materials(house):
    _, earth, stone, enamel, fern, accent = HOUSES[house]
    return {
        k: C.material("Plinth " + k, v, metallic=0.62 if k in ("gold", "trim", "bronze") else 0)
        for k, v in dict(
            earth=earth,
            stone=stone,
            enamel=enamel,
            fern=fern,
            accent=accent,
            dust="9f9166",
            coal="1c2028",
            slate="35404a",
            oak="5e4032",
            dark="203832",
            gold="dba459",
            trim="f9d37b",
            bronze="885329",
            moss="7c894e",
        ).items()
    }


def band(name, bottom, top, z, height, mat, sides=72):
    vertices = []
    for size, h in [(bottom, z), (top, z + height)]:
        vertices.extend(
            point(6.58 * size * cos(a * tau / sides), 3.79 * size * sin(a * tau / sides), h)
            for a in range(sides)
        )
    loops = [tuple(range(sides - 1, -1, -1)), tuple(range(sides, 2 * sides))]
    loops.extend((j, (j + 1) % sides, (j + 1) % sides + sides, j + sides) for j in range(sides))
    return C.mesh(name, vertices, loops, mat)


def plinth(house, m, rng):
    band("ebony foot", 0.936, 0.972, -0.835, 0.107, m["coal"])
    band("lower gilt lip", 0.977, 0.991, -0.729, 0.053, m["gold"])
    band("inset band", 0.978, 0.976, -0.678, 0.392, m["enamel"])
    band("lower wire", 0.981, 0.981, -0.646, 0.03, m["trim"])
    band("upper wire", 0.981, 0.981, -0.37, 0.023, m["trim"])
    band("cast shoulder", 0.98, 1, -0.303, 0.082, m["bronze"])
    band("gilt rim", 1, 0.994, -0.221, 0.059, m["gold"])
    band("dressed stone", 0.989, 0.974, -0.166, 0.127, m["slate"])
    band("terrain", 0.973, 0.957, -0.041, 0.041, m["earth"])
    for j in range(48):
        a = j * tau / 48
        x, y = 6.433 * cos(a), 3.722 * sin(a)
        if abs(x) < 0.5:
            continue
        for t in (-1, 1):
            d = Vector(point(0.162 * sin(a) * t, -0.087 * cos(a) * t, 0))
            pos = Vector(point(x, y, -0.492))
            C.beam("inlaid lozenge", pos + Vector((0, 0, 0.099)), pos + d, 0.01, m["gold"], 6)
            C.beam("inlaid lozenge", pos - Vector((0, 0, 0.099)), pos + d, 0.01, m["gold"], 6)
        C.uv("brass nail", pos, (0.044,) * 3, m["trim"])
    if house != "lantern":
        place("environment-" + house + "-honor-seal", 0, -3.764, -0.417, 1.28)
    else:
        jewel(point(0, -3.761, -0.45), 0.183, 0.523, m["gold"])
    for j in range(53):
        a = j * tau / 53
        size = rng.uniform(0.098, 0.20)
        ob = C.uv(
            "edge chip",
            point(6.088 * cos(a), 3.484 * sin(a), 0.012),
            (size * 1.41, size, size * 0.48),
            m["stone" if j % 3 else "earth"],
        )
        ob.rotation_euler.z = pi * 0.75 + a
    for j in range(66):
        x = rng.uniform(-5.83, 5.83)
        y = rng.uniform(-3.36, 3.39)
        if (x / 5.93) ** 2 + (y / 3.308) ** 2 > 0.99:
            continue
        r = rng.uniform(0.082, 0.266)
        C.uv("scattered stone", point(x, y, 0.001), (r, r * 0.91, 0.017), m["stone" if j % 4 else "dust"])
    for i in range(32):
        a = tau * i / 32
        x = 5.969 * cos(a)
        y = 3.157 * sin(a)
        if (y < 0 and abs(x) < 3.73) or (y < -0.14 and i % 2 == 0):
            continue
        pos = point(x, y, 0.103)
        leafy_cluster(
            "plinth foliage", pos, rng.uniform(0.19, 0.401), [m["dark"], m["fern"], m["moss"]], rng, 29
        )
        for k in range(7):
            angle = a + k * tau / 7
            length = rng.uniform(0.13, 0.37)
            end = Vector(point(0.297 * cos(angle), 0.297 * sin(angle), length))
            blade(
                "bracken",
                [pos, Vector(pos) + end * 0.55 + Vector((0, 0, 0.108)), Vector(pos) + end],
                [0.012, 0.064, 0],
                m["fern" if k % 3 else "accent"],
            )


def dais(x, depth, radius, h, m):
    C.cone("stone riser", point(x, depth, h * 0.39), radius, radius - 0.068, h * 0.78, m["slate"], 32)
    C.cone("brass rim", point(x, depth, h * 0.79), radius - 0.052, radius - 0.052, h * 0.127, m["gold"], 32)
    C.cone("paved top", point(x, depth, h * 0.92), radius - 0.078, radius - 0.105, h * 0.16, m["stone"], 32)


def ensemble(house, m):
    faction = HOUSES[house][0]
    lantern = house == "lantern"
    hq = "lantern-hall" if lantern else faction + "-hq"
    dais(0, 1.053, 2.262, 0.464, m)
    place("building-" + hq, 0, 1.053, 0.464, 1.04)
    for sign in (-1, 1):
        x = sign * 3.491
        if lantern:
            place("environment-tree-pine", x, 1.79, 0, 0.963, -1 * sign)
        else:
            dais(x, 1.397, 1.003, 0.278, m)
            source = "building-core-" + house + "-beacon" if sign < 0 else "building-" + faction + "-tower"
            place(source, x, 1.397, 0.278, 0.955 if sign < 0 else 0.869, 0)
        tree = house in ("fairies", "orcs", "lantern")
        scenery = (
            ("tree-oak" if sign > 0 else "tree-pine")
            if tree
            else ("crystal" if house in ("automata", "undead") else "ore")
        )
        place("environment-" + scenery, sign * 4.999, 1.057, 0.009, 0.664 if tree else 1.19, sign)
        for k in range(2):
            place(
                "dressing-daisies" if tree else "environment-reeds",
                sign * (4.562 + 0.73 * k),
                -0.114 - 0.24 * k,
                0,
                1.21,
                k * 2.76,
            )
        if not lantern:
            place("environment-" + house + "-victory-banner", sign * 2.563, 0.638, 0.943, 1.34, -sign * 0.231)
            C.beam(
                "standard post",
                point(sign * 2.563, 0.893, 0),
                point(sign * 2.563, 0.893, 2.555),
                0.061,
                m["oak"],
            )
    if lantern:
        place("unit-lantern-sentinel", -1.485, -1.626, 0.019, 1.33, -0.217)
        place("unit-lantern-duelist", 1.552, -1.688, 0.019, 1.441, -1.359)
        place("environment-market", 4.455, -1.037, 0.012, 1.297)
        place("unit-world-guardian", -4.484, -1.196, 0.013, 1.518, -0.029)
        place("environment-objective-relic", 0, -2.857, 0.045, 0.994)
        return
    dais(0, -2.20, 1.138, 0.247, m)
    place("unit-core-" + house + "-commander", 0, -2.20, 0.247, 1.14, -0.315)
    place("unit-" + faction + "-cavalry", -4.573, -1.04, 0.014, 1.112, 0.056)
    place("unit-" + faction + "-melee", -2.142, -1.878, 0.015, 1.158, -0.401)
    place("unit-" + faction + "-ranged", 2.101, -1.914, 0.016, 1.173, -1.146)
    place("unit-" + faction + "-special", 4.494, -1.058, 0.014, 1.114, -1.656)


def fit_camera(scene):
    """Frame the actual geometry, including roof finials and the curved foot."""
    graph = bpy.context.evaluated_depsgraph_get()
    camera = scene.camera
    view = camera.matrix_world.inverted()
    minimum = np.full(2, np.inf)
    maximum = -minimum
    for obj in scene.objects:
        if obj.type not in ("MESH", "CURVE") or obj.hide_render:
            continue
        evaluated = obj.evaluated_get(graph)
        mesh = evaluated.to_mesh()
        data = np.empty(len(mesh.vertices) * 3, dtype=np.float32)
        mesh.vertices.foreach_get("co", data)
        evaluated.to_mesh_clear()
        if not data.size:
            continue
        transform = np.array(view @ evaluated.matrix_world)
        projected = data.reshape((-1, 3)) @ transform[:2, :3].T + transform[:2, 3]
        minimum = np.minimum(minimum, projected.min(axis=0))
        maximum = np.maximum(maximum, projected.max(axis=0))
    w, h = maximum - minimum
    mx, my = (minimum + maximum) * 0.5
    camera.location += camera.matrix_world.to_3x3() @ Vector((mx, my, 0))
    camera.data.ortho_scale = max(w / 0.946, h * scene.render.resolution_x / scene.render.resolution_y / 0.91)


def save_studio(scene, house):
    """Keep the original actor rigs playable side by side above a static display."""
    # Building timelines contain construction and ruin states. Only the
    # complete pose belongs in this character review. Preserve every state
    # in the separate original files.
    for group in list(scene.objects):
        if not group.get("model_source", "").startswith("building-"):
            continue
        for obj in group.children_recursive:
            if obj.animation_data:
                hidden = obj.hide_render
                obj.animation_data_clear()
                obj.hide_render = obj.hide_viewport = hidden
    scene.timeline_markers.clear()
    for name, frame in [("Idle", 1), ("Walk", 5), ("Attack", 13), ("Fall", 19)]:
        scene.timeline_markers.new(name, frame=frame)
    scene.frame_start, scene.frame_end, scene.render.fps = 1, 24, 10
    scene.frame_set(1)
    scene.name = house.capitalize() + " | Ensemble"
    if "projection_calibration" in scene:
        del scene["projection_calibration"]
    for area in bpy.context.screen.areas:
        if area.type != "VIEW_3D":
            continue
        viewport = area.spaces.active
        viewport.overlay.show_overlays = False
        viewport.region_3d.view_perspective = "CAMERA"
        viewport.shading.type = "SOLID"
        viewport.shading.color_type = "MATERIAL"
        viewport.shading.show_cavity = True
    bpy.ops.object.select_all(action="DESELECT")
    bpy.context.view_layer.objects.active = None
    scene.render.filepath = "//renders/" + house + "-"
    bpy.context.preferences.filepaths.save_version = 0
    bpy.data.orphans_purge(do_recursive=True)
    path = ROOT / "work/model-gallery/scenes" / (house + ".blend")
    path.parent.mkdir(exist_ok=True, parents=True)
    bpy.ops.wm.save_as_mainfile(filepath=str(path), compress=True)


def assemble(house, preview, save):
    C.reset_scene()
    scene = C.setup_render(1800, 1040, (900, 661), samples=16 if preview else 96)
    scene.render.resolution_percentage = 50 if preview else 100
    scene.cycles.use_denoising = True
    scene.cycles.max_bounces = 5
    scene.render.film_transparent = True
    scene.view_settings.view_transform = "AgX"
    scene.view_settings.look = "AgX - Medium High Contrast"
    scene.view_settings.exposure = -0.31
    focus = Vector((0, 0, 1.167))
    camera = scene.camera
    direction = Vector(point(0, -16, 7.86))
    camera.location = focus + direction
    camera.rotation_euler = (-direction).to_track_quat("-Z", "Y").to_euler()
    camera.data.ortho_scale = 14.16
    for ob in scene.objects:
        if ob.type == "LIGHT":
            ob.data.energy *= 1.197
            ob.data.shape = "DISK"
            ob.data.size *= 1.156
    # Broad softbox from the view side catches the faces under the brims.
    for n, pos, power, rgb in [
        ("warm face light", (1, -8, 5), 458, (1, 0.834, 0.683)),
        ("edge light", (-4, 4, 6), 1410, (0.597, 0.741, 1)),
    ]:
        bpy.ops.object.light_add(type="AREA", location=point(*pos))
        ob = bpy.context.object
        ob.name = n
        ob.data.shape = "DISK"
        ob.data.size = 5
        ob.data.color = rgb
        ob.data.energy = power
        ob.rotation_euler = (focus - ob.location).to_track_quat("-Z", "Y").to_euler()
    m = materials(house)
    plinth(house, m, random.Random(1954))
    ensemble(house, m)
    scene.frame_set(1)
    fit_camera(scene)
    if save:
        save_studio(scene, house)
    out = ROOT / "work/model-gallery" / ("draft" if preview else "renders")
    out.mkdir(parents=True, exist_ok=True)
    scene.render.filepath = str(out / (house + ".png"))
    bpy.ops.render.render(write_still=True)
    if not preview:
        # Keep a lossless proof and a compact gallery copy of the same render.
        scene.render.image_settings.file_format = "WEBP"
        scene.render.image_settings.quality = 96
        bpy.data.images["Render Result"].save_render(str(out / (house + ".webp")), scene=scene)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--house", nargs="+", choices=list(HOUSES))
    parser.add_argument("--preview", action="store_true")
    parser.add_argument("--save-scenes", action="store_true", help="Also save the assembled Blender studios")
    args = parser.parse_args(sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else [])
    for house in args.house or HOUSES:
        assemble(house, args.preview, args.save_scenes)
