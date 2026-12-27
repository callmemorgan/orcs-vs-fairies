# Orcs vs Fairies in Blood

Run the commands below from the repository root unless you are using an extracted package. Both editions of the Blood game use the same [package](../package.blood) and [20 Hz simulation](../blood/game/step.blood). Blood also handles input, camera projection, drawing commands, audio synthesis, command validation, AI and replay reconstruction.

## Linux desktop

Put **Blood 0.0.24** and Clang on your path. The native build needs development headers and libraries for SDL 3.4 or later, SDL3_ttf, libavif and libwebp. Install Liberation or DejaVu fonts with regular and bold sans and serif faces. On Arch the relevant packages are `clang`, `sdl3`, `sdl3_ttf`, `libavif`, `libwebp` and `ttf-liberation`.

```sh
blood --version
blood run
```

The game reads [public/assets](../public/assets) and [blood/data](../blood/data) relative to the working directory. To make a reusable optimized executable, run the following once.

```sh
mkdir -p work
blood build --release -o work/ovf
work/ovf
```

The [SDL host](../blood/platform/sdl.c) creates the window, handles device events, loads textures and fonts, plays the generated samples and paints the Blood display list. Press **F11** to toggle fullscreen. Desktop play works offline. Online rooms and the rankings service use the browser host.

## Browser and private multiplayer

Use Node.js 24, npm, Blood 0.0.24 and `wasm-ld` from LLVM's LLD package. A browser-only build skips the native SDL dependencies.

```sh
npm ci
npm run dev:blood
```

Visit [127.0.0.1:4180](http://127.0.0.1:4180). The command builds once and starts the local HTTP and WebSocket server. Restart it after source changes. To produce an optimized distribution and serve it with rooms enabled, run the following.

```sh
npm run build:blood
npm run server:blood
```

To play without the room server, serve the generated `dist-blood/` directory over HTTP, for example with `npm run preview:blood`. It includes the freestanding WebAssembly module, [browser host](../blood/web/main.mjs), art, campaign and music data. No Phaser runtime is needed. The [build script](../scripts/blood/build.mjs) accepts a `BLOOD` environment variable for an alternate path to the compiler.

**Rooms.** Start the [match server](../scripts/blood/server.mjs), choose **Multiplayer**, select an army and create a room. The other players open the same server, choose armies and join with the six-digit room number. A room starts when full. Pick a duel, co-op against the computer, two against two, four separate armies or co-op Last Stand. Under **Starting conditions and restrictions** the host can choose starting age, stock, friendly fire and recruitment rules. **Watch** joins an unranked battle in progress. A match keeps running while menus are open. Leaving a live game surrenders that seat.

The default server listens on loopback. `HOST` and `PORT` change the binding for a private network. The server keeps active rooms in memory. A restart ends those games. The [Blood room](../blood/multiplayer/room.blood) validates orders against the sender's seat, advances fixed ticks and broadcasts accepted inputs and periodic checksums. All clients simulate the match, so a modified client can see more than the normal fog-limited interface shows.

**Ranked duels.** Both players switch to ranked in the lobby and use separate browser profiles. The server chooses the seed and uses a 48 × 48 classic map, the first age and standard resources. Spectator entry is disabled. Ratings start at 1,000 each UTC month and use Elo with K = 32. The game counts in the month it started. Open **Standings** to view results and previous months. The [storage adapter](../scripts/blood/standings.mjs) uses `work/blood-rankings.sqlite`. The anonymous number is associated with a browser cookie on that host. Clearing it loses access to that player number. These standings are independent of the public game's accounts.

## Public deployment

[Dockerfile.blood](../Dockerfile.blood) builds the game at [orcs-v-fairies-blood.morganafaye.dev](https://orcs-v-fairies-blood.morganafaye.dev). It compiles the WebAssembly module, runs the socket, rankings and [hosting](../scripts/blood/hosting.mjs) checks, and ships the match server on port 8787. Each merge to `master` releases both editions through separate workflows in the homelab cluster. A release restarts the server, so the workflow waits up to 30 minutes for active matches to finish and otherwise tries again later. Lobbies that are still waiting for players are closed.

| Variable | Purpose |
| --- | --- |
| `HOST`, `PORT` | Listening address |
| `DATA_DIR` | Directory for `blood-rankings.sqlite`. Keep it on local or block storage and run one server per directory. |
| `BEHIND_CLOUDFLARE` | Set to `1` only when all traffic arrives through a Cloudflare tunnel. The server then trusts `CF-Connecting-IP` for its per-address limits and marks the ranked cookie `Secure`. |
| `REVISION` | Commit reported by `/api/health` |

`/api/health` also reports the WebAssembly hash and the number of active matches and waiting rooms. The server allows 64 rooms, and 16 connections and 60 new player numbers an hour from one address.

## Build portable archives

On Linux, `npm run package:blood` creates both release builds, packages their assets and tests the extracted files in a temporary directory. The packaging step uses Python 3.12 or newer.

- Extract `work/releases/Orcs-vs-Fairies-Blood-linux-x86_64.tar.gz` and run `./play` in its folder. The native executable uses the system SDL, font, AVIF and WebP libraries. The archive name follows the build machine's CPU architecture.
- Extract `work/releases/Orcs-vs-Fairies-Blood-web.zip`, open a terminal in that folder and run `python3 -m http.server 4180 --bind 127.0.0.1`. Visit [127.0.0.1:4180](http://127.0.0.1:4180). This package contains the static game and supports local play. Use the checkout's match server for multiplayer.

## Starting a game

Select one of the six faction cards, then **Begin skirmish**. For a first opening, select workers and right-click wood and ore. Select a free worker, place a barracks, then recruit soldiers. Depots raise the population limit. **Technologies** shows prices and prerequisites. Hover a button to see what it does and what is missing.

- **Match settings** controls teams, computer seats, difficulty, opening style, objective, age, handicap and the optional army draft. The map expands to accommodate more players. To observe, switch the first seat to computer control.
- **Last Stand** has three battlefields, an optional computer ally, wave previews, warlords, boons, local bests and a **Daily challenge** derived from the local calendar date.
- **Campaigns** contains six branching stories with 30 playable mission variants. Progress carries veterans, equipment and promotions. Choosing a chapter outside the current path starts practice.
- **Conquest** uses a seven-province map, supply connections, diplomacy, treasury and carried armies.
- **Cosmetics** lets you equip the original faction banner, building seal and commander portrait after one, three and five victories respectively. Wins in ordinary skirmishes, multiplayer, campaign progression and conquest count locally. Replays, practice, editor games, add-ons and computer-only matches are excluded.

| Default control | Action |
| --- | --- |
| Click, box-select, double-click | Select one, a group or the same type on screen |
| Right-click | Give a contextual order or set a rally point |
| Shift | Add units to selection or queue orders. A queued order interrupts gathering. |
| E, H, X, Q, F | Attack-move, hold, stop, use ability, choose formation |
| Z, C, B, V, N, M | Use the pictured build or recruitment choices |
| Ctrl + digit, digit twice | Assign a group, then recall and center it |
| Space, period, F2, backquote | Headquarters, idle worker, army, last alert. Press Space or F2 twice to select headquarters or center the army. |
| W A S D, arrow keys, middle drag, wheel, Page Up and Page Down | Pan or zoom the camera |
| T, U, O | Technologies, switch map level, mission objectives |
| F3, F4, F6 | Production, workers, allies |
| F5, F9 | Save and resume the current local match |
| F8, Enter | Compose and save a photo |
| Escape, P | Cancel, close or pause |
| Enter during a replay | Pause or continue playback |

Use **Controls** for two shortcut profiles, faction colors, health bars, motion, camera speed, music and effects. On touch screens, tap to select and order, drag to pan, pinch to zoom and hold before dragging to box-select. A standard gamepad uses the left stick as a pointer, right stick for the camera, triggers for zoom, A for select, X for orders, Y for abilities and B for back. The shoulder buttons select a worker or army.

## Saves, replays and diagnostics

A save contains the match setup, accepted orders with their tick and side, the ending tick, a simulation checksum, your control groups and the camera position. Loading reconstructs the match in batches. A completed replay is stored separately from the resumable save. Local battles autosave every minute of simulation time and when leaving through the pause menu or closing the game. Use **Save** before replacing a battle.

| Host | Storage |
| --- | --- |
| Linux | SDL preference directory `$XDG_DATA_HOME/Morgana/Orcs vs Fairies/`, normally `~/.local/share/Morgana/Orcs vs Fairies/`, with `battle.json`, `replay.json` and `profile.json` |
| Browser | Local storage keys `ovf-blood-battle-v1`, `ovf-blood-replay-v1` and `ovf-blood-profile-v1` on the current origin |

**Export replay** saves a shareable recording. **Diagnostics** adds the current match report, selected entities, camera and platform for a bug report. Neither action sends data. Desktop exports and photos go to the preference directory. Browser exports use downloads.

Open a replay, diagnostics file or tournament through **Community → Open file**, drop it on the main menu or use `work/ovf --play FILE`. Imported recordings open for viewing. Switch army with the top-left banner. Toggle **Full map** to see that player's fog. **Director** follows the action until you move the camera. Dragging to a new position on the battlefield, zooming or using a camera shortcut returns control. Click the timeline or use the 15-second buttons. From the final report, **Battle analysis** graphs gathered resources, remaining army health, losses and research. Click a graph or a research milestone to inspect the paused replay.

The checksum detects mismatched simulation results. It does not authenticate a competition file. Blood's input logs, editor files, profiles and rooms have their own format. Keep using the TypeScript edition for its existing saves, recordings and online accounts.

## Map and scenario workshop

Open **Map editor**. Click the title to rename a design, then press Enter. Drag to paint terrain, right-click to erase, and select a resource or starting marker to place it. Mirror repeats terrain and resource strokes across the center. Ctrl+Z, Ctrl+Y and Ctrl+S undo, redo and save. One stroke is one undo step.

The workshop edits two-player 36 × 36 maps. **Scenario** switches between AI skirmishes and four mission conditions. Set starting forces, factions, a time limit, a flag or reinforcement waves. Each wave has a side, troop type, size, time and spawn location. **Playtest** checks routes, placements and start areas. The pause menu takes you back to your design. Save up to eight maps locally or use **Library → Export JSON** to keep an independent copy.

**Community** shows the host's local catalog, installed items and the bundled Twin Crossings and First Light designs. A host can put exported JSON designs and factions in [blood/community](../blood/community) before starting the desktop game or building the web distribution. A player can also import an individual file. Installing copies a design or faction to the local profile. The catalog has no public submission or external download service.

### Custom factions

[Lantern Keepers](../blood/community/lantern.json) is a playable adaptation of the [original example mod](../src/core/example-mod.ts). Its Sentinel and Duelist occupy the melee and spear recruitment slots and train at the Lantern Hall. The Sentinel's ability heals up to 35 HP on friendly units within four tiles, with a 20-second cooldown. Bright Blades improves both recruits.

A faction file has `format` set to `ovf-blood-faction`, `version` set to 1, a lowercase `id`, a display name, description, one of the six base factions and a list of role variants. Each variant supplies the complete stats for a replacement unit or building. The optional `weapons` object replaces the melee upgrade. See the [admission checks](../blood/game/expansion.blood) for allowed roles, bounds and costs. The game accepts up to six pictures per faction. Each `art` value is standard base64 of an 80 × 80 RGBA image, four bytes per pixel in row order. Omitting it keeps the original sprite. The [Lantern converter](../scripts/blood/lantern.mjs) uses `rsvg-convert` and ImageMagick to bake the supplied SVG drawings. These tools are only needed to regenerate that package.

Use **Play skirmish** to try a faction in the first seat. A recording embeds its data and pictures, so removing the local installation leaves saved replays viewable. The browser and desktop viewer accept data only. A tournament config containing executable commands is a separate input to the local runner.

## Terminal play

A native build supports headless simulation, map and wave inspection, agents, recording verification and offscreen rendering.

```sh
blood run -- --help
blood run -- --simulate 2400
blood run -- --simulate 2400 '{"seed":4127,"width":36,"seats":[{"faction":"Orcs","team":0},{"faction":"Fairies","team":1}]}'
blood run -- --map 4127 36 2 classic
blood run -- --waves 4127
blood run -- --daily 2026-12-27
blood run -- --snapshot game work/opening.png 1280 768
```

`--simulate` defaults to a computer duel. A [Setup](../blood/game/state.blood) uses the Blood enum names `Orcs`, `Fairies`, `Dwarves`, `Undead`, `Tideborn` and `Automata`. Available biome strings for `--map` are `classic`, `temperate`, `forest`, `snow`, `desert` and `marsh`. The three Last Stand maps use `crossroads`, `ford` and `pass`.

Use `work/ovf --agent` for newline-delimited JSON on stdin and stdout. Each line is an independent request. Agents receive fog-limited observations. The [protocol handler](../blood/terminal/protocol.blood) supports `start`, `startMatch`, `observe`, `command`, `advance`, `result`, `save` and `load`. The simple start, command and observation forms work with the existing example agent. Use a new filename for every `--log` run. The file is a single Blood recording written when input closes.

```sh
python3 scripts/agents/example_agent.py --blood work/ovf --faction automata \
  --opponent tideborn --map-size small --seed 4127 --log work/agent-battle.json
work/ovf --replay work/agent-battle.json
work/ovf --play work/agent-battle.json
```

### Agent competitions

The local [tournament runner](../scripts/blood/tournament.mjs) uses the existing [agent protocol and configuration](AGENT_TOURNAMENTS.md) with a dedicated Blood referee. Only use configs whose commands you trust. The runner starts those programs with your local permissions. Give it the path to a new output directory or omit `--out` to create a timestamped directory in `work/`.

```sh
npm run tournament:blood -- --config scripts/tournaments/smoke.json --out work/first-cup
work/ovf --play work/first-cup/tournament.json
```

The default executable is `work/ovf`. Set `--exe` for a different build. Every match produces a standalone recording. The runner verifies that playing it again yields exactly the referee's final report. The dashboard shows match outcomes and order counts and can launch any replay. Larger competitions are split into independently viewable files. Open the dashboard from the browser using **Community → Open file**. The dashboard contains match data and no launch commands.

## Verification and development

| Command | Scope |
| --- | --- |
| `npm run check:blood` | Blood type checking and linting |
| `npm run test:blood` | Simulation, gameplay, campaigns, client, network, editor and agent tests |
| `npm run verify:blood` | Tests, release builds, generated content, seed comparisons, native and Wasm agreement, offscreen rendering, agent tournament and loopback multiplayer |
| `npm run verify:blood -- --sanitizers` | Also run the Blood tests with AddressSanitizer and UndefinedBehaviorSanitizer. Install Clang's matching compiler-rt libraries first. |
| `npm run verify:blood -- --ladder` | Also play all 216 ordered computer duels over three map sizes and two seeds |
| `npm run verify:blood -- --browser` | Also exercise the actual UI in Chrome, including two separate browser profiles and a private server restart |

The options can be combined. Verification requires both native and browser dependencies and `npm ci`. The optional browser stage expects Playwright and a local Chrome installation. As in the existing browser checks, an external Playwright module can be used without changing the project dependencies.

```sh
npm install --prefix work/blood-test --no-package-lock playwright
OVF_PLAYWRIGHT_MODULE="$PWD/work/blood-test/node_modules/playwright/index.mjs" \
  npm run verify:blood -- --browser
```

The [content exporter](../scripts/blood/content.mjs) compiles the supplied stories, conquest map and music cues into the checked-in JSON. Use `node scripts/blood/content.mjs --check` to check for drift, or omit `--check` to regenerate after editing the originals. The [seed comparison](../scripts/blood/maps.mjs) checks generated maps, Last Stand waves and calendar challenges against the TypeScript implementations. The [cross-target test](../scripts/blood/parity.mjs) compares simulation checksums between the native and WebAssembly builds of Blood. Matching those checksums does not imply identical battles, AI decisions or paths between the Blood and TypeScript engines.
