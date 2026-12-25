"""Winter festival art: snow for existing models, light strings and a decorated tree for each faction.

Snowed trees, stumps, deposits and boulders are the models of scenery.py and dressing.py with snow mixed
into their materials. They keep the exact outline of the originals, so clicks still follow the visible pixels.
Snow and lights on a building are rendered alone, with the building itself cut out, and are drawn
over the ordinary sprite. The game reads the places of the lights from meta.json to let them twinkle.

    blender -b --factory-startup --python-exit-code 1 -P art/blender/festival.py -- --all
    .venv/bin/python scripts/pack_festival.py

Instead of --all, --asset takes names such as orc-hq, tree-orcs, forest-cedar or boulders-1, and --biome every
model of one biome.
"""

import argparse
import json
import math
import random
import sys
from pathlib import Path

import bpy
from bpy_extras.object_utils import world_to_camera_view
from mathutils import Vector

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))
import common as C
import dressing
import festival_trees
import scenery
from sprite_render import prepare

SCENES, RAW = ROOT / "scenes", ROOT / "raw/festival"
HOUSES = {"orcs": "orc", "fairies": "fairy", "dwarves": "dwarf", "undead": "undead", "tideborn": "tideborn", "automata": "automata"}
ROLES = ("hq", "barracks", "depot", "tower", "wall", "gate", "gate-open")
# Buildings beside the ordinary roles, with their share of snow.
SPECIALISTS = {
    **{f"core-{faction}-beacon": 0.6 for faction in HOUSES},
    "core-field-barricade": 0.6, "core-orcs-trophy-standard": 0.6, "core-fairies-enchanted-grove": 0.74, "core-dwarves-tunnel": 0.56,
    "core-undead-necropolis-outpost": 0.6, "core-automata-power-relay": 0.55,
    "economy-warehouse": 0.56, "economy-extractor": 0.56, "economy-deep-mine": 0.56, "lantern-hall": 0.56,
}
# Small props with a snowed version of their own.
PROPS = {"sapling": 0.46, "market": 0.55, "village": 0.58, "ruin-pillar": 0.6}
# What a worker carries home, wrapped. Paper and ribbon, by the kind of resource.
GIFTS = {"wood": ("3f8a4c", "f2c14e"), "ore": ("c4392f", "f6ead2"), "crystal": ("8a55cf", "f2c14e")}
GIFT_SIZE, GIFT_ANCHOR = (48, 48), (24, 32)
BIOMES = ("temperate", "forest", "marsh", "snow", "desert")
SCENERY = [name for name in scenery.MODELS if name.split("-")[0] in BIOMES]
BOULDERS = ("boulders", "boulders-1", "boulders-2")
# Share of snow for models whose leaves catch more or less of it than most.
COVER = {
    "temperate-pine": 0.41, "temperate-beech": 0.52, "forest-spruce": 0.4, "forest-cedar": 0.52, "forest-maple": 0.42,
    "marsh-willow": 0.52, "marsh-cypress": 0.53, "marsh-mangrove": 0.5, "marsh-alder": 0.5,
    "snow-pine": 0.37, "snow-spruce": 0.37, "snow-larch": 0.36, "snow-oak": 0.52,
}
# What stays bare, so that a deposit is still told apart by its color.
BARE = ("ore", "amethyst", "iris geode", "mineral amethyst")
OVERLAY_COVER = {"orc": 0.68, "fairy": 0.54, "dwarf": 0.54, "undead": 0.65, "tideborn": 0.62, "automata": 0.53}
# Light strings on each headquarters, as points in sprite pixels from the anchor and the sag between them.
STRINGS = {
    "orc": [([(-78, -38), (-52, -31), (-26, -17)], 5), ([(4, -14), (52, -39), (99, -63)], 8), ([(-37, -92), (-14, -76), (8, -56)], 4)],
    "fairy": [([(-62, -106), (-24, -92), (18, -90), (68, -110)], 8), ([(-39, -61), (22, -34)], 10), ([(-52, 14), (0, 29), (52, 14)], 3)],
    "dwarf": [([(-83, -66), (-42, -48), (0, -29)], 7), ([(0, -29), (42, -49), (83, -66)], 7), ([(-24, -113), (12, -101), (44, -99)], 4)],
    "undead": [([(-84, -60), (-43, -41), (0, -21)], 7), ([(0, -21), (43, -42), (84, -61)], 7)],
    "tideborn": [([(-49, -76), (0, -47)], 9), ([(0, -47), (49, -76)], 9), ([(-32, -62), (0, -44), (34, -60)], 3)],
    "automata": [([(-82, -55), (-41, -36), (0, -16)], 7), ([(0, -16), (41, -36), (82, -55)], 7)],
}
BULBS = {
    "orc": ["ff9a3c", "ff5a2e", "ffc24a"], "fairy": ["ffd66b", "ff9ede", "9dffd9"], "dwarf": ["ffc24d", "ffe49a", "7cc4ff"],
    "undead": ["7ef5ea", "b98cff", "a8ffe0"], "tideborn": ["fff2d8", "ff9c82", "74efe6"], "automata": ["c79bff", "ffcf7a", "f3e8ff"],
}


def use_gpu(scene):
    prefs = bpy.context.preferences.addons["cycles"].preferences
    prefs.compute_device_type = "OPTIX"
    prefs.get_devices()
    for device in prefs.devices:
        device.use = device.type == "OPTIX"
    scene.render.engine = "CYCLES"
    scene.cycles.device = "GPU" if any(d.use for d in prefs.devices) else "CPU"


def snow_surface(nodes, links):
    snow = nodes.new("ShaderNodeBsdfPrincipled")
    snow.inputs["Base Color"].default_value = (0.80, 0.87, 0.97, 1)
    snow.inputs["Roughness"].default_value = 0.85
    grain = nodes.new("ShaderNodeTexNoise")
    grain.inputs["Scale"].default_value = 9
    bump = nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.35
    bump.inputs["Distance"].default_value = 0.06
    links.new(grain.outputs["Fac"], bump.inputs["Height"])
    links.new(bump.outputs["Normal"], snow.inputs["Normal"])
    return snow


def snow_mask(nodes, links, cover, sheltered):
    """1 where snow lies: faces that look up, open to the sky, along the edge of a broad noise."""

    def math_node(kind, a, b):
        node = nodes.new("ShaderNodeMath")
        node.operation = kind
        for socket, value in zip(node.inputs, (a, b)):
            if isinstance(value, (int, float)):
                socket.default_value = value
            else:
                links.new(value, socket)
        return node.outputs[0]

    geometry = nodes.new("ShaderNodeNewGeometry")
    split = nodes.new("ShaderNodeSeparateXYZ")
    links.new(geometry.outputs["Normal"], split.inputs[0])
    # Thin leaves are drawn from both sides, so a downward normal can still be the top.
    up = math_node("ABSOLUTE", split.outputs["Z"], 0) if sheltered is None else split.outputs["Z"]
    noise = nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = 2.6 if sheltered is None else 1.9
    noise.inputs["Detail"].default_value = 3
    noise.inputs["Roughness"].default_value = 0.55
    links.new(geometry.outputs["Position"], noise.inputs["Vector"])
    level = math_node("ADD", math_node("MULTIPLY", up, 0.62), math_node("MULTIPLY", noise.outputs["Fac"], 0.95))
    if sheltered:
        sky = nodes.new("ShaderNodeAmbientOcclusion")
        sky.samples = 8
        sky.inputs["Distance"].default_value = sheltered
        up_vector = nodes.new("ShaderNodeCombineXYZ")
        up_vector.inputs[2].default_value = 1
        links.new(up_vector.outputs[0], sky.inputs["Normal"])
        level = math_node("ADD", level, math_node("MULTIPLY", math_node("SUBTRACT", sky.outputs["AO"], 1), 0.6))
    edge = nodes.new("ShaderNodeMapRange")
    edge.interpolation_type = "SMOOTHSTEP"
    edge.inputs["From Min"].default_value = 1.42 - cover
    edge.inputs["From Max"].default_value = (1.50 if sheltered is None else 1.455) - cover
    links.new(level, edge.inputs["Value"])
    # Walls never carry snow, however the noise falls.
    steep = nodes.new("ShaderNodeMapRange")
    steep.interpolation_type = "SMOOTHSTEP"
    steep.inputs["From Min"].default_value = 0.3
    steep.inputs["From Max"].default_value = 0.5
    links.new(up, steep.inputs["Value"])
    return math_node("MULTIPLY", edge.outputs[0], steep.outputs[0])


def lay_snow(cover, *, alone, leaves=False):
    """Mix snow into every material. With `alone`, everything that is not snow becomes a hole in the picture."""
    for material in bpy.data.materials:
        if not material.node_tree or material.get("festival"):
            continue
        nodes, links = material.node_tree.nodes, material.node_tree.links
        output = next((n for n in nodes if n.type == "OUTPUT_MATERIAL" and n.is_active_output), None)
        if not output or not output.inputs["Surface"].links:
            continue
        mix = nodes.new("ShaderNodeMixShader")
        below = nodes.new("ShaderNodeHoldout").outputs[0] if alone else output.inputs["Surface"].links[0].from_socket
        links.new(snow_mask(nodes, links, cover, None if leaves else 1.1), mix.inputs[0])
        links.new(below, mix.inputs[1])
        links.new(snow_surface(nodes, links).outputs[0], mix.inputs[2])
        links.new(mix.outputs[0], output.inputs["Surface"])


def bulb_material(color, strength=1.15):
    material = C.material(f"festival bulb {color}", color, 0.35, 0, strength)
    material["festival"] = True
    return material


def dark_material(color="2b2622"):
    material = C.material("festival wire", color, 0.7)
    material["festival"] = True
    return material


def frame_of(scene):
    """Conversions between sprite pixels from the anchor and points in front of the camera."""
    camera, width, height = scene.camera, scene.render.resolution_x, scene.render.resolution_y
    basis = camera.matrix_world.to_3x3()
    right, up, forward = basis @ Vector((1, 0, 0)), basis @ Vector((0, 1, 0)), basis @ Vector((0, 0, -1))
    scale = 64 / math.sqrt(2)

    def pixel(point):
        q = world_to_camera_view(scene, camera, Vector(point))
        return q.x * width, (1 - q.y) * height

    ox, oy = pixel((0, 0, 0))
    return right, up, forward, scale, lambda p: (pixel(p)[0] - ox, pixel(p)[1] - oy)


def light_strings(scene, house):
    right, up, forward, scale, _ = frame_of(scene)
    wire, bulbs, lights = dark_material(), [bulb_material(c) for c in BULBS[house]], []
    count = 0
    for points, sag in STRINGS[house]:
        path = []
        for (ax, ay), (bx, by) in zip(points, points[1:]):
            steps = max(4, round(math.hypot(bx - ax, by - ay) / 3))
            for i in range(steps + (points[-1] == (bx, by))):
                t = i / steps
                path.append((ax + (bx - ax) * t, ay + (by - ay) * t + sag * 4 * t * (1 - t)))
        # In front of everything the picture shows. The camera is orthographic, so depth does not move a point.
        world = [right * (x / scale) - up * (y / scale) - forward * 5 for x, y in path]
        C.curve("festival wire", world, 0.011, wire)
        length, due = 0, 5
        for (a, b), (wa, wb) in zip(zip(path, path[1:]), zip(world, world[1:])):
            step = math.hypot(b[0] - a[0], b[1] - a[1])
            while length + step >= due:
                t = (due - length) / step
                spot = wa.lerp(wb, t) - up * 0.055
                C.cone("festival bulb cap", spot + up * 0.045, 0.024, 0.024, 0.035, wire, 10)
                C.uv("festival bulb", spot, (0.042, 0.042, 0.056), bulbs[count % len(bulbs)])
                x, y = a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t + 0.055 * scale
                lights.append([round(x, 1), round(y, 1), BULBS[house][count % len(bulbs)]])
                count += 1
                due += 9.5
            length += step
    return lights


def render(scene, name, meta, preview):
    folder = RAW.parent / "samples" if preview else RAW
    (folder / name).parent.mkdir(parents=True, exist_ok=True)
    use_gpu(scene)
    prepare(scene, scale=2 if preview else 4, preview=preview)
    scene.render.filepath = str(folder / f"{name}.png")
    bpy.ops.render.render(write_still=True)
    if meta is not None:
        (folder / f"{name}.json").write_text(json.dumps(dict(meta, width=scene.render.resolution_x, height=scene.render.resolution_y)))


def open_scene(name, frame=1):
    bpy.ops.wm.open_mainfile(filepath=str(SCENES / f"{name}.blend"))
    bpy.context.scene.frame_set(frame)
    return bpy.context.scene


def cover_of(asset):
    """How much snow settles. Colorful leaves must stay recognizable, and a desert gets a dusting."""
    trunkless = any(part in asset for part in ("-stump", "-ore", "-crystal"))
    if asset.startswith("desert"):
        return 0.45 if trunkless else 0.33
    return 0.5 if "-stump" in asset else 0.58 if trunkless else COVER.get(asset, 0.45)


def keep_bare():
    for material in bpy.data.materials:
        name = material.name.removeprefix("scenery ")
        if name in BARE or name.startswith("amethyst"):
            material["festival"] = True


def snowed_scenery(asset, preview):
    if asset in scenery.SAVED:
        scene = open_scene(f"environment-{scenery.SAVED[asset]}")
    else:
        scenery.build(asset)
        scene = C.setup_render(*scenery.frame_of(asset))
    keep_bare()
    lay_snow(cover_of(asset), alone=False, leaves=not any(part in asset for part in ("-ore", "-crystal")))
    render(scene, f"scenery/{asset}", None, preview)


def snowed_boulders(asset, preview):
    if asset == "boulders":
        scene = open_scene("environment-tile-rock")
        for item in scene.objects:
            if item.type == "MESH" and item.name.startswith("terrain tile"):
                item.hide_render = True
    else:
        dressing.crag(int(asset[-1]) - 1, render=False)
        scene = bpy.context.scene
    lay_snow(0.62, alone=False)
    render(scene, f"terrain/{asset}", None, preview)


def prop(asset, preview):
    scene = open_scene(f"environment-{asset}")
    lay_snow(PROPS[asset], alone=False, leaves=asset == "sapling")
    render(scene, asset, {}, preview)


def building(asset, preview):
    # The raised gate is the sixth pose of its scene.
    scene = open_scene(f"building-{asset.removesuffix('-open')}", 6 if asset.endswith("-open") else 1)
    house = asset.split("-")[0]
    lay_snow(SPECIALISTS.get(asset) or OVERLAY_COVER[house], alone=True)
    lights = light_strings(scene, house) if asset.endswith("-hq") else []
    render(scene, f"snow-{asset}", {"lights": lights}, preview)


def great_tree(faction, preview):
    C.reset_scene()
    spots = festival_trees.build(faction, random.Random(1224))
    scene = C.setup_render(144, 192, (72, 160))
    if not preview:
        bpy.context.preferences.filepaths.save_version = 0
        bpy.ops.wm.save_as_mainfile(filepath=str(SCENES / f"festival-tree-{faction}.blend"), compress=True)
    lay_snow(festival_trees.SNOW[faction], alone=False, leaves=True)
    place = frame_of(scene)[-1]
    lights = [[*(round(v, 1) for v in place(point)), color] for point, color in spots]
    render(scene, f"tree-{faction}", {"lights": lights}, preview)


def gift(kind, preview):
    C.reset_scene()
    paper, ribbon = (C.material(f"gift {part}", value, 0.5) for part, value in zip(("paper", "ribbon"), GIFTS[kind]))
    lid = C.material("gift lid", GIFTS[kind][0], 0.45)
    C.box("gift", (0, 0, 0.13), (0.30, 0.30, 0.24), paper, 0.012)
    C.box("gift lid", (0, 0, 0.255), (0.335, 0.335, 0.06), lid, 0.012)
    for turn in (0, 1):
        long, lid_long = (0.31, 0.07), (0.345, 0.07)
        C.box("ribbon", (0, 0, 0.13), (*(long[::-1] if turn else long), 0.246), ribbon, 0.004)
        C.box("lid ribbon", (0, 0, 0.257), (*(lid_long[::-1] if turn else lid_long), 0.066), ribbon, 0.004)
    for a in (0.4, 2.0, 3.6, 5.2):
        x, y = math.cos(a), math.sin(a)
        C.uv("bow loop", (x * 0.075, y * 0.075, 0.325), (0.078, 0.046, 0.05), ribbon).rotation_euler = (0, -0.5, a)
    C.uv("bow knot", (0, 0, 0.32), (0.042, 0.042, 0.04), ribbon)
    scene = C.setup_render(*GIFT_SIZE, GIFT_ANCHOR)
    render(scene, f"gift-{kind}", {"anchor": GIFT_ANCHOR}, preview)


def main():
    buildings = [*(f"{house}-{role}" for house in HOUSES.values() for role in ROLES), *SPECIALISTS]
    every = [*SCENERY, *BOULDERS, *PROPS, *buildings, *(f"tree-{faction}" for faction in HOUSES), *(f"gift-{kind}" for kind in GIFTS)]
    parser = argparse.ArgumentParser()
    parser.add_argument("--all", action="store_true")
    parser.add_argument("--asset", nargs="+", choices=every, default=[])
    parser.add_argument("--biome", nargs="+", choices=BIOMES, default=[])
    parser.add_argument("--sample", action="store_true", help="a quick preview in raw/samples")
    args = parser.parse_args(sys.argv[sys.argv.index("--") + 1 :])
    for asset in every if args.all else [*args.asset, *(name for name in SCENERY if name.split("-")[0] in args.biome)]:
        if asset in SCENERY:
            snowed_scenery(asset, args.sample)
        elif asset in BOULDERS:
            snowed_boulders(asset, args.sample)
        elif asset in PROPS:
            prop(asset, args.sample)
        elif asset in buildings:
            building(asset, args.sample)
        elif asset.startswith("gift-"):
            gift(asset.removeprefix("gift-"), args.sample)
        else:
            great_tree(asset.removeprefix("tree-"), args.sample)


if __name__ == "__main__":
    main()
