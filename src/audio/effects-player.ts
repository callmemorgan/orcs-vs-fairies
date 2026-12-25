import type { EffectId } from './effects';
import type { Mixer } from './mixer';
import type { SoundBank } from './sound-bank';

type Group = 'interface' | 'event' | 'melee' | 'shot' | 'heavy' | 'magic' | 'fall' | 'work' | 'nature';
/** Voices each group may use, the shortest time between two starts, and what gives way first when all are taken. */
const GROUPS: Readonly<Record<Group, { voices: number; gap: number; rank: number }>> = {
  interface: { voices: 4, gap: .03, rank: 8 }, event: { voices: 4, gap: .05, rank: 9 }, heavy: { voices: 5, gap: .09, rank: 7 }, magic: { voices: 4, gap: .12, rank: 5 },
  fall: { voices: 5, gap: .09, rank: 6 }, melee: { voices: 7, gap: .055, rank: 4 }, shot: { voices: 6, gap: .06, rank: 3 }, work: { voices: 4, gap: .13, rank: 1 }, nature: { voices: 4, gap: .1, rank: 0 },
};
export const MAX_VOICES = 28;
const set = (group: Group, gain: number, room = .12, gap = 0) => ({ group, gain, room, gap });
/** Where each effect belongs, how loud it is next to the others, and how much of the hall it gets. */
const PLACES: Readonly<Partial<Record<EffectId, { group: Group; gain: number; room: number; gap: number }>>> = {
  click: set('interface', .2, 0, .05), select: set('interface', .34, .05, .075), order: set('interface', .4, .05, .1), denied: set('interface', .5, .05, .25), place: set('interface', .7, .1, .1),
  alert: set('event', .85, .3, 4), finished: set('event', .62, .25, .4), learned: set('event', .6, .35, .4), age: set('event', 1, .4, 2),
  recruitOrcs: set('event', .5, .25, .8), recruitFairies: set('event', .5, .3, .8), recruitDwarves: set('event', .46, .3, .8), recruitUndead: set('event', .5, .45, .8), recruitTideborn: set('event', .46, .35, .8), recruitAutomata: set('event', .46, .3, .8),
  blade: set('melee', .42), axe: set('melee', .52), hammer: set('melee', .55), bone: set('melee', .46), thorn: set('melee', .42), shell: set('melee', .5), piston: set('melee', .5), wall: set('melee', .55),
  arrow: set('shot', .36), bolt: set('shot', .42), musket: set('shot', .6, .3), harpoon: set('shot', .42), beam: set('shot', .36, .2), orb: set('shot', .36, .25),
  cannon: set('heavy', .85, .35), catapult: set('heavy', .62, .15), impact: set('heavy', .95, .35), collapse: set('heavy', 1.15, .4, .3),
  cast: set('magic', .5, .4), heal: set('magic', .45, .4), curse: set('magic', .55, .5), ward: set('magic', .45, .35), horn: set('magic', .6, .4),
  chop: set('work', .3, .1), mine: set('work', .24, .14), crystal: set('work', .2, .25), build: set('work', .28, .1),
  fallen: set('fall', .46), fallenFairy: set('fall', .42, .25), fallenBones: set('fall', .45), fallenMachine: set('fall', .46),
};
const NATURE = set('nature', .3, .3);

export interface Placement {
  volume?: number;
  /** From -1 at the left edge of the screen to 1 at the right. */
  pan?: number;
  /** Out of sight: duller, and more of the hall. */
  far?: boolean;
}
interface Voice { group: Group; loud: number; started: number; gain: GainNode; nodes: AudioNode[] }

/** Plays short sounds. In a crowd it keeps the loudest few and drops the rest, so a big battle stays clear. */
export class EffectsPlayer {
  private readonly voices = new Map<AudioBufferSourceNode, Voice>();
  private readonly lastStart = new Map<string, number>();
  private readonly far: BiquadFilterNode;
  readonly played: Partial<Record<EffectId, number>> = {};
  dropped = 0;
  busiest = 0;

  constructor(private readonly context: BaseAudioContext, private readonly bank: SoundBank, private readonly mixer: Mixer, private readonly random: () => number = Math.random) {
    this.far = context.createBiquadFilter();
    this.far.type = 'lowpass'; this.far.frequency.value = 1500; this.far.Q.value = .3;
    this.far.connect(mixer.effects);
  }

  get activeVoices() { return this.voices.size; }

  play(id: EffectId, { volume = 1, pan = 0, far = false }: Placement = {}, at = this.context.currentTime): boolean {
    const { group, gain: base, room, gap } = PLACES[id] ?? NATURE, { voices: limit, gap: spacing } = GROUPS[group], { context } = this;
    if (volume < .03 || at - (this.lastStart.get(group) ?? -Infinity) < spacing || at - (this.lastStart.get(id) ?? -Infinity) < gap) return false;
    const buffer = this.bank.effect(id, this.random());
    if (!buffer) return false;
    const company = [...this.voices.values()].filter(voice => voice.group === group).length;
    let loud = base * volume;
    if (company >= limit && !this.makeRoom(group, loud)) { this.dropped++; return false; }
    if (this.voices.size >= MAX_VOICES && !this.makeRoom(undefined, loud, GROUPS[group].rank)) { this.dropped++; return false; }
    this.lastStart.set(group, at); this.lastStart.set(id, at);
    // Fighting voices share the space, so forty swords are not eight times as loud as five.
    if (group === 'melee' || group === 'shot') loud /= Math.sqrt(1 + company * .35);
    const source = context.createBufferSource(), gain = context.createGain(), place = context.createStereoPanner(), nodes: AudioNode[] = [source, gain, place];
    source.buffer = buffer;
    source.playbackRate.value = group === 'interface' || group === 'event' ? 1 : .93 + this.random() * .14;
    gain.gain.value = loud;
    place.pan.value = Math.max(-1, Math.min(1, pan)) * .75;
    source.connect(gain).connect(place).connect(far ? this.far : group === 'nature' ? this.mixer.ambience : this.mixer.effects);
    const share = far ? room + .3 : room;
    if (share) { const send = context.createGain(); send.gain.value = share; gain.connect(send).connect(this.mixer.effectsRoom); nodes.push(send); }
    source.onended = () => this.release(source);
    source.start(at);
    this.voices.set(source, { group, loud, started: at, gain, nodes });
    this.busiest = Math.max(this.busiest, this.voices.size);
    this.played[id] = (this.played[id] ?? 0) + 1;
    return true;
  }

  /** Fades out the least important voice, if the new one matters more. A sound that is half over counts less. */
  private makeRoom(group: Group | undefined, loud: number, rank = Infinity): boolean {
    const now = this.context.currentTime;
    let quietest: AudioBufferSourceNode | undefined, least = Infinity;
    for (const [source, voice] of this.voices) {
      if (group ? voice.group !== group : GROUPS[voice.group].rank > rank) continue;
      const weight = voice.loud * Math.exp(-(now - voice.started) * 3) + (group ? 0 : GROUPS[voice.group].rank);
      if (weight < least) { least = weight; quietest = source; }
    }
    if (!quietest || group && least >= loud) return false;
    this.fade(quietest);
    return true;
  }

  /** Ends a voice without a click. It no longer counts, but its nodes stay until the fade is over. */
  private fade(source: AudioBufferSourceNode) {
    const now = this.context.currentTime, voice = this.voices.get(source)!, { gain } = voice.gain;
    this.voices.delete(source);
    gain.setValueAtTime(gain.value, now);
    gain.linearRampToValueAtTime(0, now + .02);
    source.onended = () => { for (const node of voice.nodes) node.disconnect(); };
    source.stop(now + .03);
  }

  private release(source: AudioBufferSourceNode) {
    const voice = this.voices.get(source);
    if (!voice) return;
    this.voices.delete(source);
    source.onended = null;
    for (const node of voice.nodes) node.disconnect();
  }
  /** Between two matches. */
  reset() {
    for (const source of [...this.voices.keys()]) this.fade(source);
    this.lastStart.clear();
  }
  dispose() {
    for (const source of [...this.voices.keys()]) { try { source.stop(); } catch { /* It has already ended. */ } this.release(source); }
    this.lastStart.clear();
    this.far.disconnect();
  }
}
