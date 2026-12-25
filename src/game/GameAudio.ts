import type { Surroundings } from '../audio/ambience-player';
import type { EffectId } from '../audio/effects';
import { MatchMood } from '../audio/match-mood';
import { soundscape as shared, type Soundscape } from '../audio/soundscape';
import { styleFor } from '../audio/style-names';
import { ABILITIES } from '../core/content';
import { unitFor } from '../core/content-registry';
import { environmentPhase } from '../core/environment';
import { playerAge } from '../core/progression';
import type { BuiltinFactionId, Entity, GameEvent, GameState, Side, TerrainKind, Vec } from '../core/types';

export type GameCue = 'selection' | 'order' | 'denied' | 'alert' | 'build' | 'train' | 'research' | 'victory' | 'defeat';

/** What the player sees and from where. Positions are pixels of the projected world. */
export interface SoundView {
  state: GameState;
  side: Side;
  level: number;
  paused: boolean;
  /** A spectator or a replay takes no side. */
  watching: boolean;
  /** 1 at the standard zoom. */
  zoom: number;
  screen: { left: number; right: number; top: number; bottom: number } | null;
  /** Entities that this player can see on this level. */
  entities: readonly Entity[];
  project(x: number, y: number): Vec;
  terrainAt(x: number, y: number): TerrainKind | undefined;
}

type Kit = Readonly<Record<'melee' | 'ranged' | 'special' | 'siege' | 'death' | 'power' | 'recruit', EffectId>>;
const KITS: Readonly<Record<BuiltinFactionId, Kit>> = {
  orcs: { melee: 'axe', ranged: 'bolt', special: 'axe', siege: 'catapult', death: 'fallen', power: 'horn', recruit: 'recruitOrcs' },
  fairies: { melee: 'thorn', ranged: 'arrow', special: 'orb', siege: 'catapult', death: 'fallenFairy', power: 'cast', recruit: 'recruitFairies' },
  dwarves: { melee: 'hammer', ranged: 'musket', special: 'cannon', siege: 'cannon', death: 'fallen', power: 'place', recruit: 'recruitDwarves' },
  undead: { melee: 'bone', ranged: 'arrow', special: 'orb', siege: 'catapult', death: 'fallenBones', power: 'curse', recruit: 'recruitUndead' },
  tideborn: { melee: 'shell', ranged: 'harpoon', special: 'orb', siege: 'catapult', death: 'fallen', power: 'heal', recruit: 'recruitTideborn' },
  automata: { melee: 'piston', ranged: 'beam', special: 'beam', siege: 'beam', death: 'fallenMachine', power: 'ward', recruit: 'recruitAutomata' },
};
const POWERS: ReadonlySet<string> = new Set(Object.values(ABILITIES).map(ability => ability.name));
const FOLLOW_MS = 150;
/** Seconds between two strokes of one worker. */
const STROKE = 1.15;
/** Troops this close to a building of the player, in tiles, make the music tense. */
const THREAT_DISTANCE = 13;

const kitOf = (state: GameState, entity: Entity) => {
  const faction = entity.definitionFaction ?? state.players[entity.side]?.faction ?? 'orcs';
  return KITS[Object.hasOwn(KITS, faction) ? faction as BuiltinFactionId : styleFor(faction) as BuiltinFactionId];
};

/** The sound of an attack, or nothing for siege shells, which are heard when they leave and when they land. */
export function weaponSound(state: GameState, source: Entity, target: Entity | undefined, chance: number): EffectId | undefined {
  if (source.role === 'siege' || source.factionState?.artillery) return undefined;
  const kit = kitOf(state, source);
  if (source.kind === 'building') return kit.ranged;
  const { range } = unitFor(state, source);
  if (range > 3) return source.role === 'special' ? kit.special : kit.ranged;
  if (target?.kind === 'building' && chance < .6) return 'wall';
  return source.role === 'spear' || source.role === 'cavalry' && chance > .5 ? 'blade' : kit.melee;
}

/**
 * The sound of one match. It turns what this player can see into effects, chooses the mood of the
 * music and describes the place on screen. It reads the match and never changes it.
 */
export default class GameAudio {
  private readonly mood = new MatchMood();
  private view?: SoundView;
  private nextFollow = 0;
  private nextSurvey = 0;
  private nextGround = 0;
  private lastFollow = 0;
  private water = 0;
  private age = 0;
  private result?: 'victory' | 'defeat';

  /** True on a page with nothing but a battlefield. The application keeps its sound between matches. */
  private readonly alone: boolean;

  constructor(private readonly soundscape: Soundscape = shared) { this.alone = soundscape.install(); }

  get muted() { return this.soundscape.settings.value.muted; }
  toggleMuted() { this.soundscape.settings.set({ muted: !this.muted }); return this.muted; }
  get status() { return this.soundscape.status; }

  /** Sounds that belong to the player rather than to a place on the map. */
  play(cue: GameCue) {
    switch (cue) {
      case 'selection': this.soundscape.play('select'); return;
      case 'build': this.soundscape.play('finished'); return;
      case 'train': this.soundscape.play(this.view ? KITS[styleFor(this.view.state.players[this.view.side].faction) as BuiltinFactionId].recruit : 'finished'); return;
      case 'research': {
        const age = this.view ? playerAge(this.view.state.players[this.view.side]) : this.age;
        this.soundscape.play(age > this.age ? 'age' : 'learned');
        this.age = age;
        return;
      }
      case 'victory': case 'defeat':
        this.result = cue;
        this.soundscape.setMood(cue);
        // Without music a short sign still marks the end.
        if (!this.soundscape.settings.value.music) this.soundscape.play(cue === 'victory' ? 'age' : 'curse');
        return;
      case 'alert': this.mood.blow(2); this.soundscape.play('alert'); return;
      default: this.soundscape.play(cue);
    }
  }

  /** An event that this player can see. */
  event(event: GameEvent, source: Entity | undefined, target: Entity | undefined, at: Vec) {
    const { view } = this;
    if (!view) return;
    const { state, side } = view;
    if (event.type === 'attack' && source) {
      const involved = view.watching || source.side === side || target?.side === side;
      this.mood.blow((involved ? 1 : .3) * (target?.kind === 'building' && target.side === side ? 2 : 1));
      const sound = weaponSound(state, source, target, Math.random());
      if (sound) this.placed(sound, at);
    } else if (event.type === 'death' && source) {
      if (source.kind === 'building') { this.placed('collapse', at); this.mood.blow(4); }
      else if (!source.illusion) { this.placed(source.role === 'siege' ? 'fallenMachine' : kitOf(state, source).death, at); this.mood.blow(2); }
    } else if (event.type === 'ability') {
      const { text } = event;
      if (text && /impact/i.test(text)) { this.placed('impact', at); this.mood.blow(3); }
      else if (text && /launched/.test(text)) this.placed(source ? kitOf(state, source).siege : 'catapult', at);
      else if (text?.startsWith('Field repair')) this.placed('build', at);
      else if (source && (!text || POWERS.has(text))) this.placed(kitOf(state, source).power, at);
    } else if (event.type === 'build' && !event.text && event.side === side) this.placed('place', at);
  }

  /** Call every frame. Most calls return at once. */
  follow(look: () => SoundView) {
    const now = performance.now();
    if (now < this.nextFollow) return;
    this.nextFollow = now + FOLLOW_MS;
    const passed = Math.min(1, (now - this.lastFollow) / 1000), first = !this.view, view = this.view = look(), { state, side } = view;
    this.lastFollow = now;
    if (first) this.age = playerAge(state.players[side]);
    this.soundscape.setStyle(styleFor(state.players[side].faction));
    this.soundscape.setPaused(view.paused && !this.result);
    if (now >= this.nextSurvey) { this.nextSurvey = now + 900; this.survey(view); }
    const mood = this.mood.update(state.time);
    if (this.result && state.winner === null && !state.draw) this.result = undefined;
    if (!this.result) this.soundscape.setMood(mood);
    if (!view.paused && !this.result) this.work(view, passed);
  }

  private survey(view: SoundView) {
    const { state, side } = view, phase = environmentPhase(state);
    const homes = view.watching ? [] : view.entities.filter(entity => entity.side === side && entity.kind === 'building' && entity.hp > 0);
    this.mood.threatened(homes.length > 0 && view.entities.some(entity => entity.kind === 'unit' && entity.hp > 0 && entity.role !== 'worker' && state.teams[entity.side] !== state.teams[side]
      && homes.some(home => Math.hypot(home.x - entity.x, home.y - entity.y) < THREAT_DISTANCE)));
    const now = performance.now();
    if (now >= this.nextGround) { this.nextGround = now + 1500; this.water = this.waterOnScreen(view); }
    const place: Surroundings = {
      biome: state.world?.biome ?? 'temperate', night: phase.day === 'night' || phase.day === 'dusk', weather: phase.weather, underground: view.level > 0,
      water: this.water, closeness: Math.max(.35, Math.min(1, view.zoom)),
    };
    this.soundscape.setPlace(place);
  }

  private waterOnScreen({ screen, terrainAt }: SoundView): number {
    if (!screen) return 0;
    let wet = 0, seen = 0;
    for (let row = 0; row < 6; row++) for (let column = 0; column < 9; column++) {
      const terrain = terrainAt(screen.left + (screen.right - screen.left) * (column + .5) / 9, screen.top + (screen.bottom - screen.top) * (row + .5) / 6);
      if (!terrain) continue;
      seen++;
      if (terrain === 'water') wet++; else if (terrain === 'shallows') wet += .7;
    }
    return seen ? wet / seen : 0;
  }

  /** Axes, picks and hammers of the workers on screen. */
  private work({ entities, screen, project }: SoundView, seconds: number) {
    if (!screen) return;
    const busy: { at: Vec; sound: EffectId }[] = [];
    for (const entity of entities) {
      if (entity.role !== 'worker' || entity.animation !== 'attack' || entity.hp <= 0) continue;
      const order = entity.order?.type, sound = order === 'gather' ? ({ wood: 'chop', ore: 'mine', crystal: 'crystal' } as const)[entity.carriedKind] : order === 'build' ? 'build' : undefined;
      if (!sound) continue;
      const at = project(entity.x, entity.y);
      if (at.x > screen.left && at.x < screen.right && at.y > screen.top && at.y < screen.bottom) busy.push({ at, sound });
    }
    // Twenty workers are a busy yard, not twenty times the noise.
    const strokes = Math.min(busy.length, 3) * seconds / STROKE;
    for (let i = Math.floor(strokes) + (Math.random() < strokes % 1 ? 1 : 0); i > 0; i--) {
      const { at, sound } = busy[Math.floor(Math.random() * busy.length)];
      // Work goes on behind a battle, but nobody listens for it then.
      this.placed(sound, at, (.6 + Math.random() * .4) * (this.mood.mood === 'battle' ? .5 : 1));
    }
  }

  /** Pans by the place on screen. Farther from its edge, or from higher above, a sound is quieter. */
  private placed(sound: EffectId, at: Vec, loud = 1) {
    const { view } = this;
    if (!view) return;
    if (!view.screen) { this.soundscape.play(sound, { volume: loud }); return; }
    const { left, right, top, bottom } = view.screen, half = (right - left) / 2, outside = Math.hypot(Math.max(left - at.x, 0, at.x - right), Math.max(top - at.y, 0, at.y - bottom));
    const distance = outside / half, volume = loud * Math.max(.45, Math.min(1.1, .35 + view.zoom * .65)) * (outside > 0 ? .55 * Math.exp(-distance * 1.4) : 1);
    this.soundscape.play(sound, { volume, pan: (at.x - left) / half - 1, far: distance > .15 });
  }

  /** Another match begins in the same scene. */
  reset() { this.mood.reset(); this.result = undefined; this.view = undefined; this.nextFollow = this.nextSurvey = this.nextGround = 0; this.soundscape.reset(); }
  /** The match closes and the start screen's music returns. */
  dispose() { this.reset(); this.soundscape.setPlace(undefined); this.soundscape.setPaused(false); this.soundscape.setStyle('menu'); if (this.alone) this.soundscape.dispose(); }
}
