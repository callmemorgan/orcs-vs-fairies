# Blender model review

The game now has **166 editable models**. Blender 5.3.1 and Cycles produced the artwork. Phaser displays the exported sprites. The seven additional studio scenes assemble existing models for side-by-side review.

![Ironclad characters and buildings together in Blender](houses/orcs.webp)

## In-game finish

![The same Orc, Fairy and headquarters before and after the new sprite export](finish.png)

Both images are crops of the same staged Phaser scene at 1.8× camera zoom on a simulated 2× display. The armor, roof panels and wing veins show the difference between the original sprites and the new close-up art. The camera, animation frame, character positions and crop are identical.

The full export uses 4× Cycles masters, up to 192 adaptive samples and normal-guided denoising. Seals and banners use 6× masters. The standard sprites are filtered directly from those renders. At higher display densities or when zoomed in, the game requests separate 2× sheets for visible actors and scenery. Ground tiles stay at map resolution with continuous coverage along the 64 × 32 diamond edges.

## Browse the roster

Run `node scripts/art/model-viewer.mjs` from the repository root and open `work/model-viewer.html` directly. Select a model to inspect the source file, switch headings, step through a clip or switch between **Game · 1×**, **Game · 2×** and **Blender render**. The last option requires local review renders. The **Dioramas** button opens the seven studio compositions.

| Faction | Studio render |
| --- | --- |
| Ironclad | [Orcs](houses/orcs.webp) |
| Wild Court | [Fairies](houses/fairies.webp) |
| Deepforge | [Dwarves](houses/dwarves.webp) |
| Ashen Host | [Undead](houses/undead.webp) |
| Tideborn | [Tideborn](houses/tideborn.webp) |
| Automata | [Automata](houses/automata.webp) |
| Lantern Keepers | [Keepers](houses/lantern.webp) |

The [regular troops](units.png), [commanders and engineers](../retinue/gallery.png), [scenery](scenery.png) and [Lantern, field and collection art](gallery.png) sheets use Blender renders. The [mixed roster](battlefield.png) and [faction buildings](buildings.png) are local screenshots from a staged Phaser WebGL match. These layouts make visual inspection easier and do not represent starting armies.

## What changed

- The 22 newest models cover the Lantern Sentinel, Duelist and Hall, three pickups, six victory standards, six seals, a team flag, a relic, wildfire and remains. The six collection portraits use the commanders’ own Blender rigs with a separate camera and lighting.
- Regular troops gained facial details, clothing and role-specific markings. The Automata crest follows the head, the Strider’s hips meet the chassis, and the Fairy’s wrist motion keeps her face visible. The Undead eye lights sit outside the sockets. The Tideborn mounts have articulated sets of tapered legs.
- Ground checks now use evaluated geometry. Supporting feet and wheels land on the floor while the opposite foot can lift. The wagon, wheels and draft animal settle independently. Neutral beasts roll with their legs. A witnessed fall plays once in the game and disappears on sight loss.
- Construction uses separate wall courses and scaffolding, followed by faction-specific rubble. Gatework lifts at its original scale. The award positions lie on opaque building pixels. Scene resets clear hidden stages so they cannot leak into subsequent files.
- Forests, mines, ruins and settlements gained material and silhouette detail. Grass variants use different noise coordinates and a stable tile selector. Soft contact shadows scale with the subject.
- The original content hashes are intact. A modified Lantern package retains its own SVG artwork, even when its IDs match the bundled edition. The bundled package inherits the Fairies’ workers and headquarters by design.

## Coverage

| Source | Verified frames | What was checked |
| --- | ---: | --- |
| 60 units | 11,520 | Four clips, 24 poses and eight headings per model |
| 52 buildings | 266 | Complete, three construction stages, rubble and six open gates |
| 52 environment assets | 140 | 40 stills and 100 frames across 12 seamless loops |
| 2 order icons | 2 | Independent Halt and Hold renders |
| **Total** | **11,928** | **All packed frames matched the downsampled source pixels** |

Blender reopened every model and checked cameras, action ownership and attachments. The rig inspection evaluated all 1,440 unit poses. Ground clearance stayed within 0.001 Blender units. Every supersampled unit pose had at least 3.5 game pixels of transparent margin. The looping props returned to the same evaluated shape at their closing key. All 138 UI images passed validation.

The 16 standard atlas pages contain 11,786 actor frames. Reconstructing the 1× images preserved all RGBA channels and offsets. Comparing the new and previous exports over all 11,928 frames gave 99.80% aggregate silhouette overlap using alpha greater than 96. The original 166 Blender files, game-space anchors, dimensions and clip timings are unchanged.

The 567 optional WebPs contain 11,909 cells across 147 models. Every 2× cell retains the exact alpha and registration of its source. The highest per-frame mean absolute RGB error on the actor foregrounds was 5.244 out of 255. The 35 non-terrain scenery models use lossless color. A second pack from the same masters reproduced every file byte for byte. All 567 sheets together occupy 103.47 MiB on disk. The game reserves up to 96 MiB of decoded RGBA pixels for this detail layer, including in-flight images. This is separate from the standard atlases and browser overhead.

In the staged comparison, a 1× display at normal zoom requested no extra images. At 1.8× zoom, 13 sheets added 2.08 MiB of image data and 39.75 MiB of decoded pixels. In separate opening positions on the small map with seed 4127, a 2× display loaded 0.74 MiB of extra artwork for Orcs and 0.82 MiB for Fairies. These are observations from the initial views. Movement, turns and new units can request additional sheets.

Both WebGL and Canvas exercised all 11,909 close-up cells, including texture bounds, logical sprite size, ground anchors, overhead markers, alpha hit tests, cache eviction and cleanup. Blocking one close-up file left the regular animation in place. A mixed-faction WebGL scene also checked all standard frames, equipment, level changes, photo mode and visibility. Eight local launches covered the six main factions and the bundled and modified Lantern packages. Four more launches covered the Orcs, Fairies and both Lantern variants at 2× display density.

The browser and server builds passed, along with 3,036 tests in 174 files. The visual checks used headless Chromium with software WebGL and Canvas. Networked matches and hardware frame-rate benchmarks were outside this pass.

The [regeneration guide](../../REGENERATING_ASSETS.md) covers the saved-scene export, the Python generators and repeatable checks.
