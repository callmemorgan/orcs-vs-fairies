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
 * red = ground code + 16 × elevation, green = overlay + 4 × water depth, blue = variation.
 */
export function packTerrain(map: TerrainInput, seed: number): Uint8ClampedArray {
  const { width, height, terrain, elevation } = map, out = new Uint8ClampedArray(width * height * 4), depth = waterDepth(map);
  for (let y = 0, i = 0; y < height; y++) for (let x = 0; x < width; x++, i++) {
    const overlay = OVERLAYS[terrain[i]] ?? 0;
    const key = Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ seed;
    out[i * 4] = groundUnder(map, x, y) + 16 * Math.min(15, Math.max(0, elevation?.[i] ?? 0));
    out[i * 4 + 1] = overlay + 4 * depth[i];
    out[i * 4 + 2] = Math.imul(key ^ (key >>> 16), 0x7feb352d) >>> 24;
    out[i * 4 + 3] = 255;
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
