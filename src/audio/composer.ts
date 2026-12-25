import { Random } from './dsp';
import { UNPITCHED, type InstrumentId } from './instruments';

export type Mood = 'calm' | 'tension' | 'battle' | 'victory' | 'defeat';
/** The moods that blend into each other. Victory and defeat play once and then leave quiet. */
export type Blend = Record<'calm' | 'tension' | 'battle' | 'victory', number>;

/**
 * A degree of the scale from 1, or semitones above the tonic with M, m or 5 for the chord's kind, such as '8M'.
 * An s at the end suspends it: the fourth holds the place of the third and gives way in the second half of the bar.
 */
export type Chord = number | `${number}s` | `${number}${'M' | 'm' | '5'}${'' | 's'}`;
export interface Phrase {
  chords: readonly Chord[];
  /** One string per bar with `degree:beats`. 8 is the octave of 1 and `r` is a rest. */
  melody?: readonly string[];
  /** Semitones of another scale, for a change of light. */
  scale?: readonly number[];
  /** Bars, from 0, in which the accompaniment stops and everybody strikes this rhythm together. The tune may go on alone. */
  breaks?: Readonly<Record<number, string>>;
}

/**
 * Rhythms are strings with one character per step, spread evenly over the bar. A digit is a stroke of that
 * strength, a letter from a to i the same strength on the fifth, and anything else is silent.
 */
export type Pattern =
  | { kind: 'pad'; low: number; voices: number; /** Strike again this often per bar. */ times?: number }
  | { kind: 'drone'; notes: readonly number[]; bars?: number }
  | { kind: 'bass'; low: number; rhythms: readonly string[]; /** For the last bar of a phrase. */ close?: readonly string[] }
  /** A short figure that insists. Digits are steps of the scale from the root of the chord, 0 is the step below it, and anything else is silent. */
  | { kind: 'riff'; low: number; figures: readonly string[]; hold?: number }
  | { kind: 'arp'; low: number; /** Steps up the chord, from its lowest tone. -1 rests. */ shapes: readonly (readonly number[])[]; hold?: number; /** Semitones by which a phrase may begin higher or lower. */ roam?: number }
  | { kind: 'stab'; low: number; voices: number; rhythms: readonly string[]; hold?: number }
  | { kind: 'drum'; rhythms: readonly string[]; fill?: string; /** Two pitches make a high and a low drum: letters play the second. */ notes?: readonly number[]; /** Takes to choose from, on the notes above the first. */ takes?: number }
  | { kind: 'lead'; octave: number; /** Take turns with the other leads. */ turn?: number };
export interface Part {
  instrument: InstrumentId;
  /** Loudness in each mood, where 1 is a clear foreground. */
  mix: Partial<Blend>;
  pan?: number;
  /** Share sent to the reverb. */
  room?: number;
  /** Always present. Other parts sometimes rest for a while. */
  steady?: boolean;
  /** How likely this part is to rest for a whole phrase, steady or not. For sounds that tire the ear. */
  rests?: number;
  play: Pattern;
}
export interface Style {
  /** The lowest tonic, as a MIDI note. */
  tonic: number;
  scale: readonly number[];
  beats: number;
  /** Beats per minute. */
  tempo: number;
  battleTempo: number;
  calm: readonly Phrase[];
  tension: readonly Phrase[];
  battle: readonly Phrase[];
  victory: Phrase;
  defeat: Phrase;
  parts: Readonly<Record<string, Part>>;
  /** Evens out the styles. */
  trim?: number;
  /** Evens out how loudly a match ends. */
  ending?: { victory: number; defeat: number; /** The last chord of a victory stands alone, without a stroke beneath it. */ open?: boolean };
}

export interface Note { at: number; beats: number; midi: number; velocity: number; part: string }
export interface Bar { notes: Note[]; beats: number; tempo: number; mood: Mood; /** Pitch classes that belong to the harmony. */ chord: number[]; phraseStart: boolean }

const SILENT: Blend = { calm: 0, tension: 0, battle: 0, victory: 0 };
const SETTINGS: Record<Mood, Blend> = {
  calm: { ...SILENT, calm: 1 }, tension: { ...SILENT, calm: .35, tension: 1 }, battle: { ...SILENT, battle: 1 },
  victory: { ...SILENT, calm: 1.15, battle: .6, victory: 1 }, defeat: { ...SILENT, calm: 1.15 },
};
/** Change of each mood's weight per bar. A battle arrives quickly and leaves slowly. */
const RISE = .67, FALL = .34;

const mod = (value: number, by: number) => ((value % by) + by) % by;

function chordTones(chord: Chord, scale: readonly number[]): number[] {
  if (typeof chord === 'number' || /^\d+s?$/.test(chord)) return [0, 2, 4].map(third => { const step = parseInt(String(chord), 10) - 1 + third; return scale[step % scale.length] + 12 * Math.floor(step / scale.length); });
  const root = parseInt(chord, 10), kind = chord.replace('s', '').at(-1);
  return kind === '5' ? [root, root + 7] : [root, root + (kind === 'M' ? 4 : 3), root + 7];
}

/** Chord tones upwards from `low`, as MIDI notes. */
function ladder(classes: readonly number[], low: number, count: number): number[] {
  const out: number[] = [];
  for (let midi = low; out.length < count; midi++) if (classes.includes(mod(midi, 12))) out.push(midi);
  return out;
}

/** Writes the score one bar at a time. The same style, seed and moods always give the same music. */
export class Composer {
  private readonly random: Random;
  private blend: Blend = { ...SILENT };
  private phrase: Phrase;
  private family: 'calm' | 'tension' | 'battle' | 'victory' | 'defeat' = 'calm';
  private bar = 0;
  private length = 0;
  private total = 0;
  private lead = true;
  private turn = 0;
  private resting = new Set<string>();
  /** Octave or inversion in which each roaming part begins this phrase. */
  private readonly shift = new Map<string, number>();
  private last = -1;
  /** Phrases since the last pause for breath. */
  private busy = 0;
  private breath = false;
  private ended = false;

  constructor(readonly style: Style, seed: number) {
    this.random = new Random(seed);
    this.phrase = style.calm[0];
  }

  /** True after the closing music of a victory or defeat. */
  get finished() { return this.ended; }

  next(mood: Mood): Bar {
    const closing = mood === 'victory' || mood === 'defeat', family = closing || mood !== 'tension' ? mood : 'tension';
    if (!closing) this.ended = false;
    if (family !== this.family || this.bar >= this.length) {
      if (closing && this.family === family && this.length) this.ended = true;
      this.begin(family);
    }
    const { style, phrase, random } = this, target = SETTINGS[mood], blend = this.blend;
    for (const key of ['calm', 'tension', 'battle', 'victory'] as const) {
      if (closing) blend[key] = target[key];
      else blend[key] += Math.max(-FALL, Math.min(RISE, target[key] - blend[key]));
    }
    const last = this.bar === this.length - 1, scale = phrase.scale ?? style.scale, chord = phrase.chords[this.bar % phrase.chords.length], broken = phrase.breaks?.[this.bar];
    const tones = chordTones(chord, scale), classes = tones.map(tone => mod(tone + style.tonic, 12)), held = String(chord).endsWith('s') ? [classes[0], mod(classes[0] + 5, 12), classes[2]] : classes;
    const weight = mood === 'victory' || mood === 'defeat' ? style.ending?.[mood] ?? 1 : 1, heat = Math.min(1, blend.battle + blend.tension * .25);
    const result: Bar = { notes: [], beats: style.beats, tempo: style.tempo + (style.battleTempo - style.tempo) * heat, mood, chord: classes, phraseStart: this.bar === 0 };
    if (closing && last) result.tempo *= .8;
    if (!this.ended) for (const [name, part] of Object.entries(style.parts)) {
      let loud = Object.entries(part.mix).reduce((sum, [key, share]) => sum + (share ?? 0) * blend[key as keyof Blend], 0) * weight;
      if (loud < .02 || this.resting.has(name)) continue;
      const { kind } = part.play;
      if (closing && kind === 'riff') continue;
      const before = result.notes.length;
      // The last bar of an ending holds its chord over one deep stroke.
      if (closing && last && kind !== 'pad' && kind !== 'drone' && kind !== 'lead') {
        if (mood === 'victory' && style.ending?.open) continue;
        if (kind === 'bass' || part.steady && kind === 'drum') this.write(result.notes, name, part, classes, held, tones[0], scale, '9');
      } else this.write(result.notes, name, part, classes, held, tones[0], scale, broken);
      for (let i = before; i < result.notes.length; i++) {
        const note = result.notes[i];
        note.velocity = Math.min(1.2, note.velocity * loud * random.range(.9, 1.06));
        // Nobody plays exactly on the beat.
        if (part.play.kind !== 'pad' && part.play.kind !== 'drone') note.at = Math.max(0, note.at + random.range(-.012, .014));
      }
    }
    this.bar++;
    this.total++;
    return result;
  }

  private begin(family: Composer['family']) {
    const { style, random } = this, entering = family !== this.family;
    this.family = family;
    this.bar = 0;
    this.resting.clear();
    this.breath = false;
    for (const [name, { play }] of Object.entries(style.parts)) if (play.kind === 'arp' && play.roam) this.shift.set(name, random.pick([0, 0, play.roam, -play.roam]));
    if (family === 'victory' || family === 'defeat') {
      this.phrase = style[family];
      this.length = this.phrase.chords.length;
      this.lead = true;
      this.turn = 0;
      return;
    }
    const choices = style[family];
    let index = Math.floor(random.next() * choices.length);
    if (index === this.last && choices.length > 1 && !entering) index = (index + 1) % choices.length;
    if (!this.total) index = 0;
    this.last = index;
    this.phrase = choices[index];
    this.length = this.phrase.chords.length;
    this.busy++;
    if (family !== 'calm') {
      this.lead = entering || random.chance(.75);
      this.turn = Math.floor(random.next() * 4);
      if (!entering) this.rest(.22);
      return;
    }
    // The second half of another tune answers this one now and then, so the same eight bars seldom return.
    const other = random.pick(choices);
    if (this.total && other !== this.phrase && other.chords.length === this.length && this.length > 4 && random.chance(.45)) {
      const half = this.length / 2, rests = Array<string>(half).fill(`r:${style.beats}`), { chords, melody } = this.phrase;
      this.phrase = { chords: [...chords.slice(0, half), ...other.chords.slice(half)], melody: [...melody?.slice(0, half) ?? rests, ...other.melody?.slice(half) ?? rests] };
    }
    // Every third or fourth phrase thins out to its longest notes, so a long match leaves room for the world.
    if (this.busy > 2 && random.chance(.45) || this.busy > 4) {
      this.busy = 0;
      this.breath = true;
      this.length = Math.min(this.length, 4);
    }
    this.lead = !this.breath && (this.total < 2 || random.chance(.68));
    this.turn = Math.floor(random.next() * 4);
    this.rest(this.breath ? 1 : .3);
  }

  /** Lets some of the parts that are not steady sit out until the next phrase. */
  private rest(share: number) {
    for (const [name, part] of Object.entries(this.style.parts)) if (!part.steady && part.play.kind !== 'lead' && this.random.chance(share)) this.resting.add(name);
    for (const [name, { rests = 0 }] of Object.entries(this.style.parts)) if (rests && this.random.chance(rests)) this.resting.add(name);
  }

  private write(out: Note[], part: string, { play }: Part, classes: number[], held: number[], root: number, scale: readonly number[], broken?: string) {
    const { style, random } = this, { beats } = style, last = this.bar === this.length - 1, middle = beats / 2;
    /** The chord at a moment of the bar: a suspension resolves in the middle. */
    const now = (at: number) => at < middle - .01 ? held : classes;
    const rhythm = (options: readonly string[]) => broken ?? options[this.pickFor(part, options.length)];
    const strokes = (line: string, stroke: (at: number, strength: number, second: boolean, gap: number) => void) => {
      const step = beats / line.length;
      for (let i = 0; i < line.length; i++) {
        const digit = line.charCodeAt(i) - 48, letter = line.charCodeAt(i) - 96, second = letter > 0 && letter < 10;
        if (!second && !(digit > 0 && digit < 10)) continue;
        let gap = 1;
        while (i + gap < line.length && !/[1-9a-i]/.test(line[i + gap])) gap++;
        stroke(i * step, (second ? letter : digit) / 9, second, gap * step);
      }
    };
    switch (play.kind) {
      case 'pad': {
        if (broken) return;
        const notes = ladder(classes, play.low, play.voices), times = held === classes ? play.times ?? 1 : 1;
        for (let i = 0; i < times; i++) for (const midi of notes) {
          if (held !== classes && mod(midi, 12) === classes[1]) {
            const above = midi + mod(held[1] - classes[1], 12);
            out.push({ at: 0, beats: middle, midi: above, velocity: .95, part }, { at: middle, beats: middle, midi, velocity: .8, part });
          } else out.push({ at: i * beats / times, beats: beats / times, midi, velocity: .9, part });
        }
        return;
      }
      case 'drone': {
        const bars = play.bars ?? 1;
        if (broken) return;
        if (this.bar % bars === 0) for (const semitones of play.notes) out.push({ at: 0, beats: beats * Math.min(bars, this.length - this.bar), midi: style.tonic + semitones, velocity: .9, part });
        return;
      }
      case 'bass': {
        const base = play.low + mod(style.tonic + root - play.low, 12), fifth = classes.includes(mod(base + 7, 12)) ? base + 7 : base + 12;
        strokes(last && !broken && play.close ? play.close[this.pickFor(part, play.close.length)] : rhythm(play.rhythms), (at, velocity, second, gap) => out.push({ at, beats: gap * (broken && broken.length > 1 ? .5 : .92), midi: second ? fifth : base, velocity, part }));
        return;
      }
      case 'riff': {
        const base = play.low + mod(style.tonic + root - play.low, 12), steps = scale.map(tone => mod(tone - root, 12)), near = (from: number) => steps.find(tone => tone === from || tone === from + 1) ?? from + 1;
        // Chord tones come from the chord, which may be borrowed, and the steps between them from the scale.
        const above = (tone: number) => mod(tone - classes[0], 12), offsets = (at: number) => [near(10) - 12, 0, near(1), above(now(at)[1]), 5, above(classes[2]), near(8), near(10), 12];
        const line = broken ? broken.replace(/[1-9a-i]/g, '1') : play.figures[this.pickFor(part, play.figures.length)], step = beats / line.length;
        for (let i = 0; i < line.length; i++) {
          const digit = line.charCodeAt(i) - 48;
          if (digit < 0 || digit > 8) continue;
          const midi = base + offsets(i * step)[digit], first = i === 0 || line[i - 1] === '.';
          out.push({ at: i * step, beats: step * (play.hold ?? .6), midi: midi < 33 ? midi + 12 : midi, velocity: i === 0 ? 1 : first ? .86 : .74, part });
        }
        return;
      }
      case 'arp': {
        const shape = play.shapes[this.pickFor(part, play.shapes.length)], step = beats / shape.length, low = play.low + (this.shift.get(part) ?? 0), count = Math.max(...shape) + 1, before = ladder(held, low, count), after = ladder(classes, low, count);
        if (broken) return;
        shape.forEach((index, i) => {
          if (index < 0 || random.chance(.05)) return;
          out.push({ at: i * step, beats: step * (play.hold ?? 1), midi: (now(i * step) === held ? before : after)[index], velocity: i === 0 ? .95 : i % 2 ? .66 : .78, part });
        });
        return;
      }
      case 'stab': {
        const before = ladder(held, play.low, play.voices), after = ladder(classes, play.low, play.voices);
        strokes(rhythm(play.rhythms), (at, velocity, _second, gap) => {
          const until = held === classes || at >= middle - .01 ? gap : Math.min(gap, middle - at);
          for (const midi of now(at) === held ? before : after) out.push({ at, beats: Math.min(until, play.hold ?? 1), midi, velocity, part });
        });
        return;
      }
      case 'drum': {
        const line = !broken && last && play.fill ? play.fill : rhythm(play.rhythms), [first, second] = play.notes ?? [UNPITCHED];
        strokes(line, (at, velocity, other) => out.push({ at, beats: .5, midi: (other ? second ?? first : first) + (play.takes ? Math.floor(random.next() * play.takes) : 0), velocity, part }));
        return;
      }
      case 'lead': {
        const bar = this.phrase.melody?.[this.bar % this.phrase.melody.length];
        if (!bar || !this.lead || play.turn !== undefined && play.turn !== this.turn % this.leads) return;
        this.melody(out, part, bar, play.octave, now, scale);
      }
    }
  }

  /** A choice that lasts two bars, so a pattern can settle before it varies. */
  private pickFor(part: string, count: number): number {
    if (count < 2) return 0;
    const seed = [...part].reduce((sum, letter) => sum * 31 + letter.charCodeAt(0) | 0, this.total - this.bar + (this.bar >> 1) * 97 + this.last * 13);
    return Math.floor(new Random(seed).next() * count);
  }

  private get leads(): number {
    return new Set(Object.values(this.style.parts).flatMap(({ play }) => play.kind === 'lead' && play.turn !== undefined ? [play.turn] : [])).size || 1;
  }

  private melody(out: Note[], part: string, line: string, octave: number, chord: (at: number) => readonly number[], scale: readonly number[]) {
    let at = 0;
    for (const token of line.trim().split(/\s+/)) {
      const [name, duration] = token.split(':'), beats = Number(duration);
      if (name !== 'r') {
        const degree = parseInt(name, 10) - 1;
        const pitch = (step: number) => this.style.tonic + 12 * octave + scale[mod(step, scale.length)] + 12 * Math.floor(step / scale.length);
        const midi = beats >= 1 || at % 2 === 0 ? settle(pitch(degree), chord(at)) : pitch(degree);
        // A long note sometimes turns to its neighbour before it moves on, but never the last one of a match.
        const final = (this.family === 'victory' || this.family === 'defeat') && this.bar === this.length - 1, turn = beats >= 1.5 && this.random.chance(.2) && !final ? .5 : 0;
        out.push({ at, beats: (beats - turn) * .96, midi, velocity: at === 0 ? .95 : .84, part });
        if (turn) out.push({ at: at + beats - turn, beats: turn * .9, midi: pitch(degree + (this.random.chance(.6) ? 1 : -1)), velocity: .7, part });
      }
      at += beats;
    }
  }
}

/** Moves a held note off a semitone clash with the chord, to the closest chord tone. */
export function settle(midi: number, classes: readonly number[]): number {
  const pitch = mod(midi, 12);
  if (classes.includes(pitch) || !classes.some(tone => mod(pitch - tone, 12) === 1 || mod(tone - pitch, 12) === 1)) return midi;
  for (const offset of [-1, 1, -2, 2]) if (classes.includes(mod(midi + offset, 12))) return midi + offset;
  return midi;
}

/** Notes that the given moods are likely to ask for, most urgent first. */
export function* rehearse(style: Style, moods: readonly Mood[], bars: number): Generator<Note> {
  // A few short performances meet more of the tunes and players than one long one.
  for (const mood of moods) for (const seed of [11, 12, 13, 14]) {
    const composer = new Composer(style, seed);
    for (let i = 0; i < bars && !composer.finished; i++) yield* composer.next(mood).notes;
  }
}
