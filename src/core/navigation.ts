import { buildingFor, factionFor } from './content-registry';
import { DIRECTIONS_32, NEAREST_DIRECTION_INDICES_32, length2D } from './geometry';
import { terrainAt, TERRAIN } from './maps';
import { getActiveIndex } from './step-cache';
import { levelOf, sameLevel, terrainRevision } from './world-map';
import type { Entity, GameState, ResourceNode, Side, TerrainKind, Vec } from './types';

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const UNIT_CLEARANCE = 0.27;
const RESOURCE_RADIUS = 0.7;
const buildingRadius = (s: GameState, e: Entity) => buildingFor(s, e).size / 2 + UNIT_CLEARANCE;

const NEIGHBOR_DX = [1, -1, 0, 0, 1, 1, -1, -1];
const NEIGHBOR_DY = [0, 0, 1, -1, 1, -1, 1, -1];
/** The neighbours in search order, and the same order turned by half a turn. */
const SEARCH_ORDER = [0, 1, 2, 3, 4, 5, 6, 7], TURNED_ORDER = [1, 0, 3, 2, 7, 6, 5, 4];

/** The team that a mover belongs to, for the gates it may pass. Everything else, like a creature, belongs to nobody. */
type Mover = number | undefined;
const moverOf = (s: GameState, side?: Side): Mover => side === undefined ? undefined : s.teams[side];

/** A finished gate lets its owner's whole team through and stops everybody else, open or shut. A barred gate stops all. */
export function gateAdmits(s: GameState, gate: Entity, team: Mover): boolean {
  return team !== undefined && gate.role === 'gate' && gate.progress === 1 && !gate.gateBarred && s.teams[gate.side] === team;
}

/** A solid thing on the ground. Hit points, amounts and gates are read live, so a step may change them. */
interface Solid { level: number; x: number; y: number; r: number; building?: Entity; node?: ResourceNode }

/** The buildings and deposits that touch each tile, so a point asks only about its neighbours. */
interface SolidMap {
  stepId: number;
  solids: Solid[];
  tiles: (Solid[] | undefined)[];
}

const solidMaps = new WeakMap<GameState, SolidMap>();

function buildSolidMap(s: GameState, buildings: readonly Entity[], resources: readonly ResourceNode[]): SolidMap {
  const solids: Solid[] = [], tiles: SolidMap['tiles'] = new Array(s.width * s.height).fill(undefined);
  const add = (solid: Solid) => {
    solids.push(solid);
    const { x, y, r } = solid;
    const x0 = Math.max(0, Math.floor(x - r)), x1 = Math.min(s.width - 1, Math.floor(x + r));
    const y0 = Math.max(0, Math.floor(y - r)), y1 = Math.min(s.height - 1, Math.floor(y + r));
    for (let ty = y0; ty <= y1; ty++) for (let tx = x0; tx <= x1; tx++) (tiles[ty * s.width + tx] ??= []).push(solid);
  };
  for (const e of buildings) if (e.kind === 'building') add({ level: e.level ?? 0, x: e.x, y: e.y, r: buildingRadius(s, e), building: e });
  for (const node of resources) add({ level: node.level ?? 0, x: node.x, y: node.y, r: RESOURCE_RADIUS, node });
  return { stepId: -1, solids, tiles };
}

function solidsMatch(s: GameState, solids: readonly Solid[], buildings: readonly Entity[], resources: readonly ResourceNode[]): boolean {
  if (solids.length !== buildings.length + resources.length) return false;
  for (let i = 0; i < solids.length; i++) {
    const solid = solids[i], building = solid.building, at = building ?? solid.node!;
    if (at !== (i < buildings.length ? buildings[i] : resources[i - buildings.length])) return false;
    if (at.x !== solid.x || at.y !== solid.y || (at.level ?? 0) !== solid.level || building && buildingRadius(s, building) !== solid.r) return false;
  }
  return true;
}

/** Tile lookup for the state being stepped. It lasts until something is built or used up. */
function activeSolids(s: GameState): SolidMap | undefined {
  const idx = getActiveIndex(s);
  if (!idx) return undefined;
  const known = solidMaps.get(s), count = idx.buildings.length + idx.liveResources.length;
  if (known && known.solids.length === count && (known.stepId === idx.stepId || solidsMatch(s, known.solids, idx.buildings, idx.liveResources))) {
    known.stepId = idx.stepId;
    return known;
  }
  const map = buildSolidMap(s, idx.buildings, idx.liveResources);
  map.stepId = idx.stepId;
  solidMaps.set(s, map);
  return map;
}

function solidCovers(s: GameState, solid: Solid, x: number, y: number, level: number, team: Mover): boolean {
  if (solid.level !== level) return false;
  const dx = Math.abs(solid.x - x), dy = Math.abs(solid.y - y);
  if (dx >= solid.r || dy >= solid.r) return false;
  return solid.building ? solid.building.hp > 0 && !gateAdmits(s, solid.building, team) : solid.node!.amount > 0 && length2D(dx, dy) < solid.r;
}

function terrainOpen(s: GameState, x: number, y: number, level: number): boolean {
  if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0.35 || y < 0.35 || x > s.width - 0.35 || y > s.height - 0.35) return false;
  const ty1 = Math.floor(y + UNIT_CLEARANCE), tx1 = Math.floor(x + UNIT_CLEARANCE);
  for (let ty = Math.floor(y - UNIT_CLEARANCE); ty <= ty1; ty++) {
    for (let tx = Math.floor(x - UNIT_CLEARANCE); tx <= tx1; tx++) {
      if (!TERRAIN[terrainAt(s, tx + 0.5, ty + 0.5, level)].walkable) return false;
    }
  }
  return true;
}

function openInMap(s: GameState, map: SolidMap, x: number, y: number, level: number, team: Mover): boolean {
  if (!terrainOpen(s, x, y, level)) return false;
  const near = map.tiles[Math.floor(y) * s.width + Math.floor(x)];
  if (near) for (let i = 0; i < near.length; i++) if (solidCovers(s, near[i], x, y, level, team)) return false;
  return true;
}

/** Whether a unit can stand here. Without a side every gate counts as shut. */
export function walkable(s: GameState, x: number, y: number, level = 0, side?: Side): boolean {
  const map = activeSolids(s), team = moverOf(s, side);
  if (map) return openInMap(s, map, x, y, level, team);
  if (!terrainOpen(s, x, y, level)) return false;
  const entities = s.entities;
  for (let i = 0; i < entities.length; i++) {
    const b = entities[i];
    if (b.hp <= 0 || b.kind !== 'building' || (b.level ?? 0) !== level) continue;
    const r = buildingRadius(s, b);
    if (Math.abs(b.x - x) < r && Math.abs(b.y - y) < r && !gateAdmits(s, b, team)) return false;
  }
  const resources = s.resources;
  for (let i = 0; i < resources.length; i++) {
    const r = resources[i];
    if (r.amount <= 0 || (r.level ?? 0) !== level) continue;
    if (length2D(r.x - x, r.y - y) < RESOURCE_RADIUS) return false;
  }
  return true;
}

/** walkable() for many points of a state that does not change in between. */
export function groundTester(s: GameState, level: number, side?: Side): (x: number, y: number) => boolean {
  const map = activeSolids(s) ?? buildSolidMap(s, s.entities, s.resources);
  const team = moverOf(s, side);
  return (x, y) => openInMap(s, map, x, y, level, team);
}

/** Whether no step along a line climbs or drops more than one level of height. */
function slopeWalkable(s: GameState, elevation: readonly number[], ax: number, ay: number, bx: number, by: number): boolean {
  const { width, height } = s, dx = bx - ax, dy = by - ay;
  const steps = Math.max(1, Math.ceil(length2D(dx, dy) * 5));
  let previous = (ax >= 0 && ay >= 0 && ax < width && ay < height) ? (elevation[Math.floor(ay) * width + Math.floor(ax)] ?? 0) : 0;
  for (let i = 1; i <= steps; i++) {
    const t = i / steps, px = ax + dx * t, py = ay + dy * t;
    const next = (px >= 0 && py >= 0 && px < width && py < height) ? (elevation[Math.floor(py) * width + Math.floor(px)] ?? 0) : 0;
    if (Math.abs(next - previous) > 1) return false;
    previous = next;
  }
  return true;
}

const MAX_LINE_TILES = 32;

function segmentHitsDisc(ax: number, ay: number, dx: number, dy: number, lengthSquared: number, x: number, y: number): boolean {
  const t = lengthSquared ? clamp(((x - ax) * dx + (y - ay) * dy) / lengthSquared, 0, 1) : 0;
  return length2D(ax + t * dx - x, ay + t * dy - y) < RESOURCE_RADIUS;
}

/** Whether a line passes through the inside of a square. Touching its edge is allowed. */
function segmentHitsBox(ax: number, ay: number, dx: number, dy: number, x: number, y: number, r: number): boolean {
  let enter = 0, leave = 1;
  if (dx === 0) {
    if (Math.abs(ax - x) >= r) return false;
  } else {
    const t1 = (x - r - ax) / dx, t2 = (x + r - ax) / dx;
    enter = Math.max(enter, Math.min(t1, t2));
    leave = Math.min(leave, Math.max(t1, t2));
    if (enter >= leave) return false;
  }
  if (dy === 0) {
    if (Math.abs(ay - y) >= r) return false;
  } else {
    const t1 = (y - r - ay) / dy, t2 = (y + r - ay) / dy;
    enter = Math.max(enter, Math.min(t1, t2));
    leave = Math.min(leave, Math.max(t1, t2));
  }
  return enter < leave;
}

function segmentWalkableCoords(s: GameState, ax: number, ay: number, bx: number, by: number, level: number, side?: Side): boolean {
  if (!walkable(s, ax, ay, level, side) || !walkable(s, bx, by, level, side)) return false;
  const dx = bx - ax, dy = by - ay;
  const elevation = s.world?.levels[level]?.elevation;
  if (elevation && !slopeWalkable(s, elevation, ax, ay, bx, by)) return false;
  const lengthSquared = dx * dx + dy * dy;
  const minX = ax < bx ? ax : bx, maxX = ax > bx ? ax : bx;
  const minY = ay < by ? ay : by, maxY = ay > by ? ay : by;
  const y0 = Math.floor(minY - 0.27), y1 = Math.floor(maxY + 0.27);
  const x0 = Math.floor(minX - 0.27), x1 = Math.floor(maxX + 0.27);
  for (let y = y0; y <= y1; y++) {
    const cy = y + 0.5;
    for (let x = x0; x <= x1; x++) {
      const cx = x + 0.5;
      if (TERRAIN[terrainAt(s, cx, cy, level)].walkable) continue;
      if (segmentHitsBox(ax, ay, dx, dy, cx, cy, 0.77)) return false;
    }
  }

  const map = activeSolids(s), team = moverOf(s, side);
  if (!map) {
    for (const node of s.resources) {
      if (node.amount > 0 && (node.level ?? 0) === level && segmentHitsDisc(ax, ay, dx, dy, lengthSquared, node.x, node.y)) return false;
    }
    for (const b of s.entities) {
      if (b.hp <= 0 || b.kind !== 'building' || (b.level ?? 0) !== level || gateAdmits(s, b, team)) continue;
      if (segmentHitsBox(ax, ay, dx, dy, b.x, b.y, buildingRadius(s, b))) return false;
    }
    return true;
  }
  const hits = (solid: Solid) => solid.level === level && (solid.building
    ? solid.building.hp > 0 && segmentHitsBox(ax, ay, dx, dy, solid.x, solid.y, solid.r) && !gateAdmits(s, solid.building, team)
    : solid.node!.amount > 0 && segmentHitsDisc(ax, ay, dx, dy, lengthSquared, solid.x, solid.y));
  // A solid that touches the line also touches a tile under it. A long line is cheaper to test against everything.
  const tx0 = Math.floor(minX), tx1 = Math.floor(maxX), ty0 = Math.floor(minY), ty1 = Math.floor(maxY);
  if ((tx1 - tx0 + 1) * (ty1 - ty0 + 1) > MAX_LINE_TILES) return !map.solids.some(hits);
  for (let ty = ty0; ty <= ty1; ty++) {
    for (let tx = tx0; tx <= tx1; tx++) {
      const near = map.tiles[ty * s.width + tx];
      if (near) for (let i = 0; i < near.length; i++) if (hits(near[i])) return false;
    }
  }
  return true;
}

export function segmentWalkable(s: GameState, a: Vec, b: Vec, side?: Side): boolean {
  const level = levelOf(a);
  if (!sameLevel(a, b)) return false;
  return segmentWalkableCoords(s, a.x, a.y, b.x, b.y, level, side);
}

export function openDestination(s: GameState, to: Vec, from: Vec, side?: Side): Vec | undefined {
  const level = to.level ?? levelOf(from);
  if (level !== levelOf(from)) return undefined;
  if (walkable(s, to.x, to.y, level, side)) return level ? { ...to, level } : { ...to };
  const dx = from.x - to.x, dy = from.y - to.y, length = length2D(dx, dy), ux = length ? dx / length : 1, uy = length ? dy / length : 0;
  // Visit mirror pairs in stable index order instead of sorting rounded near-ties.
  for (let r = 0.25; r <= 6; r += 0.25) {
    for (let idx = 0; idx < NEAREST_DIRECTION_INDICES_32.length; idx++) {
      const dir = DIRECTIONS_32[NEAREST_DIRECTION_INDICES_32[idx]];
      const px = to.x + (ux * dir[0] - uy * dir[1]) * r;
      const py = to.y + (uy * dir[0] + ux * dir[1]) * r;
      if (walkable(s, px, py, level, side)) return level ? { x: px, y: py, level } : { x: px, y: py };
    }
  }
  return undefined;
}

const TERRAIN_KINDS = Object.keys(TERRAIN) as TerrainKind[];
const TERRAIN_CODES = Object.fromEntries(TERRAIN_KINDS.map((kind, code) => [kind, code])) as Record<TerrainKind, number>;
const CODE_WALKABLE = TERRAIN_KINDS.map(kind => TERRAIN[kind].walkable);
/** More changed tiles than this are cheaper to handle as one whole-map refresh. */
const FULL_REFRESH_TILES = 48;

interface SearchBuffers {
  score: Float64Array;
  parent: Int32Array;
  seenStamp: Uint32Array;
  closedStamp: Uint32Array;
  goalStamp: Uint32Array;
  stamp: number;
  heapKey: Int32Array;
  heapScore: Float64Array;
}

/** A building's half-extent, or 0 for a resource, which blocks a disc of RESOURCE_RADIUS. */
interface Obstacle { id: number; x: number; y: number; r: number }

/**
 * Search cells of one level. The grid is kept up to date in place: a building or
 * deposit that appears or disappears refreshes only the cells around it.
 */
interface Grid {
  cell: number;
  level: number;
  /** The team whose gates count as open ground, or undefined when all gates are shut. */
  team: Mover;
  width: number;
  height: number;
  sWidth: number;
  sHeight: number;
  terrain: TerrainKind[];
  terrainCopy: TerrainKind[];
  /** Terrain code of each tile of terrainCopy, which is cheaper to test than its name. */
  tileCodes: Uint8Array;
  elevationCopy: number[] | undefined;
  obstacles: Obstacle[];
  checkedStepId: number;
  checkedTerrainRev: number;
  blocked: Uint8Array;
  /** Terrain code under each cell center, for travel cost. */
  ground: Uint8Array;
  /** One bit per direction that a unit can take from the cell. */
  exits: Uint8Array;
  /** Connected region of each open cell, or undefined until the next search asks. */
  regions: Int32Array | undefined;
  regionBuffer: Int32Array | undefined;
  search: SearchBuffers | undefined;
  /** Finished searches, kept until the ground changes. */
  paths: Map<string, readonly Vec[]>;
}

const grids = new WeakMap<GameState, Map<number, Grid>>();

function currentObstacles(s: GameState, level: number, team: Mover): Obstacle[] {
  const result: Obstacle[] = [], idx = getActiveIndex(s);
  for (const b of idx ? idx.buildings : s.entities) {
    if (b.hp <= 0 || b.kind !== 'building' || (b.level ?? 0) !== level || gateAdmits(s, b, team)) continue;
    result.push({ id: b.id, x: b.x, y: b.y, r: buildingRadius(s, b) });
  }
  for (const r of idx ? idx.liveResources : s.resources) {
    if (r.amount <= 0 || (r.level ?? 0) !== level) continue;
    result.push({ id: r.id, x: r.x, y: r.y, r: 0 });
  }
  return result;
}

function matchesObstacles(s: GameState, level: number, known: Obstacle[], team: Mover): boolean {
  const idx = getActiveIndex(s), buildings = idx ? idx.buildings : s.entities;
  let pos = 0;
  for (let i = 0; i < buildings.length; i++) {
    const b = buildings[i];
    if (b.hp <= 0 || b.kind !== 'building' || (b.level ?? 0) !== level || gateAdmits(s, b, team)) continue;
    const o = known[pos++];
    if (!o || o.id !== b.id || o.x !== b.x || o.y !== b.y || o.r !== buildingRadius(s, b)) return false;
  }
  const resources = idx ? idx.liveResources : s.resources;
  for (let i = 0; i < resources.length; i++) {
    const r = resources[i];
    if (r.amount <= 0 || (r.level ?? 0) !== level) continue;
    const o = known[pos++];
    if (!o || o.id !== r.id || o.x !== r.x || o.y !== r.y || o.r !== 0) return false;
  }
  return pos === known.length;
}

/** Indices where two arrays differ, or undefined when there are more than the limit. */
function changedIndices<T>(before: readonly T[], after: readonly T[], limit: number): number[] | undefined {
  const changed: number[] = [];
  for (let i = 0; i < after.length; i++) {
    if (before[i] === after[i]) continue;
    if (changed.length === limit) return undefined;
    changed.push(i);
  }
  return changed;
}

/**
 * Recompute the cells whose centers lie in a rectangle, and the exits that lead to them.
 * Between open neighbours only a deposit's disc or a cliff can block the way: terrain and
 * buildings are boxes wider than a cell, so they always cover an end or a corner as well.
 */
function refreshCells(s: GameState, grid: Grid, minX: number, minY: number, maxX: number, maxY: number): void {
  const { cell, level, width, height, blocked, ground, exits, obstacles, tileCodes, sWidth, sHeight } = grid;
  const x0 = Math.max(0, Math.floor(minX / cell)), x1 = Math.min(width - 1, Math.floor(maxX / cell));
  const y0 = Math.max(0, Math.floor(minY / cell)), y1 = Math.min(height - 1, Math.floor(maxY / cell));
  // The same rule as terrainOpen(). Its margin keeps every tile that it looks at on the map.
  for (let y = y0; y <= y1; y++) {
    const py = (y + 0.5) * cell, row = Math.floor(py) * sWidth, outside = py < 0.35 || py > sHeight - 0.35;
    const above = Math.floor(py - UNIT_CLEARANCE) * sWidth, below = Math.floor(py + UNIT_CLEARANCE) * sWidth;
    for (let x = x0; x <= x1; x++) {
      const k = y * width + x, px = (x + 0.5) * cell, left = Math.floor(px - UNIT_CLEARANCE), right = Math.floor(px + UNIT_CLEARANCE);
      const open = !outside && px >= 0.35 && px <= sWidth - 0.35
        && CODE_WALKABLE[tileCodes[above + left]] && CODE_WALKABLE[tileCodes[above + right]]
        && CODE_WALKABLE[tileCodes[below + left]] && CODE_WALKABLE[tileCodes[below + right]];
      blocked[k] = open ? 0 : 1;
      ground[k] = tileCodes[row + Math.floor(px)];
    }
  }
  for (const o of obstacles) {
    const r = o.r || RESOURCE_RADIUS;
    const ox0 = Math.max(x0, Math.floor((o.x - r) / cell)), ox1 = Math.min(x1, Math.ceil((o.x + r) / cell));
    const oy0 = Math.max(y0, Math.floor((o.y - r) / cell)), oy1 = Math.min(y1, Math.ceil((o.y + r) / cell));
    for (let y = oy0; y <= oy1; y++) {
      const dy = Math.abs((y + 0.5) * cell - o.y);
      if (dy >= r) continue;
      for (let x = ox0; x <= ox1; x++) {
        const dx = Math.abs((x + 0.5) * cell - o.x);
        if (dx < r && (o.r || length2D(dx, dy) < r)) blocked[y * width + x] = 1;
      }
    }
  }

  const ex0 = Math.max(0, x0 - 1), ex1 = Math.min(width - 1, x1 + 1), ey0 = Math.max(0, y0 - 1), ey1 = Math.min(height - 1, y1 + 1);
  const elevation = s.world?.levels[level]?.elevation;
  for (let y = ey0; y <= ey1; y++) {
    for (let x = ex0; x <= ex1; x++) {
      const k = y * width + x;
      let mask = 0;
      if (!blocked[k]) for (let dir = 0; dir < 8; dir++) {
        const nx = x + NEIGHBOR_DX[dir], ny = y + NEIGHBOR_DY[dir];
        if (nx < 0 || ny < 0 || nx >= width || ny >= height || blocked[ny * width + nx] || blocked[y * width + nx] || blocked[ny * width + x]) continue;
        if (elevation && !slopeWalkable(s, elevation, (x + 0.5) * cell, (y + 0.5) * cell, (nx + 0.5) * cell, (ny + 0.5) * cell)) continue;
        mask |= 1 << dir;
      }
      exits[k] = mask;
    }
  }
  // An exit crosses a deposit's disc only from a cell within one step of it.
  const margin = RESOURCE_RADIUS + cell;
  for (const o of obstacles) {
    if (o.r) continue;
    const ox0 = Math.max(ex0, Math.floor((o.x - margin) / cell)), ox1 = Math.min(ex1, Math.floor((o.x + margin) / cell));
    const oy0 = Math.max(ey0, Math.floor((o.y - margin) / cell)), oy1 = Math.min(ey1, Math.floor((o.y + margin) / cell));
    for (let y = oy0; y <= oy1; y++) {
      for (let x = ox0; x <= ox1; x++) {
        const k = y * width + x, ax = (x + 0.5) * cell, ay = (y + 0.5) * cell;
        for (let dir = 0; dir < 8; dir++) {
          if (!(exits[k] & (1 << dir))) continue;
          const dx = NEIGHBOR_DX[dir] * cell, dy = NEIGHBOR_DY[dir] * cell;
          const t = clamp(((o.x - ax) * dx + (o.y - ay) * dy) / (dx * dx + dy * dy), 0, 1);
          if (length2D(ax + t * dx - o.x, ay + t * dy - o.y) < RESOURCE_RADIUS) exits[k] &= ~(1 << dir);
        }
      }
    }
  }
  grid.regions = undefined;
  grid.paths.clear();
}

function refreshAround(s: GameState, grid: Grid, o: Obstacle): void {
  const r = (o.r || RESOURCE_RADIUS) + grid.cell;
  refreshCells(s, grid, o.x - r, o.y - r, o.x + r, o.y + r);
}

function createGrid(s: GameState, cell: number, level: number, team: Mover): Grid {
  const width = Math.round(s.width / cell), height = Math.round(s.height / cell), cells = width * height;
  return {
    cell, level, team, width, height, sWidth: s.width, sHeight: s.height,
    terrain: [], terrainCopy: [], tileCodes: new Uint8Array(0), elevationCopy: undefined, obstacles: [],
    checkedStepId: -1, checkedTerrainRev: -1,
    blocked: new Uint8Array(cells), ground: new Uint8Array(cells), exits: new Uint8Array(cells),
    regions: undefined, regionBuffer: undefined, search: undefined, paths: new Map(),
  };
}

/** Teams without a usable gate share one grid. A team with gates gets its own, in which they are open ground. */
function gridTeam(s: GameState, level: number, side?: Side): Mover {
  const team = moverOf(s, side);
  if (team === undefined) return undefined;
  const idx = getActiveIndex(s);
  for (const b of idx ? idx.gates : s.entities) if (b.hp > 0 && (b.level ?? 0) === level && gateAdmits(s, b, team)) return team;
  return undefined;
}

function gridFor(s: GameState, cell: number, level: number, side?: Side): Grid {
  const team = gridTeam(s, level, side);
  const terrain = level === 0 ? s.terrain : s.world?.levels[level]?.terrain ?? [];
  const elevation = s.world?.levels[level]?.elevation;
  let caches = grids.get(s);
  if (!caches) grids.set(s, caches = new Map());
  const cacheKey = cell + level * 100 + (team === undefined ? 0 : (team + 1) * 1000);
  let grid = caches.get(cacheKey);
  if (!grid || grid.sWidth !== s.width || grid.sHeight !== s.height) caches.set(cacheKey, grid = createGrid(s, cell, level, team));

  // Within one step only a revision bump can change the terrain. Between steps compare it.
  const idx = getActiveIndex(s), revision = terrainRevision(s);
  let refreshAll = false, tiles: number[] = [];
  if (!idx || grid.terrain !== terrain || grid.checkedStepId !== idx.stepId || grid.checkedTerrainRev !== revision) {
    const kinds = grid.terrainCopy.length === terrain.length ? changedIndices(grid.terrainCopy, terrain, FULL_REFRESH_TILES) : undefined;
    const heights = !elevation && !grid.elevationCopy ? []
      : elevation && grid.elevationCopy?.length === elevation.length ? changedIndices(grid.elevationCopy, elevation, FULL_REFRESH_TILES) : undefined;
    if (!kinds || !heights) refreshAll = true;
    else tiles = heights.length ? [...kinds, ...heights] : kinds;
    if (refreshAll || tiles.length) {
      grid.terrainCopy = terrain.slice();
      grid.tileCodes = Uint8Array.from(terrain, kind => TERRAIN_CODES[kind]);
      grid.elevationCopy = elevation?.slice();
    }
    grid.terrain = terrain;
    grid.checkedStepId = idx ? idx.stepId : -1;
    grid.checkedTerrainRev = revision;
  }

  const obstaclesMatch = matchesObstacles(s, level, grid.obstacles, team);
  if (obstaclesMatch && !refreshAll && !tiles.length) return grid;
  const previous = grid.obstacles;
  if (!obstaclesMatch) grid.obstacles = currentObstacles(s, level, team);
  if (refreshAll) {
    refreshCells(s, grid, 0, 0, s.width, s.height);
    return grid;
  }
  for (const tile of tiles) {
    const x = tile % s.width, y = Math.floor(tile / s.width);
    refreshCells(s, grid, x - 0.5, y - 0.5, x + 1.5, y + 1.5);
  }
  if (obstaclesMatch) return grid;
  const gone = new Map(previous.map(o => [o.id, o]));
  for (const o of grid.obstacles) {
    const old = gone.get(o.id);
    if (old && old.x === o.x && old.y === o.y && old.r === o.r) gone.delete(o.id);
    else refreshAround(s, grid, o);
  }
  for (const o of gone.values()) refreshAround(s, grid, o);
  return grid;
}

/** Which quarter-tile cells of a rectangle of whole tiles are walkable, row by row. */
export function openCells(s: GameState, level: number, left: number, top: number, right: number, bottom: number, side?: Side): Uint8Array {
  const { cell, width, blocked } = gridFor(s, 0.25, level, side), perTile = 1 / cell;
  const columns = (right - left) * perTile, rows = (bottom - top) * perTile, open = new Uint8Array(columns * rows);
  for (let row = 0; row < rows; row++) {
    const from = (top * perTile + row) * width + left * perTile;
    for (let column = 0; column < columns; column++) open[row * columns + column] = blocked[from + column] ? 0 : 1;
  }
  return open;
}

function searchBuffers(grid: Grid): SearchBuffers {
  const cells = grid.blocked.length;
  return grid.search ??= {
    score: new Float64Array(cells),
    parent: new Int32Array(cells),
    seenStamp: new Uint32Array(cells),
    closedStamp: new Uint32Array(cells),
    goalStamp: new Uint32Array(cells),
    stamp: 0,
    heapKey: new Int32Array(256),
    heapScore: new Float64Array(256),
  };
}

/** Number the connected regions, so a search knows at once whether its goal can be reached. */
function regionsOf(grid: Grid): Int32Array {
  if (grid.regions) return grid.regions;
  const { width, exits, blocked } = grid, cells = blocked.length;
  const steps = NEIGHBOR_DX.map((dx, dir) => NEIGHBOR_DY[dir] * width + dx);
  const regions = grid.regionBuffer ??= new Int32Array(cells);
  regions.fill(0);
  // Each cell is stacked once, so the search's parent list is big enough to hold the stack.
  const stack = searchBuffers(grid).parent;
  let region = 0, depth = 0;
  for (let seed = 0; seed < cells; seed++) {
    if (blocked[seed] || regions[seed]) continue;
    regions[seed] = ++region;
    stack[depth++] = seed;
    while (depth > 0) {
      const k = stack[--depth];
      for (let mask = exits[k]; mask; mask &= mask - 1) {
        const n = k + steps[31 - Math.clz32(mask & -mask)];
        if (!regions[n]) { regions[n] = region; stack[depth++] = n; }
      }
    }
  }
  return grid.regions = regions;
}

const searchable = (from: Vec, to: Vec, reach: number) => sameLevel(from, to)
  && [from.x, from.y, to.x, to.y, reach].every(Number.isFinite);

// Half-tile A* retains passages wide enough for a unit but missed by tile centers.
// Continuous connectors and edges prevent cutting through corners and deposits.
export function route(s: GameState, from: Vec, to: Vec, reach: number, side?: Side): Vec[] {
  if (!searchable(from, to, reach)) return [];
  const coarse = routeOnGrid(s, from, to, reach, 0.5, side);
  return coarse.length ? coarse : routeOnGrid(s, from, to, reach, 0.25, side);
}

const SETTLE_BUDGET = 3000;
const MAX_KEPT_PATHS = 512;
/** Like route, but an unreachable destination leads as close to it as the ground allows. */
export function approachRoute(s: GameState, from: Vec, to: Vec, reach: number, side?: Side): Vec[] {
  if (!searchable(from, to, reach)) return [];
  const coarse = routeOnGrid(s, from, to, reach, 0.5, side);
  return coarse.length ? coarse : routeOnGrid(s, from, to, reach, 0.25, side, true);
}

/** Distance to a point from the closest cell that a search from these regions can reach. */
function nearestApproach(grid: Grid, regions: Int32Array, startRegions: ReadonlySet<number>, toX: number, toY: number): number {
  const { cell, width, height, blocked } = grid;
  let nearest = Infinity;
  for (let y = 0; y < height; y++) {
    const dy = (y + 0.5) * cell - toY;
    if (Math.abs(dy) >= nearest) continue;
    for (let x = 0; x < width; x++) {
      const k = y * width + x;
      if (blocked[k] || !startRegions.has(regions[k])) continue;
      const distance = length2D((x + 0.5) * cell - toX, dy);
      if (distance < nearest) nearest = distance;
    }
  }
  return nearest;
}

/** Travel time onto each terrain, straight then diagonal. */
function stepCosts(cell: number, speeds?: Partial<Record<TerrainKind, number>>): Float64Array {
  const costs = new Float64Array(TERRAIN_KINDS.length * 2);
  TERRAIN_KINDS.forEach((kind, code) => {
    const speed = Math.max(speeds?.[kind] ?? TERRAIN[kind].speed, 0.1);
    costs[code * 2] = cell / speed;
    costs[code * 2 + 1] = Math.SQRT2 * cell / speed;
  });
  return costs;
}

/**
 * Many ways are equally short, and a point can lie between two cells. Trips towards the top left decide such ties the
 * other way round than trips towards the bottom right, so that opposite corners of a map get the same routes.
 */
const isTurned = (from: Vec, to: Vec) => to.y < from.y || to.y === from.y && to.x < from.x;

/** Open cells that a unit standing at a point can step onto directly. */
function startCells(s: GameState, grid: Grid, from: Vec, turned: boolean, side?: Side): number[] {
  const { cell, level, width, height, blocked } = grid;
  const cellAt = (at: number) => turned ? Math.max(0, Math.ceil(at / cell) - 1) : Math.floor(at / cell);
  const sx = cellAt(from.x), sy = cellAt(from.y), start = sy * width + sx;
  const starts: number[] = [];
  if (!blocked[start] && segmentWalkableCoords(s, from.x, from.y, (sx + 0.5) * cell, (sy + 0.5) * cell, level, side)) {
    starts.push(start);
  } else {
    for (let ring = 1; ring <= 4 && !starts.length; ring++) {
      const y0 = Math.max(0, sy - ring), y1 = Math.min(height - 1, sy + ring);
      const x0 = Math.max(0, sx - ring), x1 = Math.min(width - 1, sx + ring);
      for (let y = y0; y <= y1; y++) {
        const py = (y + 0.5) * cell, rowOff = y * width;
        for (let x = x0; x <= x1; x++) {
          const k = rowOff + x;
          if (!blocked[k] && segmentWalkableCoords(s, from.x, from.y, (x + 0.5) * cell, py, level, side)) starts.push(k);
        }
      }
    }
  }
  return starts;
}

/** Open cells within reach of a destination. */
function goalCells(grid: Grid, to: Vec, reach: number): number[] {
  const { cell, width, height, blocked } = grid, goals: number[] = [];
  const y0 = Math.max(0, Math.floor((to.y - reach) / cell)), y1 = Math.min(height, Math.ceil((to.y + reach) / cell));
  const x0 = Math.max(0, Math.floor((to.x - reach) / cell)), x1 = Math.min(width, Math.ceil((to.x + reach) / cell));
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const k = y * width + x;
      if (!blocked[k] && length2D((x + 0.5) * cell - to.x, (y + 0.5) * cell - to.y) <= reach) goals.push(k);
    }
  }
  return goals;
}

const goalReach = (reach: number) => Math.max(reach + 0.2, 0.4);

/** Whether route() finds a way. It is answered from the connected regions, without a search. */
export function hasRoute(s: GameState, from: Vec, to: Vec, reach: number, side?: Side): boolean {
  if (!searchable(from, to, reach)) return false;
  for (const cell of [0.5, 0.25]) {
    const grid = gridFor(s, cell, levelOf(from), side), regions = regionsOf(grid);
    const starts = startCells(s, grid, from, isTurned(from, to), side), goals = goalCells(grid, to, goalReach(reach));
    // A unit that already stands on a goal cell may get an empty route.
    if (goals.some(k => starts.includes(k))) return route(s, from, to, reach, side).length > 0;
    if (goals.some(goal => starts.some(start => regions[start] === regions[goal]))) return true;
  }
  return false;
}

/**
 * Every place where the first half-tile search of route() may end, or undefined when that is not
 * certain: the way needs the finer grid, or the unit already stands within reach.
 */
export function routeEnds(s: GameState, from: Vec, to: Vec, reach: number, side?: Side): Vec[] | undefined {
  if (!searchable(from, to, reach)) return undefined;
  const level = levelOf(from), grid = gridFor(s, 0.5, level, side), { cell, width } = grid, regions = regionsOf(grid);
  const starts = startCells(s, grid, from, isTurned(from, to), side), goals = goalCells(grid, to, goalReach(reach));
  if (!starts.length || goals.some(k => starts.includes(k)) || starts.some(k => regions[k] !== regions[starts[0]])) return undefined;
  const ends = goals.filter(k => regions[k] === regions[starts[0]]);
  if (!ends.length) return undefined;
  return ends.map(k => ({ x: (k % width + 0.5) * cell, y: (Math.floor(k / width) + 0.5) * cell, ...(level ? { level } : {}) }));
}

// Refine only failed searches: legal one-tile building gaps can fall between coarse centers.
function routeOnGrid(s: GameState, from: Vec, to: Vec, reach: number, cell: number, side?: Side, settle = false): Vec[] {
  const level = levelOf(from), grid = gridFor(s, cell, level, side);
  const key = `${from.x},${from.y},${to.x},${to.y},${reach},${side},${settle}`;
  let path = grid.paths.get(key);
  if (!path) {
    path = searchGrid(s, grid, from, to, reach, side, settle);
    if (grid.paths.size >= MAX_KEPT_PATHS) grid.paths.clear();
    grid.paths.set(key, path);
  }
  // Callers use up the points of a path as a unit passes them.
  return path.map(point => ({ ...point }));
}

function searchGrid(s: GameState, grid: Grid, from: Vec, to: Vec, reach: number, side: Side | undefined, settle: boolean): Vec[] {
  const { cell, level, width } = grid, fromX = from.x, fromY = from.y, toX = to.x, toY = to.y;
  const turned = isTurned(from, to), starts = startCells(s, grid, from, turned, side);
  if (!starts.length) return [];

  const regions = regionsOf(grid), search = searchBuffers(grid);
  if (search.stamp >= 0xfffffffe) {
    search.seenStamp.fill(0);
    search.closedStamp.fill(0);
    search.goalStamp.fill(0);
    search.stamp = 0;
  }
  const stamp = ++search.stamp;
  const { score, parent, seenStamp, closedStamp, goalStamp } = search;

  const rr = goalReach(reach), goals = goalCells(grid, to, rr), goalCount = goals.length;
  const startRegions = new Set(starts.map(k => regions[k])), reachable = goals.some(k => startRegions.has(regions[k]));
  for (const k of goals) goalStamp[k] = stamp;
  if (!reachable && !settle) return [];
  // Moving less than a tile closer is not worth leaving the current position for.
  const nearest = reachable ? 0 : nearestApproach(grid, regions, startRegions, toX, toY);
  if (!reachable && nearest >= length2D(fromX - toX, fromY - toY) - 1) return [];

  let heapKey = search.heapKey;
  let heapScore = search.heapScore;
  let openLen = 0;
  const push = (key: number, value: number) => {
    if (openLen >= heapKey.length) {
      const nextCap = heapKey.length * 2;
      const nk = new Int32Array(nextCap);
      nk.set(heapKey);
      const ns = new Float64Array(nextCap);
      ns.set(heapScore);
      heapKey = search.heapKey = nk;
      heapScore = search.heapScore = ns;
    }
    let i = openLen++;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heapScore[p] <= value) break;
      heapKey[i] = heapKey[p];
      heapScore[i] = heapScore[p];
      i = p;
    }
    heapKey[i] = key;
    heapScore[i] = value;
  };

  const order = turned ? TURNED_ORDER : SEARCH_ORDER;
  if (turned) starts.reverse();
  for (let idx = 0; idx < starts.length; idx++) {
    const k = starts[idx];
    const kx = (k % width + 0.5) * cell, ky = (Math.floor(k / width) + 0.5) * cell;
    const g = Math.fround(length2D(fromX - kx, fromY - ky));
    score[k] = g;
    parent[k] = -1;
    seenStamp[k] = stamp;
    const h = Math.max(0, length2D(kx - toX, ky - toY) - rr) / 1.15;
    push(k, Math.fround(g + h));
  }

  const speeds = side !== undefined ? factionFor(s, side).terrainSpeeds : undefined;
  const costs = stepCosts(cell, speeds), { exits, ground } = grid;
  let end = -1;
  // With no open goal cell a bounded search is enough: it heads for the goal first.
  let budget = goalCount === 0 ? SETTLE_BUDGET : Infinity, settled = -1, settledDistance = length2D(fromX - toX, fromY - toY) - 1;

  while (openLen > 0 && budget-- > 0) {
    const k = heapKey[0];
    openLen--;
    if (openLen > 0) {
      const lastKey = heapKey[openLen];
      const lastScore = heapScore[openLen];
      let i = 0;
      while (true) {
        let child = (i << 1) + 1;
        if (child >= openLen) break;
        if (child + 1 < openLen && heapScore[child + 1] < heapScore[child]) child++;
        if (heapScore[child] >= lastScore) break;
        heapKey[i] = heapKey[child];
        heapScore[i] = heapScore[child];
        i = child;
      }
      heapKey[i] = lastKey;
      heapScore[i] = lastScore;
    }
    if (closedStamp[k] === stamp) continue;
    if (goalStamp[k] === stamp) {
      end = k;
      break;
    }
    closedStamp[k] = stamp;
    const x = k % width, y = Math.floor(k / width);
    const kxPos = (x + 0.5) * cell, kyPos = (y + 0.5) * cell;
    const kScore = score[k], mask = exits[k];
    if (!reachable) {
      const remaining = length2D(kxPos - toX, kyPos - toY);
      if (remaining < settledDistance) { settledDistance = remaining; settled = k; }
      if (remaining <= nearest) break;
    }

    for (let at = 0; at < 8; at++) {
      const dir = order[at];
      if (!(mask & (1 << dir))) continue;
      const nx = x + NEIGHBOR_DX[dir], ny = y + NEIGHBOR_DY[dir], n = ny * width + nx;
      if (closedStamp[n] === stamp) continue;
      const value = kScore + costs[ground[n] * 2 + (dir < 4 ? 0 : 1)];
      if (seenStamp[n] !== stamp || value < score[n]) {
        seenStamp[n] = stamp;
        score[n] = value;
        parent[n] = k;
        const h = Math.max(0, length2D((nx + 0.5) * cell - toX, (ny + 0.5) * cell - toY) - rr) / 1.15;
        // Rounding keeps equal estimates equal wherever on the map they were made.
        push(n, Math.fround(value + h));
      }
    }
  }

  if (end === -1) end = settled;
  if (end === -1) return [];
  const result: Vec[] = [];
  for (let k = end; k !== -1; k = parent[k]) {
    const px = (k % width + 0.5) * cell, py = (Math.floor(k / width) + 0.5) * cell;
    if (parent[k] !== -1 || length2D(fromX - px, fromY - py) > 0.08) {
      result.push(level ? { x: px, y: py, level } : { x: px, y: py });
    }
  }
  return result.reverse();
}
