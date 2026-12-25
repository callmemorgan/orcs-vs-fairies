import type Phaser from 'phaser';
import { noise } from './EffectSheet';

/** How a sprite stood just before it fell. `left` to `right` and `top` hold the object within its picture, `foot` is the middle of its base. */
export interface Standing { texture: string; frame: string | undefined; x: number; y: number; originX: number; originY: number; scale: number; depth: number; top: number; foot: number; middle: number; width: number }
interface Column { image: Phaser.GameObjects.Image; left: number; wide: number; ground: number; wait: number }
interface Ruin { standing: Standing; born: number; columns: Column[] }

const COLUMNS = 28, GRAVITY = 520, STAGGER = 0.3;
export const CRUMBLE_SECONDS = 1.15;
/** Buildings that fall at the same moment. Any more only vanish in their dust. */
const MAX_RUINS = 8;

/** Where the ground meets a building with this half width, below the middle of its base: the two near sides of a diamond. */
export const groundBelow = (aside: number, half: number): number => Math.max(0, (half - Math.abs(aside)) / 2);
/** How far a column has sunk after it gave way. */
export const sunk = (seconds: number): number => seconds <= 0 ? 0 : GRAVITY * seconds * seconds / 2 + 16 * seconds;

/** Lets the picture of a building sink into its own dust, in upright strips that give way one after another. */
export class Crumble {
  private readonly ruins: Ruin[] = [];
  constructor(private readonly scene: Phaser.Scene) {}

  /** `half` is half the width of the building's base in world pixels. */
  add(standing: Standing, half: number, seed: number, now: number): void {
    if (this.ruins.length >= MAX_RUINS) return;
    const { middle, foot, scale } = standing, reach = Math.min(middle, standing.width - middle, half / scale + 14), wide = reach * 2 / COLUMNS;
    const columns = Array.from({ length: COLUMNS }, (_, i) => ({
      image: this.scene.add.image(standing.x, standing.y, standing.texture, standing.frame).setOrigin(standing.originX, standing.originY).setScale(scale).setDepth(standing.depth + 0.02),
      left: middle - reach + i * wide, wide, ground: foot + groundBelow((i + 0.5) * wide - reach, half / scale) * 0.86 - 2, wait: noise(seed, i >> 1) * STAGGER,
    }));
    this.ruins.push({ standing, born: now, columns });
  }

  draw(now: number): void {
    for (let i = this.ruins.length - 1; i >= 0; i--) {
      const { standing, born, columns } = this.ruins[i], age = Math.max(0, now - born);
      if (age >= CRUMBLE_SECONDS) { this.remove(i); continue; }
      for (const { image, left, wide, ground, wait } of columns) {
        const drop = sunk(age - wait) / standing.scale, rest = ground - standing.top - drop;
        if (rest <= 1) { image.setVisible(false); continue; }
        // Whatever has sunk below the ground is cut off there.
        image.setCrop(left, standing.top, wide + 0.4, rest);
        image.setPosition(standing.x + Math.sin(age * 55) * 1.2 * Math.min(1, age * 8), standing.y + drop * standing.scale);
      }
    }
  }

  clear(): void { while (this.ruins.length) this.remove(0); }
  private remove(index: number): void { for (const { image } of this.ruins.splice(index, 1)[0].columns) image.destroy(); }
}
