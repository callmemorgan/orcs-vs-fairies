# Known limitations

What the game does not do, or does not do well, as of December 2026 and rules revision 4.4.0. The documents listed as records in the [README](../README.md#documentation) describe the limits of earlier versions.

## Devices and browsers

- Touch was tested in Chrome with imitated fingers at the sizes of two tablets and two phones, never on a real device. How warm a phone gets, or how smoothly it draws a large battle, is not known.
- A phone has to be held sideways. The map and scenario editor, the settlement and economy dialogs and the online lobby open by touch, but were laid out for a larger screen.
- With a mouse, the interface is made for 1280 × 720 and larger. Narrower windows keep every control reachable, but little of the battlefield.
- Chrome is the main browser for the checks and screenshots. In Firefox 162 a match, a wall, the sound settings, a loaded save, the report and a replay were played through without errors, but not touch or a gamepad. Safari is not tested.
- On one Linux computer with an NVIDIA card, Chrome drew about one frame in 600 without the ground when it used OpenGL. With Vulkan it did not happen. The cause is not known.
- The sharpness of the picture, up to 2×, is chosen when a match starts. After moving to a display with another scale, start a new match.
- Roofs can hide units. Marks and silhouettes help, but clicking a unit in a crowd behind them is harder. Trees fade in front of a unit, except for workers who are gathering.

## Rules and balance

- Last Stand is tuned with computer defenders, not with people. It is not played online, and a best result also counts when the match was loaded from a save.
- The factions are close, not equal. In 360 games between computer players under rules 4.4.0 their share of wins ran from 42% (Ashen Host) to 57% (Deepforge), and on single map sizes from 28% to 68%, with only 40 games behind each of those. See the [balance sample](AI_SKIRMISH.md#balance-sample). Ashen Host is the weakest: 41% of 211 games. It says little about matches between people.
- The step from normal to hard is large: a hard commander won 101 of 108 games against a normal one.
- Brutal commanders field more troops and cost about a third more computing time than hard ones, and half as much again in a match of eight. See [the measurements](SIMULATION_PERFORMANCE.md#measurements).
- Pikes, cavalry and siege engines share their base statistics across factions. They differ in name, artwork, cavalry and siege abilities, and the Automata cavalry's shield.
- Only two technology choices exclude each other: one for ranged troops and one for pikes.
- A wall line holds at most 24 segments.
- There are no ships.

## Saves, replays and online matches

- Saves live in the browser's local storage: 12 named slots and three autosaves, for that browser only. Clearing site data removes them, so export the ones that matter.
- A replay plays only under the rules revision that recorded it. Under any other, the Replay page shows its players, length, statistics and result instead. Recordings from before 4.3.0 do not name the winner.
- Campaigns and realms carry on after a rules update, but a battle in progress starts again, and the server gives the campaign cosmetic only for four chapters won under its own rules. Missions saved outside a campaign can only be looked at after an update.
- A release can change the server's engine fingerprint. Unfinished online matches from the earlier build are then set aside and cannot resume. Each release also disconnects players briefly.
- The battle report of an online match covers only the player's own side and what that side saw, from the moment the page joined. A report cannot be saved on its own: it is rebuilt from the recording.
- One server process runs every online match, at most 24 at once. The [other limits](SERVER_DEPLOYMENT.md#limits-and-retention) are listed with the deployment.

## Speed

- The simulation shares the browser's main thread with the interface. In a large match with many computer players an occasional step still takes 10 to 15 ms on a fast computer, so a slow one can drop a frame. See [the measurements](SIMULATION_PERFORMANCE.md#measurements).
- Saving by hand, opening the list of saves and leaving the page still check saves on the main thread. In a match of eight players that can take most of a second. Only regular autosaves work in the background.
- With an NVIDIA card on Linux and Chrome's usual OpenGL drawing, units can still be missing for a single frame in a crowd, in about 1 of 1,000 frames. `src/game/buffer-order.ts` made it far rarer. Vulkan did not show it.
- The [browser benchmark](PERFORMANCE_PROTOCOL.md) measures one 100-unit scene on the computer that runs it. It does not predict other hardware.

## Battle effects

- They were judged in Chrome on one computer. What the moving water costs a weak graphics chip was not measured; the automatic setting turns it off when frames run long.
- The game reports who used an aimed ability, not where. An area aimed by somebody else, or in a replay, is shown at its user.
- Lamps shine through a tree that stands in front of them.

## Sound

- Everything is synthesised, without recorded instruments or voices. Units do not speak.
- Levels, tuning and clashes were measured. Nobody has yet judged the sound by ear on different loudspeakers.
- There is no choice of tunes, and factions from mods borrow the music of a built-in one.

## Artwork

- Rendering a model twice does not give identical pixels. Most differences are one or two color values.
- During the winter festival modded art, monster dens and passages have no snow on them. A headquarters with no free ground beside it has no festival tree.
- After changing sprites, regenerate with the original lossless masters where possible. Otherwise neighbors on the same sheet are compressed a second time. See [sheet encoding](REGENERATING_ASSETS.md#sheet-encoding).
