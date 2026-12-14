"""Reopen the Blender roster, sample its saved clips and render review frames.

blender -b --factory-startup --python-exit-code 1 -P art/blender/audit_roster.py
Outputs stay under work/base-qa. No production scenes are saved by this check.
"""

import ast
import json
import sys
from math import pi
from pathlib import Path

import bpy
import numpy as np

BASE = Path(__file__).resolve().parent
sys.path.insert(0, str(BASE))
from companion_ids import UNITS, SEALS, BANNERS, LOOPS, CARTS
from units import ANIMS, pivot

ROOT = BASE.parents[1]
OUT = ROOT / "work/base-qa"


def render(scene, name):
    if "--check-only" in sys.argv:
        return
    scene.render.filepath = str(OUT / "renders" / (name + ".png"))
    scene.cycles.samples = 64 if "--full" in sys.argv else 24
    scene.cycles.use_denoising = False
    scene.render.resolution_percentage = 600 if scene.get("asset_id") in SEALS + BANNERS else 200
    bpy.ops.render.render(write_still=True)


def render_all_directions(scene, asset, root):
    """Turn the whole hierarchy, including any displacement during a fall."""
    folder = OUT / "renders" / asset.replace(":", "-")
    folder.mkdir(exist_ok=True)
    parent = pivot("Review facing", (0, 0, 0))
    root.parent = parent
    scene.cycles.samples = 64
    scene.cycles.use_denoising = False
    scene.render.resolution_percentage = 200
    assert (scene.frame_start, scene.frame_end) == (1, 24), asset
    for direction in range(8):
        parent.rotation_euler.z = -direction * pi / 4
        scene.render.filepath = str(folder / f"{direction}-")
        bpy.ops.render.render(animation=True)


def local_points(objects):
    # Local geometry is rigid, so only object transforms change between poses.
    graph = bpy.context.evaluated_depsgraph_get()
    points = {}
    for obj in objects:
        evaluated = obj.evaluated_get(graph)
        mesh = evaluated.to_mesh()
        vertices = np.empty(len(mesh.vertices) * 3, dtype=np.float32)
        mesh.vertices.foreach_get("co", vertices)
        points[obj] = vertices.reshape(-1, 3)
        evaluated.to_mesh_clear()
    return points


def inspect_unit(scene, asset, objects):
    pivots = [o for o in scene.objects if o.type == "EMPTY"]
    roots = [o for o in pivots if not o.parent]
    assert len(roots) == 1 and set(objects).issubset(roots[0].children_recursive), asset
    points = local_points(objects)
    if asset == "automata-spear":
        crest = [o for o in objects if o.name.startswith("Lance Sentinel crest")]
        assert len(crest) == 2 and all(o.parent.parent == scene.objects["POSE head"] for o in crest), asset
    if asset == "dwarf-special":
        assert {o.name for o in pivots if o.name.startswith("POSE wheel")} == {
            "POSE wheel -1",
            "POSE wheel 1",
        }
    results = {}
    markers = {m.name: m.frame for m in scene.timeline_markers}
    assert markers == {"idle": 1, "walk": 5, "attack": 13, "death": 19}, asset
    if asset in UNITS:
        # These rigs have one continuous action on each animated pivot,
        # with a separate outer pivot for the eight camera directions.
        assert scene.frame_start == 1 and scene.frame_end == 24, asset
        assert roots[0].name == "Facing | clockwise eighth turns", asset
        active = [o for o in pivots if o.animation_data and o.animation_data.action]
        assert len(active) == len(bpy.data.actions) > 0, asset
        for obj in active:
            action = obj.animation_data.action
            assert action.name == f"{asset} / timeline / {obj.name}" and tuple(action.frame_range) == (1, 24)
    for obj in objects:
        if asset in {
            "automata-worker",
            "undead-melee",
            "dwarf-melee",
            "tideborn-melee",
        } and obj.name.startswith(
            (
                "resource crate",
                "stored shard",
                "tower shield",
                "shield gold stripe",
                "shield rim",
                "round bone shield",
                "broad shell shield",
                "shell shield ribs",
            )
        ):
            assert obj.parent.name == "POSE arm 1", (asset, obj.name, obj.parent.name)

    for state, clip in ANIMS.items():
        for obj in [] if asset in UNITS else pivots:
            action = bpy.data.actions[f"{asset} / {state} / {obj.name}"]
            track = obj.animation_data.nla_tracks[0]
            strip = next(s for s in track.strips if s.action == action)
            assert (
                strip.frame_start == markers[state] and strip.frame_end == markers[state] + clip["frames"] - 1
            ), asset
        poses = []
        footprints = []
        for frame in range(1, clip["frames"] + 1):
            scene.frame_set(markers[state] + frame - 1)
            if asset in ("orc-ranged", "fairy-ranged", "undead-ranged"):
                item = next(o for o in objects if o.name.startswith(("nocked arrow", "loaded quarrel")))
                assert item.hide_render == item.hide_viewport == (15 <= scene.frame_current < 18), asset
            pose = {o.name: np.array(o.matrix_world) for o in pivots}
            poses.append(pose)
            heights = {}
            for obj, vertices in points.items():
                row = np.array(obj.matrix_world[2])
                heights[obj.name] = float((vertices @ row[:3]).min() + row[3])
            lowest = min(heights, key=heights.get)
            footprints.append([round(heights[lowest], 4), lowest])
            if state == "death" and (asset == "dwarf-special" or asset in CARTS):
                # A grounded wheel can conceal a body floating above it.
                for pivot in roots[0].children_recursive:
                    wheel = pivot.name.startswith(("Rolling hub", "POSE wheel"))
                    landed = frame == clip["frames"] and pivot.name in ("Suspension", "POSE carriage")
                    if wheel or landed:
                        low = min(heights[o.name] for o in pivot.children_recursive if o in points)
                        assert abs(low) < 0.001, (asset, frame, pivot.name, low)
                if asset in CARTS:
                    animal = [p for p in pivots if p.name.startswith(("Draught animal", "Mule stride"))]
                    low = min(heights[o.name] for p in animal for o in p.children_recursive if o in points)
                    assert abs(low) < 0.001, (asset, frame, low)
            if "--full" not in sys.argv and frame == {"idle": 1, "walk": 3, "attack": 3, "death": 6}[state]:
                render(scene, f"{asset}-{state}")
        moved = [o.name for o in pivots if any(not np.allclose(p[o.name], poses[0][o.name]) for p in poses)]
        assert moved, (asset, state)
        if asset == "dwarf-special" and state == "walk":
            assert {"POSE wheel -1", "POSE wheel 1"}.issubset(moved), asset
        if state == "attack":
            # Rigid shoulders must pivot at the socket instead of drifting off the torso.
            for obj in pivots:
                if "arm" in obj.name and obj.parent:
                    locals_ = [(np.linalg.inv(p[obj.parent.name]) @ p[obj.name])[:3, 3] for p in poses]
                    assert np.max(np.ptp(locals_, axis=0)) < 0.001, (asset, obj.name)

        assert all(abs(z) <= 0.001 for z, _ in footprints), (asset, state, footprints)
        results[state] = {"moving": moved, "ground": footprints}
    if "--full" in sys.argv and "--check-only" not in sys.argv:
        render_all_directions(scene, asset, roots[0])
    return results


def inspect_building(scene, asset, objects):
    """Each build phase needs its own scaffolds, followed by a clean ruin."""
    gate = asset.endswith("-gate")
    assert scene.frame_start == 1 and scene.frame_end == (6 if gate else 5), asset
    labels = ["Complete", "Foundation", "Frame", "Finishing", "Rubble", "Open"]
    assert {m.frame: m.name for m in scene.timeline_markers} == dict(
        enumerate(labels[: scene.frame_end], 1)
    ), asset
    stages = []
    for index in range(1, scene.frame_end + 1):
        scene.frame_set(index)
        assert all(o.hide_render == o.hide_viewport for o in objects), (asset, index)
        visible = {o.name for o in objects if not o.hide_render}
        assert visible and visible not in stages, (asset, index)
        assert any(n.startswith("scaffold post") for n in visible) == (2 <= index <= 4), asset
        assert any(n.startswith("broken masonry") for n in visible) == (index == 5), asset
        if gate:
            lattice = scene.objects["POSE raised gatework"]
            assert np.allclose(lattice.scale, (1, 1, 1)), asset
            assert np.isclose(lattice.location.z, 0.96 if index == 6 else 0), asset
            assert any(obj.name in visible for obj in lattice.children) == (index in (1, 6)), asset
        stages.append(visible)
        render(scene, asset if index == 1 else f"{asset}-{index}")
    assert set.union(*stages) == {o.name for o in objects}, f"{asset} contains unused hidden objects"
    return list(map(len, stages))


def inspect_loop(scene, asset, objects, record):
    count, fps = LOOPS[asset]
    assert (scene.frame_start, scene.frame_end, scene.render.fps) == (1, count, fps), asset
    assert record["frames"] == count and record["fps"] == fps, asset
    # Include evaluated shape keys and the full parent chain. Comparing image
    # hashes alone would let Cycles noise pass a completely static animation.
    poses = []
    for index in range(count + 1):
        scene.frame_set(index + 1)
        points = local_points(objects)
        world = []
        for obj, vertices in points.items():
            mat = np.array(obj.matrix_world)
            world.append(vertices @ mat[:3, :3].T + mat[:3, 3])
        pose = np.concatenate(world)
        assert np.isfinite(pose).all(), (asset, index)
        if index == count:
            assert np.allclose(poses[0], pose, atol=1e-5), (asset, "open loop")
            break
        assert not any(np.allclose(prev, pose, atol=1e-5) for prev in poses), (asset, index, "frozen")
        poses.append(pose)
        render(scene, asset if index == 0 else f"{asset}-{index + 1}")
    return len(poses)


def run():
    (OUT / "renders").mkdir(exist_ok=True, parents=True)
    prefs = bpy.context.preferences.addons["cycles"].preferences
    try:
        prefs.compute_device_type = "OPTIX"
        prefs.get_devices()
        for device in prefs.devices:
            device.use = device.type == "OPTIX"
    except TypeError:
        pass
    manifest = json.loads((ROOT / "public/assets/manifest.json").read_text())
    targets = {k: v["kind"] for k, v in manifest["assets"].items()}
    targets.update({"ui-halt": "ui", "ui-hold": "ui"})
    names = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else list(targets)
    names = [a for a in names if a not in ("--check-only", "--full")] or list(targets)
    for asset in names:
        kind = targets[asset]
        source = (
            ROOT / "art/models" / f"{asset}.blend"
            if kind == "ui"
            else BASE / "scenes" / f"{kind}-{asset.replace(':', '-')}.blend"
        )
        bpy.ops.wm.open_mainfile(filepath=str(source))
        scene = bpy.context.scene
        scene.cycles.device = "GPU" if any(d.use and d.type == "OPTIX" for d in prefs.devices) else "CPU"
        objects = [o for o in scene.objects if o.type in ("MESH", "CURVE")]
        assert scene.camera and objects, asset
        if kind != "ui":
            a = manifest["assets"][asset]
            assert (scene.render.resolution_x, scene.render.resolution_y) == (a["width"], a["height"]), asset
            projection = ast.literal_eval(scene["projection_calibration"])
            assert np.allclose(projection["origin"], a["anchor"], atol=0.01), asset
            assert np.allclose(projection["x"], (32, 16), atol=0.01), asset
            assert np.allclose(projection["y"], (-32, 16), atol=0.01), asset
        report = {"asset": asset, "kind": kind, "objects": len(objects)}
        if kind == "unit":
            report["clips"] = inspect_unit(scene, asset, objects)
        elif kind == "building":
            report["visibleObjects"] = inspect_building(scene, asset, objects)
        elif asset in LOOPS:
            report["loopFrames"] = inspect_loop(scene, asset, objects, a)
        else:
            if kind == "environment":
                assert all(not o.hide_render and not o.hide_viewport for o in objects), asset
            render(scene, asset)
        (OUT / (asset + ".json")).write_text(json.dumps(report, indent=2))
        print("AUDITED", asset, flush=True)


if __name__ == "__main__":
    run()
