import type Phaser from 'phaser';
import { ABILITIES, SPECIALIST_TECH } from '../../core/content';
import { buildingFor, unitFor } from '../../core/content-registry';
import { terrainAt } from '../../core/maps';
import type { Entity, FactionId, GameEvent, GameState, Side, TerrainKind, Vec } from '../../core/types';
import type ArtRuntime from '../ArtRuntime';
import { BuildingFires } from './BuildingFires';
import { Crumble } from './Crumble';
import { effectSheet, noise } from './EffectSheet';
import { EFFECT_LEVELS, EffectGovernor, FlashLimit, effectLevel, type EffectLevel, type EffectPreferences } from './EffectQuality';
import { Particles, type Spec, type View } from './Particles';
import { Shots, travelTime, type ShotStyle } from './Shots';

/** What a faction's weapons and magic look like, and what breaks off its troops. */
interface Look { shot: ShotStyle; trail: number; magic: number; spark: number; debris: readonly string[]; debrisColor?: readonly number[] }
export const LOOKS: Readonly<Record<string, Look>> = {
  orcs: { shot: 'bolt', trail: 0xffb27a, magic: 0xff7a3a, spark: 0xffc070, debris: ['shard', 'splinter'] },
  fairies: { shot: 'arrow', trail: 0x9ff7dc, magic: 0x8ff0d8, spark: 0xd6ffe6, debris: ['petal'], debrisColor: [0xf3b8ea, 0xb6f0c8, 0xd9b8ff, 0xfff0b0] },
  dwarves: { shot: 'bullet', trail: 0xffe2a0, magic: 0xffc65a, spark: 0xffd98a, debris: ['shard', 'stone'] },
  undead: { shot: 'bonebolt', trail: 0x8df5df, magic: 0x7ce9e0, spark: 0xb8fff0, debris: ['bone', 'bone', 'skull'] },
  tideborn: { shot: 'harpoon', trail: 0xa8f2f4, magic: 0x5fd8e6, spark: 0xd2fbff, debris: ['drop', 'shard'], debrisColor: [0xa9eef4, 0xf2b9a0] },
  automata: { shot: 'beam', trail: 0xd3b0ff, magic: 0xb98cff, spark: 0xe7d2ff, debris: ['gear', 'shard'] },
};
const PLAIN = LOOKS.orcs;

/** The color and density of what feet throw up. */
const DUST: Readonly<Partial<Record<TerrainKind, readonly [number, number]>>> = {
  road: [0xcdb98f, 0.34], sand: [0xe6cf9a, 0.4], mud: [0x8a7253, 0.3], grass: [0xa9a583, 0.2], forest: [0x8f9470, 0.2], snow: [0xf2f8ff, 0.5], rock: [0xb6b4aa, 0.26], ice: [0xe4f4ff, 0.3], bridge: [0xc0a884, 0.16],
};
/** Lasting marks at once. New ones replace the oldest. */
const MARKS = 100;
/** A longer step than this in match time is a jump, and what came before it is over. */
const JUMP = 2.5;
const BIRDS_EVERY = 18;
/** Real milliseconds before the same body may light up again. */
const BLINK = 420;

export interface SpectacleFrame {
  state: GameState;
  level: number;
  side: Side;
  /** Match time of the picture, in seconds. */
  now: number;
  /** Everything the player can see, and where it is drawn. */
  shown: readonly Entity[];
  at: ReadonlyMap<number, { x: number; y: number; wx: number; wy: number }>;
  view: View | null;
  sees: (place: Vec) => boolean;
  project: (x: number, y: number) => Vec;
  unproject: (x: number, y: number) => Vec;
}

/**
 * Everything short-lived that a battle throws up: shots, sparks, debris, dust, smoke, fire and magic. It learns of
 * events only when the player sees them, draws under the fog, and never changes the match.
 */
export class Spectacle {
  readonly governor = new EffectGovernor();
  private readonly ready: boolean;
  private readonly particles: Particles;
  private readonly marks: Particles;
  private readonly shots: Shots;
  private readonly fires: BuildingFires;
  private readonly crumble: Crumble;
  private readonly flashes = new FlashLimit();
  private readonly steps = new Map<number, { x: number; y: number; foot: number }>();
  private readonly struck = new Map<number, { born: number; real: number; dx: number; dy: number; glow: number }>();
  private readonly aimed = new Map<number, { point: Vec; born: number }>();
  /** When each unit's ability is ready again and in which picture it was last seen, and when it was last shown being used. */
  private readonly readyAt = new Map<number, { ready: number; seen: number }>();
  private picture = 0;
  private readonly shownCasts = new Map<number, number>();
  private frame?: SpectacleFrame;
  private seed = 1;
  private drawnAt = 0;
  private everyone = false;
  private birdsAt = -Infinity;
  private shakenAt = -Infinity;

  constructor(private readonly scene: Phaser.Scene, private readonly art: ArtRuntime, private readonly settings: EffectPreferences, private readonly still: boolean) {
    this.ready = effectSheet(scene) && typeof scene.add?.image === 'function';
    this.particles = new Particles(scene);
    this.marks = new Particles(scene);
    this.marks.limit = MARKS;
    this.marks.recycles = true;
    this.shots = new Shots(scene);
    this.crumble = new Crumble(scene);
    this.fires = new BuildingFires(art, (spec, now) => this.particles.add(spec, now));
  }

  /** What is being drawn, for tests and measurements. */
  get status() { return { level: this.level, particles: this.particles.count, marks: this.marks.count, shots: this.shots.count, fires: this.fires.count }; }
  get level(): EffectLevel { return effectLevel(this.settings.value.detail, this.governor); }

  clear(): void {
    this.particles.clear();
    this.marks.clear();
    this.shots.clear();
    this.fires.clear();
    this.crumble.clear();
    this.steps.clear();
    this.struck.clear();
    this.aimed.clear();
    this.readyAt.clear();
    this.shownCasts.clear();
    this.frame = undefined;
    this.birdsAt = this.shakenAt = -Infinity;
  }
  dispose(): void {
    this.clear();
    this.particles.dispose();
    this.marks.dispose();
    this.shots.dispose();
  }

  /** Call once per frame, after the units are placed and before the art runtime ends its frame. */
  draw(frame: SpectacleFrame): void {
    if (!this.ready || !frame.view) return;
    const last = this.frame;
    // Effects belong to one view of one stretch of the match. A replay may follow another player without changing what it sees.
    const { visible } = frame.state, everyone = visible.length > 1 && visible[0] === visible[1];
    if (last && (last.level !== frame.level || everyone !== this.everyone || last.side !== frame.side && !everyone || frame.now < last.now - 0.25 || frame.now > last.now + JUMP)) this.clear();
    this.everyone = everyone;
    this.frame = frame;
    const real = performance.now();
    this.governor.record(real - this.drawnAt);
    this.drawnAt = real;
    this.particles.limit = EFFECT_LEVELS[this.level].limit;
    const { now, view } = frame, moved = !!last && now > last.now;
    if (moved) {
      this.march(frame);
      this.casts(frame);
      this.afflictions(frame, now - last.now);
    }
    this.fires.draw(frame, this.amount, this.still);
    this.react(now);
    this.crumble.draw(now);
    this.shots.begin();
    this.shots.draw(now);
    this.shells(frame);
    this.shots.end();
    this.marks.draw(now, view);
    this.particles.draw(now, view);
  }

  /** The place an ability of the player's own was aimed at. The match reports only who used it. */
  aim(ids: readonly number[], point: Vec): void { for (const id of ids) this.aimed.set(id, { point, born: this.frame?.now ?? 0 }); }

  /** A weapon connects. `from` and `to` are on the bodies, in world pixels. */
  attack(source: Entity, target: Entity, from: Vec, to: Vec, now: number): void {
    if (!this.ready || !this.near(to) && !this.near(from)) return;
    const { state } = this.frame!, look = this.look(source, state), definition = source.kind === 'unit' ? unitFor(state, source) : undefined;
    // Shells fly on their own; their hits are part of the explosion.
    const shelled = source.role === 'siege' || !!source.factionState?.artillery, angle = Math.atan2(to.y - from.y, to.x - from.x);
    if (shelled) { this.recoil(target, angle, now, 1); return; }
    if (source.kind === 'unit' && (definition?.range ?? 0) <= 3) { this.strike(source, target, look, to, angle, now); return; }
    const magic = source.kind === 'unit' && source.role === 'special', heavy = source.kind === 'building';
    const style: ShotStyle = look.shot === 'beam' ? 'beam' : magic || source.definitionId === 'undead-tower' || source.definitionId === 'fairy-tower' ? 'orb' : look.shot;
    const color = magic || style === 'orb' ? look.magic : look.trail;
    this.muzzle(style, look, from, angle, now, heavy);
    this.shots.add({
      style, from, to, color, born: now, travel: travelTime(style, Math.hypot(to.x - from.x, to.y - from.y)),
      hit: () => this.impact(target, style, color, to, angle, now + travelTime(style, Math.hypot(to.x - from.x, to.y - from.y))),
    });
  }

  /** An event the player sees at this place on the ground. */
  event(event: GameEvent, source: Entity | undefined, at: Vec, state: GameState): void {
    if (!this.ready || !this.near(at)) return;
    const now = state.time, { text = '' } = event;
    if (event.type === 'death' && source) {
      if (source.kind === 'building') this.collapse(source, at, state, now);
      else this.fall(source, at, state, now);
    } else if (event.type !== 'ability') return;
    else if (text === 'Siege impact') this.blast(at, now, 1);
    else if (text.endsWith(' impact.')) this.blast(at, now, 1.1, text.slice(0, -8));
    else if (text === 'Siege shell launched' || text === 'Specialist siege shot launched.') { if (source) this.launch(source, state, at, now); }
    else if (text.startsWith('Field repair')) this.mend(at, now);
    else if (source?.kind === 'unit' && (!text || text === ABILITIES[unitFor(state, source).ability as keyof typeof ABILITIES]?.name)) this.cast(source, at, state, now, event.target);
  }

  private get amount(): number { return EFFECT_LEVELS[this.level].amount * (this.still ? 0.45 : 1); }
  private some(count: number): number { return Math.max(1, Math.round(count * this.amount)); }
  private random(): number { return noise(this.seed = (this.seed + 1) % 1e6, 77); }
  private between(low: number, high: number): number { return low + (high - low) * this.random(); }
  private add(spec: Spec, now: number): void { this.particles.add(spec, now); }
  private near({ x, y }: Vec): boolean { const view = this.frame?.view; return !!view && x >= view.left && x <= view.right && y >= view.top && y <= view.bottom; }
  private look(entity: Entity, state: GameState): Look { return LOOKS[entity.definitionFaction ?? state.players[entity.side]?.faction] ?? PLAIN; }
  private ground(at: Vec): TerrainKind | undefined {
    const { state, level, unproject } = this.frame!, p = unproject(at.x, at.y);
    return p.x < 0 || p.y < 0 || p.x >= state.width || p.y >= state.height ? undefined : terrainAt(state, p.x, p.y, level);
  }
  private wet(at: Vec): boolean { const kind = this.ground(at); return kind === 'water' || kind === 'shallows'; }

  /** Bits that fly off, bounce no further than the ground and stay there for a moment. */
  private debris(at: Vec, height: number, look: Look, count: number, force: number, now: number, angle?: number): void {
    for (let i = this.some(count); i > 0; i--) {
      const turn = angle === undefined ? this.random() * Math.PI * 2 : angle + this.between(-0.9, 0.9), speed = this.between(0.35, 1) * force, picture = look.debris[Math.floor(this.random() * look.debris.length)];
      const float = picture === 'petal', colors = look.debrisColor;
      this.add({
        layer: 'air', picture, x: at.x, y: at.y, z: height, vx: Math.cos(turn) * speed, vy: Math.sin(turn) * speed * 0.55, vz: this.between(0.5, 1.1) * force * (float ? 0.8 : 1.15), gravity: float ? 95 : 430, drag: float ? 1.8 : 0.4,
        life: this.between(0.7, 1.25) * (float ? 1.5 : 1), size: this.between(0.7, 1.1), angle: turn, spin: this.still ? 0 : this.between(-11, 11), color: colors && picture !== 'shard' ? colors[Math.floor(this.random() * colors.length)] : 0xffffff, fadeOut: 0.3, extra: i > 2,
      }, now);
    }
  }
  private sparks(at: Vec, color: number, count: number, force: number, now: number, angle?: number): void {
    for (let i = this.some(count); i > 0; i--) {
      const turn = angle === undefined ? this.random() * Math.PI * 2 : angle + this.between(-1, 1), speed = this.between(0.4, 1) * force;
      this.add({ layer: 'glow', picture: 'streak', x: at.x, y: at.y, z: 0, vx: Math.cos(turn) * speed, vy: Math.sin(turn) * speed * 0.8, vz: this.between(0, 60), gravity: 260, drag: 2.6, life: this.between(0.16, 0.36), size: this.between(0.45, 0.85), grow: 0.2, color, along: true, fadeOut: 0.6, extra: i > 3 }, now);
    }
  }
  private smoke(at: Vec, count: number, spread: number, size: number, color: number, alpha: number, now: number, seconds = 1.1): void {
    for (let i = this.some(count); i > 0; i--) {
      const turn = this.random() * Math.PI * 2, speed = this.between(0.3, 1) * spread;
      this.add({ layer: 'air', picture: `puff${i % 3}`, x: at.x, y: at.y, z: this.between(0, 8), vx: Math.cos(turn) * speed, vy: Math.sin(turn) * speed * 0.5, vz: this.between(6, 26), drag: 2.4, life: this.between(0.7, 1.15) * seconds, size: size * 0.4, grow: size * this.between(0.85, 1.3), color, alpha, fadeIn: 0.08, fadeOut: 0.75, angle: turn, spin: this.still ? 0 : this.between(-0.7, 0.7), extra: i > 3 }, now);
    }
  }
  /** Light on the ground that swells and dies away. */
  private shine(at: Vec, color: number, size: number, alpha: number, life: number, now: number): void {
    this.add({ layer: 'floor', picture: 'pool', x: at.x, y: at.y, life, size, grow: size * 1.25, color, alpha, fadeIn: 0.15, fadeOut: 0.8 }, now);
  }
  private mark(at: Vec, picture: string, size: number, alpha: number, life: number, now: number, color = 0xffffff): void {
    this.marks.add({ layer: 'mark', picture, x: at.x, y: at.y, life, size, color, alpha, fadeIn: 0.01, fadeOut: 0.5 }, now);
  }
  private ripple(at: Vec, size: number, now: number): void {
    for (const delay of [0, 0.16]) this.add({ layer: 'floor', picture: 'ring', x: at.x, y: at.y, delay, life: 0.9, size: size * 0.12, grow: size * 0.5, color: 0xd8f6ff, alpha: 0.5, fadeOut: 0.9, extra: delay > 0 }, now);
  }
  /** A whole splash: drops thrown up and rings that run outward. */
  private splash(at: Vec, size: number, now: number): void {
    this.ripple(at, size * 1.6, now);
    for (let i = this.some(9 * size); i > 0; i--) {
      const turn = this.random() * Math.PI * 2, speed = this.between(12, 46) * size;
      this.add({ layer: 'air', picture: 'drop', x: at.x, y: at.y, vx: Math.cos(turn) * speed, vy: Math.sin(turn) * speed * 0.5, vz: this.between(60, 150) * Math.sqrt(size), gravity: 380, life: 0.7, size: this.between(0.6, 1.1), color: 0xd8f6fb, alpha: 0.9, along: true, fadeOut: 0.3, extra: i > 4 }, now);
    }
  }
  /** A bright burst. More than three in a second become a softer glow. */
  private flash(at: Vec, height: number, color: number, size: number, now: number): void {
    const bright = !this.still && this.flashes.allow(performance.now());
    this.add({ layer: 'glow', picture: 'dot', x: at.x, y: at.y, z: height, life: bright ? 0.24 : 0.45, size: size * 0.6, grow: size, color, alpha: bright ? 0.9 : 0.4, fadeIn: bright ? 0 : 0.4, fadeOut: 0.9 }, now);
    if (bright) this.add({ layer: 'glow', picture: 'dot', x: at.x, y: at.y, z: height, life: 0.14, size: size * 0.45, color: 0xfff6dc, alpha: 0.85, fadeOut: 1 }, now);
  }

  /** The body jerks away from the blow and lights up for a moment. */
  private recoil(target: Entity, angle: number, now: number, force: number): void {
    const last = this.struck.get(target.id);
    // A crowd that hits one unit must not make it flicker, and neither must a replay that runs at 8x.
    const real = performance.now();
    if (last && real - last.real < BLINK) return;
    const push = this.still || target.kind === 'building' ? 0 : force * (target.role === 'siege' || target.role === 'cavalry' ? 1.6 : 3.2);
    this.struck.set(target.id, { born: now, real, dx: Math.cos(angle) * push, dy: Math.sin(angle) * push * 0.6, glow: this.still ? 34 : target.kind === 'building' ? 26 : 74 });
  }
  private react(now: number): void {
    const today = performance.now();
    for (const [id, { born, real, dx, dy, glow: most }] of this.struck) {
      const share = (now - born) / 0.2;
      if (share >= 1 || share < -0.5) { if (today - real >= BLINK) this.struck.delete(id); continue; }
      const left = 1 - Math.max(0, share), glow = Math.round(left * most);
      this.art.react(`entity:${id}`, dx * left * left, dy * left * left, glow << 16 | Math.round(glow * 0.86) << 8 | Math.round(glow * 0.66));
    }
  }

  private strike(source: Entity, target: Entity, look: Look, to: Vec, angle: number, now: number): void {
    const at = { x: to.x - Math.cos(angle) * 9, y: to.y - Math.sin(angle) * 7 }, { state } = this.frame!, victim = this.look(target, state), heavy = source.role === 'special' || source.role === 'cavalry';
    if (source.role !== 'worker') {
      this.add({ layer: 'glow', picture: 'slash', x: at.x, y: at.y, vx: Math.cos(angle) * 70, vy: Math.sin(angle) * 50, drag: 6, life: 0.2, size: heavy ? 0.85 : 0.6, grow: heavy ? 1.15 : 0.85, squash: source.id % 2 ? 1 : -1, angle, color: look.spark, alpha: 0.5, fadeOut: 0.8, extra: true }, now);
    }
    this.sparks(at, look.spark, heavy ? 7 : 4, heavy ? 190 : 140, now, angle);
    this.add({ layer: 'glow', picture: 'star', x: at.x, y: at.y, life: 0.15, size: heavy ? 0.6 : 0.4, grow: 0.15, color: 0xfff0cc, alpha: 0.7, angle: this.random() * 3, extra: true }, now);
    if (target.kind === 'building') this.chips(at, now);
    else if (this.random() < 0.55) this.debris({ x: at.x, y: at.y + 16 }, 16, victim, heavy ? 3 : 2, 60, now, angle);
    this.recoil(target, angle, now, heavy ? 1.4 : 1);
    if (heavy) this.smoke({ x: at.x, y: at.y + 20 }, 2, 28, 0.5, 0xc6b795, 0.3, now, 0.7);
  }
  private chips(at: Vec, now: number): void {
    this.debris(at, 4, { ...PLAIN, debris: ['stone', 'splinter', 'splinter'] }, 3, 70, now);
    this.smoke(at, 1, 12, 0.35, 0xbdb3a0, 0.35, now, 0.6);
  }

  private muzzle(style: ShotStyle, look: Look, from: Vec, angle: number, now: number, heavy: boolean): void {
    const at = { x: from.x + Math.cos(angle) * 14, y: from.y + Math.sin(angle) * 10 };
    if (style === 'bullet') {
      this.add({ layer: 'glow', picture: 'dot', x: at.x, y: at.y, life: 0.13, size: heavy ? 0.85 : 0.55, grow: 0.25, color: 0xffb950, alpha: 0.85, fadeOut: 0.9 }, now);
      this.sparks(at, 0xffd98a, 4, 190, now, angle);
      for (let i = this.some(3); i > 0; i--) this.add({ layer: 'air', picture: `puff${i % 3}`, x: at.x, y: at.y, vx: Math.cos(angle) * 34 * i, vy: Math.sin(angle) * 24 * i, vz: 12, drag: 3.2, life: 0.75, size: 0.14, grow: (heavy ? 0.7 : 0.45) + i * 0.05, color: 0xe6e2da, alpha: 0.5, fadeOut: 0.85, extra: i > 1 }, now);
    } else if (style === 'orb' || style === 'beam') {
      this.add({ layer: 'glow', picture: 'dot', x: at.x, y: at.y, life: 0.28, size: 0.3, grow: heavy ? 0.9 : 0.6, color: look.magic, alpha: 0.7, fadeOut: 0.8 }, now);
    }
  }
  private impact(target: Entity, style: ShotStyle, color: number, to: Vec, angle: number, now: number): void {
    if (!this.frame) return;
    const foot = { x: to.x, y: to.y + 18 };
    this.recoil(target, angle, now, style === 'arrow' ? 0.7 : 1);
    if (style === 'orb' || style === 'beam') {
      this.add({ layer: 'glow', picture: 'dot', x: to.x, y: to.y, life: 0.26, size: 0.3, grow: style === 'beam' ? 0.6 : 0.85, color, alpha: 0.6, fadeOut: 0.8 }, now);
      this.add({ layer: 'glow', picture: 'star', x: to.x, y: to.y, life: 0.2, size: 0.7, grow: 0.25, color, alpha: 0.7, spin: 4 }, now);
      this.shine(foot, color, 0.9, 0.5, 0.45, now);
      this.sparks(to, color, 6, 130, now);
      if (style === 'beam') this.sparks(to, 0xffffff, 3, 170, now, angle + Math.PI);
      return;
    }
    this.sparks(to, color, style === 'bullet' ? 5 : 3, 140, now, angle + Math.PI);
    if (target.kind === 'building') { this.chips(to, now); return; }
    this.debris(foot, 18, this.look(target, this.frame.state), 1, 55, now, angle);
    if (style === 'harpoon') this.add({ layer: 'air', picture: 'drop', x: to.x, y: to.y, vx: 20, vz: 60, gravity: 300, life: 0.45, size: 0.9, color: 0xc4f4fa, along: true, extra: true }, now);
  }

  /** The kick of a siege engine as it fires. */
  private launch(source: Entity, state: GameState, at: Vec, now: number): void {
    const look = this.look(source, state), mouth = { x: at.x, y: at.y - 34 }, gun = look === LOOKS.dwarves || look === LOOKS.automata;
    this.shine(at, look.magic, 1.1, 0.45, 0.4, now);
    this.smoke({ x: at.x, y: at.y + 4 }, 5, 58, 0.62, 0xc9bb9d, 0.38, now, 0.9);
    if (gun) { this.flash(mouth, 0, 0xffb046, 1.1, now); this.smoke(mouth, 4, 40, 0.7, 0xd9d4cb, 0.5, now); this.sparks(mouth, 0xffd98a, 6, 210, now); }
    this.recoil(source, Math.PI / 2, now, 0.8);
  }
  /** A shell lands. `payload` is what a specialist loaded. */
  private blast(at: Vec, now: number, size: number, payload = ''): void {
    if (payload === 'beam') {
      this.flash(at, 8, LOOKS.automata.magic, 1.3, now);
      this.shine(at, LOOKS.automata.magic, 1.6, 0.8, 0.6, now);
      this.sparks({ x: at.x, y: at.y - 8 }, 0xe7d2ff, 14, 240, now);
      this.mark(at, 'scorch0', 0.45, 0.7, 16, now);
      return;
    }
    const water = this.wet(at), reach = 1.55 * size;
    if (payload === 'rooting') {
      this.mark(at, 'roots', 1.3, 1, 5, now);
      this.magicRing(at, 0x9ddf6a, reach, 0.9, now);
      this.debris(at, 4, LOOKS.fairies, 14, 120, now);
    } else if (payload === 'flood') {
      this.splash(at, 2, now);
      this.magicRing(at, LOOKS.tideborn.magic, reach, 0.9, now);
      this.mark(at, 'ice', 1.5, 0.4, 6, now, 0x5fb8c8);
    } else if (payload === 'corpse') {
      this.magicRing(at, LOOKS.undead.magic, reach * 1.2, 0.9, now);
      this.debris(at, 6, LOOKS.undead, 14, 170, now);
      this.smoke(at, 8, 85, 1.2, 0x7fc7a8, 0.5, now, 1.4);
    } else {
      this.flash(at, 10, 0xffa040, 2 * size, now);
      this.shine(at, 0xff8a30, 2.1 * size, 0.85, 0.55, now);
      this.sparks({ x: at.x, y: at.y - 6 }, 0xffc46a, 14, 270, now);
    }
    this.add({ layer: 'floor', picture: 'wave', x: at.x, y: at.y, life: 0.42, size: 0.3, grow: reach * 0.9, color: water ? 0xc8f0ff : 0xffdcae, alpha: 0.75, fadeOut: 0.9 }, now);
    if (water) { this.splash(at, 2.2 * size, now); this.shake(1, now); return; }
    // Earth thrown up, and the smoke that follows it.
    this.debris(at, 4, { ...PLAIN, debris: ['stone', 'stone', 'splinter'] }, 12 * size, 165, now);
    this.smoke(at, 9, 105 * size, 1.05, 0xb49f7d, 0.62, now, 1.25);
    this.smoke({ x: at.x, y: at.y - 18 }, 4, 30, 1, 0x6e645a, 0.42, now, 1.4);
    if (!payload || payload === 'incendiary' || payload === 'cannon') this.mark(at, this.random() < 0.5 ? 'scorch0' : 'scorch1', 1.25 * size, 0.95, 38, now);
    if (payload === 'incendiary') for (let i = this.some(6); i > 0; i--) {
      const turn = i * 1.1 + this.random(), out = this.between(8, 46);
      this.add({ layer: 'air', picture: 'flame0', frames: ['flame', 6, 11], x: at.x + Math.cos(turn) * out, y: at.y + Math.sin(turn) * out * 0.5, z: 14, delay: this.random() * 0.15, life: this.between(1.2, 2.4), size: this.between(0.5, 0.95), grow: 0.35, angle: i, fadeIn: 0.08, fadeOut: 0.3 }, now);
    }
    this.shake(1.4 * size, now);
    this.startle(at, now);
  }
  private magicRing(at: Vec, color: number, size: number, life: number, now: number): void {
    this.add({ layer: 'floor', picture: 'runes', x: at.x, y: at.y, life, size: size * 0.55, grow: size, color, alpha: 0.85, fadeIn: 0.12, fadeOut: 0.55 }, now);
    this.shine(at, color, size * 1.2, 0.55, life, now);
  }

  private fall(unit: Entity, at: Vec, state: GameState, now: number): void {
    const look = this.look(unit, state), big = unit.role === 'siege' || unit.role === 'cavalry' || unit.definitionId === 'automata-special';
    if (unit.illusion) {
      // A double was never flesh.
      this.shine(at, look.magic, 0.9, 0.7, 0.6, now);
      for (let i = this.some(12); i > 0; i--) this.add({ layer: 'glow', picture: 'core', x: at.x + this.between(-14, 14), y: at.y, z: this.between(2, 40), vz: this.between(16, 46), life: this.between(0.5, 1), size: this.between(0.3, 0.6), color: i % 2 ? look.magic : 0xf7c4f0, fadeOut: 0.8 }, now);
      return;
    }
    if (this.wet(at)) this.splash(at, big ? 1.8 : 1.2, now);
    else {
      this.smoke(at, big ? 9 : 5, big ? 70 : 42, big ? 0.95 : 0.6, 0xc2b394, 0.45, now, 0.9);
      this.mark(at, this.random() < 0.5 ? 'scuff0' : 'scuff1', big ? 2 : 1.15, 0.85, 26, now);
    }
    this.debris(at, 18, look, big ? 12 : 5, big ? 125 : 82, now);
    if (look === LOOKS.fairies || look === LOOKS.undead) {
      // Light leaves the body.
      for (let i = this.some(6); i > 0; i--) this.add({ layer: 'glow', picture: 'core', x: at.x + this.between(-10, 10), y: at.y, z: this.between(4, 24), vx: this.between(-6, 6), vz: this.between(20, 52), life: this.between(0.8, 1.5), size: this.between(0.3, 0.6), color: look.magic, alpha: 0.9, fadeIn: 0.15, fadeOut: 0.7, extra: i > 2 }, now);
      this.shine(at, look.magic, 0.8, 0.4, 0.8, now);
    } else if (look === LOOKS.automata || big) {
      this.sparks({ x: at.x, y: at.y - 18 }, look.spark, big ? 16 : 9, 200, now);
      if (big) { this.flash(at, 18, 0xffa040, 1.2, now); this.smoke({ x: at.x, y: at.y - 16 }, 4, 26, 0.9, 0x5c534b, 0.5, now, 1.6); }
    }
  }

  /** A building goes down in stages: a jolt, walls that give way one after another, then dust that settles on rubble. */
  private collapse(building: Entity, at: Vec, state: GameState, now: number): void {
    const size = buildingFor(state, building).size, look = this.look(building, state), wide = size * 24, roof = Math.max(20, at.y - (this.art.top(`entity:${building.id}`) ?? at.y - 60));
    this.fires.forget(building.id);
    const standing = this.art.standing(`entity:${building.id}`);
    if (standing && !this.still) this.crumble.add(standing, size * 32 + 10, building.id, now);
    this.flash(at, roof * 0.4, 0xffa850, 0.9 + size * 0.5, now);
    this.shine(at, 0xff9a48, 0.9 + size * 0.6, 0.6, 0.8, now);
    for (let stage = 0; stage < 3; stage++) {
      const start = now + stage * 0.24, side = stage ? this.between(-0.7, 0.7) * wide : 0, spot = { x: at.x + side, y: at.y + this.between(-0.3, 0.3) * wide };
      this.debris(spot, roof * (0.75 - stage * 0.25), { ...PLAIN, debris: ['stone', 'splinter', 'stone', 'splinter', ...look.debris] }, 5 + size * 3, 110 + size * 16, start);
      this.smoke(spot, 4 + size * 1.5, 60 + size * 22, 0.7 + size * 0.28, 0xb9ab92, 0.6, start, 1.5);
      if (stage < 2) this.sparks({ x: spot.x, y: spot.y - roof * 0.4 }, look.spark, 8, 190, start);
    }
    // A column that hangs over the ruin, and a skirt of dust along the ground.
    for (let i = this.some(5 + size); i > 0; i--) this.add({ layer: 'air', picture: `puff${i % 3}`, x: at.x + this.between(-0.5, 0.5) * wide, y: at.y, z: this.between(4, roof * 0.5), delay: 0.3 + this.random() * 0.8, vx: this.between(-4, 16), vz: this.between(16, 34), drag: 0.5, life: this.between(2, 3.4), size: 0.5, grow: 0.9 + size * 0.35, color: 0x6b625a, alpha: 0.5, fadeIn: 0.2, fadeOut: 0.7, angle: i, extra: i > 3 }, now);
    for (let i = 0; i < 12; i++) { const turn = i * Math.PI / 6; this.add({ layer: Math.sin(turn) > 0.1 ? 'air' : 'low', picture: `puff${i % 3}`, x: at.x + Math.cos(turn) * wide * 0.5, y: at.y + Math.sin(turn) * wide * 0.25, delay: (i % 3) * 0.09, vx: Math.cos(turn) * 80, vy: Math.sin(turn) * 40, drag: 2, life: 1.7, size: 0.5 + size * 0.12, grow: 1.05 + size * 0.24, color: 0xc4b699, alpha: 0.72, fadeIn: 0.1, fadeOut: 0.7, angle: i, extra: i % 2 > 0 }, now); }
    this.mark(at, 'scorch0', 0.6 + size * 0.42, 0.8, 55, now);
    this.marks.add({ layer: 'rubble', picture: building.id % 2 ? 'rubble0' : 'rubble1', x: at.x, y: at.y, delay: 0.75, life: 50, size: 0.45 + size * 0.36, color: look === LOOKS.fairies ? 0xc9dcb4 : look === LOOKS.undead ? 0xc6c0dc : look === LOOKS.tideborn ? 0xc4d8d4 : 0xd2cdc4, fadeIn: 0.012, fadeOut: 0.35 }, now);
    // It smoulders for a while.
    for (let i = 0; i < this.some(9); i++) this.add({ layer: 'air', picture: `puff${i % 3}`, x: at.x + this.between(-0.5, 0.5) * wide, y: at.y + this.between(-0.2, 0.2) * wide, delay: 1.6 + i * 1.1, vx: 7, vz: 22, life: 2.6, size: 0.2, grow: 0.75, color: 0x8a8580, alpha: 0.4, fadeIn: 0.2, fadeOut: 0.7, angle: i, extra: true }, now);
    this.shake(1.2 + size * 0.5, now);
    this.startle(at, now);
  }

  private mend(at: Vec, now: number): void {
    this.sparks({ x: at.x, y: at.y - 24 }, 0xffd98a, 9, 130, now);
    this.shine(at, 0xffcf7a, 1, 0.5, 0.7, now);
  }

  /** Abilities that arrived without an event, as orders in a replay do. A new waiting time gives them away. */
  private casts({ shown, at, state, now }: SpectacleFrame): void {
    const last = this.picture++;
    for (const unit of shown) {
      if (unit.kind !== 'unit' || unit.hp <= 0) continue;
      const ready = Math.max(unit.abilityReadyAt ?? 0, unit.entrenchedAt ?? 0), before = this.readyAt.get(unit.id);
      this.readyAt.set(unit.id, { ready, seen: this.picture });
      // One that comes back into sight may have used it where nobody was looking.
      if (before?.seen !== last || ready <= before.ready) continue;
      const place = at.get(unit.id);
      if (place && this.near({ x: place.wx, y: place.wy })) this.cast(unit, { x: place.wx, y: place.wy }, state, now);
    }
  }

  /** Magic and war cries. Each marks who used it and, where the player knows it, the ground it covers. */
  private cast(caster: Entity, at: Vec, state: GameState, now: number, targetId?: number): void {
    const look = this.look(caster, state), ability = unitFor(state, caster).ability ?? '', color = look.magic, body = { x: at.x, y: at.y - 22 };
    if (Math.abs(now - (this.shownCasts.get(caster.id) ?? -Infinity)) < 1) return;
    this.shownCasts.set(caster.id, now);
    const aimed = this.aimed.get(caster.id), fresh = aimed && Math.abs(now - aimed.born) < 1 ? this.frame!.project(aimed.point.x, aimed.point.y) : undefined;
    this.aimed.delete(caster.id);
    const target = targetId === undefined ? undefined : this.frame!.at.get(targetId), there = target && { x: target.wx, y: target.wy };
    /** Tiles to the width of the 160 pixel ring. */
    const ring = (tiles: number) => tiles * 64 * Math.SQRT2 / 160;
    const wave = (where: Vec, tiles: number, tint = color) => {
      this.add({ layer: 'floor', picture: 'wave', x: where.x, y: where.y, life: 0.75, size: 0.2, grow: ring(tiles), color: tint, alpha: 0.9, fadeOut: 0.7 }, now);
      this.add({ layer: 'floor', picture: 'ring', x: where.x, y: where.y, life: 1.3, size: ring(tiles) * 0.96, grow: ring(tiles), color: tint, alpha: 0.65, fadeIn: 0.25, fadeOut: 0.6 }, now);
      this.shine(where, tint, ring(tiles) * 1.2, 0.4, 1, now);
    };
    const rise = (where: Vec, picture: string, tint: number, count: number, spread = 20) => {
      for (let i = this.some(count); i > 0; i--) this.add({ layer: 'glow', picture, x: where.x + this.between(-spread, spread), y: where.y + this.between(-spread, spread) * 0.4, z: this.between(2, 22), delay: this.random() * 0.35, vz: this.between(24, 48), life: this.between(0.7, 1.1), size: this.between(0.6, 0.95), color: tint, fadeIn: 0.15, fadeOut: 0.5 }, now);
    };
    const column = (where: Vec, tint = color) => this.add({ layer: 'glow', picture: 'column', x: where.x, y: where.y - 40, life: 0.8, size: 1, grow: 1.15, color: tint, alpha: 0.6, fadeIn: 0.15, fadeOut: 0.6 }, now);
    const helped = (tiles: number, picture: string, tint: number) => {
      const { shown, at: places } = this.frame!;
      let left = 14;
      for (const unit of shown) {
        if (left <= 0 || unit.kind !== 'unit' || unit.hp <= 0 || state.teams[unit.side] !== state.teams[caster.side] || Math.hypot(unit.x - caster.x, unit.y - caster.y) > tiles) continue;
        const place = places.get(unit.id);
        if (place) { rise({ x: place.wx, y: place.wy }, picture, tint, 3, 9); left--; }
      }
    };
    switch (ability) {
      case 'heal': case 'surge': case 'ward': {
        // Only the player's own side knows which technologies widen its magic.
        const known = state.teams[caster.side] === state.teams[this.frame!.side] && state.players[caster.side].upgrades.includes(SPECIALIST_TECH['spring-tide']);
        const tiles = ability === 'surge' && !known ? 3.5 : 5;
        wave(at, tiles);
        column(at);
        helped(tiles, ability === 'ward' ? 'star' : 'plus', ability === 'heal' ? 0xa8f59a : color);
        if (ability === 'surge') this.splash(at, 1.4, now);
        return;
      }
      case 'illusion':
        // The same light over all three, so that it does not tell a rival which one is real.
        for (const side of [-1, 0, 1]) { this.shine({ x: at.x + side * 38, y: at.y }, 0xf0b6f5, 0.8, 0.7, 0.8, now); rise({ x: at.x + side * 38, y: at.y }, 'core', 0xf3b8ea, 6); }
        this.magicRing(at, 0xd9b0ff, 0.7, 0.8, now);
        return;
      case 'raise':
        this.magicRing(at, color, 1, 1.2, now);
        column(at);
        for (const body of state.entities) if (body.raised && body.side === caster.side && body.animTime < 0.3 && this.frame!.sees(body) && Math.hypot(body.x - caster.x, body.y - caster.y) < 8) {
          const grave = this.frame!.project(body.x, body.y);
          this.magicRing(grave, color, 0.45, 1, now); rise(grave, 'core', color, 8, 14); this.debris(grave, 2, LOOKS.undead, 5, 90, now);
        }
        return;
      case 'entrench':
        this.smoke(at, 7, 48, 0.55, 0xcdbb95, 0.42, now);
        this.debris(at, 2, { ...PLAIN, debris: ['stone'] }, 5, 75, now);
        return;
      case 'momentum': case 'impact-fury': case 'iron-command':
        wave(fresh ?? at, ability === 'iron-command' ? 5 : 1.6, 0xff8a45);
        if (ability === 'iron-command') helped(9, 'chevron', 0xffc070); else rise(at, 'chevron', 0xffb067, 5, 15);
        this.sparks(body, 0xffb067, 10, 170, now);
        return;
      case 'thane-ward': case 'prime-shield':
        this.magicRing(there ?? at, color, 0.62, 1.1, now);
        column(there ?? at);
        rise(there ?? at, ability === 'thane-ward' ? 'plus' : 'star', color, 8, 14);
        return;
      case 'soul-drain':
        if (there) this.shots.add({ style: 'beam', from: { x: there.x, y: there.y - 20 }, to: body, color, born: now, travel: 0, hit: () => {} });
        for (let i = this.some(10); there && i > 0; i--) this.add({ layer: 'glow', picture: 'core', x: there.x, y: there.y, z: 20, delay: i * 0.04, vx: at.x - there.x, vy: at.y - there.y, vz: this.between(-8, 24), life: 1, size: 0.6, color, fadeOut: 0.3 }, now);
        this.magicRing(at, color, 0.6, 1, now);
        return;
      case 'admiral-wave':
        wave(fresh ?? at, fresh ? 4 : 1.6);
        this.splash(fresh ?? at, 2.4, now);
        return;
      case 'queen-step': case 'forest-leap': case 'shield-dash': {
        // Where it came from is known only if it was drawn there.
        const before = this.frame!.at.get(caster.id), start = before && Math.hypot(before.wx - at.x, before.wy - at.y) > 20 ? { x: before.wx, y: before.wy } : undefined;
        for (const place of start ? [start, at] : [at]) { this.shine(place, color, 1, 0.8, 0.8, now); rise(place, 'core', color, 9, 13); }
        if (start) this.shots.add({ style: 'beam', from: { x: start.x, y: start.y - 20 }, to: body, color, born: now, travel: 0, hit: () => {} });
        if (ability === 'queen-step') { wave(at, 4); helped(4, 'plus', 0xa8f59a); }
        return;
      }
      case 'terror':
        wave(at, 4, 0xa07cf0);
        this.smoke(at, 8, 120, 1, 0x4d3f6b, 0.5, now);
        return;
      default:
        this.magicRing(at, color, 0.7, 0.9, now);
        rise(at, 'core', color, 6, 14);
    }
  }

  /** Dust behind marching troops, and ground they trample. */
  private march({ shown, at, now }: SpectacleFrame): void {
    if (this.steps.size > 600) this.steps.clear();
    for (const unit of shown) {
      if (unit.kind !== 'unit' || unit.hp <= 0) continue;
      const place = at.get(unit.id);
      if (!place || !this.near({ x: place.wx, y: place.wy })) continue;
      const last = this.steps.get(unit.id), far = last ? Math.hypot(place.wx - last.x, (place.wy - last.y) * 2) : 0;
      if (!last || far > 160) { this.steps.set(unit.id, { x: place.wx, y: place.wy, foot: unit.id }); continue; }
      const mounted = unit.role === 'cavalry', heavy = mounted || unit.role === 'siege';
      if (far < (heavy ? 34 : 52)) continue;
      const dx = (place.wx - last.x) / far, dy = (place.wy - last.y) / far;
      last.x = place.wx; last.y = place.wy; last.foot++;
      const spot = { x: place.wx - dx * 8, y: place.wy - dy * 8 + 2 }, kind = this.ground(spot);
      if (kind === 'shallows' || kind === 'water') { this.ripple(spot, heavy ? 0.9 : 0.55, now); continue; }
      const flies = !heavy && unit.role !== 'worker' && this.look(unit, this.frame!.state) === LOOKS.fairies, dust = kind && DUST[kind];
      if (flies || !dust) continue;
      if (!this.still) for (let i = heavy ? 2 : 1; i > 0; i--) this.add({ layer: 'low', picture: `puff${(last.foot + i) % 3}`, x: spot.x + this.between(-5, 5), y: spot.y + this.between(-2, 2), vx: -dx * 14 + this.between(-7, 7), vy: -dy * 14, vz: this.between(5, 13), drag: 1.5, life: this.between(0.7, 1.2) * (heavy ? 1.3 : 1), size: heavy ? 0.26 : 0.17, grow: heavy ? 0.85 : 0.5, color: dust[0], alpha: dust[1] * (heavy ? 1.5 : 1.15), fadeIn: 0.15, fadeOut: 0.75, angle: last.foot, extra: true }, now);
      if (this.level > 0 && last.foot % (heavy ? 2 : 4) === 0 && kind !== 'rock' && kind !== 'bridge') this.mark(spot, last.foot % 8 < 4 ? 'scuff0' : 'scuff1', heavy ? 0.9 : 0.6, kind === 'snow' ? 0.4 : 0.42, 20, now, kind === 'snow' ? 0xc8dcf0 : 0xffffff);
    }
  }
  /** Units that burn, are rooted or carry a powerful blessing. */
  private afflictions({ shown, at, now, state }: SpectacleFrame, step: number): void {
    for (const unit of shown) {
      if (unit.kind !== 'unit' || unit.hp <= 0 || !unit.burning?.length && !unit.specialistBuffs?.length && !((unit.momentum ?? 0) >= 0.95)) continue;
      const place = at.get(unit.id);
      if (!place || !this.near({ x: place.wx, y: place.wy })) continue;
      const often = (perSecond: number) => this.random() < perSecond * step * this.amount;
      if (unit.burning?.some(fire => fire.until > state.time)) {
        if (often(7)) this.add({ layer: 'air', picture: 'flame0', frames: ['flame', 6, 12], x: place.wx + this.between(-8, 8), y: place.wy, z: this.between(12, 34), vz: 14, life: 0.55, size: 0.42, grow: 0.2, angle: this.random(), fadeIn: 0.15, fadeOut: 0.4 }, now);
        if (often(3)) this.add({ layer: 'air', picture: 'puff1', x: place.wx, y: place.wy, z: 36, vz: 26, vx: 6, life: 1.1, size: 0.15, grow: 0.5, color: 0x574e48, alpha: 0.5, fadeOut: 0.8, extra: true }, now);
      }
      if (unit.specialistBuffs?.some(buff => buff.rooted && buff.until > state.time) && often(3)) this.add({ layer: 'low', picture: 'roots', x: place.wx, y: place.wy, life: 1, size: 0.42, fadeIn: 0.2, fadeOut: 0.4 }, now);
      // Full Fury shows as embers.
      if (unit.momentum >= 0.95 && often(1.6)) this.add({ layer: 'glow', picture: 'core', x: place.wx + this.between(-9, 9), y: place.wy, z: this.between(8, 26), vz: 34, vx: this.between(-6, 8), life: 0.8, size: 0.38, color: 0xff9a4a, alpha: 0.85, fadeOut: 0.7, extra: true }, now);
    }
  }

  /** Shells in flight. One that passes over the fog is not drawn there. */
  private shells({ state, level, side, now, project, unproject }: SpectacleFrame): void {
    const seen = state.visible[side], area = state.width * state.height;
    const sees = (at: Vec) => { const p = unproject(at.x, at.y); return !!seen?.has(level * area + Math.floor(p.y) * state.width + Math.floor(p.x)); };
    const fly = (from: Vec, to: Vec, impactAt: number, faction: FactionId, burning: boolean) => {
      const seconds = 0.25 + Math.hypot(from.x - to.x, from.y - to.y) / 12, share = 1 - (impactAt - now) / seconds, look = LOOKS[faction] ?? PLAIN;
      if (share < 0 || share > 1) return;
      const a = project(from.x, from.y), b = project(to.x, to.y);
      if (this.near(a) || this.near(b)) this.shots.shell({ from: a, to: b, share, seconds, color: burning ? 0xff8a30 : look.magic, burning, seen: sees });
    };
    for (const shell of state.projectiles ?? []) if ((shell.level ?? 0) === level && shell.from) fly(shell.from, shell, shell.impactAt, shell.faction, shell.modification === 'incendiary');
    for (const shot of state.specialists?.shots ?? []) {
      if ((shot.target.level ?? 0) !== level) continue;
      if (shot.payload.kind !== 'beam') { fly(shot.source, shot.target, shot.impactAt, shot.source.faction as FactionId, shot.payload.kind === 'incendiary' || shot.modification === 'incendiary'); continue; }
      const from = project(shot.source.x, shot.source.y), to = project(shot.target.x, shot.target.y), last = shot.impactAt - now;
      if (last > 0 && last < 0.2 && sees(from) && sees(to)) this.shots.beam({ x: from.x, y: from.y - 34 }, { x: to.x, y: to.y - 12 }, LOOKS.automata.magic, 1 - last / 0.2);
    }
  }

  private shake(force: number, now: number): void {
    const camera = this.scene.cameras?.main, view = this.frame?.view;
    if (this.still || !this.settings.value.shake || this.level === 0 || !view || typeof camera?.shake !== 'function') return;
    if (now - this.shakenAt < 0.35 && now >= this.shakenAt) return;
    this.shakenAt = now;
    // Two or three screen pixels at most.
    const pixels = Math.min(3, force * 1.1) * camera.zoom;
    camera.shake(150, pixels / camera.width);
  }

  /** Birds leave the trees when a battle gets loud. */
  private startle(at: Vec, now: number): void {
    const { state, level, project, sees } = this.frame!;
    if (this.still || this.level === 0 || level !== 0 || now - this.birdsAt < BIRDS_EVERY && now >= this.birdsAt) return;
    const roost = state.resources.find(tree => {
      if (tree.kind !== 'wood' || tree.amount <= 0 || (tree.level ?? 0) !== level || !sees(tree)) return false;
      const p = project(tree.x, tree.y), away = Math.hypot(p.x - at.x, p.y - at.y);
      return away > 60 && away < 420;
    });
    if (!roost) return;
    this.birdsAt = now;
    const from = project(roost.x, roost.y), way = Math.sign(from.x - at.x) || 1;
    for (let i = this.some(9); i > 0; i--) {
      const vx = way * this.between(60, 120), rate = this.between(9, 13);
      const flight = { x: from.x + this.between(-26, 26), y: from.y + this.between(-10, 10), delay: this.random() * 0.8, vx, vy: this.between(-45, 12), life: this.between(3.2, 4.8), fadeIn: 0.05, fadeOut: 0.3 };
      this.add({ ...flight, layer: 'air', picture: 'bird0', frames: ['bird', 2, rate], angle: i, z: 46, vz: this.between(26, 48), size: this.between(0.8, 1.15) }, now);
      this.add({ ...flight, layer: 'low', picture: 'scorch0', size: 0.09, color: 0x101010, alpha: 0.45, extra: true }, now);
    }
  }
}
