import { buildingFor, factionFor } from './content-registry';
import { DIRECTIONS_32, NEAREST_DIRECTION_INDICES_32, length2D } from './geometry';
import { terrainAt, TERRAIN } from './maps';
import { getActiveIndex } from './step-cache';
import { levelOf, sameLevel, terrainRevision } from './world-map';
import type { Entity, GameState, Side, Vec } from './types';

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const buildingRadius = (s: GameState, e: Entity) => buildingFor(s, e).size / 2 + 0.27;

const NEIGHBOR_DX = [1, -1, 0, 0, 1, 1, -1, -1];
const NEIGHBOR_DY = [0, 0, 1, -1, 1, -1, 1, -1];
const NEIGHBOR_COST = [1, 1, 1, 1, Math.SQRT2, Math.SQRT2, Math.SQRT2, Math.SQRT2];

export function walkable(s: GameState, x: number, y: number, level = 0): boolean {
  if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0.35 || y < 0.35 || x > s.width - 0.35 || y > s.height - 0.35) return false;
  const ty0 = Math.floor(y - 0.27), ty1 = Math.floor(y + 0.27);
  const tx0 = Math.floor(x - 0.27), tx1 = Math.floor(x + 0.27);
  for (let ty = ty0; ty <= ty1; ty++) {
    for (let tx = tx0; tx <= tx1; tx++) {
      if (!TERRAIN[terrainAt(s, tx + 0.5, ty + 0.5, level)].walkable) return false;
    }
  }
  const idx = getActiveIndex(s);
  if (idx) {
    const buildings = idx.buildings;
    for (let i = 0; i < buildings.length; i++) {
      const b = buildings[i];
      if (b.hp <= 0 || b.gateOpen || (b.level ?? 0) !== level) continue;
      const r = buildingRadius(s, b);
      if (Math.abs(b.x - x) < r && Math.abs(b.y - y) < r) return false;
    }
    const resources = idx.liveResources;
    for (let i = 0; i < resources.length; i++) {
      const r = resources[i];
      if (r.amount <= 0 || (r.level ?? 0) !== level) continue;
      const dx = r.x - x, dy = r.y - y;
      if (Math.abs(dx) < 0.7 && Math.abs(dy) < 0.7 && length2D(dx, dy) < 0.7) return false;
    }
  } else {
    const entities = s.entities;
    for (let i = 0; i < entities.length; i++) {
      const b = entities[i];
      if (b.hp <= 0 || b.kind !== 'building' || b.gateOpen || (b.level ?? 0) !== level) continue;
      const r = buildingRadius(s, b);
      if (Math.abs(b.x - x) < r && Math.abs(b.y - y) < r) return false;
    }
    const resources = s.resources;
    for (let i = 0; i < resources.length; i++) {
      const r = resources[i];
      if (r.amount <= 0 || (r.level ?? 0) !== level) continue;
      const dx = r.x - x, dy = r.y - y;
      if (Math.abs(dx) < 0.7 && Math.abs(dy) < 0.7 && length2D(dx, dy) < 0.7) return false;
    }
  }
  return true;
}

function segmentWalkableCoords(s: GameState, ax: number, ay: number, bx: number, by: number, level: number): boolean {
  if (!walkable(s, ax, ay, level) || !walkable(s, bx, by, level)) return false;
  const dx = bx - ax, dy = by - ay;
  const worldLevel = s.world?.levels[level];
  if (worldLevel) {
    const elev = worldLevel.elevation;
    const sw = s.width, sh = s.height;
    const steps = Math.max(1, Math.ceil(length2D(dx, dy) * 5));
    let previous = (ax >= 0 && ay >= 0 && ax < sw && ay < sh) ? (elev[Math.floor(ay) * sw + Math.floor(ax)] ?? 0) : 0;
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const px = ax + dx * t, py = ay + dy * t;
      const height = (px >= 0 && py >= 0 && px < sw && py < sh) ? (elev[Math.floor(py) * sw + Math.floor(px)] ?? 0) : 0;
      if (Math.abs(height - previous) > 1) return false;
      previous = height;
    }
  }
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
      let enter = 0, leave = 1;
      if (dx === 0) {
        if (Math.abs(ax - cx) >= 0.77) continue;
      } else {
        const t1 = (cx - 0.77 - ax) / dx, t2 = (cx + 0.77 - ax) / dx;
        const lo = t1 < t2 ? t1 : t2, hi = t1 < t2 ? t2 : t1;
        if (lo > enter) enter = lo;
        if (hi < leave) leave = hi;
        if (enter >= leave) continue;
      }
      if (dy === 0) {
        if (Math.abs(ay - cy) >= 0.77) continue;
      } else {
        const t1 = (cy - 0.77 - ay) / dy, t2 = (cy + 0.77 - ay) / dy;
        const lo = t1 < t2 ? t1 : t2, hi = t1 < t2 ? t2 : t1;
        if (lo > enter) enter = lo;
        if (hi < leave) leave = hi;
      }
      if (enter < leave) return false;
    }
  }

  const idx = getActiveIndex(s);
  const resources = idx ? idx.liveResources : s.resources;
  for (let i = 0; i < resources.length; i++) {
    const r = resources[i];
    if (r.amount <= 0 || (r.level ?? 0) !== level) continue;
    if (r.x < minX - 0.7 || r.x > maxX + 0.7 || r.y < minY - 0.7 || r.y > maxY + 0.7) continue;
    const t = lengthSquared ? clamp(((r.x - ax) * dx + (r.y - ay) * dy) / lengthSquared, 0, 1) : 0;
    if (length2D(ax + t * dx - r.x, ay + t * dy - r.y) < 0.7) return false;
  }

  const buildings = idx ? idx.buildings : s.entities;
  for (let i = 0; i < buildings.length; i++) {
    const obstacle = buildings[i];
    if (obstacle.hp <= 0 || obstacle.kind !== 'building' || obstacle.gateOpen || (obstacle.level ?? 0) !== level) continue;
    const r = buildingRadius(s, obstacle);
    if (obstacle.x < minX - r || obstacle.x > maxX + r || obstacle.y < minY - r || obstacle.y > maxY + r) continue;
    let enter = 0, leave = 1;
    if (dx === 0) {
      if (Math.abs(ax - obstacle.x) >= r) continue;
    } else {
      const t1 = (obstacle.x - r - ax) / dx, t2 = (obstacle.x + r - ax) / dx;
      const lo = t1 < t2 ? t1 : t2, hi = t1 < t2 ? t2 : t1;
      if (lo > enter) enter = lo;
      if (hi < leave) leave = hi;
      if (enter >= leave) continue;
    }
    if (dy === 0) {
      if (Math.abs(ay - obstacle.y) >= r) continue;
    } else {
      const t1 = (obstacle.y - r - ay) / dy, t2 = (obstacle.y + r - ay) / dy;
      const lo = t1 < t2 ? t1 : t2, hi = t1 < t2 ? t2 : t1;
      if (lo > enter) enter = lo;
      if (hi < leave) leave = hi;
    }
    if (enter < leave) return false;
  }
  return true;
}

export function segmentWalkable(s: GameState, a: Vec, b: Vec): boolean {
  const level = levelOf(a);
  if (!sameLevel(a, b)) return false;
  return segmentWalkableCoords(s, a.x, a.y, b.x, b.y, level);
}

export function openDestination(s: GameState, to: Vec, from: Vec): Vec | undefined {
  const level = to.level ?? levelOf(from);
  if (level !== levelOf(from)) return undefined;
  if (walkable(s, to.x, to.y, level)) return level ? { ...to, level } : { ...to };
  const dx = from.x - to.x, dy = from.y - to.y, length = length2D(dx, dy), ux = length ? dx / length : 1, uy = length ? dy / length : 0;
  // Visit mirror pairs in stable index order instead of sorting rounded near-ties.
  for (let r = 0.25; r <= 6; r += 0.25) {
    for (let idx = 0; idx < NEAREST_DIRECTION_INDICES_32.length; idx++) {
      const dir = DIRECTIONS_32[NEAREST_DIRECTION_INDICES_32[idx]];
      const px = to.x + (ux * dir[0] - uy * dir[1]) * r;
      const py = to.y + (uy * dir[0] + ux * dir[1]) * r;
      if (walkable(s, px, py, level)) return level ? { x: px, y: py, level } : { x: px, y: py };
    }
  }
  return undefined;
}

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

interface Grid {
  search?: SearchBuffers;
  terrain: GameState['terrain'];
  sWidth: number;
  sHeight: number;
  walkableMask: Uint8Array;
  elevationCopy: Int8Array | null;
  obsData: number[];
  checkedStepId: number;
  checkedTerrainRev: number;
  width: number;
  height: number;
  blocked: Uint8Array;
  edges: Map<number, boolean>;
}

const grids = new WeakMap<GameState, Map<number, Grid>>();

function matchesTerrain(grid: Grid, terrain: GameState['terrain'], elevation: number[] | undefined): boolean {
  if (grid.terrain !== terrain || grid.walkableMask.length !== terrain.length) return false;
  const mask = grid.walkableMask;
  for (let i = 0; i < terrain.length; i++) {
    if ((TERRAIN[terrain[i]].walkable ? 1 : 0) !== mask[i]) return false;
  }
  if (elevation) {
    const copy = grid.elevationCopy;
    if (!copy || copy.length !== elevation.length) return false;
    for (let i = 0; i < elevation.length; i++) {
      if (elevation[i] !== copy[i]) return false;
    }
  } else if (grid.elevationCopy !== null) {
    return false;
  }
  return true;
}

function matchesObstacles(s: GameState, level: number, obsData: number[]): boolean {
  const idx = getActiveIndex(s);
  let pos = 0;
  const len = obsData.length;
  const buildings = idx ? idx.buildings : s.entities;
  for (let i = 0; i < buildings.length; i++) {
    const b = buildings[i];
    if (b.hp <= 0 || b.kind !== 'building' || b.gateOpen || (b.level ?? 0) !== level) continue;
    if (pos + 4 > len) return false;
    const r = buildingRadius(s, b);
    if (obsData[pos] !== b.id || obsData[pos + 1] !== b.x || obsData[pos + 2] !== b.y || obsData[pos + 3] !== r) return false;
    pos += 4;
  }
  const resources = idx ? idx.liveResources : s.resources;
  for (let i = 0; i < resources.length; i++) {
    const r = resources[i];
    if (r.amount <= 0 || (r.level ?? 0) !== level) continue;
    if (pos + 3 > len) return false;
    if (obsData[pos] !== -r.id || obsData[pos + 1] !== r.x || obsData[pos + 2] !== r.y) return false;
    pos += 3;
  }
  return pos === len;
}

function gridFor(s: GameState, CELL: number, level: number): Grid {
  const terrain = level === 0 ? s.terrain : s.world?.levels[level]?.terrain ?? [];
  const elevation = s.world?.levels[level]?.elevation;
  const cacheKey = CELL + level * 100;
  let caches = grids.get(s);
  if (!caches) {
    caches = new Map();
    grids.set(s, caches);
  }
  const idx = getActiveIndex(s);
  const tRev = terrainRevision(s);
  const old = caches.get(cacheKey);
  if (old && old.sWidth === s.width && old.sHeight === s.height && old.terrain === terrain) {
    const terrainOk = (idx !== undefined && old.checkedStepId === idx.stepId && old.checkedTerrainRev === tRev)
      || matchesTerrain(old, terrain, elevation);
    if (terrainOk) {
      if (idx) {
        old.checkedStepId = idx.stepId;
        old.checkedTerrainRev = tRev;
      }
      if (matchesObstacles(s, level, old.obsData)) return old;
    }
  }

  const width = Math.round(s.width / CELL), height = Math.round(s.height / CELL);
  const blocked = new Uint8Array(width * height);
  const walkableMask = new Uint8Array(terrain.length);
  for (let i = 0; i < terrain.length; i++) walkableMask[i] = TERRAIN[terrain[i]].walkable ? 1 : 0;
  let elevationCopy: Int8Array | null = null;
  if (elevation) {
    elevationCopy = new Int8Array(elevation.length);
    for (let i = 0; i < elevation.length; i++) elevationCopy[i] = elevation[i];
  }

  for (let y = 0; y < height; y++) {
    const py = (y + 0.5) * CELL;
    const rowOff = y * width;
    const yOut = py < 0.35 || py > s.height - 0.35;
    const ty0 = Math.floor(py - 0.27), ty1 = Math.floor(py + 0.27);
    for (let x = 0; x < width; x++) {
      const px = (x + 0.5) * CELL;
      if (yOut || px < 0.35 || px > s.width - 0.35) {
        blocked[rowOff + x] = 1;
        continue;
      }
      const tx0 = Math.floor(px - 0.27), tx1 = Math.floor(px + 0.27);
      let tileBlocked = false;
      for (let ty = ty0; ty <= ty1 && !tileBlocked; ty++) {
        for (let tx = tx0; tx <= tx1; tx++) {
          if (!TERRAIN[terrainAt(s, tx + 0.5, ty + 0.5, level)].walkable) {
            tileBlocked = true;
            break;
          }
        }
      }
      if (tileBlocked) blocked[rowOff + x] = 1;
    }
  }

  const obsData: number[] = [];
  const buildings = idx ? idx.buildings : s.entities;
  for (let i = 0; i < buildings.length; i++) {
    const b = buildings[i];
    if (b.hp <= 0 || b.kind !== 'building' || b.gateOpen || (b.level ?? 0) !== level) continue;
    const r = buildingRadius(s, b);
    obsData.push(b.id, b.x, b.y, r);
    const y0 = Math.max(0, Math.floor((b.y - r) / CELL));
    const y1 = Math.min(height, Math.ceil((b.y + r) / CELL));
    const x0 = Math.max(0, Math.floor((b.x - r) / CELL));
    const x1 = Math.min(width, Math.ceil((b.x + r) / CELL));
    for (let y = y0; y < y1; y++) {
      const dy = Math.abs((y + 0.5) * CELL - b.y);
      if (dy >= r) continue;
      const rowOff = y * width;
      for (let x = x0; x < x1; x++) {
        if (Math.abs((x + 0.5) * CELL - b.x) < r) blocked[rowOff + x] = 1;
      }
    }
  }

  const resources = idx ? idx.liveResources : s.resources;
  for (let i = 0; i < resources.length; i++) {
    const res = resources[i];
    if (res.amount <= 0 || (res.level ?? 0) !== level) continue;
    obsData.push(-res.id, res.x, res.y);
    const r = 0.7;
    const y0 = Math.max(0, Math.floor((res.y - r) / CELL));
    const y1 = Math.min(height, Math.ceil((res.y + r) / CELL));
    const x0 = Math.max(0, Math.floor((res.x - r) / CELL));
    const x1 = Math.min(width, Math.ceil((res.x + r) / CELL));
    for (let y = y0; y < y1; y++) {
      const dy = Math.abs((y + 0.5) * CELL - res.y);
      if (dy >= r) continue;
      const rowOff = y * width;
      for (let x = x0; x < x1; x++) {
        const dx = Math.abs((x + 0.5) * CELL - res.x);
        if (dx < r && length2D(dx, dy) < r) blocked[rowOff + x] = 1;
      }
    }
  }

  const reusableSearch = old && old.width === width && old.height === height ? old.search : undefined;
  const grid: Grid = {
    search: reusableSearch,
    terrain,
    sWidth: s.width,
    sHeight: s.height,
    walkableMask,
    elevationCopy,
    obsData,
    checkedStepId: idx ? idx.stepId : -1,
    checkedTerrainRev: tRev,
    width,
    height,
    blocked,
    edges: new Map<number, boolean>(),
  };
  caches.set(cacheKey, grid);
  return grid;
}

// Half-tile A* retains passages wide enough for a unit but missed by tile centers.
// Continuous connectors and edges prevent cutting through corners and deposits.
export function route(s: GameState, from: Vec, to: Vec, reach: number, side?: Side): Vec[] {
  if (!Number.isFinite(from.x) || !Number.isFinite(from.y) || !Number.isFinite(to.x) || !Number.isFinite(to.y) || !Number.isFinite(reach) || !sameLevel(from, to)) return [];
  const coarse = routeOnGrid(s, from, to, reach, 0.5, side);
  return coarse.length ? coarse : routeOnGrid(s, from, to, reach, 0.25, side);
}

const SETTLE_BUDGET = 3000;
/** Like route, but an unreachable destination leads as close to it as the ground allows. */
export function approachRoute(s: GameState, from: Vec, to: Vec, reach: number, side?: Side): Vec[] {
  if (!Number.isFinite(from.x) || !Number.isFinite(from.y) || !Number.isFinite(to.x) || !Number.isFinite(to.y) || !Number.isFinite(reach) || !sameLevel(from, to)) return [];
  const coarse = routeOnGrid(s, from, to, reach, 0.5, side);
  return coarse.length ? coarse : routeOnGrid(s, from, to, reach, 0.25, side, true);
}

// Refine only failed searches: legal one-tile building gaps can fall between coarse centers.
function routeOnGrid(s: GameState, from: Vec, to: Vec, reach: number, CELL: number, side?: Side, settle = false): Vec[] {
  const level = levelOf(from), grid = gridFor(s, CELL, level), { width, height, blocked } = grid;
  const totalCells = width * height;
  const fromX = from.x, fromY = from.y, toX = to.x, toY = to.y;
  const sx = Math.floor(fromX / CELL), sy = Math.floor(fromY / CELL), start = sy * width + sx;
  const starts: number[] = [];
  if (!blocked[start] && segmentWalkableCoords(s, fromX, fromY, (sx + 0.5) * CELL, (sy + 0.5) * CELL, level)) {
    starts.push(start);
  } else {
    for (let ring = 1; ring <= 4 && !starts.length; ring++) {
      const y0 = Math.max(0, sy - ring), y1 = Math.min(height - 1, sy + ring);
      const x0 = Math.max(0, sx - ring), x1 = Math.min(width - 1, sx + ring);
      for (let y = y0; y <= y1; y++) {
        const py = (y + 0.5) * CELL, rowOff = y * width;
        for (let x = x0; x <= x1; x++) {
          const k = rowOff + x;
          if (!blocked[k] && segmentWalkableCoords(s, fromX, fromY, (x + 0.5) * CELL, py, level)) starts.push(k);
        }
      }
    }
  }
  if (!starts.length) return [];

  let search = grid.search;
  if (!search) {
    search = {
      score: new Float64Array(totalCells),
      parent: new Int32Array(totalCells),
      seenStamp: new Uint32Array(totalCells),
      closedStamp: new Uint32Array(totalCells),
      goalStamp: new Uint32Array(totalCells),
      stamp: 0,
      heapKey: new Int32Array(256),
      heapScore: new Float64Array(256),
    };
    grid.search = search;
  }
  if (search.stamp >= 0xfffffffe) {
    search.seenStamp.fill(0);
    search.closedStamp.fill(0);
    search.goalStamp.fill(0);
    search.stamp = 0;
  }
  const stamp = ++search.stamp;
  const { score, parent, seenStamp, closedStamp, goalStamp } = search;

  const rr = Math.max(reach + 0.2, 0.4);
  let goalCount = 0;
  const gy0 = Math.max(0, Math.floor((toY - rr) / CELL)), gy1 = Math.min(height, Math.ceil((toY + rr) / CELL));
  const gx0 = Math.max(0, Math.floor((toX - rr) / CELL)), gx1 = Math.min(width, Math.ceil((toX + rr) / CELL));
  for (let y = gy0; y < gy1; y++) {
    const py = (y + 0.5) * CELL, rowOff = y * width;
    for (let x = gx0; x < gx1; x++) {
      const k = rowOff + x;
      if (!blocked[k] && length2D((x + 0.5) * CELL - toX, py - toY) <= rr) {
        goalStamp[k] = stamp;
        goalCount++;
      }
    }
  }
  if (goalCount === 0 && !settle) return [];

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

  for (let idx = 0; idx < starts.length; idx++) {
    const k = starts[idx];
    const kx = (k % width + 0.5) * CELL, ky = (Math.floor(k / width) + 0.5) * CELL;
    const g = length2D(fromX - kx, fromY - ky);
    score[k] = g;
    parent[k] = -1;
    seenStamp[k] = stamp;
    const h = Math.max(0, length2D(kx - toX, ky - toY) - rr) / 1.15;
    push(k, g + h);
  }

  const factionTerrainSpeeds = side !== undefined ? factionFor(s, side).terrainSpeeds : undefined;
  const edges = grid.edges;
  let end = -1;
  // Moving less than a tile closer is not worth leaving the current position for.
  let nearest = -1, nearestDistance = length2D(fromX - toX, fromY - toY) - 1;
  // With no open goal cell the search can only settle. It heads for the goal first, so a bounded one is enough.
  let budget = goalCount === 0 ? SETTLE_BUDGET : Infinity;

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
    const kxPos = (x + 0.5) * CELL, kyPos = (y + 0.5) * CELL;
    const rowY = y * width;
    const kScore = score[k];
    if (settle) {
      const remaining = length2D(kxPos - toX, kyPos - toY);
      if (remaining < nearestDistance) { nearestDistance = remaining; nearest = k; }
    }

    for (let dir = 0; dir < 8; dir++) {
      const dx = NEIGHBOR_DX[dir], dy = NEIGHBOR_DY[dir];
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
      const rowNY = ny * width;
      const n = rowNY + nx;
      if (blocked[n] || closedStamp[n] === stamp || (dx !== 0 && dy !== 0 && (blocked[rowY + nx] || blocked[rowNY + x]))) continue;
      const lo = k < n ? k : n, hi = k < n ? n : k;
      const edge = lo * totalCells + hi;
      let clear = edges.get(edge);
      const nxPos = (nx + 0.5) * CELL, nyPos = (ny + 0.5) * CELL;
      if (clear === undefined) {
        clear = segmentWalkableCoords(s, kxPos, kyPos, nxPos, nyPos, level);
        edges.set(edge, clear);
      }
      if (!clear) continue;
      const terrain = terrainAt(s, nxPos, nyPos, level);
      const speed = factionTerrainSpeeds?.[terrain] ?? TERRAIN[terrain].speed;
      const value = kScore + NEIGHBOR_COST[dir] * CELL / (speed > 0.1 ? speed : 0.1);
      if (seenStamp[n] !== stamp || value < score[n]) {
        seenStamp[n] = stamp;
        score[n] = value;
        parent[n] = k;
        const h = Math.max(0, length2D(nxPos - toX, nyPos - toY) - rr) / 1.15;
        push(n, value + h);
      }
    }
  }

  if (end === -1) end = nearest;
  if (end === -1) return [];
  const result: Vec[] = [];
  for (let k = end; k !== -1; k = parent[k]) {
    const px = (k % width + 0.5) * CELL, py = (Math.floor(k / width) + 0.5) * CELL;
    if (parent[k] !== -1 || length2D(fromX - px, fromY - py) > 0.08) {
      result.push(level ? { x: px, y: py, level } : { x: px, y: py });
    }
  }
  return result.reverse();
}
