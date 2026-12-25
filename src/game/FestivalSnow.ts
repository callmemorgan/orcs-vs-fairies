import type { TerrainKind } from '../core/types';
import type { Biome } from '../core/world-types';

/** How far a flake drifts out of the window before it comes back on the other side. */
const MARGIN = 64;

/** One sprite carries this many flakes, scattered over a square of CLUSTER pixels. */
export const FLAKES_PER_CLUSTER = 3, CLUSTER = 112;

/** How many sprites of snow suit a window, in CSS pixels. */
export function clusterCount(width: number, height: number): number {
  return Math.round(Math.min(260, Math.max(90, width * height / 7000)) / FLAKES_PER_CLUSTER);
}

/** Wraps a screen position into the window and its margin. */
export function wrap(value: number, size: number): number {
  const span = size + MARGIN * 2;
  return ((value + MARGIN) % span + span) % span - MARGIN;
}

/** No snow falls into caverns. A desert gets a dusting, and so does a map with snow valleys: units are slow there, so they must stand out. */
export function snowOnLevel(snow: number, terrain: readonly TerrainKind[], level: number, biome?: Biome): number {
  if (!snow || level !== 0) return 0;
  // Online, a tile that has not been explored counts as grass, so the biome decides first.
  return biome === 'snow' || biome === 'desert' || terrain.includes('snow') || terrain.filter(kind => kind === 'sand').length > terrain.length * 0.35 ? snow * 0.5 : snow;
}

/** Seconds until a roof is white. */
const SETTLE_SECONDS = 1.4;

/** How far snow has settled on each building. One that is white when the player first sees it stays white. */
export class Settling {
  private last = new Map<number, number>();
  private next = new Map<number, number>();

  constructor(private readonly still: boolean) {}

  /** Call before the buildings of a frame. It forgets those that were out of sight in the last one. */
  begin(): void {
    [this.last, this.next] = [this.next, this.last];
    this.next.clear();
  }

  /** The opacity of the snow on a building, from 0 to 1. `ready` is false for a building site or a missing picture. */
  cover(id: number, ready: boolean, seconds: number): number {
    const before = this.last.get(id);
    const cover = !ready ? 0 : before === undefined || this.still ? 1 : Math.min(1, before + seconds / SETTLE_SECONDS);
    this.next.set(id, cover);
    return cover;
  }
}
