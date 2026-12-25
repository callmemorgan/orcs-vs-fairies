import type Phaser from 'phaser';
import type { Vec } from '../core/types';

interface Effect { kind: 'complete' | 'target'; at: Vec; color: number; size: number; seed: number; born: number; life: number }

/** Keeps a huge match from drawing more signals than anyone can read. */
const MAX_EFFECTS = 60;

/** Phaser draws every circle with 100 corners. A battle has hundreds of small ones, which look round with far fewer. */
const corners = (radius: number) => Math.max(8, Math.min(32, Math.ceil(5 + radius * 1.1)));
const disc = (g: Phaser.GameObjects.Graphics, x: number, y: number, radius: number) => g.fillEllipse(x, y, radius * 2, radius * 2, corners(radius));

const easeOut = (t: number) => 1 - (1 - t) * (1 - t);

/**
 * Answers to the player's own orders, above the fog and every unit. Times are simulation seconds, so they
 * freeze with the match. Everything that belongs to the battle itself is drawn by effects/Spectacle.ts.
 */
export class CombatEffects {
  private effects: Effect[] = [];
  private seed = 0;

  get count(): number { return this.effects.length; }
  clear(): void { this.effects = []; }

  /** Construction finishes. */
  complete(at: Vec, size: number, color: number, now: number): void { this.add('complete', at, color, size, 1.1, now); }
  /** The player ordered something done to this target. */
  target(at: Vec, size: number, color: number, now: number): void { this.add('target', at, color, size, .6, now); }

  private add(kind: Effect['kind'], at: Vec, color: number, size: number, life: number, now: number): void {
    if (this.effects.length >= MAX_EFFECTS) this.effects.shift();
    this.effects.push({ kind, at, color, size, life, born: now, seed: this.seed = (this.seed * 7 + 3) % 97 });
  }

  draw(g: Phaser.GameObjects.Graphics, now: number, inView: (x: number, y: number) => boolean): void {
    let write = 0;
    for (const effect of this.effects) {
      const age = now - effect.born;
      if (age >= effect.life || age < 0) continue;
      this.effects[write++] = effect;
      if (inView(effect.at.x, effect.at.y)) drawEffect(g, effect, age / effect.life);
    }
    this.effects.length = write;
  }
}

function drawEffect(g: Phaser.GameObjects.Graphics, { kind, at, color, size, seed }: Effect, t: number): void {
  if (kind === 'target') {
    // Two quick blinks around the thing that was clicked.
    const blink = Math.abs(Math.cos(t * Math.PI * 2));
    g.lineStyle(3, color, blink * (1 - t * .5)).strokeEllipse(at.x, at.y + 2, size, size / 2);
    return;
  }
  const width = size * 64 * (.55 + .6 * easeOut(t));
  g.lineStyle(3, color, 1 - t).strokeEllipse(at.x, at.y, width, width / 2);
  for (let i = 0; i < 9; i++) {
    const x = at.x + Math.cos(seed + i * .7) * size * 26, y = at.y + Math.sin(seed + i * .7) * size * 13 - easeOut(t) * (34 + i * 5);
    disc(g.fillStyle(0xfff0bd, .9 * (1 - t)), x, y, 2.2);
  }
}
