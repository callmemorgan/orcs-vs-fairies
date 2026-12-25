import type { Entity } from '../../core/types';
import type ArtRuntime from '../ArtRuntime';
import { noise } from './EffectSheet';
import type { Spec } from './Particles';
import type { SpectacleFrame } from './Spectacle';

/** Share of health below which each new fire breaks out. Smoke starts earlier. */
export const FIRES_BELOW = [0.5, 0.36, 0.24, 0.12] as const;
export const SMOKE_BELOW = 0.72;
/** Buildings that burn at once. The rest only smoke. */
const MAX_BURNING = 14;

interface Blaze { /** Places on the building, in pixels from its foot. */ spots: readonly (readonly [number, number])[]; smokeAt: number; lightAt: number }

/** How many fires a building with this share of its health has, and how large the newest one is, from 0 to 1. */
export function firesAt(health: number): { count: number; newest: number } {
  let count = 0;
  while (count < FIRES_BELOW.length && health < FIRES_BELOW[count]) count++;
  return { count, newest: count ? Math.min(1, 0.45 + (FIRES_BELOW[count - 1] - health) / 0.1) : 0 };
}

/** Smoke and fire on damaged buildings. They follow from health alone, so repairs put them out. */
export class BuildingFires {
  private readonly blazes = new Map<number, Blaze>();
  private burning = 0;

  constructor(private readonly art: ArtRuntime, private readonly add: (spec: Spec, now: number) => void) {}

  get count(): number { return this.burning; }
  forget(id: number): void { this.blazes.delete(id); }
  clear(): void { this.blazes.clear(); this.burning = 0; }

  draw({ shown, at, now, view, state }: SpectacleFrame, amount: number, still: boolean): void {
    this.burning = 0;
    for (const building of shown) {
      if (building.kind !== 'building' || building.hp <= 0 || building.progress < 1) continue;
      const health = building.hp / building.maxHp;
      if (health >= SMOKE_BELOW) { this.blazes.delete(building.id); continue; }
      const place = at.get(building.id);
      if (!place || !view || place.wx < view.left || place.wx > view.right || place.wy < view.top || place.wy > view.bottom) continue;
      const blaze = this.blaze(building, place.wx, place.wy);
      if (!blaze) continue;
      this.burn(building, blaze, place.wx, place.wy, now, health, amount, still, state.players[building.side]?.faction === 'undead');
    }
  }

  private burn(building: Entity, blaze: Blaze, x: number, y: number, now: number, health: number, amount: number, still: boolean, ghostly: boolean): void {
    const { count, newest } = firesAt(health), { spots } = blaze, lit = this.burning < MAX_BURNING ? Math.min(count, spots.length) : 0;
    if (lit) this.burning++;
    for (let i = 0; i < lit; i++) {
      const [dx, dy] = spots[i], size = (i === lit - 1 ? newest : 1) * (0.62 + noise(building.id, i + 40) * 0.3);
      // Drawn with the building, so that whatever stands in front of it also hides the fire.
      this.art.environment(`blaze:${building.id}:${i}`, 'world-fire', x + dx, y + dy, true, { depth: y + 0.03, scale: size, time: still ? i : now + i * 0.37 + building.id * 0.21, tint: ghostly ? 0x9fffe4 : 0xffffff });
    }
    if (now < blaze.smokeAt - 2) blaze.smokeAt = blaze.lightAt = now;
    if (now >= blaze.smokeAt) {
      const harm = (SMOKE_BELOW - health) / SMOKE_BELOW, dark = lit > 0, [dx, dy] = spots[Math.floor(now * 7) % Math.max(1, lit || 1)], tone = dark ? 0x4a4440 : 0x9a958c;
      blaze.smokeAt = now + (0.62 - harm * 0.36) / Math.max(0.4, amount);
      this.add({ layer: 'air', picture: `puff${Math.floor(now * 10) % 3}`, x: x + dx, y, z: -dy + (dark ? 18 : 6), vx: 9, vz: 26 + harm * 14, life: 2.3 + harm, size: 0.2, grow: 0.85 + harm * 0.6, color: tone, alpha: 0.5 + harm * 0.25, fadeIn: 0.12, fadeOut: 0.75, angle: now % 6, spin: still ? 0 : 0.25 }, now);
      if (dark) for (let i = 0; i < 2 * amount; i++) this.add({ layer: 'glow', picture: 'core', x: x + dx + (noise(Math.floor(now * 20), i) - 0.5) * 14, y, z: -dy + 8, vx: 10 + i * 5, vz: 44 + noise(Math.floor(now * 20), i + 9) * 30, life: 1.1, size: 0.3, grow: 0.1, color: ghostly ? 0x8dffe0 : 0xffa64a, fadeOut: 0.6, extra: true }, now);
    }
    if (lit && now >= blaze.lightAt) {
      // Overlapping pools of light make a calm flicker.
      blaze.lightAt = now + 0.55;
      const power = 0.2 + lit * 0.09, color = ghostly ? 0x54e8c4 : 0xff7a28;
      this.add({ layer: 'floor', picture: 'pool', x, y: y + 4, life: 1.5, size: 1.35 + lit * 0.22, color, alpha: power + (noise(Math.floor(now * 9), building.id) - 0.5) * 0.12, fadeIn: 0.45, fadeOut: 0.5 }, now);
      const [dx, dy] = spots[Math.floor(now * 3) % lit];
      this.add({ layer: 'glow', picture: 'dot', x: x + dx, y: y + dy - 10, life: 1.4, size: 1.1 + lit * 0.12, color, alpha: 0.3, fadeIn: 0.45, fadeOut: 0.5, extra: true }, now);
    }
  }

  /** Picks places on the picture itself, once for each building. */
  private blaze(building: Entity, x: number, y: number): Blaze | null {
    const known = this.blazes.get(building.id);
    if (known) return known;
    const key = `entity:${building.id}`, top = this.art.top(key);
    if (top === null) return null;
    const tall = y - top, spots: [number, number][] = [];
    for (let i = 0; i < 40 && spots.length < FIRES_BELOW.length; i++) {
      const dx = (noise(building.id, i) - 0.5) * tall * 1.1, dy = -tall * (0.2 + noise(building.id, i + 60) * 0.55);
      if (spots.some(([ox, oy]) => Math.hypot(ox - dx, oy - dy) < tall * 0.24)) continue;
      // The foot of the fire and its sides must stand on the building.
      if ([[0, 0], [-7, -2], [7, -2]].every(([ax, ay]) => this.art.contains(key, x + dx + ax, y + dy + ay) === true)) spots.push([dx, dy]);
    }
    if (!spots.length) spots.push([0, -tall * 0.4]);
    const blaze = { spots, smokeAt: 0, lightAt: 0 };
    this.blazes.set(building.id, blaze);
    return blaze;
  }
}
