"""Production Cycles settings for sprites, applied in memory after opening a scene."""

from math import isclose

import bpy


def soften_grain(material):
    """Reduce the subpixel relief from common.material without changing custom shaders."""
    if not material.node_tree:
        return
    nodes = material.node_tree.nodes
    grain = nodes.get("hand finished surface")
    if not grain or grain.type != "TEX_NOISE":
        return
    for link in grain.outputs["Fac"].links:
        if link.to_node.type == "BUMP" and link.to_socket.name == "Height":
            strength = link.to_node.inputs["Strength"]
            if any(isclose(strength.default_value, v, abs_tol=1e-6) for v in (0.12, 0.16)):
                strength.default_value *= 0.18
    # Keep broad painted variation. Only adjust the two original ramp stops,
    # never hand-painted colors or a ramp edited in Blender.
    ramp = nodes.get("Color Ramp")
    if not ramp or ramp.type != "VALTORGB" or len(ramp.color_ramp.elements) != 2:
        return
    rgb = material.diffuse_color[:3]
    stops = ramp.color_ramp.elements
    original = [tuple(c * 0.65 for c in rgb), tuple(min(1, c * 1.3 + 0.008) for c in rgb)]
    if all(
        isclose(value, expected, abs_tol=1e-6)
        for stop, colors in zip(stops, original)
        for value, expected in zip(stop.color, colors)
    ):
        for stop in stops:
            stop.color = tuple(c + 0.74 * (v - c) for c, v in zip(rgb, stop.color)) + (stop.color[3],)


def prepare(scene, *, scale=4, preview=False):
    """Call once per scene, before rendering its timeline or individual frames."""
    scene.render.resolution_percentage = 100 * scale
    scene.render.dither_intensity = 0
    cycles = scene.cycles
    cycles.samples = 32 if preview else 192
    cycles.use_adaptive_sampling = True
    cycles.adaptive_min_samples = 8 if preview else 24
    cycles.adaptive_threshold = 0.02 if preview else 0.009
    cycles.use_animated_seed = False
    cycles.use_denoising = True
    cycles.denoiser = "OPENIMAGEDENOISE"
    cycles.denoising_input_passes = "RGB_ALBEDO_NORMAL"
    cycles.denoising_prefilter = "ACCURATE"
    cycles.denoising_use_gpu = cycles.device == "GPU"
    for material in bpy.data.materials:
        soften_grain(material)
