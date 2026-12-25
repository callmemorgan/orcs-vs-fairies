import Phaser from 'phaser';
import type { Vec } from '../../core/types';
import { EFFECT_SHEET, SHEET_SCALE, pictureSize } from './EffectSheet';
import { LAYERS } from './Particles';

/** How a weapon's shot looks on its way. A `beam` and a `bullet` arrive almost at once. */
export type ShotStyle = 'bolt' | 'arrow' | 'bonebolt' | 'harpoon' | 'bullet' | 'beam' | 'orb';
interface Look { speed: number; arc: number; /** Seconds the light of the shot stays after it has arrived. */ linger: number; trail: number; trailAlpha: number }
const LOOKS: Readonly<Record<ShotStyle, Look>> = {
  bolt: { speed: 900, arc: 0.05, linger: 0, trail: 46, trailAlpha: 0.45 },
  arrow: { speed: 780, arc: 0.12, linger: 0, trail: 78, trailAlpha: 0.7 },
  bonebolt: { speed: 760, arc: 0.1, linger: 0, trail: 64, trailAlpha: 0.6 },
  harpoon: { speed: 720, arc: 0.09, linger: 0, trail: 58, trailAlpha: 0.6 },
  bullet: { speed: 2300, arc: 0, linger: 0, trail: 110, trailAlpha: 0.95 },
  beam: { speed: Infinity, arc: 0, linger: 0.26, trail: 0, trailAlpha: 0 },
  orb: { speed: 430, arc: 0.07, linger: 0, trail: 62, trailAlpha: 0.75 },
};
const HEADS: Readonly<Partial<Record<ShotStyle, string>>> = { bolt: 'bolt', arrow: 'arrow', bonebolt: 'bonebolt', harpoon: 'harpoon' };
/** More shots than this at once cannot be told apart. The oldest arrive early. */
export const MAX_SHOTS = 90;

export interface Shot {
  style: ShotStyle;
  from: Vec;
  to: Vec;
  color: number;
  born: number;
  /** Seconds in flight. */
  travel: number;
  /** Called once, when it arrives. */
  hit: () => void;
  arrived?: boolean;
}

export const travelTime = (style: ShotStyle, distance: number): number => Math.max(style === 'beam' ? 0 : 0.05, Math.min(0.75, distance / LOOKS[style].speed));

/** A shell that the match state itself keeps in flight. */
export interface Shell { from: Vec; to: Vec; /** Share of the way, from 0 to 1. */ share: number; seconds: number; color: number; burning: boolean; /** Whether the player sees the ground beneath it. */ seen: (at: Vec) => boolean }

/** The place on a curved flight. `rise` is its height above the ground in the middle. */
export function onArc(from: Vec, to: Vec, share: number, rise: number): Vec {
  return { x: from.x + (to.x - from.x) * share, y: from.y + (to.y - from.y) * share - Math.sin(share * Math.PI) * rise };
}

/** Draws everything that flies: each shot is one picture with a tail behind it. */
export class Shots {
  private live: Shot[] = [];
  private readonly solid: Phaser.GameObjects.Image[] = [];
  private readonly bright: Phaser.GameObjects.Image[] = [];
  private solids = 0;
  private brights = 0;

  constructor(private readonly scene: Phaser.Scene) {}

  get count(): number { return this.live.length; }

  add(shot: Shot): void {
    if (this.live.length >= MAX_SHOTS) this.arrive(this.live.shift()!);
    this.live.push(shot);
  }

  begin(): void { this.solids = this.brights = 0; }

  draw(now: number): void {
    let write = 0;
    const { live } = this;
    this.live = [];
    for (const shot of live) {
      const age = Math.max(0, now - shot.born), { linger } = LOOKS[shot.style];
      if (age >= shot.travel) this.arrive(shot);
      if (age >= shot.travel + linger) continue;
      live[write++] = shot;
      this.show(shot, age);
    }
    live.length = write;
    // Arrivals may have set off new shots.
    this.live = this.live.length ? live.concat(this.live) : live;
  }

  /** Shells leave a line of smoke that hangs where they passed. */
  shell({ from, to, share, seconds, color, burning, seen }: Shell): void {
    const reach = Math.hypot(to.x - from.x, to.y - from.y), rise = 26 + reach * 0.2, at = (t: number) => {
      const place = onArc(from, to, t, rise);
      return { x: place.x, y: place.y - 26 * (1 - t) };
    };
    const ground = (t: number): Vec => ({ x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t });
    const spacing = 15 / Math.max(30, reach), last = Math.floor(share / spacing);
    for (let i = Math.max(1, last - 9); i <= last; i++) {
      const t = i * spacing, age = (share - t) * seconds;
      if (!seen(ground(t))) continue;
      const fade = Math.max(0, 1 - age / 0.75);
      const p = at(t);
      this.solidImage(`puff${i % 3}`, p.x, p.y - age * 8, 0.16 + age * 0.55, i, burning ? 0x6a5d55 : 0xb4aca0, 0.5 * fade * Math.min(1, age * 14));
    }
    if (!seen(ground(share))) return;
    const head = at(share);
    this.solidImage('shell', head.x, head.y, 0.92, share * 9, 0xffffff, 1);
    if (burning) this.brightImage('dot', head.x, head.y, 0.7, 1, 0, color, 0.75);
    else this.brightImage('dot', head.x, head.y, 0.4, 1, 0, color, 0.3);
    // Its shadow tells how high it is.
    const below = ground(share);
    this.solidImage('scorch0', below.x, below.y, 0.17, 0, 0x202020, 0.7);
  }

  /** A beam that gathers strength until it strikes. */
  beam(from: Vec, to: Vec, color: number, power: number): void {
    const length = Math.hypot(to.x - from.x, to.y - from.y), wide = length / pictureSize('beam')[0], angle = Math.atan2(to.y - from.y, to.x - from.x);
    this.brightImage('beam', (from.x + to.x) / 2, (from.y + to.y) / 2, wide, (0.4 + power * 1.5) / wide, angle, color, 0.35 + power * 0.5);
    this.brightImage('beam', (from.x + to.x) / 2, (from.y + to.y) / 2, wide, (0.15 + power * 0.5) / wide, angle, 0xffffff, power);
  }

  end(): void {
    for (let i = this.solids; i < this.solid.length; i++) this.solid[i].setVisible(false);
    for (let i = this.brights; i < this.bright.length; i++) this.bright[i].setVisible(false);
  }

  clear(): void { this.live.length = 0; this.begin(); this.end(); }
  dispose(): void {
    this.live.length = 0;
    for (const image of [...this.solid, ...this.bright]) image.destroy();
    this.solid.length = this.bright.length = 0;
  }

  private arrive(shot: Shot): void {
    if (shot.arrived) return;
    shot.arrived = true;
    shot.hit();
  }

  private show(shot: Shot, age: number): void {
    const { from, to, style, color, travel } = shot, look = LOOKS[style];
    if (style === 'beam') {
      const glow = Math.max(0, 1 - age / look.linger), length = Math.hypot(to.x - from.x, to.y - from.y), angle = Math.atan2(to.y - from.y, to.x - from.x);
      const wide = length / pictureSize('beam')[0], x = (from.x + to.x) / 2, y = (from.y + to.y) / 2;
      this.brightImage('beam', x, y, wide, 1.5 * (0.5 + glow * 0.5) / wide, angle, color, 0.8 * glow);
      this.brightImage('beam', x, y, wide, 0.55 / wide, angle, 0xffffff, glow);
      return;
    }
    const share = Math.min(1, age / travel), distance = Math.hypot(to.x - from.x, to.y - from.y) || 1, rise = distance * look.arc;
    const head = onArc(from, to, share, rise), next = onArc(from, to, share + 0.02, rise), angle = Math.atan2(next.y - head.y, next.x - head.x);
    // The tail grows out of the bow and never reaches behind it.
    const tail = Math.min(look.trail, share * distance), wide = tail / pictureSize('trail')[0], back = tail / 2;
    if (tail > 4) this.brightImage('trail', head.x - Math.cos(angle) * back, head.y - Math.sin(angle) * back, wide, (style === 'orb' ? 1.7 : style === 'bullet' ? 0.6 : 0.8) / wide, angle, color, look.trailAlpha);
    const picture = HEADS[style];
    if (picture) this.solidImage(picture, head.x, head.y, 1, angle, 0xffffff, 1);
    if (style !== 'orb') return;
    this.brightImage('dot', head.x, head.y, 0.62, 1, 0, color, 0.95);
    this.brightImage('star', head.x, head.y, 0.62, 1, age * 5, 0xffffff, 0.9);
  }

  private solidImage(picture: string, x: number, y: number, size: number, angle: number, color: number, alpha: number): void {
    const image = this.solid[this.solids] ??= this.scene.add.image(0, 0, EFFECT_SHEET).setDepth(LAYERS.air.depth);
    this.solids++;
    this.place(image, picture, x, y, size, 1, angle, color, alpha);
  }
  private brightImage(picture: string, x: number, y: number, size: number, squash: number, angle: number, color: number, alpha: number): void {
    const image = this.bright[this.brights] ??= this.scene.add.image(0, 0, EFFECT_SHEET).setDepth(LAYERS.glow.depth).setBlendMode(Phaser.BlendModes.ADD);
    this.brights++;
    this.place(image, picture, x, y, size, squash, angle, color, alpha);
  }
  private place(image: Phaser.GameObjects.Image, picture: string, x: number, y: number, size: number, squash: number, angle: number, color: number, alpha: number): void {
    if (image.frame.name !== picture) image.setFrame(picture);
    image.setVisible(true).setPosition(x, y).setScale(size * SHEET_SCALE, size * squash * SHEET_SCALE).setTint(color).setAlpha(alpha);
    image.rotation = angle;
  }
}
