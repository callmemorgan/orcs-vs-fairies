import type { SceneSprites } from './SceneSprites';

export interface WorldView { left: number; right: number; top: number; bottom: number }
export interface WaterTile { tile: number; x: number; y: number }

/** Where smoke leaves a building, in pixels from its anchor. Measured on the finished artwork. */
export const CHIMNEYS: Readonly<Record<string, readonly [number, number]>> = {
  'orc-barracks': [48, -126], 'orc-hq': [47, -134], 'dwarf-barracks': [-6, -130],
};
/** Glints aimed for at once, and the share of time a tile sparkles. */
const MAX_GLINTS = 70, ACTIVE = 0.45;
const PUFFS = 5, PUFF_SECONDS = 4.5;
const CLOUD_SPACING = 1250, CLOUD_DRIFT = [17, 6] as const;

/** Repeatable random number from 0 to 1. */
function scatter(a: number, b: number): number {
  let h = Math.imul(a + 1, 374761393) ^ Math.imul(b + 1, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/**
 * Small signs of life: light on the water, drifting cloud shadows and chimney smoke. Everything is
 * a pure function of the clock and drawn from the shared marker sheet, so nothing is simulated.
 */
export class Ambience {
  private clock = 0;
  /** Share of water tiles that sparkle, reduced when a lot of water is in view. */
  private density = 1;
  constructor(private readonly sprites: SceneSprites, private readonly still: boolean) {}

  advance(seconds: number): void { this.clock += seconds; }

  water(tiles: readonly WaterTile[], view: WorldView, shown: (tile: number) => boolean): void {
    if (this.still) return;
    let inView = 0;
    for (const { tile, x, y } of tiles) {
      if (x < view.left || x > view.right || y < view.top || y > view.bottom || !shown(tile)) continue;
      inView++;
      if (scatter(tile, 6) > this.density) continue;
      const time = this.clock / (2.6 + scatter(tile, 0) * 2.4) + scatter(tile, 1), cycle = Math.floor(time), phase = time - cycle;
      // Each tile rests for most of its cycles, so the sparkle never settles into a pattern.
      if (scatter(tile, cycle + 2) > ACTIVE) continue;
      const dx = (scatter(tile, cycle + 90) - 0.5) * 34 + phase * 5, dy = (scatter(tile, cycle + 180) - 0.5) * 15;
      this.sprites.addGlint(x + dx, y + dy, 0.6 + scatter(tile, cycle + 270) * 0.6, Math.sin(phase * Math.PI) * 0.6);
    }
    // Thin out evenly for the next frame, rather than stopping partway down the screen.
    this.density = Math.min(1, MAX_GLINTS / (inView * ACTIVE || 1));
  }

  clouds(view: WorldView): void {
    if (this.still) return;
    const driftX = this.clock * CLOUD_DRIFT[0], driftY = this.clock * CLOUD_DRIFT[1], reach = 490;
    const from = (edge: number, drift: number) => Math.floor((edge - reach - drift) / CLOUD_SPACING);
    const to = (edge: number, drift: number) => Math.ceil((edge + reach - drift) / CLOUD_SPACING);
    for (let i = from(view.left, driftX); i <= to(view.right, driftX); i++) for (let j = from(view.top, driftY); j <= to(view.bottom, driftY); j++) {
      const x = (i + scatter(i, j) * 0.7) * CLOUD_SPACING + driftX, y = (j + scatter(j, i + 7) * 0.7) * CLOUD_SPACING + driftY;
      if (x < view.left - reach || x > view.right + reach || y < view.top - reach || y > view.bottom + reach) continue;
      this.sprites.addCloud(x, y, 0.75 + scatter(i, j + 31) * 0.5);
    }
  }

  smoke(id: number, artId: string, x: number, y: number): void {
    const chimney = CHIMNEYS[artId];
    if (this.still || !chimney) return;
    for (let i = 0; i < PUFFS; i++) {
      const age = (this.clock / PUFF_SECONDS + i / PUFFS + scatter(id, 3)) % 1, sway = Math.sin(this.clock * 0.7 + id + i * 2) * 4 * age;
      this.sprites.addPuff(x + chimney[0] + age * 26 + sway, y + chimney[1] - age * 46, 0.35 + age * 0.9, 0.34 * Math.min(1, age * 6) * (1 - age));
    }
  }
}
