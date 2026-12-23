# Orcs vs Fairies

A browser RTS with six playable factions, seeded maps, three resources and a terminal interface for game-playing agents. Build a settlement, gather resources, recruit an army and destroy every completed enemy stronghold. Any faction can face any other, including itself.

The battlefield renders at the display pixel density (up to 2×), with crisp texture sampling when zoomed. Density is chosen when a match starts; start a new match after moving to a display with a different scale.

The game uses Phaser, TypeScript and Vite. Its simulation runs independently of the renderer. All factions have seven unit types and six building types, with Blender-rendered models, eight-direction unit animations and selection artwork. ImageGen references and editable Blender sources are included.

## Run locally

Use Node.js 22 or later and npm.

```sh
npm ci
npm run build
npm run preview -- --port 4173
```

Open [the production preview](http://127.0.0.1:4173). Rebuild and reload after changing source. For development with live reload, run `npm run dev` and open [the development server](http://127.0.0.1:5173).

On this workstation, the preview is managed by the user service `orcs-vs-fairies.service`, which starts at login and restarts after failures. Use `systemctl --user status orcs-vs-fairies` to check it, `systemctl --user restart orcs-vs-fairies` to restart it, or `systemctl --user disable --now orcs-vs-fairies` to turn it off. Do not start a second preview on port 4173 while the service is running.

The start screen keeps **Begin skirmish** in view at the bottom. Difficulty, AI personality and opening, team setup, handicaps and mods are under **Advanced options**; online play, missions, saves and the editor are in the sidebar. In a match the same tools become an icon rail on the right edge. Hover or focus an icon for its name and shortcut, and use **More tools** for destinations outside the battle. See [the interface guide](docs/INTERFACE.md).

Choose your faction, AI opponent, map size and seed in the menu. Your first battle uses seed 4127; later visits offer a random one, and a `?seed=` link presets it. Small maps are 36 × 36 tiles, medium 48 × 48 and large 64 × 64, and huge 88 × 88. A seed reproduces the terrain and resource layout. Starting locations and resource placement are rotationally symmetric.

## Fast development loop

Run `npm run check` after edits. It type-checks the project and runs a focused set of HUD, rendering, navigation, CLI and development-tool tests. Run `npm test` for the full suite before landing gameplay changes. Split it across terminals with `npm test -- --shard=1/3`.

### Reproduce a game state

```sh
npm run lab -- match --faction dwarves --opponent undead --mapSize small --seed 4127 --ticks 2400
```

This simulates two minutes of AI play at 20 ticks per second and prints a JSON summary with a development URL. Start `npm run dev` and open that URL to load the same match paused. Resume to take over the first faction. Reload to repeat. The link runs only on the Vite dev server at `127.0.0.1`. It recomputes the match from current code, so simulation edits can change the result. The hash covers the AI state before control transfers.

The defaults are orcs versus fairies on medium, seed 4127, for 1,200 ticks. Use any faction ID, a map size of `small`, `medium`, `large` or `huge`, a seed from 0 to 4294967295 and 0 to 54,000 ticks. Simulation stops early on victory or draw.

### Take screenshots

With the dev server running, `node scripts/dev/shots.mjs work/shots 'menu|/' 'battle|/?lab=1&faction=orcs&ticks=7000'` saves a PNG of each page. The file's header explains pixel density, zoom and the Playwright setting.

### Check the whole game in a browser

`npm run verify:browser` plays missions, conquest, online matches, the editors, mods and replays in Chrome and prints which checks passed. [Browser checks](docs/BROWSER_CHECKS.md) lists what it needs.

### Measure simulation changes

```sh
npm run --silent lab -- bench --runs 5 --ticks 1300
```

The 100-unit fixture runs once to warm up, then reports individual timings and the median in milliseconds. Timing excludes setup and hashing. A different final hash across runs fails the command. Compare runs on the same machine under similar load. For rendering performance use the separate browser benchmark at `/?benchmark=1`. [Simulation performance](docs/SIMULATION_PERFORMANCE.md) explains the step-time target and the navigation caches.

Both commands bundle current source in memory. Add `--expect <previous-hash>` to catch changes to the final state across edits. Use `npm run --silent lab -- match` for JSON without npm's banner.

## Factions and resources

| Faction | Defining behavior |
| --- | --- |
| Ironclad (Orcs) | Armored troops build Fury through sustained attacks. |
| Wild Court (Fairies) | Fast troops, temporary illusion doubles and healing Moonwells. |
| Deepforge (Dwarves) | Troops emplace for armor and damage; cannons also gain range. Moving packs up the position. |
| Ashen Host (Undead) | Cheap ranks protect Gravecallers, who consume nearby corpses to raise temporary warriors. |
| Tideborn | Troops cross mud and shallows quickly. Tidecallers heal nearby allies and grant a short movement burst. |
| Automata | Shields recharge after a break in combat. Ward Engines restore nearby friendly shields. |

Wood and ore fund the opening economy and basic troops. Crystal funds special units and defensive towers. Workers return all three resources to a completed headquarters or depot. The limited home crystal deposits give armies a reason to contest deposits farther out.

Roads speed movement; mud and shallows slow most factions. Bridges cross water, while deep water and cliffs block movement. Buildings require visible grass or road across their entire footprint. Fog hides unseen enemies and terrain; resource deposits retain their last observed amounts until seen again.

## Controls

Drag a box to select units. A box over a mixed crowd takes the soldiers; hold Ctrl to include workers. Double-click a unit or building to select every one of its type on screen. Shift adds to the selection, and Shift-click removes a selected unit. F2 selects your combat units and the period key steps through idle workers.

Right-click to move, gather, repair or attack. A then click orders attack-move. Both also work on the minimap: right-click sends the selection there, and A then click attack-moves. A ring blinks around the target of an attack, repair or gather order. X cancels orders; H holds position without pursuing enemies. Q activates selected abilities. Escape cancels placement or attack-move. Hold Shift to queue orders.

Use arrows or W/S/D to pan; A pans left when no units are selected. Middle-drag pans, and the mouse wheel zooms toward the cursor. F8 or the checkbox in Controls turns edge scrolling on or off; it starts off and the choice is remembered. Space centers the headquarters, E jumps to the last attack alert and the period key selects the next idle worker. Click the minimap to center the camera. Ctrl+number saves a control group; number recalls it, and pressing it twice centers the group. F2 twice centers the army. Every key can be changed under Controls.

Select a headquarters or barracks and right-click to set its rally point. A flag marks the destination while the building is selected; new recruits move there automatically. Rally a headquarters onto a tree, ore or crystal deposit and new workers start gathering from it. Workers that finish a headquarters or resource drop-off start on the nearest visible deposit within 8 tiles. Use Clear rally to return to leaving recruits outside the building.

Construction and recruitment appear as illustrated commands when a worker or production building is selected. Z/C/B/V/N/M trigger the displayed construction or recruitment slots. Build, Recruit and Orders tabs keep mixed-selection commands within the panel. Hover or focus a command for its description, cost, shortcut and unavailable reason. The selection bar shows portraits, health, construction and recruitment progress. Click a recruitment queue portrait to cancel that entry for a full resource refund. Canceling the active entry resets progress for the next unit; canceling a waiting entry leaves active progress intact. Click a roster portrait to select that unit, or Shift-click to remove it. Saved groups also have clickable buttons.

Open Technologies to see the three-age technology tree and research at an available building. Harvest Drills gathers 30% faster and Courier Training moves 20% faster. Town Age unlocks faction specialists, cavalry, fortifications and expansion headquarters; Citadel Age unlocks siege. Barracks research melee weapon and armor upgrades. Research runs alongside recruitment and costs are paid up front. See [three-age progression](docs/THREE_AGES.md) for costs, counters and verification.

The resource bar shows wood, ore, crystal, population and places reserved by recruitment. Depots increase capacity. The sound toggle controls synthesized interface and combat cues and persists across reloads. The desktop UI supports 1280 × 720 and larger screens. See the [UI overhaul report and before/after screenshots](docs/UI_OVERHAUL.md).

Session tools provide named local saves, three rotating autosaves, save import/export, global recruitment and reorderable waiting queues. Hold the configured queue modifier while ordering movement, attacks, gathering or repairs to append an order. Controls has saved keyboard profiles and controller help. Photo mode hides the interface and downloads a battlefield PNG.

Replay imports verify the match before playback. The viewer can seek, change speed and inspect either player's perspective. Analysis shows resource deposits, stockpiles, army size/value, unit/building losses and technology completion ticks; chart points and technology entries open their replay ticks. Report a bug previews and downloads the matching save, replay and build diagnostics. See [session verification](docs/features/SESSION_VERIFICATION.md) for reproducible checks and remaining integration work.

## Terminal agents

The persistent CLI accepts newline-delimited JSON for starting, observing, commanding, advancing and obtaining results. It defaults to controlling side 1, the computer's usual side, against the built-in AI. Its observations omit hidden enemies and enemy economy or production details. Commands use the ordinary ownership, visibility, cost and population checks.

```sh
npm run build:cli
node dist-cli/rts.js --log work/my-match.ndjson
```

The Python example plays a complete match through those observations and commands:

```sh
python3 scripts/agents/example_agent.py \
  --faction automata --opponent tideborn --map-size small --seed 4127 \
  --log work/automata-match.ndjson
node dist-cli/rts.js --replay work/automata-match.ndjson
```

See [the protocol and examples](docs/TERMINAL_AGENTS.md). The [six-faction CLI evidence](docs/evidence/terminal-v6/summary.json) includes complete games and verified command replays.

## Verification and evidence

```sh
npm test
npm run build
npm run build:cli
LADDER_RUN=six-factions-my-run npm run test:ladder
```

The ladder covers all 36 ordered faction pairings on three map sizes and two seeds, for 216 games. Each run preserves its source snapshot and refuses to overwrite an existing run. `LADDER_SEEDS` and `LADDER_SIZES` accept comma-separated subsets. Reports include outcomes, lengths, side advantages, resource use, timeouts and suspected movement stalls. These deterministic AI samples do not establish competitive balance.

See [the current three-age verification](docs/THREE_AGES.md) and [remaining limitations](docs/KNOWN_LIMITATIONS.md). The [expansion report](docs/EXPANSION_DAY.md) and [six-faction ladder](docs/evidence/six-factions-final-v6/REPORT.md) describe the earlier build. The original [64-game ladder](docs/evidence/ladder-64/REPORT.md) remains unchanged. Earlier four-faction and two-faction evidence is historical.

For local QA, `?qa=1` on the numeric loopback host records read-only snapshots through the Vite middleware to `work/browser-session.jsonl`. It does not issue commands or alter the economy. Ordinary play needs no backend. A snapshot alone does not prove the preceding player actions; browser observations and the evidence record provide that context.

## Assets and architecture

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements-assets.txt
./scripts/generate_assets.sh
```

Use `--pack-only` to reuse complete rendered frames. The serial generator covers all six factions and terrain assets, then packs and validates the output. [Regeneration instructions](docs/REGENERATING_ASSETS.md) describe dependencies, targeted model revisions and expected outputs. Reference sheets are in `art/reference/`; source scripts and editable scenes are in `art/blender/`.

Faction data defines rosters, costs, stats, abilities, shields, terrain speed and AI composition. Core simulation positions use world coordinates; the isometric projection belongs to the renderer. Browser players, built-in AI and terminal agents share command validation. Only the two factions in a match load their animation atlases, reducing texture use compared with loading all six.

The game is live at [orcs-v-fairies.morganafaye.dev](https://orcs-v-fairies.morganafaye.dev), with accounts, lobbies and online matches. Merges to `master` release automatically; see [server deployment](docs/SERVER_DEPLOYMENT.md). Mobile controls remain unfinished. The [100-feature ledger](docs/features/requirements.json) tracks the expansion. Local saves preserve behavioral runtime, and replay verification requires a compatible simulation build.
