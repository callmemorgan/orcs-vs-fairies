# Simulation performance

The browser steps the simulation on its main thread and the server steps every online match, 20 times a second. One slow step is a visible stutter, so the longest step matters more than the average. On large maps the aim is 99.9% of steps under 25 ms and none over 60 ms of CPU time.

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

## Measurements

CPU time of each step over the first 8,000 ticks, with computer players only, on a busy shared machine (Node 24). Final states and every 500th tick were identical before and after. The seed 91 runs were interleaved; the others ran up to half an hour apart.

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

To check that a change keeps results, compare the `hash` of `npm run --silent lab -- match` across factions, sizes and seeds before and after. `tests/navigation-grid.test.ts` compares updated grids with new ones.
