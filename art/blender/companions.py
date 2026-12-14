"""Render the additional roster as editable Blender scenes and 2x Cycles frames."""

import argparse
import ast
import numpy as np
import json
import sys
from math import pi
from pathlib import Path
import bpy

BASE = Path(__file__).resolve().parent
sys.path.insert(0, str(BASE))
import common as C
import units as U
import retinue as R
from rig_motion import clearance, rest_piece, settle, support_points

RAW = BASE / "raw" / "companions"
from companion_ids import (
    SPECIALISTS,
    CARTS,
    BEASTS,
    LANTERN_UNITS,
    BUILDINGS,
    PROPS,
    UNITS,
    FIELD_PROPS,
    LOOPS,
    SEALS,
    BANNERS,
)


def ground(rig, feet, state, progress):
    # Avoid dragging the leading toes through the floor. The other foot
    # rises during the passing pose. Feet are children of the unturned root.
    bpy.context.view_layer.update()
    if state == "death":
        if "cart" in rig:
            # The animal folds its legs while the chassis tips off its wheels.
            # Lower all the animal pivots together to keep the hips attached.
            animal = [rig["body"], *(rig[key] for key in feet)]
            height = min(map(clearance, animal))
            for part in animal:
                part.location.z -= height
            rest_piece(rig["cart"], min(1, progress * 1.5))
            for key, obj in rig.items():
                if key.startswith("wheel"):
                    rest_piece(obj)
        else:
            settle(rig["root"])
        return
    # Correct both penetration and clearance without cancelling the swing-foot lift.
    for key, (points, rest) in feet.items():
        leg = rig[key]
        lift = leg.location.z - rest
        row = np.array(leg.matrix_world[2])
        low = (points @ row[:3]).min() + row[3]
        leg.location.z += lift - low / rig["root"].scale.z
    for key, obj in rig.items():
        if key.startswith("wheel"):
            rest_piece(obj)


def render_unit(asset, rig, motion, sample):
    heading = U.pivot("Facing | clockwise eighth turns", (0, 0, 0))
    rig["root"].parent = heading
    scene = C.setup_render(224, 224, (112, 166), samples=32)
    scene.render.fps = 10
    scene.timeline_markers.clear()
    origin = {k: (obj.location.copy(), obj.scale.copy()) for k, obj in rig.items()}
    attached = set(heading.children_recursive)
    for ob in bpy.context.scene.objects:
        if ob.type in ("MESH", "CURVE"):
            assert ob in attached, ob.name
    feet = {k: (support_points(obj), obj.location.z) for k, obj in rig.items() if k.startswith("leg")}
    frame = 1
    for state, anim in U.ANIMS.items():
        scene.timeline_markers.new(state, frame=frame)
        for i in range(anim["frames"]):
            for key, obj in rig.items():
                obj.location, obj.scale = origin[key]
                obj.rotation_euler = (0, 0, 0)
            motion(rig, state, i, anim["frames"])
            ground(rig, feet, state, i / (anim["frames"] - 1))
            for obj in rig.values():
                for attr in ("location", "rotation_euler", "scale"):
                    obj.keyframe_insert(data_path=attr, frame=frame, group=state)
            frame += 1
    for obj in rig.values():
        obj.animation_data.action.name = f"{asset} / timeline / {obj.name}"
    scene.frame_start = 1
    scene.frame_end = frame - 1
    scene.frame_set(1)
    export(scene, asset, "unit", U.ANIMS, sample, heading)


def export(scene, asset, kind, animations, sample, heading=None):
    slug = asset.replace(":", "-")
    folder = (RAW.parent / "samples" if sample else RAW) / slug
    folder.mkdir(parents=True, exist_ok=True)
    scene.render.filepath = "//preview/"
    scene.cycles.use_denoising = False
    scene.cycles.samples = 48
    # The same seal and banner also appear as large inventory illustrations.
    scene.render.resolution_percentage = 600 if asset in SEALS + BANNERS else 200
    scene["asset_id"] = asset
    scene["animations"] = json.dumps(animations)
    bpy.context.preferences.filepaths.save_version = 0
    if not sample:
        bpy.ops.wm.save_as_mainfile(filepath=str(BASE / "scenes" / f"{kind}-{slug}.blend"), compress=True)
    for direction in range(8 if heading else 1):
        if heading:
            heading.rotation_euler.z = -direction * pi / 4
        scene.render.filepath = str(folder / f"{direction}-")
        if sample:
            for frame in [1, 7, 15, 24] if heading else [1]:
                scene.frame_set(frame)
                scene.render.filepath = str(folder / f"{direction}-{frame:04}.png")
                bpy.ops.render.render(write_still=True)
            break
        bpy.ops.render.render(animation=True)
    meta = dict(
        id=asset,
        kind=kind,
        width=scene.render.resolution_x,
        height=scene.render.resolution_y,
        anchor=ast.literal_eval(scene["projection_calibration"])["origin"],
        animations=animations,
    )
    meta["anchor"] = [round(c) for c in meta["anchor"]]
    (folder / "meta.json").write_text(json.dumps(meta))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--all", action="store_true")
    parser.add_argument("--asset", nargs="+")
    parser.add_argument("--sample", action="store_true")
    args = parser.parse_args(sys.argv[sys.argv.index("--") + 1 :])
    for asset in args.asset or UNITS + BUILDINGS + PROPS:
        C.reset_scene()
        bpy.context.scene.timeline_markers.clear()
        if asset in SPECIALISTS:
            house, role = asset[5:].split("-")
            render_unit(asset, R.retinue(house, role == "commander"), R.stride, args.sample)
        elif asset in CARTS:
            render_unit(asset, R.wagon(asset.startswith("core:")), R.trot, args.sample)
        elif asset in BEASTS:
            render_unit(asset, R.beast(asset == "world-guardian"), R.trot, args.sample)
        elif asset in LANTERN_UNITS:
            import lantern

            render_unit(asset, lantern.keeper(asset == "lantern:sentinel"), lantern.pose, args.sample)
        elif asset in BUILDINGS:
            import outposts

            states = {
                k: dict(frames=n, fps=1, loop=k == "idle")
                for k, n in [("idle", 1), ("construction", 3), ("death", 1)]
            }
            export(outposts.stage(asset), asset, "building", states, args.sample)
        elif asset in FIELD_PROPS:
            import field_props

            frames, fps = LOOPS.get(asset, (1, 1))
            scene = field_props.stage(asset, frames)
            scene.render.fps = fps
            scene.frame_start = 1
            scene.frame_end = frames
            scene.frame_set(1)
            clip = {"idle": dict(frames=frames, fps=fps, loop=True)} if frames > 1 else {}
            export(scene, asset, "environment", clip, args.sample)
        elif asset in PROPS:
            import outposts

            export(outposts.prop(asset), asset, "environment", {}, args.sample)
        else:
            raise ValueError(asset)


if __name__ == "__main__":
    main()
