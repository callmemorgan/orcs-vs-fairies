import { DIRECTIONS_32, length2D } from './geometry';
import { MAP_SIZES, seededRandom } from './maps';
import { validateWorldMap } from './world-map';
import type { ResourceKind, TerrainKind, Vec } from './types';
import type { Biome, WorldMapData } from './world-types';

export type BattlefieldId = 'crossroads' | 'ford' | 'pass';
interface Battlefield {
  name: string;
  text: string;
  biome: Biome;
  /** Approaches as eighths of a turn from the east, before the seed turns the whole land. */
  approaches: readonly number[];
  /** What closes the ring round the stronghold, how thick it is, and half the width of an opening. */
  barrier: TerrainKind; thickness: number; opening: number;
}
export const BATTLEFIELDS: Readonly<Record<BattlefieldId, Battlefield>> = {
  crossroads: { name: 'The Crossroads', text: 'Four wide roads meet at the stronghold. An attack can come down any of them.', biome: 'temperate', approaches: [0, 2, 4, 6], barrier: 'forest', thickness: 2.4, opening: 3.6 },
  ford: { name: 'Broken Ford', text: 'A river runs around the stronghold. Three fords slow everyone who crosses.', biome: 'marsh', approaches: [0, 3, 5], barrier: 'water', thickness: 4, opening: 3 },
  pass: { name: 'Highpass', text: 'High ground behind cliffs. Three narrow passes are easy to wall, and siege engines know it.', biome: 'snow', approaches: [1, 4, 6], barrier: 'rock', thickness: 3, opening: 2.5 },
};
export const BATTLEFIELD_IDS = Object.keys(BATTLEFIELDS) as BattlefieldId[];

const SIZE = MAP_SIZES.large, CENTER = Math.floor(SIZE / 2) + .5;
/** Inner radius of the ring, for one settlement and for two. */
const RING = 14, SHARED_RING = 17;
/** Raiders gather this far out, or as far as the map allows. */
const MUSTER = 30;

/** Where the approaches of a battlefield start, as eighths of a turn from the east. The seed turns the land. */
export function standFacings(battlefield: BattlefieldId, seed: number): number[] {
  const { approaches } = BATTLEFIELDS[battlefield], turn = battlefield === 'crossroads' ? 0 : seed % 8;
  return approaches.map(facing => (facing + turn) % 8).sort((a, b) => a - b);
}
/** The places at the edge of the map where raiders arrive, in the order of `standFacings`. */
export function standFronts(battlefield: BattlefieldId, seed: number): (Vec & { facing: number })[] {
  return standFacings(battlefield, seed).map(facing => {
    const [dx, dy] = DIRECTIONS_32[facing * 4], reach = Math.min(MUSTER, (CENTER - 3.5) / Math.max(Math.abs(dx), Math.abs(dy)));
    return { x: Math.floor(CENTER + dx * reach) + .5, y: Math.floor(CENTER + dy * reach) + .5, facing };
  });
}

/**
 * The land of one stand: the stronghold in the middle, a ring of forest, water or cliffs around it, and an opening
 * in the ring for every approach. The first start belongs to the player, the second to the raiders, the third to an ally.
 */
export function generateStandMap(battlefield: BattlefieldId, seed: number, defenders: 1 | 2): WorldMapData {
  const { biome, barrier, thickness, opening } = BATTLEFIELDS[battlefield], random = seededRandom(seed ^ 0x5ca1ab1e);
  const terrain: TerrainKind[] = Array(SIZE * SIZE).fill('grass'), elevation: number[] = Array(SIZE * SIZE).fill(0);
  const ground: TerrainKind = biome === 'snow' ? 'snow' : 'grass', ring = defenders === 2 ? SHARED_RING : RING;
  const paint = (at: Vec, radius: number, kind: TerrainKind | ((old: TerrainKind) => TerrainKind)) => {
    for (let y = Math.max(1, Math.floor(at.y - radius)); y < Math.min(SIZE - 1, Math.ceil(at.y + radius)); y++) for (let x = Math.max(1, Math.floor(at.x - radius)); x < Math.min(SIZE - 1, Math.ceil(at.x + radius)); x++) {
      if (length2D(x + .5 - at.x, y + .5 - at.y) > radius) continue;
      const tile = y * SIZE + x;
      terrain[tile] = typeof kind === 'function' ? kind(terrain[tile]) : kind;
    }
  };
  const carve = (from: Vec, to: Vec, radius: number, kind: TerrainKind | ((old: TerrainKind) => TerrainKind)) => {
    const steps = Math.ceil(length2D(to.x - from.x, to.y - from.y) * 2);
    for (let step = 0; step <= steps; step++) paint({ x: from.x + (to.x - from.x) * step / steps, y: from.y + (to.y - from.y) * step / steps }, radius, kind);
  };
  const center = { x: CENTER, y: CENTER }, fronts = standFronts(battlefield, seed);

  // Loose cover in the outer country. Raiders have to walk around it, and archers may use it.
  const cover: readonly TerrainKind[] = battlefield === 'ford' ? ['mud', 'water', 'forest', 'mud'] : battlefield === 'pass' ? ['rock', 'forest', 'rock', 'snow'] : ['forest', 'rock', 'forest', 'mud'];
  terrain.fill(ground);
  for (let i = 0; i < 74; i++) {
    const at = { x: 2 + random() * (SIZE - 4), y: 2 + random() * (SIZE - 4) }, radius = 1.2 + random() * 2.2, kind = cover[Math.floor(random() * cover.length)];
    if (length2D(at.x - CENTER, at.y - CENTER) > ring + thickness + 3.5) paint(at, radius, kind);
  }
  // The ring. Its edges wander a little, so that it looks grown rather than drawn.
  const wander = Array.from({ length: 32 }, () => random() * 1.6 - .8);
  for (let y = 1; y < SIZE - 1; y++) for (let x = 1; x < SIZE - 1; x++) {
    const dx = x + .5 - CENTER, dy = y + .5 - CENTER, away = length2D(dx, dy);
    let sector = 0, best = -Infinity;
    if (away > 0) for (let i = 0; i < 32; i++) { const along = dx * DIRECTIONS_32[i][0] + dy * DIRECTIONS_32[i][1]; if (along > best) { best = along; sector = i; } }
    const inner = ring + wander[sector], outer = inner + thickness;
    if (away < inner) terrain[y * SIZE + x] = ground;
    else if (away <= outer) terrain[y * SIZE + x] = barrier;
    if (barrier === 'water' && (Math.abs(away - inner) < .7 || Math.abs(away - outer) < .7)) terrain[y * SIZE + x] = 'shallows';
    if (battlefield === 'pass') elevation[y * SIZE + x] = away < ring - 6 ? 2 : away < ring - 1.5 ? 1 : 0;
  }
  for (const front of fronts) {
    const [ux, uy] = DIRECTIONS_32[front.facing * 4];
    // The opening itself, then a road through it.
    for (let y = 1; y < SIZE - 1; y++) for (let x = 1; x < SIZE - 1; x++) {
      const dx = x + .5 - CENTER, dy = y + .5 - CENTER, along = dx * ux + dy * uy;
      if (along < ring - 3 || along > ring + thickness + 3 || Math.abs(dx * uy - dy * ux) > opening) continue;
      const old = terrain[y * SIZE + x];
      terrain[y * SIZE + x] = barrier === 'water' && (old === 'water' || old === 'shallows') ? 'shallows' : ground;
    }
    const pave = (old: TerrainKind): TerrainKind => old === 'water' || old === 'shallows' ? 'shallows' : 'road';
    carve({ x: CENTER + ux * 5, y: CENTER + uy * 5 }, front, 1.25, pave);
    carve({ x: CENTER + ux * (ring + thickness + 2), y: CENTER + uy * (ring + thickness + 2) }, front, 2.4, old => old === 'road' ? old : ground);
    paint(front, 3.2, ground);
  }

  const resources: WorldMapData['resources'] = [];
  const deposit = (x: number, y: number, kind: ResourceKind, amount: number) => {
    if (resources.some(other => length2D(other.x - x, other.y - y) < 2.05)) return;
    resources.push({ x, y, level: 0, kind, amount, maxAmount: amount });
    paint({ x, y }, 1.6, ground);
  };
  const starts: WorldMapData['starts'] = [];
  // Two settlements share the ring. They stand on a line that no road follows.
  const axis = [1, 3, 5, 7, 0, 2].map(eighth => DIRECTIONS_32[eighth * 4]).find(([x, y]) => fronts.every(({ facing }) => Math.abs(x * DIRECTIONS_32[facing * 4][0] + y * DIRECTIONS_32[facing * 4][1]) < .95)) ?? DIRECTIONS_32[2];
  const homes = defenders === 1 ? [center] : [-6.6, 6.6].map(offset => ({ x: Math.floor(CENTER + axis[0] * offset) + .5, y: Math.floor(CENTER + axis[1] * offset) + .5 }));
  for (const home of homes) {
    paint(home, 5.2, ground);
    starts.push({ ...home, level: 0, slot: 0 });
    for (const [dx, dy, kind, amount] of [[-4, 4, 'wood', 3200], [-2, 6, 'wood', 3200], [-5, 1, 'wood', 3200], [5, -3, 'ore', 3400], [6, 0, 'ore', 3400], [5, 4, 'crystal', 900]] as const) deposit(home.x + dx, home.y + dy, kind, amount);
  }
  // Rich deposits lie outside the ring, between the roads. The raiders keep their camp at one of them.
  const camps = fronts.map((front, index) => {
    const next = fronts[(index + 1) % fronts.length].facing * 4, span = (next - front.facing * 4 + 32) % 32 || 32;
    const [ux, uy] = DIRECTIONS_32[(front.facing * 4 + Math.floor(span / 2)) % 32];
    return { x: Math.floor(CENTER + ux * 24.5) + .5, y: Math.floor(CENTER + uy * 24.5) + .5, road: front };
  });
  for (const camp of camps) {
    const { road } = camp, [ux, uy] = DIRECTIONS_32[road.facing * 4];
    carve(camp, { x: CENTER + ux * 26, y: CENTER + uy * 26 }, 1.4, old => old === 'road' || old === 'shallows' ? old : ground);
    paint(camp, 4.6, ground);
    for (const [dx, dy, kind, amount] of [[-3.5, -1, 'wood', 3600], [3.5, -1, 'ore', 3000], [0, 3.8, 'crystal', 600]] as const) deposit(camp.x + dx, camp.y + dy, kind, amount);
  }
  const camp = camps[seed % camps.length];
  // Raiders are always the second player, and an ally the third, so that their colors stay the same.
  starts.splice(1, 0, { x: camp.x, y: camp.y, level: 0, slot: 1 });
  starts.forEach((start, slot) => { start.slot = slot; });
  for (let i = 0; i < SIZE; i++) for (const tile of [i, (SIZE - 1) * SIZE + i, i * SIZE, i * SIZE + SIZE - 1]) terrain[tile] = 'rock';
  // Neighbouring tiles may differ by one step, or nobody could walk between them.
  for (let pass = 0; pass < 2; pass++) { const before = [...elevation]; for (let tile = SIZE; tile < SIZE * (SIZE - 1); tile++) for (const other of [tile - 1, tile + 1, tile - SIZE, tile + SIZE]) elevation[tile] = Math.min(elevation[tile], before[other] + 1); }

  const map: WorldMapData = { width: SIZE, height: SIZE, size: 'large', seed, levels: [{ id: 0, title: BATTLEFIELDS[battlefield].name, terrain, elevation }], starts, resources, sites: [], transitions: [] };
  const { valid, issues } = validateWorldMap(map);
  if (!valid) throw new Error(`Invalid battlefield ${battlefield}/${seed}: ${issues.join('; ')}`);
  return map;
}
