import type { FactionId, TerrainKind } from '../core/types';
import type { TerrainInput } from './TerrainCells';
import { sampleNoise } from './TerrainNoise';

/** Small ground details on the terrain sheet, in the order of scripts/pack_terrain.py. */
export const DRESSING = [
  'tuft', 'tall-grass', 'dry-grass', 'frost-grass', 'clover', 'fern', 'daisies', 'bluebells', 'buttercups', 'mushrooms',
  'glowcaps', 'pebbles', 'beach-stones', 'shells', 'leaves', 'twigs', 'driftwood', 'bones', 'skull',
  'prickly-pear', 'barrel-cactus', 'tumbleweed', 'dry-shrub', 'snowy-shrub', 'snow-mound', 'winter-berries',
  'cattails', 'marigolds', 'mossy-log', 'toadstools', 'foxgloves', 'seedling', 'stalagmites',
] as const;
export type Dressing = typeof DRESSING[number];
type Mix = Partial<Record<Dressing, number>>;

/** Everything that decides the dressing. Hidden facts such as resources or buildings stay out of it. */
export interface DressingInput extends TerrainInput {
  seed: number;
  /** A level without sky. */
  cavern?: boolean;
  /** Starting places, which take on some character of their faction. */
  homes?: readonly { x: number; y: number; faction: FactionId }[];
}

/** Share of tiles that carry something, by terrain. Everything else stays bare. */
const COVER: Partial<Record<TerrainKind, number>> = { grass: 0.46, sand: 0.3, mud: 0.34, snow: 0.3 };
/** Cavern floors are made of road tiles, which are nobody's road there. */
const CAVERN_COVER: typeof COVER = { road: 0.3, mud: 0.3 };
const GROUND: Partial<Record<TerrainKind, Mix>> = {
  grass: { tuft: 6, 'tall-grass': 2, clover: 3, pebbles: 1 },
  sand: { 'dry-grass': 5, 'beach-stones': 3, 'dry-shrub': 4, 'prickly-pear': 2, 'barrel-cactus': 2, tumbleweed: 1.5 },
  mud: { 'tall-grass': 3, 'dry-grass': 2, pebbles: 1.5, twigs: 1, cattails: 3, marigolds: 1.5, 'mossy-log': 1 },
  snow: { 'frost-grass': 6, pebbles: 1, twigs: 1, 'snowy-shrub': 2.5, 'snow-mound': 3, 'winter-berries': 1.2 },
};
const SHORE: Mix = { 'beach-stones': 5, shells: 2, driftwood: 2, 'tall-grass': 1 };
const WOODS: Mix = { fern: 5, leaves: 4, mushrooms: 2, twigs: 2, seedling: 3, foxgloves: 2, toadstools: 1.5, 'mossy-log': 1.5 };
const CAVERN: Mix = { pebbles: 5, glowcaps: 4, stalagmites: 4, mushrooms: 1, bones: 1 };
const FLOWERS = ['daisies', 'bluebells', 'buttercups'] as const;
/** Added near a faction's starting place. */
const HOMES: Partial<Record<FactionId, Mix>> = {
  orcs: { twigs: 2, 'dry-grass': 3 }, fairies: { mushrooms: 2, glowcaps: 1, clover: 3, bluebells: 3 }, dwarves: { pebbles: 5 },
  undead: { bones: 3, skull: 1, 'dry-grass': 6, twigs: 2 }, tideborn: { shells: 3, 'beach-stones': 3 }, automata: { pebbles: 2, 'dry-grass': 2 },
};
const HOME_RADIUS = 11;

/** Repeatable random number from 0 to 1 for a tile. */
function roll(x: number, y: number, seed: number, salt: number): number {
  let h = Math.imul(x + 1, 374761393) ^ Math.imul(y + 1, 668265263) ^ Math.imul(seed + salt * 7919, 1274126177);
  h = Math.imul(h ^ (h >>> 15), 0x7feb352d);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}

function pick(mix: Mix, share: number): Dressing {
  const entries = Object.entries(mix) as [Dressing, number][];
  let left = share * entries.reduce((sum, [, weight]) => sum + weight, 0);
  for (const [name, weight] of entries) if ((left -= weight) < 0) return name;
  return entries[entries.length - 1][0];
}

function add(...mixes: (Mix | undefined)[]): Mix {
  const sum: Mix = {};
  for (const mix of mixes) for (const [name, weight] of Object.entries(mix ?? {}) as [Dressing, number][]) sum[name] = (sum[name] ?? 0) + weight;
  return sum;
}

/** What lies on one tile, if anything, and whether it has room to stand off center. */
function dress(map: DressingInput, x: number, y: number): { name: Dressing; roomy: boolean } | null {
  const { width, height, terrain, seed } = map, kind = terrain[y * width + x], cover = (map.cavern ? CAVERN_COVER : COVER)[kind];
  if (!cover) return null;
  let shore = false, woods = false, roomy = true;
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    const nx = x + dx, ny = y + dy;
    if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
    const near = terrain[ny * width + nx];
    // Roads stay clean, including the uneven borders around them.
    if (near === 'road' && !map.cavern || near === 'bridge') return null;
    if (near === 'water' || near === 'shallows') shore = true;
    if (near === 'forest') woods = true;
    if (near !== kind) roomy = false;
  }
  // Things gather in patches, with quiet ground in between.
  const lush = sampleNoise(x / 74 + seed % 97 / 97, y / 74, 0);
  if (roll(x, y, seed, 1) > cover * 2.2 * lush * Math.sqrt(lush) + (shore || woods ? 0.12 : 0)) return null;
  const share = roll(x, y, seed, 2);
  if (map.cavern) return { name: pick(CAVERN, share), roomy };
  const home = map.homes?.find(at => Math.hypot(at.x - x - 0.5, at.y - y - 0.5) < HOME_RADIUS)?.faction;
  const mild = kind === 'grass' && home !== 'undead', species = FLOWERS[Math.floor(sampleNoise(x / 210, y / 210 + seed % 89 / 89, 1) * 2.99)];
  const meadow = mild && lush > 0.5 ? { [species]: 9 } : undefined;
  if (shore && kind !== 'snow') return { name: pick(add(SHORE, mild ? { tuft: 3 } : undefined), share), roomy };
  return { name: pick(add(GROUND[kind], kind === 'snow' ? undefined : home && HOMES[home], woods && mild ? WOODS : undefined, meadow), share), roomy };
}

/**
 * One RGBA texel per tile for the terrain shader: red = position in DRESSING plus one, green = place
 * within the tile, blue = mirroring, size and shade.
 */
export function packDressing(map: DressingInput): Uint8ClampedArray {
  const { width, height, seed } = map, out = new Uint8ClampedArray(width * height * 4);
  for (let y = 0, i = 0; y < height; y++) for (let x = 0; x < width; x++, i += 4) {
    out[i + 3] = 255;
    const found = dress(map, x, y);
    if (!found) continue;
    const place = (salt: number) => Math.floor(found.roomy ? roll(x, y, seed, salt) * 16 : 6 + roll(x, y, seed, salt) * 4);
    out[i] = DRESSING.indexOf(found.name) + 1;
    out[i + 1] = place(3) + 16 * place(4);
    out[i + 2] = Math.floor(roll(x, y, seed, 5) * 256);
  }
  return out;
}
