# Runtime artwork

The editable sources are Blender scenes. Phaser draws transparent, pre-rendered sprites. The asset manifest contains presentation data only. [Regeneration and review](REGENERATING_ASSETS.md) covers the workflow for both the saved scenes and the Python model generators.

## Projection and lookup

[The version 1 manifest](../public/assets/manifest.json) specifies a 64 × 32 pixel isometric tile. One logical pixel is one world pixel at 1× zoom. Each asset has a logical `width`, `height` and pixel `anchor` on that canvas. Rotation happens in Blender, with +X at facing 0 and clockwise eighth turns through facing 7. All headings share the same anchor.

[ArtRuntime](../src/game/ArtRuntime.ts) loads the sheets needed by the participants and shared world actors. A unit or building record lists its atlas keys in `pages`. A frame name follows `assetId/state/direction/index`. Its sheet rectangle is `frame`, its original offset is `spriteSourceSize`, and its untrimmed dimensions are `sourceSize`. Phaser uses the logical canvas for the origin and pixel hit testing. Padding around the cropped pixels prevents texture bleeding. `visualTop` provides an upper bound for health bars.

## Delivery and caching

Source code, stylesheets and the manifest use plain URLs such as `/assets/orc-0.avif`. The dev server serves those names. In a production build, the [asset version plugin](../scripts/build/asset-versions.ts) gives every file below `public/assets` a content hash in its name and rewrites the references:

- Complete URLs in TypeScript, CSS and the manifest become hashed names during the build.
- A URL with one expression, such as `` `/assets/portrait-${id}.webp` ``, is looked up at run time. Only files the manifest does not already name are in that table, which adds about 3 KB to the compressed script.
- The build fails when a URL names a missing file or is assembled in a way it cannot version, for example by joining strings with `+`.

The script names one hashed manifest, and that manifest names the image and JSON of each atlas. A page therefore cannot combine two repacks of one atlas. After a deployment, an old page either finds its exact file in the cache or gets a 404 for it.

The Node server, [nginx](../deploy/nginx.conf) and `vite preview` send hashed names with a one-year `immutable` lifetime. Every other file, including the plain `/assets/manifest.json` kept for scripts, is revalidated on each use. The build also writes `.br` and `.gz` files beside its HTML, JavaScript, CSS and JSON. The Node server sends them when they are at least as new as the source and compresses on request otherwise. nginx sends the `.gz` files. `scripts/verify_served_build.mjs` checks a running server for matching atlas hashes and headers.

A match starts as soon as the scenery and the atlases of actors the player can already see have loaded. Retinues and rivals still in the fog stream in afterwards, as described under [background uploads](#background-uploads). Replays and spectators load every faction first, because they can change sides at once. If a streamed atlas cannot load, its actors keep placeholder shapes and a notice asks the player to refresh.

While the menu is idle, [ArtPrefetch](../src/game/ArtPrefetch.ts) downloads the scenery, the chosen faction's atlas and then the opponent's into the browser cache. It waits 600 ms after a faction change and stops when a match starts. It does nothing when the browser signals data saver or a 2G connection. The editor, community, online, competition and tournament panels are separate scripts that load on first use through [LazyPanel](../src/ui/LazyPanel.ts).

## Background uploads

Decoding a large atlas and copying it to the GPU in one call blocks the page for up to 0.3 seconds. The loading screen hides that for the first atlases. Everything that arrives later, including close-up sheets, goes through [TextureStream](../src/game/TextureStream.ts):

1. [A worker](../src/game/texture-decoder.worker.ts) fetches and decodes one sheet at a time and cuts it into strips of about one million pixels, already flipped and premultiplied as Phaser expects.
2. Each frame copies strips for about 2 ms with `texSubImage2D`.
3. The atlas is registered with Phaser when its last strip is on the GPU. Until then its actors keep their placeholder shapes.

A streamed atlas keeps no image in memory. Pointer tests use a mask with one bit per pixel that the worker prepares, and the first atlases get such a mask as well, along with trees, ore and crystal. After a lost WebGL context, streamed atlases, including half uploaded ones, are fetched again from the browser cache, so their actors are missing for a moment. Browsers without module workers or `OffscreenCanvas`, and any sheet the worker cannot load, use Phaser's ordinary loader.

## Image formats

Actor sheets are AVIF with full-resolution color (4:4:4). Every current Chromium, Firefox and Safari release decodes it, including alpha, so there is no second copy in an older format. Safari needs version 16.4 or later. Alpha is stored at high quality rather than exactly: a value can differ from the render by a few percent. At the alpha 32 hit-test threshold this changes about two edge pixels per frame. Terrain, scenery, portraits and icons are lossless WebP. [Sheet encoding](REGENERATING_ASSETS.md#sheet-encoding) has the settings and measurements.

## Close-up detail

Each actor and non-terrain prop can also have a `detail` array. Each entry names a [sheet](../public/assets/detail/) for one facing, AVIF for actors and lossless WebP for props, indexed in the same direction order as the regular sprites. A cell has one crop shared by all its poses. Its `x` and `y` are offsets into the double-resolution canvas, `w` and `h` are the size in texture pixels, and `cols` is the number of cells per row. Read cells left to right in the clip order below. Field props follow their strip order.

[SpriteDetail](../src/game/SpriteDetail.ts) starts requesting visible sheets at 1.25 screen pixels per world pixel. This takes display density into account. Below 1.1 it switches back to the regular sprites. For example, a 2× display at the default zoom uses the close-up art, while a standard display at that zoom makes no extra image requests.

The cache reserves up to 96 MiB of RGBA pixels, including at most two downloads in progress. It evicts offscreen sheets first. The regular artwork stays available during loading, when a file fails, when the browser signals data saver, or when a crowd fills the budget. Switching resolution keeps the original world-space size, anchor, overhead markers and 1× selection mask. A match restart releases the cache. The memory limit describes the optional images only and excludes renderer overhead and browser caches.

Terrain uses the world-resolution ground cache described below, at either display density.

## Terrain and fog

[TerrainPainter](../src/game/TerrainPainter.ts) packs the tile images into one small sheet at startup and runs [a fragment shader](../src/game/TerrainShader.ts) once to paint the whole map into a cached texture. The shader feathers neighboring terrains along irregular borders, adds wet banks and foam, darkens deep water by distance from land, shades terraces and fades the map edge into mist. Boulders and conifer thickets mark the cliff and forest tiles. Bridges are drawn by the shader itself: `bridgeDecks` in [TerrainCells](../src/game/TerrainCells.ts) joins bridge tiles that touch, corners included, and picks one direction of travel from the water beside them. The planks lie across that direction, side beams follow the open edges, and the deck casts a shadow on the water. Frames only draw the finished texture.

Every pixel depends only on its position and nearby tiles. After a terrain change, `changedArea` in [TerrainCells](../src/game/TerrainCells.ts) finds the affected rectangle and only that part is repainted. Maps wider than the GPU texture limit, or 4,096 pixels, are split into chunks. A restored WebGL context repaints everything. The boulder outline in `TerrainPainter` follows `tile-rock.png` and the thicket crop follows `tree-pine.png`; update them if that art changes.

If WebGL or a tile image is unavailable, `ArtRuntime.ground` stamps the plain tiles instead.

[FogField](../src/game/FogField.ts) smooths visibility on the CPU at four samples per tile, and only when a tile changes. The unexplored fog and the space around the map share the noise and colors in [TerrainNoise](../src/game/TerrainNoise.ts), so no line shows where they meet. Changes fade in over about a third of a second, in steps of 45 ms, and cost nothing once the fog has settled.

## Marks, status bars and ambience

[SceneSprites](../src/game/SceneSprites.ts) draws every shadow, ownership mark, bar and badge from one small generated sheet, so they batch together.

- **Tactical marks** ([TacticsOverlay](../src/game/TacticsOverlay.ts)) lie on the ground beneath the sprites. A selected army shows only what its current order needs, such as places in a formation it is still walking to. Facing, the area behind a shield and terrain cover appear for the unit under the pointer, for a unit selected alone, or for the whole selection while the tactics panel is open.
- **Status bars** ([StatusBars](../src/game/StatusBars.ts)) combine health in the owner's color, one activity line and the veteran rank. The line shows the most urgent of construction, capture, tunneling, corpse work, digging in, low morale, a charge, crew losses or a shield. Bars appear for the wounded, for the unit under the pointer and for selections of up to four. They shrink in crowds and when zoomed out, and move aside or disappear when they would overlap. The layout is decided five times per second.
- **Silhouettes** show selected units, and the one under the pointer, when a building or tree hides at least two of three points on their body.
- **Ambience** ([Ambience](../src/game/Ambience.ts)) adds light on visible water, drifting cloud shadows (not in caverns) and smoke from chimneys. `CHIMNEYS` holds their positions; measure them again if that art changes. All of it, and the fog fade, is off when the system asks for reduced motion.

## Playback

| Kind | Saved timeline | Runtime |
| --- | --- | --- |
| Units | Idle 1–4, walk 5–12, attack 13–18, fall 19–24 | Eight facings. Idle and walk loop. Attacks follow their clip rate. Entity falls fill the existing 1.2-second removal interval. |
| Buildings | Complete 1, construction 2–4, rubble 5 | One facing. Construction progress picks the phase. Completed gates also have an open state at frame 6. |
| Animated scenery | 8 or 12 frames plus a matching closing pose | A horizontal strip with `frames` and `fps`. The closing pose is checked and omitted from the strip. |
| Static scenery | One still | A single transparent lossless WebP in `image`. Terrain tiles are source material for the cached ground. |

Neutral creatures animate from visible movement and cooldown changes. A creature that was visible and then reaches zero health can play its fall once. Losing visibility removes the sprite. A missing creature in a remote snapshot does not generate a death event.

[GameScene](../src/game/GameScene.ts) checks level, visibility and photo mode before drawing world details. It finishes collecting sprites after cosmetics and objective markers. Reused images have their tint, scale and depth reset. Building `mounts.banner` and `mounts.seal` are offsets from the anchor, chosen on opaque roof or wall pixels. Equipment follows the building's visibility. Ownership indicators, hit areas and selection rings remain separate from the artwork.

## Bundled and custom content

The six base houses, specialists, trade assets and the bundled Lantern Keepers edition have local Blender renders. The [content registry](../src/core/content-registry.ts) uses the pinned Lantern package hash to select this edition. A modified package with the same IDs retains its supplied art. The portable SVGs and content hashes still travel with packages and replays.

The HUD uses `selection-<slug>.webp` for actors and `portrait-<faction>.webp` for the default faction pictures. A slug replaces the content ID's namespace separator with a hyphen. The collection uses `cosmetic-<id>.webp` for commander close-ups, victory banners and honor seals. The two order icons are separate files. All of these pictures are lossless WebP. The explicit `?art=placeholder` diagnostic mode remains available.
