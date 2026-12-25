import type { Biome } from '../core/world-types';
import type { EffectId } from './effects';
import type { EffectsPlayer } from './effects-player';
import type { Mixer } from './mixer';
import type { SoundBank } from './sound-bank';

/** What the place on screen is like. */
export interface Surroundings {
  biome: Biome;
  night: boolean;
  weather: 'clear' | 'rain' | 'fog' | 'wind';
  underground: boolean;
  /** Share of the ground on screen that is water, from 0 to 1. */
  water: number;
  /** 1 close to the ground, less from high above. */
  closeness: number;
}
type Bed = 'wind' | 'coldwind' | 'leaves' | 'water' | 'rain' | 'crickets' | 'cave';
type Call = readonly [sound: EffectId, everySeconds: number, loudness: number];
/** Seconds between gusts, for the beds that come and go. The loops themselves are too short to vary. */
const GUSTS: Partial<Record<Bed, number>> = { wind: 4, coldwind: 3.5, leaves: 3, water: 2.6, cave: 6 };
const BEDS: readonly Bed[] = ['wind', 'coldwind', 'leaves', 'water', 'rain', 'crickets', 'cave'];

const DAY: Readonly<Record<Biome, { beds: Partial<Record<Bed, number>>; calls: readonly Call[] }>> = {
  temperate: { beds: { wind: .3, leaves: .1 }, calls: [['finch', 9, .5], ['thrush', 13, .55], ['warbler', 24, .35]] },
  forest: { beds: { wind: .2, leaves: .26 }, calls: [['finch', 7, .5], ['thrush', 8, .6], ['warbler', 12, .4]] },
  desert: { beds: { wind: .4 }, calls: [['dune', 11, .7]] },
  marsh: { beds: { wind: .2, crickets: .05, water: .14 }, calls: [['frog', 5, .5], ['drip', 7, .4], ['warbler', 26, .25]] },
  snow: { beds: { coldwind: .46 }, calls: [['ice', 17, .3]] },
};
const NIGHT: Readonly<Record<Biome, { beds: Partial<Record<Bed, number>>; calls: readonly Call[] }>> = {
  temperate: { beds: { wind: .22, crickets: .12 }, calls: [['owl', 24, .5]] },
  forest: { beds: { wind: .16, leaves: .14, crickets: .14 }, calls: [['owl', 17, .6]] },
  desert: { beds: { wind: .33, crickets: .07 }, calls: [['dune', 19, .5]] },
  marsh: { beds: { wind: .16, crickets: .16, water: .12 }, calls: [['frog', 3.2, .6], ['owl', 40, .35]] },
  snow: { beds: { coldwind: .54 }, calls: [['ice', 25, .25]] },
};

/** Loudness of every bed and the calls in between. Exported for tests. */
export function scenery(place: Surroundings): { beds: Record<Bed, number>; calls: readonly Call[] } {
  const beds: Record<Bed, number> = { wind: 0, coldwind: 0, leaves: 0, water: 0, rain: 0, crickets: 0, cave: 0 };
  if (place.underground) { beds.cave = .42; return { beds, calls: [['drip', 3.5, .7]] }; }
  const { beds: base, calls } = (place.night ? NIGHT : DAY)[place.biome];
  Object.assign(beds, base);
  beds.water = Math.min(.6, beds.water + Math.sqrt(place.water) * .75) * place.closeness;
  if (place.weather === 'rain') { beds.rain = .38; beds.crickets *= .2; }
  else if (place.weather === 'wind') { for (const bed of ['wind', 'coldwind', 'leaves'] as const) beds[bed] *= 1.9; }
  else if (place.weather === 'fog') { beds.wind *= .5; beds.leaves *= .4; }
  const wet = place.weather === 'rain', shore: readonly Call[] = place.water > .12 && !place.night && place.biome !== 'snow' ? [['gull', 21, .3]] : [];
  return { beds, calls: wet ? calls.filter(([sound]) => sound === 'frog' || sound === 'drip') : [...calls, ...shore] };
}

/** Quiet loops for the place on screen, with a bird or a frog now and then. */
export class AmbiencePlayer {
  private readonly beds = new Map<Bed, { source?: AudioBufferSourceNode; gain: GainNode; target: number; gust: number }>();
  private place?: Surroundings;
  private readonly nextCall = new Map<EffectId, number>();

  constructor(private readonly context: BaseAudioContext, private readonly bank: SoundBank, private readonly mixer: Mixer, private readonly effects: EffectsPlayer, private readonly random: () => number = Math.random) {}

  get activeBeds() { return [...this.beds.values()].filter(bed => bed.source).length; }

  /** Nothing plays without a place, as in the menu. */
  set(place: Surroundings | undefined) { this.place = place; }

  /** Call a few times a second. */
  tick() {
    const now = this.context.currentTime, scene = this.place && scenery(this.place);
    for (const id of BEDS) this.fade(id, scene?.beds[id] ?? 0, now);
    for (const [sound, every, loud] of scene?.calls ?? []) {
      const due = this.nextCall.get(sound);
      if (due === undefined || due < now - 5) { this.nextCall.set(sound, now + every * (.2 + this.random())); void this.bank.loadEffect(sound); continue; }
      if (now < due) continue;
      this.effects.play(sound, { volume: loud * (.5 + this.random() * .5), pan: this.random() * 2 - 1 });
      this.nextCall.set(sound, now + every * (.4 + this.random() * 1.2));
    }
  }

  private fade(id: Bed, target: number, now: number) {
    let bed = this.beds.get(id);
    if (!bed) {
      if (!target) return;
      const gain = this.context.createGain();
      gain.gain.value = 0; gain.connect(this.mixer.ambience);
      this.beds.set(id, bed = { gain, target: 0, gust: 0 });
    }
    if (!bed.source) {
      const buffer = target ? this.bank.effect(id, 0) : undefined;
      if (!buffer) return;
      bed.source = this.context.createBufferSource();
      bed.source.buffer = buffer; bed.source.loop = true;
      bed.source.connect(bed.gain);
      bed.source.start(now, this.random() * buffer.duration);
      bed.target = 0;
    }
    if (Math.abs(target - bed.target) > .01 || !target && bed.target) {
      bed.target = target;
      bed.gain.gain.cancelScheduledValues(now);
      bed.gain.gain.setTargetAtTime(target, now, 1.6);
    } else if (target && GUSTS[id] && now >= bed.gust) {
      bed.gust = now + GUSTS[id] * (.5 + this.random());
      bed.gain.gain.setTargetAtTime(target * (.55 + this.random() * .9), now, 1.1);
    } else if (!target && bed.gain.gain.value < .0005) {
      bed.source.stop(); bed.source.disconnect(); bed.gain.disconnect();
      this.beds.delete(id);
    }
  }

  dispose() {
    for (const { source, gain } of this.beds.values()) { source?.stop(); source?.disconnect(); gain.disconnect(); }
    this.beds.clear();
  }
}
