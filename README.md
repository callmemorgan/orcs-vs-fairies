# Orcs vs Fairies

A real-time strategy game that runs in the browser. Pick one of six factions, build a settlement, gather wood, ore and crystal, advance through three ages and destroy every enemy stronghold. Fight computer players, play missions and a conquest campaign, or meet other people online.

**[Play it now](https://orcs-v-fairies.morganafaye.dev)** on a computer, best with a screen of at least 1280 × 720, on a tablet, or on a phone held sideways.

![An Ironclad settlement under attack](docs/battlefield.webp)

## Play the Blood edition

**[Play it in the browser](https://orcs-v-fairies-blood.morganafaye.dev)**, including online rooms and ranked duels.

This checkout also runs the game in [Blood](docs/BLOOD.md). The same Blood program drives the Linux desktop game, the browser build and the multiplayer simulation. It uses the existing sprites, maps, campaign scripts and music.

For desktop play, install Blood 0.0.24 and the [native dependencies](docs/BLOOD.md#linux-desktop), then run from the repository root.

```sh
blood run
```

For browser play, use Blood 0.0.24 with a WebAssembly linker, Node.js 24 and npm.

```sh
npm ci
npm run dev:blood
```

Open [127.0.0.1:4180](http://127.0.0.1:4180). The [Blood guide](docs/BLOOD.md) covers rooms, saves, replay analysis, the editor, community content, agents and verification. Blood keeps its own profiles and recordings. The [original site](https://orcs-v-fairies.morganafaye.dev) and the existing `npm run dev` command still run the TypeScript edition, with separate accounts and rankings.

## Factions

| Faction | What sets it apart |
| --- | --- |
| Ironclad (Orcs) | Armored troops build Fury through sustained attacks. |
| Wild Court (Fairies) | Fast troops, illusion doubles and healing Moonwells. |
| Deepforge (Dwarves) | Troops emplace for armor and damage, and cannons also gain range. |
| Ashen Host (Undead) | Cheap ranks protect Gravecallers, who raise nearby corpses. |
| Tideborn | Crosses mud and shallows quickly. Tidecallers heal and speed up allies. |
| Automata | Shields recharge after a break in combat. |

A seed reproduces the terrain and resources of a map. Maps are 36, 48, 64 or 88 tiles square, with rotationally symmetric starts.

## Last Stand

**Last Stand** on the start screen needs no setup. One stronghold, alone or with a computer ally, holds out against waves of raiders until it falls. Every wave is announced with its troops and its direction, a few waves bring a choice of one of three boons, and every fifth has a warlord. The browser keeps your best result for each faction and battlefield, and **Today's stand** is the same battle for everybody that day. [How it works](docs/LAST_STAND.md).

## How to play

| Action | Default |
| --- | --- |
| Select | Click, or drag a box. Double-click takes every unit of that type on screen. Shift adds. |
| Move, gather, repair, attack | Right-click the ground or a target, also on the minimap |
| Attack-move, hold, cancel orders, ability | A then click, H, X, Q |
| Queue orders | Hold Shift |
| Build and recruit | Z, C, B, V, N, M, or click the pictures |
| Wall | Choose the wall, then drag from one end to the other. Hold Shift to add more lines |
| Control groups | Ctrl+number saves, number recalls, twice centers |
| Whole army, next idle worker | F2, period |
| Camera | Arrows, W/S/D, middle-drag, mouse wheel, minimap |
| Headquarters, last alert | Space, E |

On a touch screen, drag to move the view and pinch to zoom. Tap a unit to select it, tap twice for all of its kind, and tap the ground or a target to give the order that fits. Hold a finger still and then drag to select everyone in a box. A strip of buttons holds the rest, and holding any button explains it. The [interface guide](docs/INTERFACE.md#touch) has the details.

Every key can be changed under **Controls**. Right-click with a headquarters or barracks selected to set its rally point; new workers start gathering when it is on a deposit. Hover any command for its cost, shortcut and the reason it is unavailable. **Technologies** shows the three ages, explained in [three ages](docs/THREE_AGES.md). After a battle, the report shows what decided it, and a click on any moment plays it again. In replays, **Director** moves the camera to the action. The [interface guide](docs/INTERFACE.md) covers the start screen, the tool rail, replays and online matches.

## Run it locally

Use Node.js 24 and npm.

```sh
npm ci
npm run dev
```

Open [127.0.0.1:5173](http://127.0.0.1:5173). For the production build, use `npm run build` and `npm run preview`, on port 4173. Neither includes accounts or online play. The [server guide](docs/SERVER_DEPLOYMENT.md#run-without-docker) starts the real server, which does.

## Develop

The simulation in `src/core` steps 20 times a second and knows nothing about rendering. Browser players, the computer player, the server and terminal agents all give it the same validated commands. `src/game` draws it with Phaser, `src/audio` composes and plays its sound, `src/ui` and `src/app` hold the interface, and `src/server` runs online matches.

| Command | Use |
| --- | --- |
| `npm run check` | Type check and a focused set of tests. Run it after edits. |
| `npm test` | The full suite. Split it with `npm test -- --shard=1/3`. |
| `npm run test:server` | Server tests only |
| `npm run verify:browser` | Plays the game in Chrome and reports what passed. See [browser checks](docs/BROWSER_CHECKS.md). |
| `npm run test:ladder` | Computer players in all 36 ordered pairings on three map sizes and two seeds. Set `LADDER_RUN` to a new name that starts with `six-factions-`. |

### Reproduce a game state

```sh
npm run --silent lab -- match --faction dwarves --opponent undead --mapSize small --seed 4127 --ticks 2400
```

This plays two minutes with computer players and prints a summary with a link that opens the same moment, paused, on the development server. Add `--expect <hash>` to fail when the final state changes. `npm run --silent lab -- bench --runs 5 --ticks 1300` times a 100-unit battle; [simulation performance](docs/SIMULATION_PERFORMANCE.md) explains the targets.

With the development server running, this saves a picture of each page. The script's header explains its options. Add `&biome=snow` for a generated world of that biome, and `&festival=on` to see the [winter festival](docs/ASSET_RUNTIME.md#winter-festival), which automated browsers otherwise never show.

```sh
node scripts/dev/shots.mjs work/shots 'menu|/' 'battle|/?lab=1&faction=orcs&ticks=7000'
```

### Terminal agents

A program can play through newline-delimited JSON, with the same fog, costs and rules as a person.

```sh
npm run build:cli
python3 scripts/agents/example_agent.py --faction automata --opponent tideborn \
  --map-size small --seed 4127 --log work/automata-match.ndjson
node dist-cli/rts.js --replay work/automata-match.ndjson
```

See [the protocol](docs/TERMINAL_AGENTS.md) and [agent tournaments](docs/AGENT_TOURNAMENTS.md).

## Artwork

Units, buildings and scenery are Blender models rendered to sprites. Models and generators are in `art/blender`, the packed result in `public/assets`. Rendering needs Blender; packing needs Python.

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements-assets.txt
./scripts/generate_assets.sh --from-scenes
```

Without an option the script rebuilds the models from Python and **replaces the saved scenes**. Read [regenerating assets](docs/REGENERATING_ASSETS.md) first.

## Deploy

Merges to `master` are tested, built and released automatically to a k3s cluster. [Server deployment](docs/SERVER_DEPLOYMENT.md) describes that, the Docker Compose alternative, configuration, limits and backups.

## Documentation

| Topic | Read |
| --- | --- |
| What does not work yet | [Known limitations](docs/KNOWN_LIMITATIONS.md) |
| Rules and computer players | [Three ages](docs/THREE_AGES.md), [skirmish AI](docs/AI_SKIRMISH.md), [team matches](docs/MULTIPLAYER_CORE.md) |
| Interface | [Interface guide](docs/INTERFACE.md), [controls and settings](docs/CONTROLS_SETTINGS.md) |
| Saves, replays and mods | [Save format](docs/SESSION_FORMAT.md), [content packages](docs/MOD_PACKAGES.md) |
| Online matches | [Server deployment](docs/SERVER_DEPLOYMENT.md), [hosted team proof](docs/hosted-team-proof.md) |
| Sound | [Music, effects and ambience](docs/SOUND.md) |
| Rendering | [Runtime artwork](docs/ASSET_RUNTIME.md), [battle effects](docs/EFFECTS.md), [browser benchmark](docs/PERFORMANCE_PROTOCOL.md), [simulation speed](docs/SIMULATION_PERFORMANCE.md) |
| Feature list with evidence | [Hundred features](docs/features/README.md) |
| Records of earlier work | [Expansion to six factions](docs/EXPANSION_DAY.md), [Dwarves and Undead](docs/FACTION_EXPANSION.md), [interface overhaul](docs/UI_OVERHAUL.md), [rendering investigation](docs/PERFORMANCE_INVESTIGATION.md), [first requirements](docs/REQUIREMENTS.md), [first code contract](docs/CONTRACT.md), [art plan](docs/ART_PIPELINE.md), [hundred-feature design](docs/HUNDRED_FEATURE_ARCHITECTURE.md) |
