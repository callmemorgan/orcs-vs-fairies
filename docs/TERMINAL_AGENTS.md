# Terminal agents

The CLI runs the game without a browser. It controls one player through the same simulation, economy, fog and command functions used by the browser. The other player uses the built-in AI. The default controlled player is side 1, the computer's usual starting side.

Build and start it from the repository root:

```sh
npm install
npm run build:cli
node dist-cli/rts.js --log work/my-match.ndjson
```

The process accepts one JSON object per input line and returns one JSON object per output line. A successful reply is `{"ok":true,"result":...}`. An invalid request returns `{"ok":false,"error":"..."}` without ending the process. Gameplay commands return an `accepted` boolean; a well-formed order can still fail because of ownership, visibility, resources, capacity or placement.

A process hosts one match. Start a new process to play another. `--log` requires a new filename so it cannot overwrite earlier match evidence. Diagnostics go to stderr. Input lines are limited to 1 MiB.

## Start and observe

```json
{"op":"start","faction":"automata","opponent":"tideborn","side":1,"mapSize":"small","seed":4127}
{"op":"observe"}
```

`faction` is the controlled faction, regardless of side. Faction IDs are `orcs`, `fairies`, `dwarves`, `undead`, `tideborn` and `automata`. `side` is 0 or 1. Map sizes are `small` (36 × 36), `medium` (48 × 48) `large` (64 × 64) and `huge` (88 × 88). The seed must be an integer from 0 through 4294967295. Defaults are Orcs versus Fairies, side 1, medium, seed 4127.

The start reply is an observation. Observations include the controlled player's resource bank and population, own living entities, currently visible living enemies, explored terrain, visible and explored cell indices, observed resource deposits, visible corpses, faction definitions, abilities and the current result. Coordinates use simulation tiles, not screen pixels. A cell index is `floor(y) * width + floor(x)`.

Unexplored terrain is `null`. Resource entries retain their last observed amount and `lastSeen` time; the `visible` flag distinguishes a current observation from memory. Depletion outside vision does not update that memory. Enemy entries omit orders, queues, cooldowns, carried resources and production progress. Enemy resource banks and population are not returned. Own orders and production queues are available, but internal pathfinding routes are omitted.

Map seed, dimensions, faction choices and starting locations are public match setup. An agent is expected to use the observations for its decisions; knowing a reproducible seed can theoretically let any player reconstruct the map. There is no hidden server secret in this local game.

Your own production buildings expose their optional `rally: {x, y}` destination in observations. Enemy rally points remain private. Own buildings also expose `research` and `researchProgress` while an upgrade is under way; completed upgrades appear in `player.upgrades`, and upgrade definitions in `content.upgrades`. Enemy research remains private. `town-age` and `citadel-age` in `player.upgrades` determine the current age; neither means Settlement Age. Visible gates expose `gateOpen`.

## Commands

Wrap one ordinary game command in `{"op":"command","command":...}`. IDs refer to entities or resource nodes in observations. Only your living, non-illusion units accept unit orders. Commands cannot override the controlled side.

| Command | Fields | Behavior |
| --- | --- | --- |
| `move` | `ids`, `x`, `y` | Move to a point, using a formation for groups. Obstructed ground clicks choose nearby open ground. |
| `attackMove` | `ids`, `x`, `y` | Advance while engaging visible enemies. |
| `attack` | `ids`, `target` | Attack a currently visible enemy entity. |
| `gather` | `ids`, `target` | Workers gather a currently visible wood, ore or crystal node and return loads to a completed HQ or depot. |
| `build` | `ids`, `role`, `x`, `y` | Workers place and construct `hq`, `depot`, `barracks`, `tower`, `wall` or `gate`. Expansion HQs, walls and gates require Town Age. Costs are paid on placement. With `queued`, the workers finish what they have first. The entire footprint must be visible and buildable. A gate may lie on your own finished walls, which it replaces. |
| `buildWall` | `ids`, `x`, `y`, `toX`, `toY` | Workers build a line of at most 24 wall segments between two points, starting at the closer end. Slanted lines climb in steps, so corners connect. Tiles that already hold your team's wall or gate are free of charge, and blocked tiles are skipped. The whole price is paid at once; a line that costs more than you have is refused. With `queued`, the workers first finish what they have; plain harvesting has no end, so they leave it at once. |
| `repair` | `ids`, `target` | Workers resume a friendly foundation or repair a damaged friendly building. Repairs consume wood. |
| `setRally` | `ids`, `x`, `y` | Set a destination on your HQs or barracks: open ground, or a visible deposit. Newly produced units receive a move order to that point. A new worker instead gathers from a visible deposit within 1.3 tiles of it. |
| `toggleGate` | `ids` | Bar or unbar completed owned gates. A gate opens by itself for its owner's team and never admits enemies; a barred gate (`gateBarred`, visible to the team) stops everybody. Barring is rejected while a unit stands in the doorway. |
| `clearRally` | `ids` | Remove rally points from your production buildings. |
| `train` | `id`, `role` | A completed HQ trains `worker`; a completed barracks trains `melee`, `ranged`, `special`, `spear`, `cavalry` or `siege`. Specialists and cavalry require Town Age; siege requires Citadel Age. Costs and population slots are reserved immediately. |
| `cancelTrain` | `id`, `index` | Cancel one entry in your building’s recruitment queue (zero-based index). Refunds the full cost and releases reserved supply. Canceling index 0 resets production progress. |
| `research` | `id`, `upgrade` | A completed building starts one upgrade, paid in full up front. The headquarters offers `worker-harvest`, `worker-speed`, `town-age` and `citadel-age`; barracks offer `forged-weapons`, `tempered-armor` and `veteran-arms`. `content.upgrades` lists these and the namespaced technologies, such as `core:masonry` and your faction's specialist technology. Definitions specify `age`, `requires`, `advancesTo` and effects. Owned upgrades, missing prerequisites, busy buildings and duplicate research elsewhere are rejected. Research is lost if the building falls before completion. |
| `hold` | `ids` | Defend within weapon range without pursuing. |
| `stop` | `ids` | Cancel orders. Idle troops may pursue nearby enemies. |
| `ability` | `ids` | Activate eligible selected abilities, subject to cooldown and target requirements. |

Examples below use illustrative IDs; obtain real IDs from the start reply.

```json
{"op":"command","command":{"type":"gather","ids":[9,10],"target":25}}
{"op":"command","command":{"type":"train","id":8,"role":"worker"}}
{"op":"command","command":{"type":"attackMove","ids":[14,52,53],"x":7.5,"y":7.5}}
```

IDs must be integers, coordinates finite numbers, and group lists contain 1–100 IDs. Unknown command fields and roles are rejected. The CLI does not expose commands to spawn entities, alter banks, reveal fog or edit the world.

## Advance and results

```json
{"op":"advance","ticks":100}
{"op":"result"}
```

One tick advances 0.05 seconds. A request accepts 1–1200 ticks, up to 60 seconds. The reply contains the number advanced, player-visible events from those ticks and the resulting observation. Both players' units, production and economy advance together. The built-in opponent makes decisions once a second. No simulation time passes while the terminal agent thinks.

A match ends when a stronghold falls. Both falling in one exchange is a draw. Advance stops at the result. The result reply reports `finished`, `winner`, `draw`, `time`, `tick`, controlled `side` and `outcome` (`win`, `loss`, `draw`, or `null` while unfinished). The CLI has no artificial match timeout; agents can choose their own limit. The automated ladder uses 45 minutes and records unfinished matches separately.

## Example player and replay

The Python example starts the CLI as a subprocess, reads observations, balances workers across resources, constructs buildings, recruits an army and attacks. It imports no game code and reads no private state.

```sh
python3 scripts/agents/example_agent.py \
  --faction automata --opponent tideborn --side 1 \
  --map-size small --seed 4127 \
  --log work/automata-match.ndjson
node dist-cli/rts.js --replay work/automata-match.ndjson
```

The log contains each valid request and a SHA-256 hash of the resulting simulation state. It does not return private state to the agent. Replay reconstructs the match from the requests and checks every hash, including rejected gameplay orders. Malformed protocol requests do not enter the replay because they do not execute a game operation. Replays require the same simulation version: changing navigation, stats or scheduling can change the outcome. The verifier stops at the first divergent entry.

The example is a usable starting point, not a strong competitive player. Its five-second decision interval, fixed economy targets and simple formations leave room for better scouting, retreating, expansion and micro-management.
