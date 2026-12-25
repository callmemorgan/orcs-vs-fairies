import type Phaser from 'phaser';
import type { Vec } from '../core/types';

export type ShotStyle = 'arrow' | 'orb' | 'beam' | 'heavy';
type Effect = { born: number; life: number } & (
  | { kind: 'shot'; style: ShotStyle; from: Vec; to: Vec; color: number }
  | { kind: 'spark' | 'dust' | 'collapse' | 'blast' | 'complete' | 'target'; at: Vec; color: number; size: number; seed: number }
);

/** Keeps a huge battle from drawing more effects than anyone can read. */
const MAX_EFFECTS = 180;
const SPARK_LIFE = .2;

/** Phaser draws every circle with 100 corners. A battle has hundreds of small ones, which look round with far fewer. */
const corners = (radius: number) => Math.max(8, Math.min(32, Math.ceil(5 + radius * 1.1)));
const disc = (g: Phaser.GameObjects.Graphics, x: number, y: number, radius: number) => g.fillEllipse(x, y, radius * 2, radius * 2, corners(radius));

const easeOut = (t: number) => 1 - (1 - t) * (1 - t);

/**
 * Short-lived battle feedback in projected world pixels. Times are simulation
 * seconds, so effects freeze with the match. Nothing here changes the match.
 */
export class CombatEffects {
  private effects: Effect[] = [];
  private seed = 0;

  get count(): number { return this.effects.length; }
  clear(): void { this.effects = []; }

  shot(from: Vec, to: Vec, style: ShotStyle, color: number, now: number): void {
    const distance = Math.hypot(to.x - from.x, to.y - from.y);
    const life = style === 'beam' ? .2 : style === 'heavy' ? .38 : Math.max(.1, Math.min(.3, distance / 950));
    this.add({ kind: 'shot', style, from, to, color, born: now, life: life + SPARK_LIFE });
  }
  /** A weapon connects at close range. */
  spark(at: Vec, color: number, now: number): void { this.burst('spark', at, color, 1, SPARK_LIFE, now); }
  /** A unit falls. */
  dust(at: Vec, now: number): void { this.burst('dust', at, 0xb9a888, 1, .7, now); }
  /** A building falls. */
  collapse(at: Vec, size: number, now: number): void { this.burst('collapse', at, 0xa79a84, size, 1.5, now); }
  /** A siege shell lands. */
  blast(at: Vec, size: number, now: number): void { this.burst('blast', at, 0xffc27a, size, .55, now); }
  /** Construction finishes. */
  complete(at: Vec, size: number, color: number, now: number): void { this.burst('complete', at, color, size, 1.1, now); }
  /** The player ordered something done to this target. */
  target(at: Vec, size: number, color: number, now: number): void { this.burst('target', at, color, size, .6, now); }

  private burst(kind: Exclude<Effect['kind'], 'shot'>, at: Vec, color: number, size: number, life: number, now: number): void {
    this.add({ kind, at, color, size, life, born: now, seed: this.seed = (this.seed * 7 + 3) % 97 });
  }
  private add(effect: Effect): void {
    if (this.effects.length >= MAX_EFFECTS) this.effects.shift();
    this.effects.push(effect);
  }

  draw(g: Phaser.GameObjects.Graphics, now: number, inView: (x: number, y: number) => boolean): void {
    let write = 0;
    for (const effect of this.effects) {
      const age = now - effect.born;
      if (age >= effect.life || age < 0) continue;
      this.effects[write++] = effect;
      if (effect.kind === 'shot') {
        if (inView(effect.from.x, effect.from.y) || inView(effect.to.x, effect.to.y)) drawShot(g, effect, age);
      } else if (inView(effect.at.x, effect.at.y)) drawBurst(g, effect, age / effect.life);
    }
    this.effects.length = write;
  }
}

function drawShot(g: Phaser.GameObjects.Graphics, shot: Extract<Effect, { kind: 'shot' }>, age: number): void {
  const travel = shot.life - SPARK_LIFE, t = age / travel;
  const { from, to, color, style } = shot;
  if (t >= 1) { drawSpark(g, to, color, (age - travel) / SPARK_LIFE, style === 'heavy' ? 1.7 : 1, 0); return; }
  if (style === 'beam') {
    g.lineStyle(5, color, .35 * (1 - t)).lineBetween(from.x, from.y, to.x, to.y);
    g.lineStyle(1.8, 0xffffff, .95 * (1 - t)).lineBetween(from.x, from.y, to.x, to.y);
    return;
  }
  const arc = style === 'heavy' ? 26 : style === 'orb' ? 5 : 9;
  const point = (at: number) => ({ x: from.x + (to.x - from.x) * at, y: from.y + (to.y - from.y) * at - Math.sin(at * Math.PI) * arc });
  const head = point(t);
  if (style === 'arrow') {
    const length = Math.hypot(to.x - from.x, to.y - from.y) || 1, tail = point(Math.max(0, t - 15 / length)), wake = point(Math.max(0, t - 42 / length));
    g.lineStyle(1.5, color, .4).lineBetween(wake.x, wake.y, tail.x, tail.y);
    g.lineStyle(4, 0x1a1c1a, .75).lineBetween(tail.x, tail.y, head.x, head.y);
    g.lineStyle(2, 0xf7ecd0, 1).lineBetween(tail.x, tail.y, head.x, head.y);
    return;
  }
  for (let step = 3; step > 0; step--) {
    const trail = point(Math.max(0, t - step * .07));
    disc(g.fillStyle(style === 'heavy' ? 0x6f675c : color, .32 - step * .07), trail.x, trail.y, style === 'heavy' ? 5 : 4);
  }
  if (style === 'heavy') {
    disc(g.fillStyle(0x24211e, 1), head.x, head.y, 4.5);
    disc(g.fillStyle(0xffb763, 1), head.x - 1, head.y - 1, 2);
  } else {
    disc(g.fillStyle(color, .45), head.x, head.y, 6);
    disc(g.fillStyle(0xffffff, .95), head.x, head.y, 2.5);
  }
}

function drawSpark(g: Phaser.GameObjects.Graphics, at: Vec, color: number, t: number, size: number, seed: number): void {
  const reach = (4 + easeOut(t) * 11) * size, fade = 1 - t;
  if (t < .45) disc(g.fillStyle(0xffffff, .75 * (1 - t / .45)), at.x, at.y, 5.5 * size);
  g.lineStyle(2 * size, 0xfff3cf, fade);
  for (let i = 0; i < 5; i++) {
    const angle = seed + i * 1.257, x = Math.cos(angle), y = Math.sin(angle) * .8;
    g.lineBetween(at.x + x * reach * .5, at.y + y * reach * .5, at.x + x * reach, at.y + y * reach);
  }
  g.lineStyle(1.5, color, fade * .8).strokeEllipse(at.x, at.y, reach * 1.4, reach * 1.4, corners(reach * .7));
}

function drawPuffs(g: Phaser.GameObjects.Graphics, at: Vec, color: number, t: number, count: number, spread: number, radius: number, seed: number): void {
  for (let i = 0; i < count; i++) {
    const angle = seed + i * 6.283 / count, out = spread * easeOut(t) * (.65 + (i * 37 + seed) % 10 / 28);
    disc(g.fillStyle(color, .4 * (1 - t)), at.x + Math.cos(angle) * out, at.y + Math.sin(angle) * out * .5 - t * radius * 1.4, radius * (.55 + t * .6));
  }
}

function drawBurst(g: Phaser.GameObjects.Graphics, burst: Exclude<Effect, { kind: 'shot' }>, t: number): void {
  const { at, color, size, seed } = burst;
  switch (burst.kind) {
    case 'spark': drawSpark(g, at, color, t, size, seed); return;
    case 'dust': drawPuffs(g, at, color, t, 6, 17, 7, seed); return;
    case 'collapse':
      drawPuffs(g, at, color, t, 14, 30 * size, 17, seed);
      if (t < .35) drawPuffs(g, { x: at.x, y: at.y - 14 * size }, 0xffb45e, t / .35, 7, 16 * size, 10, seed + 1);
      return;
    case 'blast':
      if (t < .4) g.fillStyle(0xfff0c4, .85 * (1 - t / .4)).fillEllipse(at.x, at.y - 6, size * (.5 + t), size * (.35 + t * .5));
      g.lineStyle(3, color, 1 - t).strokeEllipse(at.x, at.y, size * (.4 + easeOut(t)), size * (.2 + easeOut(t) * .5));
      drawPuffs(g, at, 0x8d7c68, t, 9, size * .55, 11, seed);
      return;
    case 'complete': {
      const width = size * 64 * (.55 + .6 * easeOut(t));
      g.lineStyle(3, color, 1 - t).strokeEllipse(at.x, at.y, width, width / 2);
      for (let i = 0; i < 9; i++) {
        const x = at.x + Math.cos(seed + i * .7) * size * 26, y = at.y + Math.sin(seed + i * .7) * size * 13 - easeOut(t) * (34 + i * 5);
        disc(g.fillStyle(0xfff0bd, .9 * (1 - t)), x, y, 2.2);
      }
      return;
    }
    case 'target': {
      // Two quick blinks around the thing that was clicked.
      const blink = Math.abs(Math.cos(t * Math.PI * 2));
      g.lineStyle(3, color, blink * (1 - t * .5)).strokeEllipse(at.x, at.y + 2, size, size / 2);
    }
  }
}
