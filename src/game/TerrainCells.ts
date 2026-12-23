import type { TerrainKind } from '../core/types';

/** Terrain numbers understood by TerrainShader. A later land type spreads over an earlier one. */
export const TERRAIN_CODES: Record<Exclude<TerrainKind, 'bridge'>, number> = {
  water: 0, shallows: 1, ice: 2, mud: 3, road: 4, sand: 5, rock: 6, snow: 7, grass: 8, forest: 9,
};
/** Objects drawn over the blended ground. Codes match the shader's overlay loop. */
const OVERLAYS: Partial<Record<TerrainKind, number>> = { rock: 1, bridge: 2, forest: 3 };
const MAX_DEPTH = 7;

export interface TerrainInput { width: number; height: number; terrain: readonly TerrainKind[]; elevation?: readonly number[] }
export interface PixelRect { x: number; y: number; width: number; height: number }

function isWater(kind: TerrainKind | undefined): boolean { return kind === 'water' || kind === 'shallows'; }

/** A bridge continues the water or the road that it spans. */
function groundUnder(map: TerrainInput, x: number, y: number): number {
  const kind = map.terrain[y * map.width + x];
  if (kind !== 'bridge') return TERRAIN_CODES[kind] ?? TERRAIN_CODES.rock;
  let shallow = false;
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    const nx = x + dx, ny = y + dy;
    if (nx < 0 || ny < 0 || nx >= map.width || ny >= map.height) continue;
    const near = map.terrain[ny * map.width + nx];
    if (near === 'water') return TERRAIN_CODES.water;
    if (near === 'shallows') shallow = true;
  }
  return shallow ? TERRAIN_CODES.shallows : TERRAIN_CODES.road;
}

/** Travel directions of a deck, by the axis number stored for each bridge tile. */
export const BRIDGE_AXES = [[1, 0], [0, 1], [1, 1], [1, -1]] as const;

/**
 * One byte per bridge tile, so that neighboring tiles form one deck with one plank direction:
 * bits 0-1 = travel axis, bits 2-5 = joined to the next tile along each axis, bits 6-7 = solid
 * ground behind and ahead, where the deck rests on the bank.
 */
export function bridgeDecks(map: TerrainInput): Map<number, number> {
  const { width, height, terrain } = map, decks = new Map<number, number>();
  const at = (x: number, y: number) => x < 0 || y < 0 || x >= width || y >= height ? undefined : terrain[y * width + x];
  for (let start = 0; start < terrain.length; start++) {
    if (terrain[start] !== 'bridge' || decks.has(start)) continue;
    // Collect the tiles that touch, corners included, and agree on one direction for all of them.
    const group = [start], links = [0, 0, 0, 0], support = [0, 0];
    decks.set(start, 0);
    for (let i = 0; i < group.length; i++) {
      const x = group[i] % width, y = Math.floor(group[i] / width);
      BRIDGE_AXES.forEach(([dx, dy], axis) => {
        for (const sign of [-1, 1]) {
          const nx = x + dx * sign, ny = y + dy * sign, kind = at(nx, ny), next = ny * width + nx;
          if (axis < 2) support[axis] += isWater(kind) ? -2 : kind === undefined ? -1 : 1;
          if (kind !== 'bridge') continue;
          links[axis]++;
          if (!decks.has(next)) { decks.set(next, 0); group.push(next); }
        }
      });
    }
    const diagonal = links[0] + links[1] === 0 && links[2] + links[3] > 0;
    const axis = diagonal ? (links[2] >= links[3] ? 2 : 3)
      : support[0] !== support[1] ? (support[0] > support[1] ? 0 : 1) : links[1] > links[0] ? 1 : 0;
    for (const tile of group) {
      const x = tile % width, y = Math.floor(tile / width), [ax, ay] = BRIDGE_AXES[axis];
      let bits = axis;
      BRIDGE_AXES.forEach(([dx, dy], i) => { if (at(x + dx, y + dy) === 'bridge') bits |= 4 << i; });
      const rests = (kind: TerrainKind | undefined) => kind !== undefined && kind !== 'bridge' && !isWater(kind);
      if (rests(at(x - ax, y - ay))) bits |= 64;
      if (rests(at(x + ax, y + ay))) bits |= 128;
      decks.set(tile, bits);
    }
  }
  return decks;
}

/** Steps from each water tile to the nearest bank, for the depth tint. */
function waterDepth(map: TerrainInput): Uint8Array {
  const { width, height, terrain } = map, depth = new Uint8Array(width * height).fill(MAX_DEPTH);
  const queue: number[] = [];
  for (let i = 0; i < depth.length; i++) if (!isWater(terrain[i]) && terrain[i] !== 'bridge') { depth[i] = 0; queue.push(i); }
  for (let head = 0; head < queue.length; head++) {
    const i = queue[head], x = i % width, next = depth[i] + 1;
    for (const j of [x > 0 ? i - 1 : -1, x < width - 1 ? i + 1 : -1, i - width, i + width]) {
      if (j < 0 || j >= depth.length || depth[j] <= next) continue;
      depth[j] = next;
      queue.push(j);
    }
  }
  return depth;
}

/**
 * Packs the map into one RGBA texel per tile for the terrain shader:
 * red = ground code + 16 × elevation, green = overlay + 4 × water depth + 32 near a bridge,
 * blue = variation, or the deck layout on a bridge.
 */
export function packTerrain(map: TerrainInput, seed: number): Uint8ClampedArray {
  const { width, height, terrain, elevation } = map, out = new Uint8ClampedArray(width * height * 4), depth = waterDepth(map);
  const decks = bridgeDecks(map);
  for (let y = 0, i = 0; y < height; y++) for (let x = 0; x < width; x++, i++) {
    const overlay = OVERLAYS[terrain[i]] ?? 0;
    const key = Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ seed;
    out[i * 4] = groundUnder(map, x, y) + 16 * Math.min(15, Math.max(0, elevation?.[i] ?? 0));
    out[i * 4 + 1] = overlay + 4 * depth[i];
    out[i * 4 + 2] = Math.imul(key ^ (key >>> 16), 0x7feb352d) >>> 24;
    out[i * 4 + 3] = 255;
  }
  for (const [tile, layout] of decks) {
    out[tile * 4 + 2] = layout;
    const x = tile % width, y = Math.floor(tile / width);
    for (let ny = Math.max(0, y - 1); ny <= Math.min(height - 1, y + 1); ny++) {
      for (let nx = Math.max(0, x - 1); nx <= Math.min(width - 1, x + 1); nx++) out[(ny * width + nx) * 4 + 1] |= 32;
    }
  }
  return out;
}

/** World-pixel bounds, relative to the map's top corner, of everything drawn differently by two packed maps. */
export function changedArea(before: Uint8ClampedArray, after: Uint8ClampedArray, width: number): PixelRect | null {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (let i = 0; i < after.length; i += 4) {
    if (before[i] === after[i] && before[i + 1] === after[i + 1] && before[i + 2] === after[i + 2]) continue;
    const tile = i / 4, x = tile % width, y = (tile - x) / width, cx = (x - y) * 32, cy = (x + y + 1) * 16;
    left = Math.min(left, cx); right = Math.max(right, cx);
    top = Math.min(top, cy); bottom = Math.max(bottom, cy);
  }
  if (right < left) return null;
  // A tile can color pixels up to one and a half tiles away through blending and warped borders.
  return { x: left - 96, y: top - 48, width: right - left + 192, height: bottom - top + 96 };
}
