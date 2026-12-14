# Blender model review

The game now has **166 editable models**. Blender 5.3.1 and Cycles produced the artwork. Phaser displays the exported sprites. The seven additional studio scenes assemble existing models for side-by-side review.

![Ironclad characters and buildings together in Blender](houses/orcs.webp)

## Browse the roster

Run `node scripts/art/model-viewer.mjs` from the repository root and open `work/model-viewer.html` directly. Select a model to inspect the source file, switch headings, step through a clip or compare the Blender render with the game sprite. The render option appears when local review images are available. The **Dioramas** button opens the seven studio compositions.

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

Blender reopened every model and checked cameras, action ownership and attachment. The rig inspection evaluated all 1,440 unit poses. Ground clearance stayed within 0.001 Blender units. The smallest transparent margin measured on the supersampled unit renders was three game pixels. The looping props returned to the same evaluated shape at their closing key. The review also checked all 138 UI images.

The 64-sample export completed in two batches after an interrupted render. The interrupted model was rendered again from the first frame. Checksums verified that all 166 source scenes remained unchanged. Reconstructing the 11,786 actor frames from the final 16 atlas pages preserved every pixel and offset. A second comparison against separate lower-sample renders covered all 11,928 frames, with a minimum silhouette intersection over union of 97.41% and maximum mean foreground RGB difference of 4.28 out of 255.

The WebGL check exercised every actor frame and environment image, including sprite origins, visible-pixel hit tests, equipment, level changes, photo mode and lost visibility. Eight signed-out local launches covered all six main factions, the bundled Lantern package and a modified package. The production build succeeded and 3,030 tests passed across 172 files. These checks covered local play. They did not include a networked match or a hardware performance benchmark.

The [regeneration guide](../../REGENERATING_ASSETS.md) covers the saved-scene export, the Python generators and repeatable checks.
