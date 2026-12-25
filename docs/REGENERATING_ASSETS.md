# Regenerating game assets

The [review gallery](evidence/model-review/README.md) covers 166 Blender scenes, one of which has since been removed. The runtime manifest contains 60 units, 52 buildings, 46 field assets and 75 trees, stumps and deposits. The two order icons live outside it. Blender 5.3.1 and Cycles produced the reviewed export.

## Choose a source

Run one of the following from the repository root. Each mode updates the packed files in `public/assets/`. The script can also be called by absolute path from another directory.

| Command | What it does |
| --- | --- |
| `./scripts/generate_assets.sh --from-scenes` | Renders the saved Blender scenes using the current manifest's IDs, canvases and timings. Preserves manual edits to the scenes. |
| `./scripts/generate_assets.sh` | Rebuilds models from Python and renders them. **This replaces the saved .blend files**, including any manual changes. |
| `./scripts/generate_assets.sh --pack-only` | Packs a complete existing raw export, including the commander portraits. Skips Blender. |
| `./scripts/generate_assets.sh --help` | Prints usage without generating files. |

Use **`--from-scenes` for hand-edited models**. Keep the calibrated camera, timeline markers, hierarchy, action names and canvas dimensions intact. This mode checks the saved scenes, renders eight unit directions and all building and scenery states, then collects the results for packing. The small `dressing-*.blend` ground details are the exception: they are always rebuilt from Python. To add an ID or change a timing, update the generators and manifest contract first. Preserve hand edits separately before switching back to Python generation.

Blender must be on `PATH` for rendering. The renderer uses OptiX when available and falls back to CPU. The wrapper also needs Bash, `flock`, and Pillow with WebP and AVIF support in the project environment. Install the repository's Node dependencies for the viewer. Node is used to compact the six faction sheets. Without Node, the wrapper keeps the larger per-actor pages.

```sh
python -m venv .venv
.venv/bin/python -m pip install -r requirements-assets.txt
npm ci
```

## Inspect the artwork

```sh
# Generate the offline model browser from the packed atlases
node scripts/art/model-viewer.mjs

# Check all saved rig, camera and stage data without rendering
blender -b --factory-startup --python-exit-code 1 -P art/blender/review_models.py
blender -b --factory-startup --python-exit-code 1 -P art/blender/audit_roster.py -- --check-only

# Check the packed game and collection images
.venv/bin/python scripts/validate_assets.py
.venv/bin/python scripts/check_ui_art.py
.venv/bin/python scripts/check_asset_packer.py
```

Open `work/model-viewer.html` directly in a browser. Keep it in the checkout so its relative paths resolve. Search by name or faction, choose a clip, change heading, and scrub. The source menu offers the 1× game sprite, the 2× game sprite when present, and the Blender render when all local review files are available. Rebuild the HTML index after a new render or repack. The page needs no server.

```sh
# Render and compare a representative unit pose per clip plus every non-unit state
blender -b --factory-startup --python-exit-code 1 -P art/blender/audit_roster.py
.venv/bin/python scripts/check_roster_renders.py

# Render and compare every frame independently of the packer
blender -b --factory-startup --python-exit-code 1 -P art/blender/audit_roster.py -- --full
.venv/bin/python scripts/check_roster_renders.py --full
```

The quick render covers 647 images. The full review covers 11,520 directional unit frames, 266 building states, 139 environment frames and both order icons. Results go to `work/base-qa/`. Append one or more content IDs after Blender's `--` for a targeted review. Use the complete run for roster-wide comparisons. The full Blender command also runs inside `--from-scenes`. Immediately after that export, `.venv/bin/python scripts/check_roster_renders.py --full --exact` checks all 11,928 standard images against the source renders, including atlas offsets. Every 1× and 2× actor frame is checked for alpha within the encoder's tolerance, registration, clear gutters and foreground color error. Scenery and icons must match all four channels exactly at both sizes. A separate render can differ slightly in sampling, so the ordinary comparison checks silhouette overlap and mean RGB error instead.

## Studio scenes

Use `blender -b --factory-startup --python-exit-code 1 -P art/blender/faction_gallery.py -- --save-scenes` to assemble all seven faction displays from the current models. Each display keeps its characters animated and its buildings complete. The command writes editable scenes to `work/model-gallery/scenes/` and full-resolution PNG and WebP proofs to `work/model-gallery/renders/`. Add `--house orcs fairies` to inspect only those groups. The optional `--preview` flag produces smaller drafts.

The offline viewer uses the seven published WebP renders in `docs/evidence/model-review/houses/`. After checking new compositions, copy the corresponding WebP files there and regenerate the viewer index. Each diorama then links to its local studio scene when available.

## Render quality

The [sprite export settings](../art/blender/sprite_render.py) run in memory after opening each saved model. Cycles renders the full set at 4× the logical width and height with up to 192 adaptive samples. Banners and seals retain their 6× masters. Open Image Denoise uses the albedo and normal passes. A fixed sampling seed and disabled output dithering reduce flicker on still surfaces. The export also reduces the strength of the procedural grain from `common.material`. The source scenes keep their original materials and preview settings.

The quick audit uses smaller 2× previews with a 32-sample limit for most models. Running it overwrites the corresponding review PNGs. Run the full scene export again before collecting production masters.

## Output and packing

The [runtime format](ASSET_RUNTIME.md) uses the same 64 × 32 isometric projection for every scene. Original actor exports live in `art/blender/raw/{units,buildings}/<assetId>/`, with `meta.json` and frames named by state, direction and zero-based index. Scenery stills and their manifest live in `art/blender/raw/environment/`. The [additional roster](../art/blender/companion_ids.py) uses `art/blender/raw/companions/<slug>/`, with a hyphen replacing the namespace separator in filenames. Its images have a direction and a one-based timeline frame number. The raw PNGs retain the supersampled canvas. The order icon masters are `raw/ui-halt.png` and `raw/ui-hold.png`. The two game densities come directly from the masters.

[Sprite sampling](../scripts/sprite_sampling.py) uses premultiplied-alpha Lanczos reduction for cutouts. A Hamming filter and opaque pixel coverage inside the 64 × 32 diamond keep terrain joins smooth. Close-up sprites are grouped by facing in `public/assets/detail/` with a maximum side of 2,048 pixels. Non-terrain scenery uses lossless WebP, actors use AVIF. A partial update containing legacy 1× raw frames falls back to standard sprites for that actor until all its poses have higher-resolution sources.

With Node installed, the wrapper compacts the original 8,250 actor frames into six faction pages, verifies the outlines and gutters, then adds 3,536 frames on ten supplemental pages. The reviewed build has 16 pages, with a maximum side of 4,096 pixels for the original sheets and 2,048 for the supplemental sheets. A match loads the participating factions and the shared world pages. The UI uses 112 selection images, six faction pictures, 18 collection images and two command icons.

### Sheet encoding

[Sprite encoding](../scripts/sprite_encoding.py) holds every encoder setting. All packers use it, including the Node atlas compactor.

| Images | Format | Settings |
| --- | --- | --- |
| 1× actor pages | AVIF 4:4:4 | Quality 60, alpha quality 90, `tune=ssim` |
| 2× actor sheets | AVIF 4:4:4 | Quality 68, alpha quality 90, `tune=ssim` |
| Terrain, scenery, 2× props, portraits, icons | WebP | Lossless |

Transparent pixels next to a sprite continue its color, which avoids dark ringing at the outline and saves bits. The earlier WebP sheets halved the color resolution. That blurred thin heraldry and trim at the 1× size, whatever the quality setting. These settings were compared with the lossless masters for each frame, composited over the grass and snow tile colors. Higher SSIMULACRA 2 scores are closer to the master, and 100 is identical.

| Actor sheets | Bytes | Worst frame | 1st percentile | Mean | Largest channel error |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1× pages, WebP quality 90 | 39.0 MB | −21.8 | −4.7 | 50.8 | 115 |
| 1× pages, AVIF | 31.0 MB | 31.5 | 43.6 | 72.9 | 58 |
| 2× sheets, WebP quality 94 | 107.2 MB | 55.1 | 67.0 | 89.0 | 109 |
| 2× sheets, AVIF | 72.9 MB | 78.9 | 82.1 | 89.3 | 57 |

The gain is concentrated in colorful frames. At 2×, many frames that were already close to the master, both units and buildings, score up to about three points below their WebP version while staying above 78. Their mean squared and largest color errors are still usually lower. The six faction pages also use a sixth less texture memory after repacking (251 MiB, down from 301 MiB).

Compress only from lossless input. `pack_assets.py` and `pack_companions.py` write PNG pages, and `repack-atlases.mjs` turns them into the final sheets. Its `sheetOf` function decides which actors share a sheet, by the stage of a match that first needs them. Sheets whose actors did not change are left alone, byte for byte.

A changed actor's sheet also holds other actors. Their pixels come from the existing AVIF sheet and are compressed a second time, unless `--masters` names a folder with an earlier lossless export. The script then uses the masters whose frames match in size, offset and alpha, and lists the actors that it had to compress again. The PNG pages of the current art are in git history:

```sh
mkdir -p work/masters
git archive 7002384e^ public/assets | tar x -C work/masters --strip-components=2
node scripts/repack-atlases.mjs --masters work/masters
```

Changing the settings calls for the same frame-by-frame comparison and a look at magnified saturated edges, such as Lantern Keepers trim and Fairy wings.

Logs go to `work/asset-generation/`. The wrapper locks the project during generation and stops on errors. Direct Blender commands do not acquire the wrapper's lock. Keep one writer per output directory, and resolve any generation or packing failure before using the results. Run `npm run build` separately to refresh `dist/`.

## Commanders, landmarks, field objects and Lantern Keepers

The [retinue sheet](evidence/retinue/gallery.png) shows the first 42 additional models. The [field and collection sheet](evidence/model-review/gallery.png) covers the next 22 and the six commander portraits. To regenerate these 64 scenes and portraits on top of the existing faction atlases, run the following commands.

```sh
blender -b --factory-startup --python-exit-code 1 -P art/blender/companions.py -- --all
blender -b --factory-startup --python-exit-code 1 -P art/blender/commander_portraits.py
.venv/bin/python scripts/pack_companions.py
node scripts/repack-atlases.mjs
.venv/bin/python scripts/validate_assets.py
```

Use `--sample --asset core:orcs-commander` in place of `--all` for a preview in `art/blender/raw/samples/`. Omit `--sample` to update that editable scene and all its frames. Re-render the commander portraits after changes to the commanders. Packing needs a complete `raw/companions/` directory.

Unit rigs are keyed hierarchies of rigid parts. Scrub frames 1–4 for idle, 5–12 for walking, 13–18 for attack and 19–24 for falling. The first 42 units use named actions arranged on NLA tracks. The 18 additional actors have continuous actions on their pivots and a facing parent. The [motion](evidence/retinue/motion.png) and [direction](evidence/retinue/facings.png) sheets show samples. Buildings are complete at frame 1, under construction at 2–4 and rubble at 5. Gates open at 6. The animated props use keyed transforms and cloth or flame shape keys. The first pose repeats one frame beyond the loop and is excluded from the game strip.

## Targeted Python generation

```sh
blender -b --factory-startup --python-exit-code 1 -P art/blender/environment.py -- --asset tree-oak
blender -b --factory-startup --python-exit-code 1 -P art/blender/buildings.py -- --asset fairy-depot
blender -b --factory-startup --python-exit-code 1 -P art/blender/units.py -- --asset orc-melee --state attack --direction 0
./scripts/generate_assets.sh --pack-only
```

Partial generation requires all unchanged frames to be available already. A geometry change normally needs every facing and state. The full wrapper runs the base environment, buildings and units before the expansion generators. The original two-faction procedure is preserved in [historical export evidence](evidence/ASSET_REPRODUCTION.md).

## Expansion generators

The wrapper runs `environment`, `buildings`, `units`, `expansion`, then `world_expansion`, so additional terrain entries merge after the base environment manifest is generated. `expansion.py` supplies Dwarf and Undead models. `world_expansion.py` supplies Tideborn, Automata, crystal deposits, reeds and the water, shallows, mud, rock and bridge tiles.

```sh
blender --background --factory-startup --python-exit-code 1 \
  --python art/blender/world_expansion.py -- --all
# Or revise one complete asset:
blender --background --factory-startup --python-exit-code 1 \
  --python art/blender/world_expansion.py -- --asset automata-special
./scripts/generate_assets.sh --pack-only
npm run build
```

`--sample` renders only representative frames. It is useful for visual review but cannot replace a complete animation export. Selection portraits are crops of rendered idle frames. The original design references stay in `art/reference/`.

## Command console artwork

The HUD reuses `selection-*.webp` and `portrait-*.webp` from the existing Blender renders. `art/blender/ui_orders.py` creates the brass Halt plaque and Hold shield, saves their editable scenes in `art/models/`, and renders their masters. The packer writes `public/assets/ui-halt.webp` and `ui-hold.webp`. The full generation wrapper includes these icons. To regenerate only these two images, run `blender --background --factory-startup --python-exit-code 1 --python art/blender/ui_orders.py`. Check all 138 UI images with `.venv/bin/python scripts/check_ui_art.py`. The ImageGen layout reference and its prompt are in `art/reference/rts-ui-command-bar*`; they are not used as production sprites.


## Three-age assets

`art/blender/progression.py` renders faction pikes, mounted raiders and siege engines. Each has 192 frames across idle, walk, attack and death animations, on 224 × 224 canvases with a ground anchor at (112, 176). Run with `--asset orc-cavalry` to regenerate one model, `--sample` to inspect representative poses and all eight final death directions, or `--all` to regenerate all 18. The optional `--resume` skips existing frames; omit it after changing geometry or animation.

`art/blender/fortifications.py --all` renders walls and gates for all six factions. `--asset orc-gate` targets one building. Gates include a separate `open` animation with a raised portcullis. Editable scenes are saved alongside the existing scenes.

The main `scripts/generate_assets.sh` includes both generators. After rendering, use `.venv/bin/python scripts/progression/check_frames.py` to check every new unit frame for clipping, then run the normal packer and validator. The validator requires all seven unit roles, all six building roles, and the gate-open animation.

### Faction-specific progression models

`progression_models.py` builds all 18 progression units using the original faction bodies and palettes. Orcs ride tusked boars; Fairies ride antlered white stags; Dwarves ride curled-horn mountain rams; Undead ride skeletal horses; Tideborn ride shell crabs; Automata use four-legged Striders. The siege models use faction construction: iron-plated timber, a living-wood trebuchet, a riveted stone thrower, a coffin-and-bone catapult, a crab-mounted coral mangonel, and a crystal accelerator on six articulated legs. Pike troops retain their faction anatomy and carry distinct polearms and shields.

For a targeted revision, render complete units, then pass their IDs to the packer. `--assets` requires an existing runtime manifest and preserves unrelated atlas pages, environment records, and portraits. It does not require raw exports for unchanged assets. Omit `--resume` after changing models or animation. `--states death` (or several state names) limits a targeted render to those animation states; use it only when geometry is unchanged and the remaining frames already match the current source.

```sh
blender --background --factory-startup --python-exit-code 1 \
  --python art/blender/progression.py -- --asset fairy-cavalry
.venv/bin/python scripts/pack_assets.py --assets fairy-cavalry
node scripts/repack-atlases.mjs --masters work/masters
.venv/bin/python scripts/validate_assets.py
```

For the complete progression roster, render `progression.py --all` and pack all 18 IDs together.

```sh
.venv/bin/python scripts/pack_assets.py --assets \
  {orc,fairy,dwarf,undead,tideborn,automata}-{spear,cavalry,siege}
node scripts/repack-atlases.mjs --masters work/masters
.venv/bin/python scripts/progression/check_frames.py --packed
.venv/bin/python scripts/progression/review_assets.py
.venv/bin/python scripts/check_asset_packer.py
.venv/bin/python scripts/validate_assets.py
```

The review script writes a lineup, pose sheets, and animated GIFs under `work/faction-assets/review/`. Run the Vite development server and open `/scripts/progression/art-review.html?faction=fairies` to inspect the production atlases through `ArtRuntime`. Its faction selector covers all six factions; animation and frame controls show all eight directions. The page checks every progression frame's runtime lookup, anchor, and alpha hit test, and displays the actual selection portraits. This is a rendering fixture, not a gameplay or balance test. `progression.py --all --models-only` refreshes editable scenes and their four sets of named actions without touching rendered PNGs; it does not replace rendering after a geometry change.

## Modeling refinement pass

The September 2026 pass adds rolled armor borders, peened fasteners, sewn cloth edges, braided Dwarf beards and domed helmets, skull cheekbones, Tideborn gills and shell growth ridges, mount bridles, and telescoping Automata pistons. Walls and gates now use faction materials, crests, buttresses and roof silhouettes. Trees have raised leaf midribs; mineral edges and cut stumps have modeled wear and grain. The two command icons have forged thickness, edging and inset details.

`common.py` finishes every generated scene through `refinement.py` before camera setup. The finish pass is idempotent and parents its additions to the original mesh in local coordinates, preserving animation pivots and construction visibility. Rounded anatomical meshes use smooth normals and denser latitude rings; explicitly faceted crystal and masonry shapes retain their faces. Surface relief, metal roughness and ceramic coatings are shared material settings. Runtime sprite dimensions, projection, anchors and animation timing remain the same.

Preserve the existing `public/assets` directory before a future art pass to make a visual comparison. After a complete render and pack, compare with a baseline of the same asset inventory in which all models have changed.

```sh
.venv/bin/python scripts/review_refined_assets.py --baseline work/refinement/before/assets
```

This writes before/after contact sheets for every faction, terrain and command models under `work/refinement/review/`. It also compares the inventory and animation contracts, checks every actor frame for clipping, reconstructs packed frames against the raw exports, and reports assets whose images did not change. The art-review browser page now covers all seven unit roles and all building states (1,344 unit frames and 31 building frames per faction).

To inspect the saved Blender scenes and render larger model portraits, run the following after generation finishes. It checks that every unit contains its own nonempty animation actions, that finishing details remain parented, and that a second finish pass adds no geometry.

```sh
blender --background --factory-startup --python-exit-code 1 \
  --python art/blender/review_models.py -- --portraits
```

The `--repair-actions` option removes unused actions left by older multi-asset exports. New exports clear those actions when resetting the scene. Model portraits and the inventory report go under `work/refinement/models/`; they do not replace the production sprites. The packed review also writes pose sheets and building-state sheets, including construction stages and raised gates.

After those two reviews finish, `.venv/bin/python scripts/refinement_gallery.py` assembles the larger portraits and matching-scale before/after pairs into `docs/evidence/model-refinement/`. Run it again after any targeted re-export so the delivery images match the final models.

## Scenery sheets

`art/blender/scenery.py` builds the trees, stumps and deposits of every biome from Python, in the style of `scenery_forms.py`. Only the first oak, pine, ore, crystal and stump come from their saved scenes. All 75 models took under three minutes on an RTX 5090. `scripts/pack_scenery.py` then writes one sheet per biome, the close-up pictures and the manifest entries.

```sh
blender -b --factory-startup --python-exit-code 1 -P art/blender/scenery.py -- --biome desert
.venv/bin/python scripts/pack_scenery.py --biome desert
```

`--asset desert-palm` renders one model, `--draft` writes quick previews to `work/scenery/draft/`, and `--save` also stores editable scenes in `work/scenery/scenes/`. Packing a biome needs the masters of all its models. A new model goes into `MODELS` in the generator and into [Scenery](../src/game/Scenery.ts); a test compares the list with the manifest.

## Terrain sheet

`art/blender/dressing.py` renders the terrain tiles and boulders from their saved scenes at 4×. It also builds two more groups of boulders and the 33 small ground details, whose scenes are saved as `dressing-*.blend`. This takes about 20 seconds. `scripts/pack_terrain.py` then writes `public/assets/terrain-sheet.webp`, a lossless sheet at 2×. The forest thickets on it are put together from the scenery masters, so run `scenery.py` first.

```sh
blender -b --factory-startup --python-exit-code 1 -P art/blender/dressing.py
.venv/bin/python scripts/pack_terrain.py
```

Add `-- --asset bones` to the first command to render one detail. Models are rebuilt from Python each time, so changes made in Blender to a `dressing-*.blend` file are lost. A new detail goes at the end of `DRESSING` in the packing script and in [TerrainDressing](../src/game/TerrainDressing.ts); a test compares both lists and the sheet layout. The wrapper runs both steps after the other models. With `--pack-only` it keeps the current sheet when there are no terrain masters.

## Winter festival art

[festival.py](../art/blender/festival.py) adds snow and light strings to the saved scenes of buildings and props and to the models of `scenery.py` and `dressing.py`, and [festival_trees.py](../art/blender/festival_trees.py) models one festival tree for each faction. On a building only the snow and the lights are rendered, with the building itself cut out. These pictures are not in the manifest, and `generate_assets.sh` does not make them.

`pack_festival.py` gives each snowed sheet the layout of the ordinary one from the manifest, and refuses a model whose outline has moved. It needs the masters of `scenery.py` and `dressing.py` too, so run it again after `pack_scenery.py`. Run both commands after changing a building, a tree, a stump, a deposit or a boulder. `--biome forest` or `--asset orc-gate` renders less, and `--only scenery`, `--only ground` or `--picture snow-orc-gate` packs less:

```sh
blender -b --factory-startup --python-exit-code 1 -P art/blender/festival.py -- --all
.venv/bin/python scripts/pack_festival.py
```

Use `--sample --asset orc-hq tree-orcs` for quick previews in `art/blender/raw/samples`. `STRINGS` holds the course of each light string in sprite pixels from the anchor.

## Scenery review

The environment models use `scenery_forms.py` for tapered branches, folded blades, pine fans and layered oak foliage. These helpers are confined to scenery generation. `environment.py` preserves the world expansion's environment entries when updating the raw manifest, so a targeted tree export does not drop the water, crystal or reed entries.

After a scenery export, run `art/blender/review_scenery.py` in background Blender to inspect every saved scene in the environment manifest and render larger portraits. `scripts/review_scenery.py --baseline work/scenery/before` compares every environment picture, verifies raw/runtime pixels and unchanged dimensions, and checks that all other public assets are byte-identical to the baseline hashes. The browser fixture at `/scripts/scenery/art-review.html` checks every environment asset through `ArtRuntime` and displays a forest clearing at native sprite scale. See [the scenery review](evidence/scenery-refinement/README.md) for results and publication steps.
