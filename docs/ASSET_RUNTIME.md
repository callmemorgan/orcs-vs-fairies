# Runtime artwork

The editable sources are Blender scenes. Phaser draws transparent, pre-rendered sprites. The asset manifest contains presentation data only. [Regeneration and review](REGENERATING_ASSETS.md) covers the workflow for both the saved scenes and the Python model generators.

## Projection and lookup

[The version 1 manifest](../public/assets/manifest.json) specifies a 64 × 32 pixel isometric tile. One logical pixel is one world pixel at 1× zoom. Each asset has a logical `width`, `height` and pixel `anchor` on that canvas. Rotation happens in Blender, with +X at facing 0 and clockwise eighth turns through facing 7. All headings share the same anchor.

[ArtRuntime](../src/game/ArtRuntime.ts) loads the sheets needed by the participants and shared world actors. A unit or building record lists its atlas keys in `pages`. A frame name follows `assetId/state/direction/index`. Its sheet rectangle is `frame`, its original offset is `spriteSourceSize`, and its untrimmed dimensions are `sourceSize`. Phaser uses the logical canvas for the origin and pixel hit testing. Padding around the cropped pixels prevents texture bleeding. `visualTop` provides an upper bound for health bars.

## Close-up detail

Each actor and non-terrain prop can also have a `detail` array. Each entry names a [WebP sheet](../public/assets/detail/) for one facing, indexed in the same direction order as the regular sprites. A cell has one crop shared by all its poses. Its `x` and `y` are offsets into the double-resolution canvas, `w` and `h` are the size in texture pixels, and `cols` is the number of cells per row. Read cells left to right in the clip order below. Field props follow their strip order.

[SpriteDetail](../src/game/SpriteDetail.ts) starts requesting visible sheets at 1.25 screen pixels per world pixel. This takes display density into account. Below 1.1 it switches back to the regular sprites. For example, a 2× display at the default zoom uses the close-up art, while a standard display at that zoom makes no extra image requests.

The cache reserves up to 96 MiB of RGBA pixels, including at most two downloads in progress. It evicts offscreen sheets first. The regular artwork stays available during loading, when a file fails, when the browser signals data saver, or when a crowd fills the budget. Switching resolution keeps the original world-space size, anchor, overhead markers and 1× selection mask. A match restart releases the cache. The memory limit describes the optional images only and excludes renderer overhead and browser caches.

Terrain uses the world-resolution ground cache described below, at either display density.

## Terrain and fog

[TerrainPainter](../src/game/TerrainPainter.ts) packs the tile images into one small sheet at startup and runs [a fragment shader](../src/game/TerrainShader.ts) once to paint the whole map into a cached texture. The shader feathers neighboring terrains along irregular borders, adds wet banks and foam, darkens deep water by distance from land, shades terraces and fades the map edge into mist. Boulders, conifer thickets and bridge decks mark the cliff, forest and bridge tiles. Frames only draw the finished texture.

Every pixel depends only on its position and nearby tiles. After a terrain change, `changedArea` in [TerrainCells](../src/game/TerrainCells.ts) finds the affected rectangle and only that part is repainted. Maps wider than the GPU texture limit, or 4,096 pixels, are split into chunks. A restored WebGL context repaints everything. The boulder outline in `TerrainPainter` follows `tile-rock.png` and the thicket crop follows `tree-pine.png`; update them if that art changes.

If WebGL or a tile image is unavailable, `ArtRuntime.ground` stamps the plain tiles instead.

[FogField](../src/game/FogField.ts) smooths visibility on the CPU at four samples per tile, and only when a tile changes. The unexplored fog and the space around the map share the noise and colors in [TerrainNoise](../src/game/TerrainNoise.ts), so no line shows where they meet.

## Playback

| Kind | Saved timeline | Runtime |
| --- | --- | --- |
| Units | Idle 1–4, walk 5–12, attack 13–18, fall 19–24 | Eight facings. Idle and walk loop. Attacks follow their clip rate. Entity falls fill the existing 1.2-second removal interval. |
| Buildings | Complete 1, construction 2–4, rubble 5 | One facing. Construction progress picks the phase. Completed gates also have an open state at frame 6. |
| Animated scenery | 8 or 12 frames plus a matching closing pose | A horizontal strip with `frames` and `fps`. The closing pose is checked and omitted from the strip. |
| Static scenery | One still | A single transparent PNG in `image`. Terrain tiles are source material for the cached ground. |

Neutral creatures animate from visible movement and cooldown changes. A creature that was visible and then reaches zero health can play its fall once. Losing visibility removes the sprite. A missing creature in a remote snapshot does not generate a death event.

[GameScene](../src/game/GameScene.ts) checks level, visibility and photo mode before drawing world details. It finishes collecting sprites after cosmetics and objective markers. Reused images have their tint, scale and depth reset. Building `mounts.banner` and `mounts.seal` are offsets from the anchor, chosen on opaque roof or wall pixels. Equipment follows the building's visibility. Ownership indicators, hit areas and selection rings remain separate from the artwork.

## Bundled and custom content

The six base houses, specialists, trade assets and the bundled Lantern Keepers edition have local Blender renders. The [content registry](../src/core/content-registry.ts) uses the pinned Lantern package hash to select this edition. A modified package with the same IDs retains its supplied art. The portable SVGs and content hashes still travel with packages and replays.

The HUD uses `selection-<slug>.png` for actors and `portrait-<faction>.png` for the default faction pictures. A slug replaces the content ID's namespace separator with a hyphen. The collection uses `cosmetic-<id>.png` for commander close-ups, victory banners and honor seals. The two order icons are independent PNGs. The explicit `?art=placeholder` diagnostic mode remains available.
