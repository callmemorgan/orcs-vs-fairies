# Runtime artwork

The editable sources are Blender scenes. Phaser draws transparent, pre-rendered sprites. The asset manifest contains presentation data only. [Regeneration and review](REGENERATING_ASSETS.md) covers the workflow for both the saved scenes and the Python model generators.

## Projection and lookup

[The version 1 manifest](../public/assets/manifest.json) specifies a 64 × 32 pixel isometric tile. One logical pixel is one world pixel at 1× zoom. Each asset has a logical `width`, `height` and pixel `anchor` on that canvas. Rotation happens in Blender, with +X at facing 0 and clockwise eighth turns through facing 7. All headings share the same anchor.

[ArtRuntime](../src/game/ArtRuntime.ts) loads the sheets needed by the participants and shared world actors. A unit or building record lists its atlas keys in `pages`. A frame name follows `assetId/state/direction/index`. Its sheet rectangle is `frame`, its original offset is `spriteSourceSize`, and its untrimmed dimensions are `sourceSize`. Phaser uses the logical canvas for the origin and pixel hit testing. Padding around the cropped pixels prevents texture bleeding. `visualTop` provides an upper bound for health bars.

## Image formats

Actor sheets are AVIF with full-resolution color (4:4:4). Every current Chromium, Firefox and Safari release decodes it, including alpha, so there is no second copy in an older format. Safari needs version 16.4 or later. Alpha is stored at high quality rather than exactly: a value can differ from the render by a few percent. At the alpha 32 hit-test threshold this changes about two edge pixels per frame. Terrain, scenery, portraits and icons are lossless WebP. [Sheet encoding](REGENERATING_ASSETS.md#sheet-encoding) has the settings and measurements.

## Close-up detail

Each actor and non-terrain prop can also have a `detail` array. Each entry names a [sheet](../public/assets/detail/) for one facing, AVIF for actors and lossless WebP for props, indexed in the same direction order as the regular sprites. A cell has one crop shared by all its poses. Its `x` and `y` are offsets into the double-resolution canvas, `w` and `h` are the size in texture pixels, and `cols` is the number of cells per row. Read cells left to right in the clip order below. Field props follow their strip order.

[SpriteDetail](../src/game/SpriteDetail.ts) starts requesting visible sheets at 1.25 screen pixels per world pixel. This takes display density into account. Below 1.1 it switches back to the regular sprites. For example, a 2× display at the default zoom uses the close-up art, while a standard display at that zoom makes no extra image requests.

The cache reserves up to 96 MiB of RGBA pixels, including at most two downloads in progress. It evicts offscreen sheets first. The regular artwork stays available during loading, when a file fails, when the browser signals data saver, or when a crowd fills the budget. Switching resolution keeps the original world-space size, anchor, overhead markers and 1× selection mask. A match restart releases the cache. The memory limit describes the optional images only and excludes renderer overhead and browser caches.

Terrain uses the world-resolution ground cache. Its 17 tile images are filtered separately to avoid bright borders along adjoining diamonds. This keeps the map texture at its original size.

## Playback

| Kind | Saved timeline | Runtime |
| --- | --- | --- |
| Units | Idle 1–4, walk 5–12, attack 13–18, fall 19–24 | Eight facings. Idle and walk loop. Attacks follow their clip rate. Entity falls fill the existing 1.2-second removal interval. |
| Buildings | Complete 1, construction 2–4, rubble 5 | One facing. Construction progress picks the phase. Completed gates also have an open state at frame 6. |
| Animated scenery | 8 or 12 frames plus a matching closing pose | A horizontal strip with `frames` and `fps`. The closing pose is checked and omitted from the strip. |
| Static scenery | One still | A single transparent lossless WebP in `image`. Terrain is cached in a render texture, split into chunks on larger maps. |

Neutral creatures animate from visible movement and cooldown changes. A creature that was visible and then reaches zero health can play its fall once. Losing visibility removes the sprite. A missing creature in a remote snapshot does not generate a death event.

[GameScene](../src/game/GameScene.ts) checks level, visibility and photo mode before drawing world details. It finishes collecting sprites after cosmetics and objective markers. Reused images have their tint, scale and depth reset. Building `mounts.banner` and `mounts.seal` are offsets from the anchor, chosen on opaque roof or wall pixels. Equipment follows the building's visibility. Ownership indicators, hit areas and selection rings remain separate from the artwork.

## Bundled and custom content

The six base houses, specialists, trade assets and the bundled Lantern Keepers edition have local Blender renders. The [content registry](../src/core/content-registry.ts) uses the pinned Lantern package hash to select this edition. A modified package with the same IDs retains its supplied art. The portable SVGs and content hashes still travel with packages and replays.

The HUD uses `selection-<slug>.webp` for actors and `portrait-<faction>.webp` for the default faction pictures. A slug replaces the content ID's namespace separator with a hyphen. The collection uses `cosmetic-<id>.webp` for commander close-ups, victory banners and honor seals. The two order icons are separate files. All of these pictures are lossless WebP. The explicit `?art=placeholder` diagnostic mode remains available.
