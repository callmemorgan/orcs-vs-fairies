import { MIST_DARK, MIST_LIGHT, mistAt, sampleNoise } from './TerrainNoise';

/** Fog texels along one map tile. */
export const FOG_DETAIL = 4;
/** Tiles of fog continued past the map edge, so scenery leaning over the edge is dimmed with its tile. */
export const FOG_MARGIN = 5;
const EXPLORED = 0.5;
/** Fog lifts and settles in this many milliseconds, redrawn at most every EASE_STEP. */
const EASE_TIME = 360, EASE_STEP = 45;

/**
 * Turns per-tile visibility into a smooth cloud layer on the CPU. Work happens only when
 * a tile changes, and only on the rows around it. The new state then fades in over a few uploads.
 */
export class FogField {
  readonly width: number;
  readonly height: number;
  readonly pixels: Uint8ClampedArray;
  /** Hidden amount per tile: 0 visible, .5 explored, 1 unexplored. */
  private readonly tiles: Float32Array;
  private readonly blurred: Float32Array;
  private readonly wisps: Float32Array;
  private readonly weights: Float32Array;
  private fresh = true;
  /** Opacity each texel is moving toward, and the rows that still differ from it. */
  private readonly goal: Uint8ClampedArray;
  private easeFrom = Infinity;
  private easeTo = 0;
  private waited = 0;

  constructor(readonly mapWidth: number, readonly mapHeight: number, pixels?: Uint8ClampedArray) {
    const w = this.width = (mapWidth + FOG_MARGIN * 2) * FOG_DETAIL, h = this.height = (mapHeight + FOG_MARGIN * 2) * FOG_DETAIL;
    this.pixels = pixels ?? new Uint8ClampedArray(w * h * 4);
    this.tiles = new Float32Array(mapWidth * mapHeight);
    this.blurred = new Float32Array(w * mapHeight);
    this.wisps = new Float32Array(w * h);
    this.goal = new Uint8ClampedArray(w * h);
    // Quadratic B-spline weights of the previous, current and next tile. It rounds off
    // the stair-steps that plain linear filtering leaves along a circular sight radius.
    this.weights = new Float32Array(FOG_DETAIL * 3);
    for (let i = 0; i < FOG_DETAIL; i++) {
      const t = (i + 0.5) / FOG_DETAIL;
      this.weights.set([(1 - t) * (1 - t) / 2, 0.5 + t * (1 - t), t * t / 2], i * 3);
    }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const mx = (x + 0.5) / FOG_DETAIL - FOG_MARGIN, my = (y + 0.5) / FOG_DETAIL - FOG_MARGIN;
      const cloud = mistAt(mx, my), i = y * w + x;
      for (let c = 0; c < 3; c++) this.pixels[i * 4 + c] = MIST_DARK[c] + (MIST_LIGHT[c] - MIST_DARK[c]) * cloud;
      this.wisps[i] = sampleNoise(mx / 38, my / 38, 2) - 0.5;
    }
  }

  /**
   * Returns true when the pixels changed and need an upload. With `ease`, the change
   * is only prepared, and calls to ease() carry it out over the next frames.
   */
  update(visible: ReadonlySet<number>, explored: ReadonlySet<number>, offset = 0, ease = false): boolean {
    const { mapWidth, mapHeight, tiles } = this;
    let first = mapHeight, last = -1;
    for (let y = 0, i = 0; y < mapHeight; y++) for (let x = 0; x < mapWidth; x++, i++) {
      const hidden = visible.has(offset + i) ? 0 : explored.has(offset + i) ? EXPLORED : 1;
      if (tiles[i] === hidden && !this.fresh) continue;
      tiles[i] = hidden;
      if (y < first) first = y;
      last = y;
    }
    if (last < 0) return false;
    const gradual = ease && !this.fresh;
    this.fresh = false;
    for (let y = first; y <= last; y++) this.blurRow(y);
    // Rows outside the map repeat its edge.
    const from = first <= 1 ? 0 : (first - 1 + FOG_MARGIN) * FOG_DETAIL;
    const to = last >= mapHeight - 2 ? this.height : (last + 2 + FOG_MARGIN) * FOG_DETAIL;
    for (let y = from; y < to; y++) this.shadeRow(y);
    this.easeFrom = Math.min(this.easeFrom, from);
    this.easeTo = Math.max(this.easeTo, to);
    if (gradual) return false;
    this.settle(255);
    return true;
  }

  /** Continues a gradual change. Returns true when the pixels need an upload. */
  ease(milliseconds: number): boolean {
    if (this.easeFrom >= this.easeTo) return false;
    this.waited += milliseconds;
    if (this.waited < EASE_STEP) return false;
    this.settle(Math.ceil(255 * Math.min(1, this.waited / EASE_TIME)));
    this.waited = 0;
    return true;
  }

  /** Moves every changed texel toward its goal by at most `step`. */
  private settle(step: number): void {
    const { width, pixels, goal } = this;
    let first = Infinity, last = -1;
    for (let y = this.easeFrom; y < this.easeTo; y++) for (let i = y * width; i < (y + 1) * width; i++) {
      const gap = goal[i] - pixels[i * 4 + 3];
      if (!gap) continue;
      pixels[i * 4 + 3] += Math.max(-step, Math.min(step, gap));
      if (Math.abs(gap) <= step) continue;
      if (y < first) first = y;
      last = y;
    }
    this.easeFrom = first;
    this.easeTo = last + 1;
  }

  private blurRow(y: number): void {
    const { width, mapWidth, tiles, blurred, weights } = this, row = y * mapWidth, edge = mapWidth - 1;
    for (let x = 0; x < width; x++) {
      const step = x % FOG_DETAIL * 3, tile = Math.floor(x / FOG_DETAIL) - FOG_MARGIN;
      const at = (i: number) => tiles[row + (i < 0 ? 0 : i > edge ? edge : i)];
      blurred[y * width + x] = at(tile - 1) * weights[step] + at(tile) * weights[step + 1] + at(tile + 1) * weights[step + 2];
    }
  }

  private shadeRow(y: number): void {
    const { width, mapHeight, blurred, weights, wisps, goal } = this, edge = mapHeight - 1;
    const step = y % FOG_DETAIL * 3, tile = Math.floor(y / FOG_DETAIL) - FOG_MARGIN;
    const row = (i: number) => (i < 0 ? 0 : i > edge ? edge : i) * width;
    const a = row(tile - 1), b = row(tile), c = row(tile + 1), wa = weights[step], wb = weights[step + 1], wc = weights[step + 2];
    for (let x = 0; x < width; x++) {
      const hidden = blurred[a + x] * wa + blurred[b + x] * wb + blurred[c + x] * wc, i = y * width + x;
      // Wisps vanish where a tile is fully visible or fully hidden, keeping both states unambiguous.
      const value = hidden + wisps[i] * hidden * (1 - hidden) * 0.9;
      goal[i] = 255 * Math.min(1, Math.max(0, value));
    }
  }
}
