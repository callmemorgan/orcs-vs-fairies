"""Editable construction sequences shared by the six original factions.

The complete sculpture remains intact. At each construction height only
intersected pieces need a separate capped cross-section. Finished components
are reused, including decorative children and the portcullis hierarchy.
"""

from collections import defaultdict
import json
from math import sin, cos
from pathlib import Path
from random import Random

import bmesh
import bpy
from mathutils import Vector
import common as C
from refinement import finish_scene

BASE = Path(__file__).resolve().parent
STAGES = ("Complete", "Foundation", "Frame", "Finishing", "Rubble", "Open")
SIZE = {"hq": 1.43, "barracks": 1.43, "depot": 0.96, "tower": 0.96, "gate": 1.009, "wall": 0.531}


def cut_piece(obj, mesh, height, label):
    """Cut in world space, so pitched timbers, arches and curved roots keep their proportions."""
    bm = bmesh.new()
    try:
        bm.from_mesh(mesh)
        bm.transform(obj.matrix_world)
        result = bmesh.ops.bisect_plane(
            bm,
            geom=[*bm.verts, *bm.edges, *bm.faces],
            dist=1e-5,
            plane_co=(0, 0, height),
            plane_no=(0, 0, 1),
            clear_outer=True,
        )
        if not bm.faces:
            return None
        rim = [
            edge for edge in result["geom_cut"] if isinstance(edge, bmesh.types.BMEdge) and edge.is_boundary
        ]
        if rim:
            for face in bmesh.ops.holes_fill(bm, edges=rim)["faces"]:
                face.smooth = False
                face.normal_update()
                if face.normal.z < 0:
                    face.normal_flip()
        bm.normal_update()
        shape = bpy.data.meshes.new(label + " section")
        bm.to_mesh(shape)
        # Evaluated material handles disappear on the next dependency graph
        # update. Persistent mesh datablocks must refer to the source IDs.
        for slot in obj.material_slots:
            shape.materials.append(slot.material)
        shape.update()
        part = bpy.data.objects.new(label + " | " + obj.name, shape)
        part["source_part"] = obj.name
        bpy.context.collection.objects.link(part)
        return part
    finally:
        bm.free()


def scaffold(radius, height, phase, m):
    r = radius
    width = 0.026 if r < 0.6 else 0.038
    for s in (-1, 1):
        for x in (-r, r):
            C.beam("scaffold post", (x, s * r, 0.024), (x, s * r, height + 0.157), width, m["post"], 8)
            C.cone("rope binding", (x, s * r, height), width * 1.55, width * 1.55, 0.068, m["rope"], 8)
        for i in range(phase - 1):
            z = height * (1 - i / (phase - 1))
            C.beam("tied scaffold rail", (-r, s * r, z), (r, s * r, z), width * 0.79, m["beam"], 8)
            C.beam("tied scaffold rail", (s * r, r, z), (s * r, -r, z), width * 0.79, m["post"], 8)
        C.beam(
            "diagonal scaffold brace",
            (s * r, -s * r, 0.07),
            (s * r, s * r, height),
            width * 0.69,
            m["beam"],
            8,
        )
    for k in range(2):
        C.box(
            "high work platform",
            (-r - 0.131 * k, 0, height + 0.043),
            (0.124, 2 * r + 0.168, 0.069),
            m["beam" if k else "post"],
            0.009,
        )
    if phase >= 3:
        for x in (-0.113, 0.113):
            C.beam("ladder stile", (x - r, -r - 0.262, 0), (x - r, -r, height + 0.08), 0.021, m["post"], 8)
        for j in range(1, int(height / 0.2) + 1):
            z = j * 0.2
            y = -r - 0.262 * (1 - z / (height + 0.08))
            C.beam("ladder rung", (-r - 0.113, y, z), (-r + 0.113, y, z), 0.017, m["rope"], 8)


# Fallen roof courses and broken trim keep the material of the original settlement.
RUBBLE = {
    "orc": ("614330", "994024", "a2a8aa"),
    "fairy": ("605043", "2e7060", "c783ed"),
    "dwarf": ("646b79", "395062", "e0ac4d"),
    "undead": ("423951", "714782", "e1d5ac"),
    "tideborn": ("b39676", "d8795a", "eee2bd"),
    "automata": ("b5b7ae", "76533d", "b28af4"),
}


def rubble(asset, radius, floor, m):
    faction = asset.split("-")[0]
    rng = Random(asset)
    materials = [C.material(faction + " rubble " + str(i), color) for i, color in enumerate(RUBBLE[faction])]
    for j in range(22 if radius > 1 else 15):
        a = j * 2.4 + rng.uniform(-0.12, 0.12)
        r = radius * rng.uniform(0.22, 0.86)
        x, y = r * cos(a), r * sin(a)
        size = radius * rng.uniform(0.165, 0.35)
        # Each block has a chipped crown and a flat bearing surface.
        verts = []
        for layer in (0, 1):
            for dx, dy in ((-1, -0.61), (0.56, -0.61), (1, -0.207), (1, 0.58), (-1, 0.58)):
                verts.append(
                    (
                        0.54 * size * dx * (1 - 0.15 * layer),
                        0.54 * size * dy,
                        layer * size * rng.uniform(0.35, 0.77),
                    )
                )
        faces = [tuple(reversed(range(5))), tuple(range(5, 10))] + [
            (i, (i + 1) % 5, (i + 1) % 5 + 5, i + 5) for i in range(5)
        ]
        stone = C.mesh("broken masonry", verts, faces, materials[rng.choice((0, 0, 0, 1))])
        stone.location = (x, y, floor - 0.006)
        stone.rotation_euler.z = a + rng.uniform(0.05, 1.08)
        bevel = stone.modifiers.new("chipped edge", "BEVEL")
        bevel.width = 0.012
        bevel.segments = 2
    for i in range(4):
        a = 2.42 * i
        x, y = radius * 0.299 * cos(a), radius * 0.291 * sin(a)
        r = radius * (0.61 - 0.07 * i)
        bottom = (x + r * cos(a + 0.33), y + r * sin(a + 0.33), floor + 0.061)
        top = (x - 0.41 * r * cos(a), y - 0.41 * r * sin(a), floor + 0.254 * radius)
        C.beam("broken rafter", bottom, top, radius * 0.067, m["post"], 6)
        C.beam("torn trim", bottom, Vector(bottom).lerp(Vector(top), 0.129), radius * 0.077, materials[2], 8)
    if faction in ("fairy", "tideborn", "automata"):
        for i in range(5):
            a = 2.4 * i
            sherd = C.cone(
                "glazed fragment",
                (0.29 * radius * cos(a), 0.29 * radius * sin(a), floor + 0.124 * radius),
                0.113 * radius,
                0.008,
                0.29 * radius,
                materials[2],
                5,
            )
            sherd.rotation_euler = (0.55, 0.52, a)
    if faction == "undead":
        for i in (-1, 1):
            C.beam(
                "fallen buttress",
                (i * 0.733 * radius, -0.16, floor + 0.052),
                (i * 0.096, 0.051, floor + 0.194),
                0.073,
                materials[2],
            )


def timeline(scene, asset):
    faction, role = asset.split("-")
    radius = SIZE[role]
    gate = scene.objects.get("POSE raised gatework")
    assert bool(gate) == (role == "gate"), asset
    for obj in scene.objects:
        if obj.type == "CURVE":
            obj.data.use_fill_caps = True
    bpy.context.view_layer.update()
    graph = bpy.context.evaluated_depsgraph_get()
    originals = [o for o in scene.objects if o.type in ("MESH", "CURVE")]
    visible = defaultdict(set)
    highest = max((o.matrix_world @ Vector(c)).z for o in originals for c in o.bound_box)
    # Build the sill and first courses, then the walls, then the roof.
    levels = [highest * f for f in (0.175, 0.481, 0.787)]
    floor = 0.092 if faction in ("orc", "fairy") and role not in ("wall", "gate") else 0.171
    for part_index, obj in enumerate(originals):
        visible[obj].add(1)
        if any(t in obj.name.lower() for t in ("foundation", "stone footing", "ground fern")):
            visible[obj].add(5)
        ob = obj.evaluated_get(graph)
        mesh = ob.to_mesh()
        row = obj.matrix_world[2]
        heights = [row.xyz.dot(v.co) + row.w for v in mesh.vertices]
        low, high = min(heights), max(heights)
        if gate:
            if obj.parent == gate:
                # Slide the lattice behind the lintel without squashing it.
                if high < 0.71:
                    visible[obj].add(6)
                elif low < 0.71:
                    piece = cut_piece(obj, mesh, 0.71, "Raised gate")
                    if piece:
                        piece.parent = gate
                        visible[piece].add(6)
            else:
                visible[obj].add(6)
        for phase, level in enumerate(levels, 2):
            # Offset adjacent cuts by a fraction of a pixel. In particular the
            # mortar and the dressed stones must not share a coplanar cap.
            level -= 0.032 if "mortar core" in obj.name else (part_index % 31) * 0.00029
            if low >= level - 0.005 or obj.get("join_height", 0) > level:
                continue
            if gate and obj.parent == gate:
                continue
            if (
                obj.name.startswith(
                    ("Nectar suspension", "Nectar vessel", "Glowing nectar", "Lantern gold rib")
                )
                and phase < 4
            ):
                continue
            if asset == "orc-depot" and obj.name.startswith(
                ("Pulley", "Suspended log", "Crane brace", "Crane cantilever")
            ):
                continue
            if obj.name.startswith(
                ("headquarters shell", "tower conch", "shell cannon mouth", "tidal aperture")
            ):
                continue
            if high <= level + 0.001:
                visible[obj].add(phase)
            elif level - low > 0.018:
                piece = cut_piece(obj, mesh, level, STAGES[phase - 1])
                if piece:
                    visible[piece].add(phase)
        ob.to_mesh_clear()

    m = {
        k: C.material("Worksite " + k, v)
        for k, v in dict(post="774329", beam="bf8146", rope="ebb66e").items()
    }
    for phase, level in enumerate(levels, 2):
        before = set(scene.objects)
        scaffold(radius, level + 0.087, phase, m)
        for obj in set(scene.objects) - before:
            visible[obj].add(phase)
    before = set(scene.objects)
    rubble(asset, radius, floor, m)
    for obj in set(scene.objects) - before:
        visible[obj].add(5)
    finish_scene()
    scene.frame_start = 1
    scene.frame_end = 6 if gate else 5
    scene.timeline_markers.clear()
    for f in range(1, scene.frame_end + 1):
        scene.timeline_markers.new(STAGES[f - 1], frame=f)
        if gate:
            gate.location.z = 0.96 if f == 6 else 0
            gate.keyframe_insert(data_path="location", index=2, frame=f)
        for obj, frames in visible.items():
            obj.hide_render = obj.hide_viewport = f not in frames
            obj.keyframe_insert(data_path="hide_render", frame=f)
            obj.keyframe_insert(data_path="hide_viewport", frame=f)
    scene.frame_set(1)
    scene.render.fps = 1
    scene["asset_id"] = asset
    return scene


def publish(scene, asset, sample=False, only_state=None):
    timeline(scene, asset)
    animations = {
        k: dict(frames=n, fps=1, loop=k in ("idle", "open"))
        for k, n in (("idle", 1), ("construction", 3), ("death", 1))
    }
    if asset.endswith("-gate"):
        animations["open"] = dict(frames=1, fps=1, loop=True)
    scene["animations"] = json.dumps(animations)
    scene.render.filepath = "//preview/"
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=str(BASE / "scenes" / f"building-{asset}.blend"), compress=True)
    folder = BASE / "raw" / "buildings" / asset
    folder.mkdir(parents=True, exist_ok=True)
    f = 0
    for clip, meta in animations.items():
        for i in range(meta["frames"]):
            f += 1
            if (sample and f > 1) or (only_state and clip != only_state):
                continue
            scene.frame_set(f)
            C.render(folder / f"{clip}-0-{i:02}.png")
    w, h = scene.render.resolution_x, scene.render.resolution_y
    data = dict(id=asset, kind="building", width=w, height=h, anchor=[w // 2, 288], animations=animations)
    (folder / "meta.json").write_text(json.dumps(data, indent=2))
