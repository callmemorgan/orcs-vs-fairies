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

The Node server and `vite preview` send hashed names with a one-year `immutable` lifetime. Every other file, including the plain `/assets/manifest.json` kept for scripts, is revalidated on each use. The build also writes `.br` and `.gz` files beside its HTML, JavaScript, CSS and JSON. The Node server sends them when they are at least as new as the source and compresses on request otherwise. `scripts/verify_served_build.mjs` checks a running server for matching atlas hashes and headers.

Each faction's actors are split over four sheets by when a match first needs them:

| Sheet | Actors | Decoded size, Orcs |
| --- | --- | ---: |
| `orc-0` | Workers and all buildings | 7.4 MiB |
| `orc-1` | Settlement Age troops: melee, ranged and spear | 17.4 MiB |
| `orc-2` | Town Age troops: special and cavalry | 11.8 MiB |
| `orc-3` | Siege engines of the Citadel Age | 8.0 MiB |
| `retinue-orcs-0` | Beacon and landmark | 0.3 MiB |
| `retinue-orcs-1` | Commander and engineer | 13.0 MiB |
| `retinue-shared-0`, `-1` | Creatures and trade buildings, then caravans | 6.9 and 9.1 MiB |

While the loading screen is up, those first sheets go through [background uploads](#background-uploads) too, so the progress bar keeps moving. Where that is not possible, Phaser's loader brings them in. A match starts as soon as the scenery and the sheets of actors the player can already see have loaded. Replays and spectators wait for every actor on the map, because they can change sides at once. Afterwards [ArtDemand](../src/game/ArtDemand.ts) lists the art the match needs twice a second, and `ArtRuntime` loads only those sheets: everything the most advanced player's age allows, plus whatever is on the map or in a queue already. The shortest training time leaves several seconds for a sheet to arrive. An online client cannot see a hidden rival's age, so a rival who is an age ahead can appear as a placeholder shape for a moment. If a sheet cannot load, its actors keep placeholder shapes, a notice appears, and the game tries again every 10 seconds.

Sheets that arrive during a match are uploaded in the background, as described under [background uploads](#background-uploads).

The first script holds only the start screen. The simulation, the match interface, session code and the engine follow together right after the first paint; [INTERFACE](INTERFACE.md#start-screen) lists the modules. After that, [ArtPrefetch](../src/game/ArtPrefetch.ts) downloads the scenery, the chosen faction's Settlement Age sheets and then the opponent's into the browser cache. It waits 600 ms after a faction change and stops when a match starts. With data saver or a 2G connection, none of this happens until the player opens a tool or the advanced options, or begins a battle. The editor, community, online, competition and tournament panels are separate scripts that load on first use through [LazyPanel](../src/ui/LazyPanel.ts). The [match panels](../src/ui/match-panels.ts) load together with the engine, which the menu fetches after its first paint.

## Phaser build

`import Phaser from 'phaser'` loads a reduced build in development and production. The [slimPhaser plugin](../scripts/build/phaser-slim.ts) bundles [phaser-entry.cjs](../scripts/build/phaser-entry.cjs) from the sources in the npm package, which leaves out physics, tilemaps, sound, particles and other systems the game does not use. That makes the script 40% smaller. TypeScript still knows all of Phaser, so `tests/phaser-slim.test.ts` compares the code with the entry file. When it fails, add the named class, factory or file type to the entry.

## Background uploads

Decoding a large atlas and copying it to the GPU in one call blocks the page for up to 0.3 seconds. Every actor sheet, including close-up sheets, goes through [TextureStream](../src/game/TextureStream.ts):

1. [A worker](../src/game/texture-decoder.worker.ts) fetches and decodes one sheet at a time and cuts it into strips of about one million pixels, already flipped and premultiplied as Phaser expects.
2. Each frame copies strips for about 2 ms with `texSubImage2D`, or for about 9 ms behind the loading screen.
3. The atlas is registered with Phaser when its last strip is on the GPU. Until then its actors keep their placeholder shapes.

A streamed atlas keeps no image in memory. Pointer tests use a mask with one bit per pixel that the worker prepares, and trees, ore and crystal get such a mask as well. After a lost WebGL context, streamed atlases, including half uploaded ones, are fetched again from the browser cache, so their actors are missing for a moment. Browsers without module workers or `OffscreenCanvas`, and any sheet the worker cannot load, use [AtlasStream](../src/game/AtlasStream.ts): it also decodes in the background, but uploads the whole sheet at once and keeps the compressed picture for clicks and context restoration.

## Image formats

Actor sheets are AVIF with full-resolution color (4:4:4). Every current Chromium, Firefox and Safari release decodes it, including alpha, so there is no second copy in an older format. Safari needs version 16.4 or later. Alpha is stored at high quality rather than exactly: a value can differ from the render by a few percent. At the alpha 32 hit-test threshold this changes about two edge pixels per frame. Terrain, field props, portraits and icons are lossless WebP. The scenery sheets are AVIF at quality 78. [Sheet encoding](REGENERATING_ASSETS.md#sheet-encoding) has the settings and measurements.

## Close-up detail

Each actor and non-terrain prop can also have a `detail` array. Each entry names a [sheet](../public/assets/detail/) for one facing, AVIF for actors and lossless WebP for props, indexed in the same direction order as the regular sprites. A cell has one crop shared by all its poses. Its `x` and `y` are offsets into the double-resolution canvas, `w` and `h` are the size in texture pixels, and `cols` is the number of cells per row. Read cells left to right in the clip order below. Field props follow their strip order.

[SpriteDetail](../src/game/SpriteDetail.ts) starts requesting visible sheets at 1.25 screen pixels per world pixel. This takes display density into account. Below 1.1 it switches back to the regular sprites. For example, a 2× display at the default zoom uses the close-up art, while a standard display at that zoom makes no extra image requests.

The cache reserves up to 96 MiB of RGBA pixels, including at most two downloads in progress. It evicts offscreen sheets first. The regular artwork stays available during loading, when a file fails, when the browser signals data saver, or when a crowd fills the budget. Switching resolution keeps the original world-space size, anchor, overhead markers and 1× selection mask. A match restart releases the cache. The memory limit describes the optional images only and excludes renderer overhead and browser caches.

The ground sharpens at the same zoom levels, as described below.

## Scenery by biome

Every biome, and the cavern below a map, has [one sheet](../public/assets) of its own: `scenery-<biome>.avif` with its trees, stumps, ore, crystal and the split stone a mined deposit leaves. The manifest marks these models with `biome` and gives their place on the sheet in `crop`: x, y, width and height, then the offset on the logical canvas. A match loads the sheet of its surface before it starts and that of the cavern afterwards. A map without a world counts as `temperate`. A sheet is 25 to 70 KB and takes at most 0.9 MiB decoded. Close-up pictures are separate files, 3 to 34 KB each, and load only when they are in view.

[Scenery](../src/game/Scenery.ts) lists the models and picks one for each deposit from its tile alone. Rules, saves and replays know nothing about it, and every player sees the same tree. A third of the trees follow the most common kind of their stand, the others are mixed. Ore always shows bright chips on dark, squat rock, crystal is always violet and taller than wide, and every tree shows its trunk, so shape and brightness tell them apart as well as color.

Crowns lean by up to 0.6 degrees around the foot of the trunk, twice that in windy weather. The angle is a function of the clock and is set on sprites that are drawn anyway. Caverns have no wind, and nothing sways with reduced motion.

A tree that hides a unit, by the same three points as a silhouette, fades to 30% while the unit is behind it. Workers who gather do not count unless they are selected or under the pointer, or trees at work would never look solid. If the browser cannot make hit masks, trees stay solid and the silhouette appears instead. Stumps and split stone are not drawn under a building that stands on them.

## Terrain and fog

[TerrainPainter](../src/game/TerrainPainter.ts) takes its artwork from [one sheet](../public/assets/terrain-sheet.webp) with two texels per world pixel. It runs [a fragment shader](../src/game/TerrainShader.ts) once to paint the whole map into a cached texture. The shader feathers neighboring terrains along irregular borders, adds wet banks and foam, darkens deep water by distance from land, shades terraces and fades the map edge into mist. Three groups of boulders mark the cliffs and four mixtures of small forest trees mark dense forest. Bridges are drawn by the shader itself: `bridgeDecks` in [TerrainCells](../src/game/TerrainCells.ts) joins bridge tiles that touch, corners included, and picks one direction of travel from the water beside them. The planks lie across that direction, side beams follow the open edges, and the deck casts a shadow on the water. Frames only draw the finished texture.

That texture has one texel per world pixel: 24 MB for a medium map and 72 MB for a huge one. At double resolution it would need four times as much. Instead, `focus` paints patches of 500 × 500 world pixels at double resolution where the camera is close, at most two per frame and only once each. It keeps up to 24 patches (92 MB), or 12 where the browser reports 4 GB of memory or less, and then reuses the one that has been out of view the longest. Very large screens may keep as many as they can show, up to 40 patches (153 MB); a view that needs more stays at 1×. A patch takes 4 to 6 ms on an integrated Radeon GPU. The texture sides are deliberately not powers of two, because Phaser repeats those and the opposite edge would show in the seams.

[TerrainDressing](../src/game/TerrainDressing.ts) scatters grass tufts, flowers, stones, mushrooms, driftwood, bones and similar details. Sand grows cacti and dry shrubs, marsh grows cattails and marigolds, and snow lies on stones and shrubs. The map seed, the terrain and the starting places decide what lies where. Online clients are not told the seed and use a fixed one, and a rival's starting place counts only once it has been seen. Details keep one tile away from roads and bridges and are part of the painted ground, below every sprite. They cost nothing per frame. Nothing about resources, buildings or other hidden facts may influence them.

Every pixel depends only on its position and nearby tiles. After a terrain change, `changedArea` in [TerrainCells](../src/game/TerrainCells.ts) finds the affected rectangle and only that part is repainted. The same comparison runs for each online frame, which brings a new terrain array even if nothing changed. Close-up patches outside the view are dropped instead of repainted. Maps wider than the GPU texture limit, or 4,096 pixels, are split into chunks. A restored WebGL context repaints everything. After changing the tile, rock or pine scenes, [pack the terrain sheet](REGENERATING_ASSETS.md#terrain-sheet) again.

If WebGL or the sheet is unavailable, `ArtRuntime.ground` stamps the plain `tile-*.webp` images instead.

[FogField](../src/game/FogField.ts) smooths visibility on the CPU at four samples per tile, and only when a tile changes. The unexplored fog and the space around the map share the noise and colors in [TerrainNoise](../src/game/TerrainNoise.ts), so no line shows where they meet. Changes fade in over about a third of a second, in steps of 45 ms, and cost nothing once the fog has settled.

## Marks, status bars and ambience

[SceneSprites](../src/game/SceneSprites.ts) draws every shadow, ownership mark, bar and badge from one small generated sheet, so they batch together.

- **Tactical marks** ([TacticsOverlay](../src/game/TacticsOverlay.ts)) lie on the ground beneath the sprites. A selected army shows only what its current order needs, such as places in a formation it is still walking to. Facing, the area behind a shield and terrain cover appear for the unit under the pointer, for a unit selected alone, or for the whole selection while the tactics panel is open.
- **Status bars** ([StatusBars](../src/game/StatusBars.ts)) combine health in the owner's color, one activity line and the veteran rank. The line shows the most urgent of construction, capture, tunneling, corpse work, digging in, low morale, a charge, crew losses or a shield. Bars appear for the wounded, for the unit under the pointer and for selections of up to four. They shrink in crowds and when zoomed out, and move aside or disappear when they would overlap. The layout is decided five times per second.
  Wounded creatures use the same bars and layout. A site that is being captured fills a bar in the color of whoever is taking it.
- **Silhouettes** show selected units, and the one under the pointer, when a building or a deposit hides at least two of three points on their body. Trees fade instead, as described under [scenery](#scenery-by-biome).
- **Ambience** ([Ambience](../src/game/Ambience.ts)) adds light on visible water, drifting cloud shadows (not in caverns) and life at finished buildings: smoke or steam from chimneys, motes around Fairy buildings, bubbles at Tideborn ones and wisps over Undead flames. `BUILDING_LIFE` holds their positions; measure them again if that art changes. At most 96 sprites per frame go to buildings. All of it, and the fog fade, is off when the system asks for reduced motion.
- **Battle effects**, moving water and the light of the hour have [their own page](EFFECTS.md).

[ResourceLook](../src/game/ResourceLook.ts) mirrors, sizes and tints each tree and deposit by its number, on top of the model that Scenery picks. `ArtRuntime.contains` applies the same mirroring and size, so clicks still follow the visible pixels. Mirroring expects the anchor in the middle of the canvas.

## Winter festival

From 18 December to 6 January, by the player's local date, the game dresses up for a winter festival. It is only decoration: nothing in it reaches the simulation, saves, replays or the minimap. **Display settings** has a switch for it, which also works during a match.

| Part | Where |
| --- | --- |
| Dates, setting and page option | [season.ts](../src/festival/season.ts) |
| Snowy start screen and frosted panels, downloaded only while it is on | [look.ts](../src/festival/look.ts), [festival.css](../src/festival/festival.css) |
| Falling snow, snowed trees and roofs, lights and festival trees | [FestivalScenery](../src/game/FestivalScenery.ts) |
| Snow on the ground | `uSnow` in [TerrainShader](../src/game/TerrainShader.ts), painted once with the ground |
| Trees, stumps, deposits, boulders and thickets under snow: 110 to 130 KB for the biome of the match | [SnowedScenery](../src/game/SnowedScenery.ts), `scenery-<biome>-snowed.avif`, `festival/ground.avif` |
| Snow on buildings, festival trees and gifts: about 100 KB for a match between two factions | [FestivalArt](../src/game/FestivalArt.ts), `public/assets/festival`, close-ups in `public/assets/detail` |

- `?festival=on` and `?festival=off` override the date and the setting for one page. Benchmarks and automated browsers never show the festival without the first of these, so measurements and screenshots do not depend on the date.
- With data saver, no festival picture is downloaded. The snow on the ground and in the air costs no download and stays. With reduced motion nothing falls and the lights are steady.
- A snowed sheet has the layout of the ordinary one, so `ArtRuntime` lists its models a second time as `snowed-<id>` with the same places and outlines. Clicks, sway and fading work as before. The sheet and the ground load behind the loading screen, or at once when the player switches the festival on during a match. Snow lies thinly in a desert and never in a cavern.
- The snow on a building fades in when the player has already seen that building without it, for example when it is finished. Walls, gates and specialist buildings request their picture when the first one is in sight.
- The player's own workers carry what they gather as a wrapped gift: green for wood, red for ore, violet for crystal. Rival loads are not shown, because they are not known.
- A festival tree stands beside every headquarters the player can see, on ground free of known deposits, buildings, sites, passages and markets, or not at all. It turns transparent while a unit, creature or salvage is behind it or a building is being placed.
- Caverns get no snow. A desert gets only a dusting, and so does a map with snow valleys, which slow units down and must stay easy to tell apart. Modded art stays as it is.
- Flakes stay below the fog, badges and health bars. Each sprite carries three of them.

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
