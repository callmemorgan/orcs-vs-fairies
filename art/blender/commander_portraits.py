"""Collection portraits from the actual saved commander rigs. No scene is overwritten."""

from pathlib import Path
import sys
from math import tau, sin, cos
import bpy
from mathutils import Vector

BASE = Path(__file__).resolve().parent
sys.path.insert(0, str(BASE))
from companion_ids import HOUSES
from field_props import HERALDRY
import common as C

# A square, eye-level portrait needs individual headroom for horns, wings and crests.
# Values are focal height, horizontal shift, and field width in world units.
FRAMING = {
    "orcs": (1.767, 0.047, 1.61),
    "fairies": (1.89, 0.019, 1.203),
    "dwarves": (1.357, 0.064, 1.323),
    "undead": (1.748, 0.013, 1.663),
    "tideborn": (1.688, 0.021, 1.601),
    "automata": (1.545, 0.025, 1.442),
}


def backdrop(house, cam, target):
    """Engraved enamel behind the bust, parallel to the portrait lens."""
    orientation = cam.rotation_euler.to_matrix()
    width = cam.data.ortho_scale

    def pos(x, y, z):
        return target + orientation @ Vector((width * x, width * y, z - 1.5))

    def point(a, r, z):
        return pos(r * cos(a), r * sin(a), z)

    hue, _, _ = HERALDRY[house]
    shadow = C.material("ink", "111821", emission=0.7)
    rgb = tuple(int(hue[i : i + 2], 16) / 255 for i in (0, 2, 4))
    dark = C.material("velvet", tuple(channel * 0.72 for channel in rgb), emission=0.24)
    accent = C.material("sunburst", tuple(channel * 0.96 + 0.035 for channel in rgb), emission=0.24)
    gold = C.material("engraving", "e7b968", emission=0.22, metallic=0.51)
    C.mesh(
        "plaque",
        [pos(x, y, 0) for x, y in ((-0.52, -0.52), (0.52, -0.52), (0.52, 0.52), (-0.52, 0.52))],
        [(0, 1, 2, 3)],
        shadow,
    )

    def arc(name, r, z, mat):
        C.mesh(name, [point(i * tau / 96, r, z) for i in range(96)], [tuple(range(96))], mat)

    arc("gilt rim", 0.468, 0.01, gold)
    arc("dark keyline", 0.461, 0.02, shadow)
    arc("enamel", 0.445, 0.03, dark)
    for i in range(36):
        a = i * tau / 36
        C.mesh(
            "ray",
            [point(a, 0.086, 0.04), point(a - 0.075, 0.441, 0.04), point(a + 0.016, 0.441, 0.04)],
            [(0, 1, 2)],
            accent,
        )
        if i % 3 == 0:
            C.mesh(
                "engraved star",
                [
                    point(a, 0.411, 0.05),
                    point(a - 0.024, 0.454, 0.05),
                    point(a, 0.493, 0.05),
                    point(a + 0.024, 0.454, 0.05),
                ],
                [(0, 1, 2, 3)],
                gold,
            )


def portrait(house):
    slug = f"core-{house}-commander"
    bpy.ops.wm.open_mainfile(filepath=str(BASE / "scenes" / f"unit-{slug}.blend"))
    scene = bpy.context.scene
    scene.frame_set(1)
    # Turn the staff inward for a closer sitting without changing the animation.
    grip = scene.objects["Wrist | sceptre"]
    grip.animation_data_clear()
    grip.rotation_euler.x = {"orcs": 0.057, "fairies": 0.067}.get(house, 0.113)
    scene.render.resolution_x = scene.render.resolution_y = 384
    scene.render.resolution_percentage = 100
    scene.cycles.samples = 96
    prefs = bpy.context.preferences.addons["cycles"].preferences
    try:
        prefs.compute_device_type = "OPTIX"
        prefs.get_devices()
        for device in prefs.devices:
            device.use = device.type == "OPTIX"
    except TypeError:
        pass
    scene.cycles.device = "GPU" if any(d.type == "OPTIX" and d.use for d in prefs.devices) else "CPU"
    cam = scene.camera
    z, x, width = FRAMING[house]
    target = Vector((0, x, z))
    angle = Vector((6.2, -2.85, 1.23))
    cam.location = target + angle
    cam.rotation_euler = (-angle).to_track_quat("-Z", "Y").to_euler()
    cam.data.ortho_scale = width
    backdrop(house, cam, target)
    # Soft portrait fill picks out the eyes below the overhanging diadem.
    bpy.ops.object.light_add(type="AREA", location=(3.1, -1.7, z + 0.123))
    fill = bpy.context.object
    fill.name = "Portrait catchlight"
    fill.data.shape = "DISK"
    fill.data.size = 2.3
    fill.data.energy = 72
    scene.view_settings.exposure = -0.61
    fill.data.color = (1, 0.848, 0.681)
    fill.rotation_euler = (target - fill.location).to_track_quat("-Z", "Y").to_euler()
    folder = BASE / "raw" / "companions" / slug
    folder.mkdir(parents=True, exist_ok=True)
    scene.render.filepath = str(folder / "portrait.png")
    bpy.ops.render.render(write_still=True)


if __name__ == "__main__":
    for house in HOUSES:
        portrait(house)
