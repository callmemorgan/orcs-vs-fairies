# Simulation performance

The browser steps the simulation on its main thread and the server steps every online match, 20 times a second. One slow step is a visible stutter, so the longest step matters more than the average. The aim is that 99.9% of steps stay under 8 ms of CPU time and none exceeds 16 ms, the length of a frame, on a fast computer. Nothing else on the main thread may take that long during a battle either.

Caches described here are derived from the state. They are not saved, and deleting them never changes a result. A match loaded in the middle continues exactly as the original does.

## Navigation

`src/core/navigation.ts` searches half-tile cells, then quarter-tile cells when the first search fails. Each `GameState` object keeps one grid per map level and cell size.

- **The grid is updated in place.** When a building, gate, deposit or tile changes, only the cells around it are recomputed. Every cell stores a bit for each direction a unit can leave in, so a search tests no geometry.
- **A team with gates has its own grid.** In it those gates are open ground. All other movers share the grid in which gates are walls, so a match without gates keeps one grid.
- **Connected regions answer reachability.** `hasRoute()` compares region numbers instead of searching. A search with no reachable goal returns at once. `approachRoute()` first works out the closest reachable distance and stops at the first cell that has it.
- **Finished paths are kept until the ground changes.** Computer players ask about the same trips repeatedly in one decision. `route()` returns a new copy each time, because units remove the points they pass.
- **Solids are looked up by tile.** During a step, `walkable()` and `segmentWalkable()` test only the buildings and deposits that touch the tile. Hit points, amounts and gates are read live. Use `groundTester()` to test many points of a state outside a step.
- **Base planning reads the same grid.** `BaseLayout` copies its open ground from the quarter-tile grid with `openCells()`.

A search breaks ties by the order of its heap and neighbours. Changing that order, the heuristic or a cost changes paths, and so needs a new rules revision.

## Sight, neighbours and income

- **Sight is refreshed in one pass.** `refreshVisibility()` collects the tiles of each side in the order they are found, joins allies, and only then fills the sets. Saves record the order of the fog, so it must not change. Allies who share vision share one set of visible tiles. A bitmap beside each explored set answers which tiles are new.
- **Nearby units come from an index.** While entities act, `src/core/near-index.ts` keeps one bit per entity for each area of 8 × 8 tiles, and `entitiesNear()` returns candidates in the usual order, which decides ties. Code that changes a position while entities act must call `noteMoved()`. Only the acting unit is noted automatically.
- **The income question answers early.** Computer players ask several times per decision whether they or an ally could still earn a recruit. More deposits never make that answer worse, so `computeRecoverableAiIncome()` first counts only deposits that a worker nearby plainly gathers from. Searches follow only if those are not enough. Before this, the question took a quarter of all time in slow steps.

## Frames

`src/game/StepPacer.ts` spreads the steps that are due after a slow frame over the next frames, instead of making the next one slow as well. A computer that draws fewer than 20 frames a second still takes several steps in each.

Phaser draws a circle with 100 corners whatever its size. `CombatEffects` uses 8 to 32 instead, which halved the cost of the effects in a fight of 100 units.

`src/game/buffer-order.ts` works around NVIDIA's OpenGL driver on Linux, which mixed up Phaser's reused vertex buffer. In a zoomed fight of 100 units, most units were missing in 44 of 2,710 frames before and 2 of 2,497 after.

## Autosaves

Every save is checked completely, together with the two before it and their recordings. That took 130 ms in a duel and 870 ms in a match of eight players, once a minute. The page now only takes a snapshot, and `src/app/autosave.worker.ts` checks and assembles the text of all saves. The page stores it, since a worker has no access to local storage. If the saves changed in between, the worker adds the match to the new text. Without a worker, and when the page closes, the save is made at once as before.

## Measurements

CPU time of each step over the first 8,000 ticks, before and after the sections above (Sight, neighbours and income). Computer players only, Node 24, a busy shared machine, both versions in turns, the shorter of two runs per step. State and recording checksum matched every 250 steps.

| Match | Average | p95 | p99 | 99.9% | Longest | Steps over 8 ms |
| --- | --- | --- | --- | --- | --- | --- |
| Medium 1v1, seed 4127 | 0.31 → 0.29 ms | 0.84 → 0.75 ms | 1.8 → 1.5 ms | 3.1 → 2.9 ms | 9.7 → 9.9 ms | 1 → 1 |
| Large 1v1, seed 91 | 0.29 → 0.26 ms | 0.82 → 0.72 ms | 1.4 → 1.2 ms | 2.9 → 2.3 ms | 9.5 → 8.7 ms | 1 → 1 |
| Large 2v2, seed 91 | 0.59 → 0.47 ms | 1.6 → 1.2 ms | 2.4 → 2.0 ms | 3.7 → 3.3 ms | 5.2 → 5.0 ms | 0 → 0 |
| Large 3v3, seed 555 | 1.57 → 1.11 ms | 4.6 → 2.9 ms | 6.3 → 4.3 ms | 9.1 → 7.4 ms | 16.2 → 14.5 ms | 24 → 5 |
| Huge, six players alone, seed 12 | 1.37 → 1.00 ms | 3.6 → 2.6 ms | 5.0 → 3.8 ms | 7.2 → 5.8 ms | 8.9 → 9.2 ms | 2 → 1 |
| Huge 4v4, seed 4127 | 2.60 → 1.69 ms | 7.1 → 4.3 ms | 10.2 → 5.8 ms | 17.6 → 9.2 ms | 20.8 → 14.3 ms | 222 → 17 |
| Huge 4v4, seed 9 | 2.42 → 1.59 ms | 7.0 → 4.0 ms | 9.9 → 5.8 ms | 16.6 → 9.5 ms | 19.4 → 16.2 ms | 218 → 21 |

The huge 4v4 matches still miss the aim of 8 ms for 99.9% of steps, and one step in them took just over 16 ms. In the small matches the longest step is often the first, which builds the grids.

CPU time of the main thread per frame in Chrome (production build, 1600 × 900, a 65 s run of the first scene and two of 20 s of the others), before and after:

| Scene | Average | p95 | p99 | Longest | Frames over 16 ms |
| --- | --- | --- | --- | --- | --- |
| Huge 4v4 with an autosave every 30 s | 3.2 → 2.7 ms | 7.2 → 5.5 ms | 8.8 → 6.7 ms | 536 → 14 ms | 4 → 0 |
| Fight of 100 units, festival scenery | 2.7 → 2.3 ms | 5.7 → 3.4 ms | 7.6 → 4.1 ms | 10.6 → 6.4 ms | 0 → 0 |
| Crowd of 164 units, festival scenery | 3.9 → 3.3 ms | 7.5 → 5.7 ms | 10.7 → 7.8 ms | 14.4 → 12.8 ms | 0 → 0 |

The time from a click on Start to the first step did not change: 0.9 to 1.3 s, of which 0.34 to 0.40 s is CPU time.

### Earlier work

These numbers were measured in another way than the ones above, so compare them only with each other. CPU time of each step over the first 8,000 ticks, with computer players only, on a busy shared machine (Node 24). Final states and every 500th tick were identical before and after. The seed 91 runs were interleaved; the others ran up to half an hour apart.

| Match | Average before | Average after | 99.9% before | 99.9% after | Longest before | Longest after |
| --- | --- | --- | --- | --- | --- | --- |
| Large 1v1, seed 91 | 0.57 ms | 0.32 ms | 31 ms | 5 ms | 139 ms | 42 ms |
| Large 2v2, seed 91 | 1.93 ms | 0.85 ms | 98 ms | 14 ms | 139 ms | 48 ms |
| Large 4v4, seed 4127 | 9.44 ms | 1.73 ms | 501 ms | 18 ms | 1,477 ms | 70 ms |
| Large 3v3, seed 555 (6,000 ticks) | 3.67 ms | 1.13 ms | 266 ms | 16 ms | 517 ms | 74 ms |
| Huge 1v1, seed 4127 | 0.87 ms | 0.35 ms | 101 ms | 10 ms | 312 ms | 36 ms |
| Huge 2v2, seed 4127 | 2.86 ms | 0.82 ms | 182 ms | 12 ms | 277 ms | 30 ms |

Those runs still had one step above 60 ms: the first in which all computer players judged their economy. Since rules 4.2.0 at most one computer player decides in a step, and the one that has waited longest goes first. Allied plans are made once per round of decisions. CPU time under each set of rules, measured one after the other on the same busy machine:

| Match | 99.9% 4.1.0 | 99.9% 4.2.0 | Longest 4.1.0 | Longest 4.2.0 |
| --- | --- | --- | --- | --- |
| Large 4v4, seed 4127 | 20 ms | 17 ms | 81 ms | 42 ms |
| Large 3v3, seed 555 (6,000 ticks) | 16 ms | 10 ms | 68 ms | 34 ms |
| Large 2v2, seed 91 | 11 ms | 7 ms | 44 ms | 35 ms |

The matches themselves differ between the rules, so this compares similar games, not identical ones. The average step costs about the same (4v4: 1.9 ms before, 2.2 ms after).

Rules 4.3.0 add gates that admit one team, allied marches and new choices for commanders. Average CPU time of a step in the first seven minutes, old and new rules taking turns twice on a busy machine: 0.58 ms before and 0.59 ms after over four medium 1v1 matches, and 1.23 ms before and 1.13 ms after over two large 2v2 matches. A second navigation grid is kept only for a team that owns a finished gate.

Rules 4.4.0 leave the 100-unit benchmark where it was: the fastest of six runs took 478 to 517 ms of CPU time under 4.3.0 and 488 to 536 ms under 4.4.0, taking turns three times. Hard and brutal commanders have more troops, so their matches cost more. CPU time per step in the first 7,000 ticks of a large 2v2 (seed 4127), each measured once on a busy machine:

| Level | Average 4.3.0 | Average 4.4.0 | 99.9% 4.3.0 | 99.9% 4.4.0 | Longest 4.3.0 | Longest 4.4.0 |
| --- | --- | --- | --- | --- | --- | --- |
| Normal | 1.10 ms | 1.16 ms | 23 ms | 27 ms | 62 ms | 54 ms |
| Hard | 1.30 ms | 1.49 ms | 24 ms | 22 ms | 58 ms | 59 ms |
| Brutal | | 2.01 ms | | 38 ms | | 54 ms |

Eight computer players on a large map, over the first 8,400 ticks and also measured once: 3.4 ms on average with normal commanders, 3.9 with hard and 6.2 with brutal ones. The slowest 0.1% took 60, 53 and 62 ms, and the longest steps 76, 72 and 114 ms.

A commander that decides twice a second looks for building sites only in every second decision, because testing whether a site would wall something in is the slowest part of its turn.

### Measuring

`scripts/dev/step-times.mjs` measures each step in Node, `scripts/dev/frame-times.mjs` each frame in Chrome. Both take two versions in turns, and their headers explain the options. The first also proves that both versions play the same match: it compares the state and the checksum of a recording every 250 steps. Put the older version into a git-ignored folder:

```sh
mkdir -p work/base && git archive master src package.json tsconfig.json | tar x -C work/base && ln -s ../../node_modules work/base/node_modules
node scripts/dev/step-times.mjs --base work/base --ticks 8000 --repeat 2 large-2v2-91 huge-4v4-4127
```

To check that a change keeps results, compare the `hash` of `npm run --silent lab -- match` across factions, sizes and seeds before and after. `tests/navigation-grid.test.ts` compares updated grids with new ones, `tests/visibility-refresh.test.ts` the fog after a refresh with that of a loaded copy.
