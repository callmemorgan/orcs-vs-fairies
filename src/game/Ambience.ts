import type { SceneSprites } from './SceneSprites';

export interface WorldView { left: number; right: number; top: number; bottom: number }
export interface WaterTile { tile: number; x: number; y: number }

type Life = 'smoke' | 'steam' | 'motes' | 'bubbles' | 'wisps';
/**
 * Signs of life on each building: places in pixels from its anchor, measured on the finished artwork.
 * Motes wander within the given reach of theirs, everything else rises from it.
 */
export const BUILDING_LIFE: Readonly<Record<string, { kind: Life; from: readonly (readonly [number, number])[]; reach?: readonly [number, number] }>> = {
  'orc-barracks': { kind: 'smoke', from: [[48, -126]] }, 'orc-hq': { kind: 'smoke', from: [[47, -134]] }, 'dwarf-barracks': { kind: 'smoke', from: [[-6, -130]] },
  'automata-hq': { kind: 'steam', from: [[52, -89]] }, 'automata-barracks': { kind: 'steam', from: [[2, -122], [47, -99]] }, 'automata-depot': { kind: 'steam', from: [[5, -90], [39, -74]] },
  'fairy-hq': { kind: 'motes', from: [[0, -76]], reach: [76, 58] }, 'fairy-barracks': { kind: 'motes', from: [[0, -52]], reach: [66, 50] },
  'fairy-depot': { kind: 'motes', from: [[0, -62]], reach: [44, 50] }, 'fairy-tower': { kind: 'motes', from: [[0, -84]], reach: [40, 48] },
  'tideborn-hq': { kind: 'bubbles', from: [[-20, -98], [22, -92]] }, 'tideborn-barracks': { kind: 'bubbles', from: [[0, -100]] },
  'tideborn-depot': { kind: 'bubbles', from: [[-9, -19], [12, -15]] }, 'tideborn-tower': { kind: 'bubbles', from: [[5, -106]] },
  'undead-hq': { kind: 'wisps', from: [[0, -122]] }, 'undead-tower': { kind: 'wisps', from: [[0, -152]] }, 'undead-barracks': { kind: 'wisps', from: [[-73, -78], [1, -48]] },
};
/** Sprites for building life in one frame. Buildings beyond that stay quiet. */
const MAX_LIFE = 96;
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
 * Small signs of life: light on the water, drifting cloud shadows, and smoke, motes, bubbles or wisps at buildings. Everything is
 * a pure function of the clock and drawn from the shared marker sheet, so nothing is simulated.
 */
export class Ambience {
  private clock = 0;
  /** Share of water tiles that sparkle, reduced when a lot of water is in view. */
  private density = 1;
  private lifeLeft = MAX_LIFE;
  constructor(private readonly sprites: SceneSprites, private readonly still: boolean) {}

  advance(seconds: number): void { this.clock += seconds; }
  get time(): number { return this.clock; }
  /** Strength of the breeze in the trees. Caverns have none, and nothing sways with reduced motion. */
  wind(open: boolean, windy: boolean): number { return this.still || !open ? 0 : windy ? 1.8 : 1; }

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

  /** Call once per frame before building(). */
  begin(): void { this.lifeLeft = MAX_LIFE; }

  building(id: number, artId: string, x: number, y: number): void {
    const life = BUILDING_LIFE[artId];
    if (this.still || !life) return;
    // A mote is a point of light inside a soft halo, so it takes two sprites.
    const motes = life.kind === 'motes', count = motes ? 7 : Math.ceil(PUFFS / life.from.length), needed = count * life.from.length * (motes ? 2 : 1);
    if (this.lifeLeft < needed) return;
    this.lifeLeft -= needed;
    life.from.forEach(([dx, dy], source) => {
      for (let i = 0; i < count; i++) this.breathe(life.kind, id * 7 + source, i, i / count + scatter(id, 3 + source), x + dx, y + dy, life.reach);
    });
  }

  /** One puff, mote, bubble or wisp. `offset` spreads the siblings over their common cycle. */
  private breathe(kind: Life, seed: number, i: number, offset: number, x: number, y: number, reach: readonly [number, number] = [0, 0]): void {
    const { clock, sprites } = this;
    if (kind === 'motes') {
      const pace = 0.16 + scatter(seed, i) * 0.14, turn = scatter(seed, i + 20) * Math.PI * 2;
      const px = x + Math.sin(clock * pace + turn) * reach[0] * (0.45 + 0.55 * scatter(seed, i + 40));
      const py = y + Math.sin(clock * pace * 1.37 + turn * 2.3) * reach[1] * (0.4 + 0.6 * scatter(seed, i + 60));
      const glow = 0.5 + 0.5 * Math.sin(clock * (1.1 + scatter(seed, i + 80)) + turn), tint = i % 3 ? 0xfff0a8 : 0x9ff5e2;
      sprites.addPuff(px, py, 0.85, 0.42 * glow, tint);
      sprites.addPuff(px, py, 0.26, glow, tint);
      return;
    }
    const seconds = kind === 'bubbles' ? 3.4 : kind === 'wisps' ? 2.6 : PUFF_SECONDS;
    const age = (clock / seconds + offset) % 1, sway = Math.sin(clock * (kind === 'bubbles' ? 1.9 : 0.7) + seed + i * 2);
    const fade = Math.min(1, age * 6) * (1 - age);
    if (kind === 'bubbles') {
      const size = 0.45 + 0.55 * scatter(seed, i + 5);
      sprites.addBubble(x + (scatter(seed, i) - 0.5) * 16 + sway * 4 * age, y - age * 40, size * (0.5 + 0.5 * age), Math.min(1, age * 8) * Math.min(1, (1 - age) * 7) * 0.85);
    } else if (kind === 'wisps') {
      sprites.addPuff(x + sway * 7 * age, y - age * 34, 1 - age * 0.7, fade * 0.95, 0x86f0e4);
    } else {
      const steam = kind === 'steam';
      sprites.addPuff(x + age * 26 + sway * 4 * age, y - age * 46, (0.45 + age * 1.3) * (steam ? 1.1 : 1), (steam ? 0.62 : 0.5) * fade, steam ? 0xd9d2ea : undefined);
    }
  }
}
