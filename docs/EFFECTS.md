# Battle effects

Shots, sparks, debris, fire, magic, living water and the light of the hour are drawn by [src/game/effects](../src/game/effects). They are decoration: nothing in them reaches the simulation, saves, replays or checksums, and there is nothing to download, because every picture is painted when a match starts.

| File | What it does |
| --- | --- |
| [Spectacle](../src/game/effects/Spectacle.ts) | Turns events and visible units into effects. `LOOKS` sets each faction's shot, colors and debris |
| [EffectSheet](../src/game/effects/EffectSheet.ts) | Paints all pictures onto one 1024 × 768 sheet (3 MiB) |
| [Particles](../src/game/effects/Particles.ts), [Shots](../src/game/effects/Shots.ts) | Reused images on a few fixed depths |
| [BuildingFires](../src/game/effects/BuildingFires.ts) | Smoke below 72% health, then a fire at 50%, 36%, 24% and 12% |
| [Crumble](../src/game/effects/Crumble.ts) | Lets a destroyed building sink into its dust. Rubble then fades over 50 seconds |
| [LivingWater](../src/game/effects/LivingWater.ts) | A shader over the visible water, with the same shoreline as [TerrainShader](../src/game/TerrainShader.ts). Change the noise in both |
| [DayLight](../src/game/effects/DayLight.ts), [BuildingLights](../src/game/effects/BuildingLights.ts) | Dusk, night and dawn from the match's calendar, and the lamps on each building. Measure those again if the art changes |
| [EffectQuality](../src/game/effects/EffectQuality.ts) | The settings and the automatic level |

## Rules to keep

- **Time.** Where a particle is follows from its age in match time. A pause holds everything still and 8× needs no special case. After the last stronghold falls the match stops, but effects run on behind the result. A step back, a jump of more than 2.5 seconds, another level or another player's view clears everything.
- **Secrets.** Events count only when the player sees the place, and an ability only when its user is visible too. One used out of sight is not shown later. A shell and its smoke are drawn only above ground in sight. Everything lies under the fog.
- **Readability.** Bars, badges and the fog are above all effects. Ownership marks are above dust and scorched ground. Night leaves at least 60% of the brightness.
- **Comfort.** At most three bright flashes in any second of real time; the rest become a soft glow. A unit lights up at most once in 0.42 seconds of real time, also at 8×. With reduced motion there is no shake, dust, birds, moving water or tumbling debris, and less than half of the particles.
- **Depth.** Every layer has one fixed depth, so a moving particle never makes Phaser sort the scene again.

## Settings

**Display settings** offers the amount of effects, the shaking view, and dusk and night. The amount is Full (up to 700 particles), Reduced (380) or Low (160, without shake or birds). Only Full has moving water.

Automatic starts at Full and measures 120 frames at a time. Above 24 ms on average it tries one level less. If that does not shorten the frames, the effects are not the cause and they return, and the next try waits twice as long. Below 18.5 ms it climbs again, more slowly after each failure.

## Cost

Measured on 24 December 2026 in headless Chrome at 1600 × 900: processor time of the page's main thread per frame over 600 fixed steps, simulation included, old and new in turn, three runs each on a busy machine.

| Scene | Before | Now, full |
| --- | --- | --- |
| `?benchmark=1` fixture, 100 units | 1.67–1.75 ms, 3.1 draw calls | 1.31–1.40 ms, 5.0 draw calls |
| 100 tougher units, siege, burning buildings, water in view | 1.85–2.36 ms, 3.8 draw calls | 1.94–2.65 ms, 8.7 draw calls |

A second measurement of the heavier scene gave 2.31–2.50 ms before and 2.59–3.10 ms now. At 8× playback it was 4.07–4.45 ms before and 5.00–5.24 ms now. So a full battle costs about half a millisecond more, and one millisecond at 8×.

The first is cheaper than before because shots and puffs are no longer drawn as vector shapes. Time on the graphics processor was not measured.
