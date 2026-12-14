"""Shared ground contact and playback for rigid Blender character rigs."""

import math
import bpy
import numpy as np


def support_points(pivot):
    """Cache evaluated mesh vertices in pivot space for ground contact."""
    graph = bpy.context.evaluated_depsgraph_get()
    inv = pivot.matrix_world.inverted()
    points = []
    for child in pivot.children_recursive:
        if child.type not in ("MESH", "CURVE"):
            continue
        ob = child.evaluated_get(graph)
        mesh = ob.to_mesh()
        coords = np.empty(len(mesh.vertices) * 3, dtype=np.float32)
        mesh.vertices.foreach_get("co", coords)
        matrix = np.array(inv @ ob.matrix_world)
        points.append(coords.reshape(-1, 3) @ matrix[:3, :3].T + matrix[:3, 3])
        ob.to_mesh_clear()
    return np.concatenate(points)


def clearance(pivot):
    """Lowest point of a rigid assembly, in world space after view layer update."""
    row = np.array(pivot.matrix_world[2])
    return (support_points(pivot) @ row[:3]).min() + row[3]


def plant_feet(rig, phase):
    """Ground each moving rim and foot. Only lift the swing foot during a walk."""
    bpy.context.view_layer.update()
    for key, leg in rig.items():
        if key.startswith("wheel"):
            rest_piece(leg)
            continue
        if key.startswith("hoof"):
            index = int(key[4:])
            sign = (-1) ** (index // 2 + index % 2)
        elif key.startswith("leg"):
            sign = math.prod(int(v) for v in key[3:].split(","))
        else:
            continue
        lift = 0 if phase is None else 0.065 * max(0, -sign * math.cos(phase))
        leg.location.z += (lift - clearance(leg)) / rig["root"].scale.z


def settle(root):
    """Use actual evaluated geometry, including curves, in the current pose."""
    bpy.context.view_layer.update()
    root.location.z = -(support_points(root) @ np.array(root.matrix_world[2])[:3]).min()


def rest_piece(piece, progress=1):
    """Set a loose part down independently of the rest of the rig."""
    height = clearance(piece)
    piece.location.z -= height * (progress if height > 0 else 1) / piece.parent.matrix_world[2][2]


def release_keys(asset):
    """Sync Blender playback with the brief item visibility change in units.pose."""
    if asset not in ("orc-ranged", "fairy-ranged", "undead-ranged"):
        return []
    items = [o for o in bpy.context.scene.objects if o.name.startswith(("loaded quarrel", "nocked arrow"))]
    for item in items:
        for frame in (1, 15, 18):
            item.hide_render = item.hide_viewport = frame == 15
            for key in ("hide_viewport", "hide_render"):
                item.keyframe_insert(data_path=key, frame=frame)
        item.animation_data.action.name = f"{asset} / visibility / {item.name}"
    return items


def save_playback(rig, asset, clips, path):
    """Layer the four existing actions end to end for playback in the saved scene."""
    scene = bpy.context.scene
    scene.timeline_markers.clear()
    scene.render.fps = 10
    frame = 1
    for state, info in clips.items():
        scene.timeline_markers.new(state, frame=frame)
        for obj in rig.values():
            track = obj.animation_data_create().nla_tracks
            if not track:
                track.new().name = "Unit animation"
            action = bpy.data.actions[f"{asset} / {state} / {obj.name}"]
            strip = track[0].strips.new(state, frame, action)
            strip.action_slot = action.slots[0]
            strip.extrapolation = "NOTHING"
        frame += info["frames"]
    items = release_keys(asset)
    scene.frame_start = 1
    scene.frame_end = frame - 1
    scene.frame_set(1)
    bpy.context.preferences.filepaths.save_version = 0
    bpy.data.orphans_purge(do_recursive=True)
    bpy.ops.wm.save_as_mainfile(filepath=str(path), compress=True)
    # The exporter directly poses each facing. Leave no active strips in memory.
    for obj in [*rig.values(), *items]:
        obj.animation_data_clear()
    scene.timeline_markers.clear()
