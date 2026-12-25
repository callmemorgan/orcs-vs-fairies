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
type Bed = 'wind' | 'coldwind' | 'leaves' | 'canopy' | 'water' | 'spray' | 'laps' | 'rain' | 'drizzle' | 'drops' | 'crickets' | 'cave';
type Call = readonly [sound: EffectId, everySeconds: number, loudness: number];
/** Seconds between changes, for the beds that come and go. The loops themselves are too short to vary. */
const GUSTS: Partial<Record<Bed, number>> = { wind: 4, coldwind: 3.5, leaves: 3, canopy: 2.4, water: 3.4, spray: 2.6, laps: 5, rain: 5, drizzle: 3.2, drops: 4, cave: 6 };
/** How closely a layer follows the shared gust, and the pitch in Hz up to which it opens in a strong one. The highs come last and leave first. */
const AIR: Partial<Record<Bed, readonly [follow: number, open: number]>> = {
  wind: [.45, 1100], leaves: [.8, 5200], canopy: [1.9, 11000], water: [.35, 2400], spray: [1.5, 6500], laps: [0, 3000], rain: [.4, 4500], drizzle: [1.3, 10000], drops: [0, 9000],
};
const BEDS: readonly Bed[] = ['wind', 'coldwind', 'leaves', 'canopy', 'water', 'spray', 'laps', 'rain', 'drizzle', 'drops', 'crickets', 'cave'];

const DAY: Readonly<Record<Biome, { beds: Partial<Record<Bed, number>>; calls: readonly Call[] }>> = {
  temperate: { beds: { wind: .3, leaves: .1, canopy: .05 }, calls: [['rustle', 9, .3], ['finch', 9, .5], ['thrush', 13, .55], ['warbler', 24, .35]] },
  forest: { beds: { wind: .15, leaves: .17, canopy: .12 }, calls: [['rustle', 5, .42], ['finch', 7, .5], ['thrush', 8, .6], ['warbler', 12, .4]] },
  desert: { beds: { wind: .4 }, calls: [['dune', 11, .7]] },
  marsh: { beds: { wind: .2, crickets: .05, water: .14 }, calls: [['frog', 5, .5], ['drip', 7, .4], ['warbler', 26, .25]] },
  snow: { beds: { coldwind: .46 }, calls: [['ice', 17, .3]] },
};
const NIGHT: Readonly<Record<Biome, { beds: Partial<Record<Bed, number>>; calls: readonly Call[] }>> = {
  temperate: { beds: { wind: .22, crickets: .12 }, calls: [['owl', 24, .5]] },
  forest: { beds: { wind: .16, leaves: .14, canopy: .06, crickets: .14 }, calls: [['owl', 17, .6]] },
  desert: { beds: { wind: .33, crickets: .07 }, calls: [['dune', 19, .5]] },
  marsh: { beds: { wind: .16, crickets: .16, water: .12 }, calls: [['frog', 3.2, .6], ['owl', 40, .35]] },
  snow: { beds: { coldwind: .54 }, calls: [['ice', 25, .25]] },
};

/** Loudness of every bed and the calls in between. Exported for tests. */
export function scenery(place: Surroundings): { beds: Record<Bed, number>; calls: readonly Call[] } {
  const beds = Object.fromEntries(BEDS.map(bed => [bed, 0])) as Record<Bed, number>;
  if (place.underground) { beds.cave = .42; return { beds, calls: [['drip', 3.5, .7]] }; }
  const { beds: base, calls } = (place.night ? NIGHT : DAY)[place.biome];
  Object.assign(beds, base);
  beds.water = Math.min(.6, beds.water + Math.sqrt(place.water) * .75) * place.closeness;
  beds.spray = beds.water * .4; beds.laps = beds.water * .7;
  if (place.weather === 'rain') { beds.rain = .38; beds.drizzle = .26; beds.drops = .19 * place.closeness; beds.crickets *= .2; }
  else if (place.weather === 'wind') { for (const bed of ['wind', 'coldwind', 'leaves', 'canopy'] as const) beds[bed] *= 1.9; }
  else if (place.weather === 'fog') { beds.wind *= .5; beds.leaves *= .4; beds.canopy *= .2; }
  const wet = place.weather === 'rain', shore: readonly Call[] = place.water > .12 && !place.night && place.biome !== 'snow' ? [['gull', 21, .3]] : [];
  return { beds, calls: wet ? calls.filter(([sound]) => sound === 'frog' || sound === 'drip') : [...calls, ...shore] };
}

/** Quiet loops for the place on screen, with a bird or a frog now and then. */
export class AmbiencePlayer {
  private readonly beds = new Map<Bed, { source?: AudioBufferSourceNode; gain: GainNode; target: number; gust: number; tone?: BiquadFilterNode }>();
  /** The strength of the wind that all layers feel, and when it changes. A lull is 0 and a strong gust 1. */
  private air = .5;
  private nextAir = 0;
  private place?: Surroundings;
  private readonly nextCall = new Map<EffectId, number>();

  constructor(private readonly context: BaseAudioContext, private readonly bank: SoundBank, private readonly mixer: Mixer, private readonly effects: EffectsPlayer, private readonly random: () => number = Math.random) {}

  get activeBeds() { return [...this.beds.values()].filter(bed => bed.source).length; }

  /** Nothing plays without a place, as in the menu. */
  set(place: Surroundings | undefined) { this.place = place; }

  /** Call a few times a second. */
  tick() {
    const now = this.context.currentTime, scene = this.place && scenery(this.place);
    if (now >= this.nextAir) {
      const lull = this.air > .3 && this.random() < .35;
      this.air = lull ? this.random() * .12 : .25 + this.random() * .75;
      this.nextAir = now + (lull ? 2.5 : 1.6) + this.random() * 4.5;
      for (const bed of this.beds.values()) bed.gust = Math.min(bed.gust, now + this.random() * 1.2);
    }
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
      if (AIR[id]) {
        const tone = bed.tone = this.context.createBiquadFilter();
        tone.type = 'lowpass'; tone.Q.value = .4; tone.frequency.value = AIR[id][1] * .6;
        bed.source.connect(tone).connect(bed.gain);
      } else bed.source.connect(bed.gain);
      bed.source.start(now, this.random() * buffer.duration);
      bed.target = 0;
    }
    if (Math.abs(target - bed.target) > .01 || !target && bed.target) {
      bed.target = target;
      bed.gain.gain.cancelScheduledValues(now);
      bed.gain.gain.setTargetAtTime(target, now, 1.6);
    } else if (target && GUSTS[id] && now >= bed.gust) {
      bed.gust = now + GUSTS[id] * (.5 + this.random());
      const air = AIR[id];
      if (!air) bed.gain.gain.setTargetAtTime(target * (.55 + this.random() * .9), now, 1.1);
      else {
        // Gusts rise faster than they die down, and every layer adds something of its own. The strongest stop short of a roar.
        const [follow, open] = air, force = Math.min(1.7, (.35 + this.air * 1.15) ** follow * (.6 + this.random() * .8)), slow = .7 + this.random() * .9;
        bed.gain.gain.setTargetAtTime(target * force, now, slow);
        bed.tone!.frequency.setTargetAtTime(open * (.3 + .7 * this.air) * (.75 + this.random() * .35), now, slow);
      }
    } else if (!target && bed.gain.gain.value < .0005) {
      bed.source.stop(); bed.source.disconnect(); bed.tone?.disconnect(); bed.gain.disconnect();
      this.beds.delete(id);
    }
  }

  dispose() {
    for (const { source, gain, tone } of this.beds.values()) { source?.stop(); source?.disconnect(); tone?.disconnect(); gain.disconnect(); }
    this.beds.clear();
  }
}
