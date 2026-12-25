# Known limitations

What the game does not do, or does not do well, as of December 2026 and rules revision 4.3.0. The documents listed as records in the [README](../README.md#documentation) describe the limits of earlier versions.

## Devices and browsers

- Battles need a mouse and a keyboard. A touch-only visitor gets a notice and can look around, but there are no touch controls.
- The interface is made for 1280 × 720 and larger. Narrower windows keep every control reachable, but little of the battlefield.
- The browser checks and screenshots all use Chrome or Chromium. Firefox and Safari are not tested.
- The sharpness of the picture, up to 2×, is chosen when a match starts. After moving to a display with another scale, start a new match.
- Tall trees and roofs can hide units. Marks and silhouettes help, but clicking a unit in a crowd behind them is harder.

## Rules and balance

- The factions are close, not equal. In 1,080 games between computer players under rules 4.3.0 their share of wins ran from 46% to 54%, but Ironclad won 68% on large maps, and Wild Court 38% there. The second player won 56%. A hard commander beats a normal one in only about 57% of games. See the [balance sample](AI_SKIRMISH.md#balance-sample). It says little about matches between people.
- Pikes, cavalry and siege engines share their base statistics across factions. They differ in name, artwork, cavalry and siege abilities, and the Automata cavalry's shield.
- Only two technology choices exclude each other: one for ranged troops and one for pikes.
- A wall line holds at most 24 segments, and a gate needs an opening; it cannot replace a finished wall.
- There are no ships.

## Saves, replays and online matches

- Saves live in the browser's local storage: 12 named slots and three autosaves, for that browser only. Clearing site data removes them, so export the ones that matter.
- A replay plays only under the rules revision that recorded it.
- A release can change the server's engine fingerprint. Unfinished online matches from the earlier build are then set aside and cannot resume. Each release also disconnects players briefly.
- One server process runs every online match, at most 24 at once. The [other limits](SERVER_DEPLOYMENT.md#limits-and-retention) are listed with the deployment.

## Speed

- The simulation shares the browser's main thread with the interface. On large maps with many computer players a single step can still take more than 25 ms, which shows as a brief stutter. See [the measurements](SIMULATION_PERFORMANCE.md#measurements).
- The [browser benchmark](PERFORMANCE_PROTOCOL.md) measures one 100-unit scene on the computer that runs it. It does not predict other hardware.

## Artwork

- Rendering a model twice does not give identical pixels. Most differences are one or two color values.
- After changing sprites, regenerate with the original lossless masters where possible. Otherwise neighbors on the same sheet are compressed a second time. See [sheet encoding](REGENERATING_ASSETS.md#sheet-encoding).
