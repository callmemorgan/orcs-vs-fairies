import Phaser from 'phaser';
import { EFFECT_SHEET, SHEET_SCALE } from './EffectSheet';

/**
 * Where a particle is drawn. All of them lie under the fog, the health bars and every badge.
 * Each layer has one fixed depth, so that moving particles never make the scene sort itself again.
 */
export const LAYERS = {
  /** Scorched and trampled ground. */
  mark: { depth: -60, light: false },
  rubble: { depth: -44, light: false },
  /** Light that falls on the ground, beneath units and shadows. */
  floor: { depth: -40, light: true },
  /** Dust around the feet, below ownership marks and sprites. */
  low: { depth: 0.05, light: false },
  /** Smoke, debris and projectiles above the battlefield. */
  air: { depth: 99996, light: false },
  /** Sparks and magic. Above the night, so that they glow in it. */
  glow: { depth: 99998.8, light: true },
} as const;
export type Layer = keyof typeof LAYERS;

export interface Spec {
  layer: Layer;
  picture: string;
  /** World pixels: the place on the ground under the particle. */
  x: number;
  y: number;
  /** Height above that place, and its speed. */
  z?: number;
  vz?: number;
  gravity?: number;
  /** Speed on the ground, in world pixels per second, and how quickly it is lost. */
  vx?: number;
  vy?: number;
  drag?: number;
  /** Seconds until it appears, and how long it then lasts. */
  delay?: number;
  life: number;
  size?: number;
  /** Size at the end of its life. */
  grow?: number;
  /** Height relative to width. */
  squash?: number;
  color?: number;
  alpha?: number;
  /** Shares of its life spent on appearing and on fading. */
  fadeIn?: number;
  fadeOut?: number;
  angle?: number;
  spin?: number;
  /** Turns the picture along its flight. */
  along?: boolean;
  /** Pictures that follow each other: the name without its number, how many, and how many a second. */
  frames?: readonly [string, number, number];
  /** Decoration that may be left out when there is too much to draw. */
  extra?: boolean;
}

interface Particle extends Required<Omit<Spec, 'delay' | 'extra' | 'frames'>> {
  born: number;
  /** When it reaches the ground. */
  lands: number;
  frames?: Spec['frames'];
  frame: string;
  image: Phaser.GameObjects.Image | null;
}

export interface View { left: number; right: number; top: number; bottom: number }
/** A paused match shows the last whole step, up to one step before the newest particles. */
const STEP = 0.06;

export function landing(z: number, vz: number, gravity: number): number {
  return gravity > 0 ? (vz + Math.sqrt(vz * vz + 2 * gravity * z)) / gravity : Infinity;
}

/**
 * Short-lived pictures from one sheet. Where each one is follows from its age in match time alone, so
 * they stand still in a pause and keep up with any playback speed. Images are reused, never destroyed.
 */
export class Particles {
  /** The most that may live at once. Decoration stops earlier. */
  limit = 700;
  /** Whether a new particle replaces the oldest one when there is no room. */
  recycles = false;
  private live: Particle[] = [];
  private readonly spare: Particle[] = [];
  private readonly images = new Map<Layer, Phaser.GameObjects.Image[]>();

  constructor(private readonly scene: Phaser.Scene) {}

  get count(): number { return this.live.length; }

  add(spec: Spec, now: number): boolean {
    if (this.live.length >= (spec.extra ? this.limit * 0.6 : this.limit)) {
      if (!this.recycles) return false;
      const oldest = this.live.shift()!;
      this.release(oldest);
      this.spare.push(oldest);
    }
    const particle = this.spare.pop() ?? {} as Particle, size = spec.size ?? 1, delay = spec.delay ?? 0;
    particle.layer = spec.layer; particle.picture = spec.picture; particle.x = spec.x; particle.y = spec.y;
    particle.z = spec.z ?? 0; particle.vz = spec.vz ?? 0; particle.gravity = spec.gravity ?? 0;
    particle.vx = spec.vx ?? 0; particle.vy = spec.vy ?? 0; particle.drag = spec.drag ?? 0;
    particle.life = spec.life; particle.size = size; particle.grow = spec.grow ?? size; particle.squash = spec.squash ?? 1;
    particle.color = spec.color ?? 0xffffff; particle.alpha = spec.alpha ?? 1; particle.fadeIn = spec.fadeIn ?? 0; particle.fadeOut = spec.fadeOut ?? 0.5;
    particle.angle = spec.angle ?? 0; particle.spin = spec.spin ?? 0; particle.along = spec.along ?? false;
    particle.frames = spec.frames; particle.frame = spec.picture; particle.image = null;
    particle.born = now + delay;
    particle.lands = landing(particle.z, particle.vz, particle.gravity);
    this.live.push(particle);
    return true;
  }

  draw(now: number, view: View): void {
    let write = 0;
    for (const p of this.live) {
      const age = now - p.born;
      if (age >= p.life) { this.release(p); this.spare.push(p); continue; }
      this.live[write++] = p;
      if (age < -STEP) { this.release(p); continue; }
      this.show(p, Math.max(0, age), view);
    }
    this.live.length = write;
  }

  clear(): void {
    for (const p of this.live) { this.release(p); this.spare.push(p); }
    this.live.length = 0;
  }

  dispose(): void {
    this.clear();
    for (const images of this.images.values()) for (const image of images) image.destroy();
    this.images.clear();
    this.spare.length = 0;
  }

  private release(p: Particle): void {
    if (!p.image) return;
    this.images.get(p.layer)!.push(p.image.setVisible(false));
    p.image = null;
  }

  private show(p: Particle, age: number, view: View): void {
    const share = age / p.life, moving = Math.min(age, p.lands);
    const run = p.drag > 0 ? (1 - Math.exp(-p.drag * moving)) / p.drag : moving;
    const x = p.x + p.vx * run, z = moving < p.lands ? p.z + p.vz * moving - p.gravity * moving * moving / 2 : 0, y = p.y + p.vy * run - z;
    if (x < view.left || x > view.right || y < view.top || y > view.bottom) { this.release(p); return; }
    const alpha = p.alpha * (p.fadeIn > 0 ? Math.min(1, share / p.fadeIn) : 1) * (p.fadeOut > 0 ? Math.min(1, (1 - share) / p.fadeOut) : 1);
    let { image } = p;
    if (!image) {
      image = this.images.get(p.layer)?.pop() ?? this.make(p.layer);
      p.image = image.setVisible(true).setFrame(p.picture).setTint(p.color);
      p.frame = p.picture;
    }
    if (p.frames) {
      const [name, count, rate] = p.frames, frame = `${name}${Math.floor(age * rate + p.angle * 7) % count}`;
      if (frame !== p.frame) { image.setFrame(frame); p.frame = frame; }
    }
    // Growth slows down, as smoke and shock waves do.
    const size = (p.size + (p.grow - p.size) * (1 - (1 - share) * (1 - share))) * SHEET_SCALE;
    image.x = x;
    image.y = y;
    image.setScale(size, size * p.squash);
    image.setAlpha(alpha);
    if (p.along) {
      const pull = p.drag > 0 ? Math.exp(-p.drag * moving) : 1;
      image.rotation = Math.atan2(p.vy * pull - (p.vz - p.gravity * moving), p.vx * pull);
    } else if (!p.frames) image.rotation = p.angle + p.spin * moving;
    else image.rotation = 0;
  }

  private make(layer: Layer): Phaser.GameObjects.Image {
    if (!this.images.has(layer)) this.images.set(layer, []);
    const image = this.scene.add.image(0, 0, EFFECT_SHEET).setDepth(LAYERS[layer].depth);
    return LAYERS[layer].light ? image.setBlendMode(Phaser.BlendModes.ADD) : image;
  }
}
