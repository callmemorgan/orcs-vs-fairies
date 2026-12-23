# Simulation performance

The browser steps the simulation on its main thread and the server steps every online match, 20 times a second. One slow step is a visible stutter, so the longest step matters more than the average. On large maps the aim is 99.9% of steps under 25 ms and none over 60 ms of CPU time.

Caches described here are derived from the state. They are not saved, and deleting them never changes a result. A match loaded in the middle continues exactly as the original does.

## Navigation

`src/core/navigation.ts` searches half-tile cells, then quarter-tile cells when the first search fails. Each `GameState` object keeps one grid per map level and cell size.

- **The grid is updated in place.** When a building, gate, deposit or tile changes, only the cells around it are recomputed. Every cell stores a bit for each direction a unit can leave in, so a search tests no geometry.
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

The 3v3 and 4v4 matches still have one step above 60 ms. In the 4v4 it is the first in which all eight computer players judge their economy, and it ranged from 70 to 83 ms between runs. Some of that is code that has not run before: the same step takes 50 to 56 ms in a second match of the same process. Spreading the players' decisions over different steps would remove it, but changes match results.

To check that a change keeps results, compare the `hash` of `npm run --silent lab -- match` across factions, sizes and seeds before and after. `tests/navigation-grid.test.ts` compares updated grids with new ones.
