# Original roster QA

This page records the earlier 102-scene pass. See the [complete roster review](../model-review/README.md) for the current export and checks.

The [before and after renders](corrections.png) compare the same camera angle and scale within each pair. This review covered 42 original units, 36 buildings, 22 environment assets, and both command icons. The [additional 42 models](../retinue/gallery.png) have a separate gallery.

## Findings and changes

- Ground measurements found geometry below the ground plane in 28 walking clips and 17 falls, counting excursions over 0.001 Blender units. The revised rigs plant the supporting foot, lift the other foot, and place the falling model on its evaluated geometry. All 42 walk and fall clips passed the repeated check. Small clearances up to 0.04 Blender units are allowed for faceted rolling surfaces.
- Mounted units now fall sideways. Dwarven artillery has separate rolling wheel pivots. The Automata Ward Engine alternates diagonal pairs of feet.
- Three shields and the Automata worker's crate followed the opposite hand. These pieces now follow their carrying arm. Reach poses turn around the shoulder or torso without translating the shoulder socket.
- Construction review caught suspended crane parts and shell details appearing before their supports. The Orc depot roof now meets its posts, Dwarven barracks trim follows the roof, and the Undead door ornament rotates around its attachment. The brass edges on both order icons now follow their outlines.
- Each original unit scene opens with four keyed clips arranged on the Blender timeline. Scrub frames 1–4 for idle, 5–12 for walking, 13–18 for attack and 19–24 for death. Gameplay still uses the existing clip timing and eight facings.

## Verification

Blender 5.3.1 evaluated 1,008 unit poses and rendered 228 samples. These include four poses for each original unit, a complete view of each building, every terrain and prop model, and both order icons. The smallest silhouette intersection over union against the shipped sprites was 99.22%. This comparison measures shape and placement, independently of lighting noise.

The six compact faction sheets retain their 8,250 frame names, dimensions of the individual sprite canvases, and ground anchors. The pack check compared all 5,728 replacement frames with the new source pixels and the other 2,522 frames with the previous export. The minimum transparent margin was five pixels. The full asset validator checked 11,397 actor frames, including the additional roster. Live gameplay and browser performance were outside this inspection.

## Repeat the checks

Run from the project root with Blender on PATH and the [asset dependencies](../../REGENERATING_ASSETS.md) installed.

```sh
blender -b --factory-startup --python-exit-code 1 -P art/blender/audit_roster.py
.venv/bin/python scripts/check_roster_renders.py
.venv/bin/python scripts/validate_assets.py
```

The audit writes fresh Cycles renders and per-model motion reports to `work/base-qa`. Append `-- --check-only` to the Blender command for just the rig checks, or `-- orc-cavalry dwarf-special` for selected models. Run a full render before comparing all silhouettes.
