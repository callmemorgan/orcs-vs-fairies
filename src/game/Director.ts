import { entityDefinition } from '../core/content-registry';
import { isVisible } from '../core/simulation';
import type { Entity, GameEvent, GameState, Side, Vec } from '../core/types';

/** What the camera should show: a place on the map and how much ground around it. */
export interface Shot { key: string; x: number; y: number; level: number; reach: number }

interface Scene { key: string; x: number; y: number; level: number; heat: number; sides: Set<Side>; /** Worth one look, however brief. */ news: boolean; seen: boolean }

/** Actions this many tiles apart belong to different scenes. */
const SCENE_RADIUS = 10;
/** Seconds of play in which the interest in a scene halves. */
const HALF_LIFE = 3.5;
/** Real seconds that a shot stays before another may replace it. */
const HOLD = 4.5;
/** Real seconds for a quiet look at one player before the next. */
const QUIET_HOLD = 9;
/** A scene cooler than this has nothing more to show. */
const COLD = 3;
const MAX_SCENES = 24;
const DEFAULT_REACH = 7, MIN_REACH = 5, MAX_REACH = 12;

/**
 * Decides what is worth watching. Fights, sieges, new ages and new strongholds heat up the place
 * where they happen, and the shot goes to the hottest place for long enough to follow it.
 * It knows only the state it is given, so it cannot show more than the viewer may see.
 */
export class Director {
  /** Follows one player instead of the whole battle. */
  focus: Side | null = null;
  private scenes: Scene[] = [];
  private current?: Shot & { since: number; quiet?: Side };
  private time = 0;
  private serial = 0;
  private quietTurn = 0;
  private upgrades: number[] = [];

  /** Forget everything, for example after a jump to another time. */
  reset() { this.scenes = []; this.current = undefined; this.upgrades = []; }

  setFocus(side: Side | null) { this.focus = side; this.current = undefined; }

  /** Take in one step. `viewer` sees the battlefield; `speed` keeps scenes alive for as long as they take to watch. */
  observe(state: GameState, viewer: Side, events: readonly GameEvent[] = state.events, speed = 1) {
    const elapsed = Math.max(0, state.time - this.time), cooling = .5 ** (elapsed / (HALF_LIFE * Math.max(1, speed)));
    this.time = state.time;
    for (const scene of this.scenes) scene.heat *= cooling;
    if (this.scenes.length) this.scenes = this.scenes.filter(scene => scene.heat > .5 || scene.key === this.current?.key);
    let index: Map<number, Entity> | undefined;
    const find = (id: number | undefined) => id === undefined ? undefined : (index ??= new Map(state.entities.map(entity => [entity.id, entity]))).get(id);
    for (const event of events) {
      const level = event.level ?? 0;
      if (event.type === 'attack') {
        const target = find(event.target);
        // The place of a fight is where the hits land.
        if (!target || !isVisible(state, viewer, target.x, target.y, target.level ?? 0)) continue;
        const hit = 1 + Math.min(4, (event.amount ?? 0) / 15);
        this.heat(target, target.level ?? 0, target.role === 'hq' ? hit * 2 : target.kind === 'building' ? hit * .7 : hit, [event.side, target.side]);
      } else if (!isVisible(state, viewer, event.x, event.y, level)) continue;
      else if (event.type === 'death') {
        const dead = find(event.source);
        if (dead?.illusion || dead?.raised) continue;
        const { cost } = dead ? entityDefinition(state, dead) : { cost: { wood: 60, ore: 0, crystal: 0 } };
        this.heat(event, level, 3 + (cost.wood + cost.ore + cost.crystal) / 40 + (dead?.role === 'hq' ? 40 : 0), [event.side]);
      } else if (event.type === 'ability') this.heat(event, level, 2, [event.side]);
      else if (event.type === 'build') {
        const built = state.entities.find(entity => entity.role === 'hq' && entity.progress === 1 && entity.side === event.side && Math.hypot(entity.x - event.x, entity.y - event.y) < 1);
        if (built) this.heat(built, level, 16, [built.side], true);
      }
    }
    state.players.forEach((player, index) => {
      const side = index as Side, before = this.upgrades[side];
      this.upgrades[side] = player.upgrades.length;
      if (before === undefined || before === player.upgrades.length || !player.upgrades.slice(before).some(id => id === 'town-age' || id === 'citadel-age')) return;
      const home = state.entities.find(entity => entity.side === side && entity.role === 'hq' && entity.hp > 0);
      if (home && isVisible(state, viewer, home.x, home.y, home.level ?? 0)) this.heat(home, home.level ?? 0, 20, [side], true);
    });
  }

  private heat(at: Vec, level: number, amount: number, sides: Side[], news = false) {
    let scene = this.scenes.find(item => item.level === level && Math.hypot(item.x - at.x, item.y - at.y) < SCENE_RADIUS);
    if (!scene) {
      if (this.scenes.length >= MAX_SCENES) this.scenes.splice(this.scenes.reduce((coldest, item, index) => item.heat < this.scenes[coldest].heat ? index : coldest, 0), 1);
      this.scenes.push(scene = { key: `scene:${++this.serial}`, x: at.x, y: at.y, level, heat: 0, sides: new Set(), news: false, seen: false });
    }
    scene.heat += amount;
    const pull = Math.min(1, amount / scene.heat);
    scene.x += (at.x - scene.x) * pull;
    scene.y += (at.y - scene.y) * pull;
    if (news) { scene.news = true; scene.seen = false; }
    for (const side of sides) scene.sides.add(side);
  }

  private hottest(): Scene | undefined {
    const { focus } = this;
    return this.scenes.filter(scene => (focus === null || scene.sides.has(focus)) && (scene.heat >= COLD || scene.news && !scene.seen))
      .sort((a, b) => b.heat - a.heat)[0];
  }

  /** The shot for this moment. `now` is real time in seconds, and stands still while playback does. */
  shoot(state: GameState, viewer: Side, now: number): Shot | null {
    const { current } = this, best = this.hottest(), held = current ? now - current.since : Infinity;
    const scene = current && this.scenes.find(item => item.key === current.key);
    if (current && held < 0) current.since = now;
    if (scene && current && !(best && best !== scene && this.better(best, scene, held)) && (scene.heat >= COLD || held < HOLD)) {
      if (held > HOLD) scene.seen = true;
      this.current = { ...this.frame(state, viewer, scene, current), key: scene.key, since: current.since };
      return this.current;
    }
    if (best && (!current || held >= (current.quiet === undefined ? HOLD : 1.5) || scene)) {
      this.current = { ...this.frame(state, viewer, best), key: best.key, since: now };
      return this.current;
    }
    if (current && !scene && current.quiet === undefined && held < HOLD) return current;
    return this.quietShot(state, viewer, now);
  }

  private better(next: Scene, shown: Scene, held: number) {
    if (held < 1.5) return false;
    return held < HOLD ? next.heat > shown.heat * 3 + 30 : next.heat > shown.heat * 1.5 + 6;
  }

  /** With nothing going on, look in on the armies in turn. */
  private quietShot(state: GameState, viewer: Side, now: number): Shot | null {
    const { current } = this;
    if (current?.quiet !== undefined && now - current.since < QUIET_HOLD) {
      const army = this.army(state, viewer, current.quiet, current);
      if (army) return this.current = { ...current, ...army };
    }
    const sides = this.focus === null ? state.players.map((_, side) => side as Side).filter(side => !state.eliminated[side]) : [this.focus];
    for (let tried = 0; tried < sides.length; tried++) {
      const side = sides[this.quietTurn++ % sides.length], army = this.army(state, viewer, side);
      if (!army) continue;
      this.current = { ...army, key: `army:${side}:${this.serial++}`, since: now, quiet: side };
      return this.current;
    }
    return this.current ?? null;
  }

  /** The largest group of a player's troops, or the stronghold while there are few of them. */
  private army(state: GameState, viewer: Side, side: Side, near?: Vec & { level?: number }): Omit<Shot, 'key'> | null {
    const seen = (entity: Entity) => entity.side === side && entity.hp > 0 && isVisible(state, viewer, entity.x, entity.y, entity.level ?? 0);
    const troops = state.entities.filter(entity => entity.kind === 'unit' && entity.role !== 'worker' && seen(entity));
    const together = (at: Entity | (Vec & { level?: number })) => troops.filter(unit => (unit.level ?? 0) === (at.level ?? 0) && Math.hypot(unit.x - at.x, unit.y - at.y) < SCENE_RADIUS);
    let group: Entity[] = near ? together(near) : [];
    if (group.length < 3) for (let index = 0; index < troops.length; index += Math.max(1, Math.floor(troops.length / 12))) {
      const around = together(troops[index]);
      if (around.length > group.length) group = around;
    }
    if (group.length >= 3) return { ...middle(group), level: group[0].level ?? 0, reach: spread(group) };
    const home = state.entities.find(entity => entity.role === 'hq' && seen(entity)) ?? state.entities.find(seen);
    return home ? { x: home.x, y: home.y, level: home.level ?? 0, reach: DEFAULT_REACH } : null;
  }

  /** Centers a scene on those taking part in it. */
  private frame(state: GameState, viewer: Side, scene: Scene, before?: Shot): Omit<Shot, 'key'> {
    const { x, y, level } = scene;
    const fighters = state.entities.filter(entity => entity.hp > 0 && (entity.level ?? 0) === level && Math.hypot(entity.x - x, entity.y - y) < SCENE_RADIUS
      && (entity.kind === 'unit' && entity.role !== 'worker' || state.time - (entity.lastDamagedAt ?? -Infinity) < 4) && isVisible(state, viewer, entity.x, entity.y, level));
    if (fighters.length < 2) return { x, y, level, reach: before?.reach ?? DEFAULT_REACH };
    const center = middle(fighters);
    // Halfway between the crowd and the blows keeps reserves from pulling the picture away.
    return { x: (center.x + x) / 2, y: (center.y + y) / 2, level, reach: spread(fighters) };
  }
}

function middle(units: readonly Vec[]): { x: number; y: number } {
  return { x: units.reduce((sum, unit) => sum + unit.x, 0) / units.length, y: units.reduce((sum, unit) => sum + unit.y, 0) / units.length };
}
/** Tiles from the middle to nearly all of a group. */
function spread(units: readonly Vec[]): number {
  const center = middle(units), distances = units.map(unit => Math.hypot(unit.x - center.x, unit.y - center.y)).sort((a, b) => a - b);
  return Math.max(MIN_REACH, Math.min(MAX_REACH, distances[Math.floor((distances.length - 1) * .85)] + 2.5));
}
