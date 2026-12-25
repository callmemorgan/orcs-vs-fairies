import { fadeEnd, filter, harmonics, knock, level, midiHz, mix, noise, pluck, Random, saturate, shape, spectrumLoop, struck, sweep, type Overtone } from './dsp';

export interface Instrument {
  /** A loop sounds for as long as a note is held. A hit dies away by itself. */
  kind: 'loop' | 'hit';
  /** Samples per second of the recording. Dark sounds need fewer. */
  rate: number;
  /** Semitones between recordings. Notes in between change the playback speed. 0 for a single recording. */
  step: number;
  /** Different recordings of something without a pitch, on the notes from `UNPITCHED` up. */
  takes?: number;
  /** Seconds to full loudness and to silence, for loops. */
  attack: number;
  release: number;
  /** Lowpass for each note as a multiple of its pitch: how it opens on the attack and where it settles. */
  blow?: readonly [peak: number, settled: number];
  render(midi: number, rate: number, random: Random): Float32Array[];
}

/** A single recording is made at this note, so other notes tune it. */
export const UNPITCHED = 60;
const LOOP = 1 << 16;
const loop = (rate: number, attack: number, release: number, render: Instrument['render'], step = 3): Instrument => ({ kind: 'loop', rate, step, attack, release, render });
const hit = (rate: number, render: (hz: number, rate: number, random: Random) => Float32Array, step = 3): Instrument => ({
  kind: 'hit', rate, step, attack: 0, release: .25, render: (midi, at, random) => [fadeEnd(render(midiHz(midi), at, random), at, .12)],
});
const drum = (rate: number, render: (rate: number, random: Random) => Float32Array, takes = 1) => ({ ...hit(rate, (_, at, random) => render(at, random), 0), takes });
/** A few dry impacts at uneven moments, the way loose things knock together. */
const loose = (rate: number, random: Random, count: number, gap: number, one: (at: number) => Float32Array) => {
  const out = new Float32Array(Math.ceil(rate * (count * gap * 1.6 + .16)));
  for (let i = 0, at = 0; i < count; i++, at += gap * (.35 + random.next() ** 1.5 * 1.6)) mix(out, one(i), i ? random.range(.2, .75) : 1, rate, at);
  return out;
};

/** Resonances of a throat or a body, as loudness at a pitch. */
const formants = (hz: number, peaks: readonly (readonly [hz: number, width: number, level: number])[]) =>
  peaks.reduce((sum, [at, width, height]) => sum + height * Math.exp(-(((hz - at) / width) ** 2)), .02);
const AH = [[620, 130, 1], [1080, 160, .55], [2500, 260, .16]] as const, OO = [[340, 100, 1], [780, 130, .3], [2300, 240, .04]] as const;

const bellPartials = (hz: number, length: number): Overtone[] => ([
  [.5, .35, 1], [1, .8, .8], [1.19, .5, .62], [1.5, .22, .5], [2, 1, .46], [2.51, .3, .3], [2.66, .22, .28], [3.01, .3, .24], [4.1, .2, .16], [5.4, .1, .1],
] as const).map(([ratio, loud, decay]) => [hz * ratio, loud, decay * length]);

export const INSTRUMENTS = {
  strings: loop(24000, .5, .9, (midi, rate, random) => {
    const hz = midiHz(midi);
    return spectrumLoop(rate, LOOP, 2, random, harmonics(hz, 7000, 13, (n, at) => n ** -1.15 * (1 + formants(at, [[450, 200, .7], [1200, 400, .5]])) / (1 + (at / 3400) ** 4)));
  }),
  /** Fewer players, closer and darker. */
  cello: loop(24000, .16, .35, (midi, rate, random) => {
    const hz = midiHz(midi);
    return spectrumLoop(rate, LOOP, 1, random, harmonics(hz, 5000, 6, (n, at) => n ** -.95 * (.5 + formants(at, [[220, 90, .8], [420, 120, .9], [950, 250, .7]])) / (1 + (at / 2300) ** 4)));
  }),
  choir: loop(24000, .55, 1.1, (midi, rate, random) => {
    const hz = midiHz(midi);
    return spectrumLoop(rate, LOOP, 2, random, harmonics(hz, 4500, 15, (n, at) => n ** -.4 * formants(at, AH)), at => at > 500 ? .0001 * formants(at, AH) : 0);
  }),
  hum: loop(24000, .7, 1.2, (midi, rate, random) => {
    const hz = midiHz(midi);
    return spectrumLoop(rate, LOOP, 2, random, harmonics(hz, 3200, 18, (n, at) => n ** -.6 * formants(at, OO)));
  }),
  /** Low brass in unison. */
  brass: { ...loop(24000, .07, .22, (midi, rate, random) => {
    const hz = midiHz(midi);
    return spectrumLoop(rate, LOOP, 1, random, harmonics(hz, 6000, 5, (n, at) => n ** -.55 * (.35 + formants(at, [[520, 260, 1], [1300, 420, .5]])) / (1 + (at / 2900) ** 4)));
  }), blow: [9, 5] },
  horn: { ...loop(24000, .09, .3, (midi, rate, random) => {
    const hz = midiHz(midi);
    return spectrumLoop(rate, LOOP, 1, random, harmonics(hz, 4200, 4, (n, at) => n ** -1 * (.4 + formants(at, [[380, 180, 1], [820, 260, .4]])) / (1 + (at / 1500) ** 4)));
  }), blow: [8, 5] },
  /** A throat drone: a low buzz whose overtones whistle through. */
  throat: loop(24000, .8, 1.4, (midi, rate, random) => {
    const hz = midiHz(midi);
    return spectrumLoop(rate, LOOP, 1, random, harmonics(hz, 2600, 7, (n, at) => n ** -.7 * (.3 + formants(at, [[240, 90, .9], [hz * 8, hz * .8, 1.6], [hz * 12, hz * .7, .7]]))));
  }),
  /** Beating, slightly stretched partials, as from the rim of a glass. */
  glasspad: loop(24000, .8, 1.3, (midi, rate, random) => {
    const hz = midiHz(midi);
    return spectrumLoop(rate, LOOP, 2, random, [[1, 1], [2.003, .32], [3.01, .2], [4.02, .07], [5.05, .06]].map(([ratio, loud]) => ({ hz: hz * ratio, level: loud, width: hz * ratio * .0035 })));
  }),
  flute: loop(32000, .06, .14, (midi, rate, random) => {
    // Whole numbers of cycles fit the loop, vibrato included.
    const size = LOOP * 2, cycles = Math.round(midiHz(midi) * size / rate), wobble = Math.round(5.1 * size / rate), hz = cycles * rate / size;
    const breath = spectrumLoop(rate, size, 1, random, [{ hz, level: .05, width: hz * .06 }, { hz: hz * 2, level: .025, width: hz * .16 }], at => at > 900 ? .0009 / (1 + (at / 4200) ** 3) : 0)[0];
    for (let i = 0; i < size; i++) {
      const sway = Math.sin(2 * Math.PI * wobble * i / size), turn = 2 * Math.PI * cycles * i / size + sway * .22 * hz / 520;
      breath[i] += (Math.sin(turn) + .26 * Math.sin(2 * turn) + .11 * Math.sin(3 * turn) + .03 * Math.sin(4 * turn)) * (1 + sway * .09);
    }
    return [breath];
  }),
  harp: hit(32000, (hz, rate, random) => {
    const seconds = Math.min(3.2, 1.2 + 500 / hz), out = pluck(rate, seconds, hz, random, { bright: .38, decay: seconds * 1.1, position: .42, touch: .003 });
    return mix(out, struck(rate, seconds, [[hz, .5, seconds * .7], [hz * 2, .16, seconds * .4]], random, .003), .5);
  }),
  lute: hit(32000, (hz, rate, random) => {
    // Gut strings under the thumb, over a deep body.
    const out = pluck(rate, 1.2, hz, random, { bright: .4, decay: .95, position: .34, touch: .004, top: 7 });
    return mix(filter(out, rate, 'high', 90), knock(rate, [[150, 1, .07], [310, .5, .05]], random, .01), .35);
  }),
  /** Round and full, as if the string were stretched over a shell full of water. */
  shellharp: hit(24000, (hz, rate, random) => {
    const out = struck(rate, 2.2, [[hz, 1, 2], [hz * 1.003, .3, 1.6], [hz * 2, .42, 1.1], [hz * 3, .13, .6], [hz * 4.01, .05, .3]], random, .007);
    return mix(out, pluck(rate, 1.2, hz, random, { bright: .25, decay: .8, position: .45, touch: .006, top: 5 }), .3);
  }),
  /** A bow on an empty box: the odd overtones of a closed pipe, thin and far away. */
  hollow: loop(24000, .13, .6, (midi, rate, random) => {
    const hz = midiHz(midi);
    return spectrumLoop(rate, LOOP, 1, random, harmonics(hz, 4200, 5, (n, at) => (n % 2 ? 1 : .14) * n ** -.9 * (.45 + formants(at, [[480, 160, .8], [1350, 300, .5]])) / (1 + (at / 2100) ** 4)), at => at > 300 ? .00035 * formants(at, [[800, 400, 1], [1900, 500, .5]]) : 0);
  }),
  musicbox: hit(32000, (hz, rate, random) => {
    const out = struck(rate, 2, [[hz, 1, 1.9], [hz * 2.02, .14, .9], [hz * 5.93, .11, .24], [hz * 11.2, .02, .08]], random);
    return mix(out, shape(filter(noise(rate, .02, random), rate, 'high', 2500), rate, 0.001, .012), .06);
  }),
  glass: hit(32000, (hz, rate, random) => struck(rate, 2.8, [[hz, 1, 2.7], [hz * 1.004, .4, 2.3], [hz * 2.76, .3, 1.1], [hz * 5.4, .13, .45], [hz * 8.9, .05, .2]], random, .004)),
  marimba: hit(32000, (hz, rate, random) => {
    const out = struck(rate, 1.1, [[hz, 1, .9], [hz * 3.93, .28, .22], [hz * 9.4, .1, .07]], random);
    return mix(out, shape(filter(noise(rate, .03, random), rate, 'band', 900), rate, .001, .02), .2);
  }),
  bell: hit(24000, (hz, rate, random) => struck(rate, 5.5, bellPartials(hz, 6), random, .002), 4),
  chime: hit(32000, (hz, rate, random) => struck(rate, 2.6, bellPartials(hz, 2.4), random, .001)),
  timpani: hit(24000, (hz, rate, random) => {
    const out = struck(rate, 1.8, [[hz, 1, 1.7], [hz * 1.5, .55, 1.1], [hz * 1.98, .35, .8], [hz * 2.44, .2, .5]], random, .003);
    return mix(out, shape(filter(noise(rate, .06, random), rate, 'low', 700), rate, .001, .05), .6);
  }),

  wardrum: drum(24000, (rate, random) => {
    const out = shape(sweep(rate, 1.3, 128, 55, .28, [1, .25]), rate, .002, .95);
    mix(out, struck(rate, .8, [[131, .3, .5], [189, .2, .35], [254, .13, .25]], random), 1);
    mix(out, shape(filter(noise(rate, .09, random), rate, 'low', 1500), rate, .001, .05), .7);
    return saturate(out, 1.4);
  }),
  tom: drum(24000, (rate, random) => {
    const out = shape(sweep(rate, .6, 190, 104, .35, [1, .3]), rate, .0015, .42);
    mix(out, struck(rate, .4, [[236, .22, .22], [331, .14, .16]], random));
    return saturate(mix(out, shape(filter(noise(rate, .05, random), rate, 'low', 2600), rate, .001, .03), .6), 1.3);
  }),
  /** A shallow drum played with the fingers. */
  framedrum: drum(32000, (rate, random) => {
    const out = shape(sweep(rate, .55, 132, 92, .4), rate, .002, .4);
    mix(out, struck(rate, .3, [[205, .25, .2], [318, .15, .12]], random));
    return mix(out, shape(filter(noise(rate, .12, random), rate, 'band', 2300, .8), rate, .001, .07), .3);
  }),
  rim: drum(32000, (rate, random) => {
    const out = struck(rate, .16, [[820, .8, .07], [1370, .6, .05], [2210, .3, .035]], random, .0006);
    return mix(out, shape(filter(noise(rate, .02, random), rate, 'high', 1800), rate, .0005, .012), .35);
  }),
  /** Wood and hide: shields, straps and clubs that shift against each other. */
  clatter: drum(24000, (rate, random) => loose(rate, random, 3, .062, i => {
    const out = knock(rate, [[random.range(210, 290), 1, .07], [random.range(410, 560), .8, .05], [random.range(850, 1100), .3, .025]], random, .006);
    return i === 1 ? knock(rate, [[random.range(105, 135), 1.2, .075], [random.range(320, 380), .5, .035]], random, .012) : out;
  }), 5),
  /** Dry bones: thin, brittle and never evenly spaced. */
  bones: drum(32000, (rate, random) => loose(rate, random, 4, .055, () =>
    knock(rate, [[random.range(560, 860), .9, .026], [random.range(1250, 1700), 1, .018], [random.range(2500, 3300), .45, .01]], random, .0025)), 5),
  shaker: drum(32000, (rate, random) => shape(filter(noise(rate, .13, random), rate, 'band', 6200, .8), rate, .022, .1)),
  tick: drum(32000, (rate, random) => {
    const out = struck(rate, .07, [[2630, .7, .03], [4180, .5, .022], [6050, .2, .014]], random, .0004);
    return mix(out, shape(noise(rate, .006, random), rate, .0003, .005), .25);
  }),
  tock: drum(32000, (rate, random) => struck(rate, .1, [[1180, .8, .05], [1910, .4, .035], [3240, .2, .02]], random, .0005)),
  anvil: drum(32000, (rate, random) => {
    const out = struck(rate, 1.6, [[587, .22, .9], [1174, .5, 1.3], [1762, .4, 1.1], [2349, .42, .9], [3520, .32, .6], [4710, .2, .4], [6290, .13, .25]], random, .0006);
    return mix(out, shape(filter(noise(rate, .02, random), rate, 'high', 3000), rate, .0004, .012), .4);
  }),
  /** Steam or a wave drawing breath: noise that opens and closes. */
  swell: drum(24000, (rate, random) => {
    const out = filter(noise(rate, 3.4, random), rate, 'band', 420, .7, 1500);
    for (let i = 0; i < out.length; i++) out[i] *= Math.sin(Math.PI * (i / out.length) ** .8) ** 2;
    return out;
  }),
  gong: drum(24000, (rate, random) => {
    const partials: Overtone[] = [[73.4, .9, 4.6], [110.1, .5, 3.6], [146.6, .5, 3.4]];
    for (let i = 0; i < 26; i++) partials.push([random.range(180, 2400), random.range(.05, .2), random.range(.8, 2.6)]);
    return struck(rate, 5, partials, random, .012);
  }),
} satisfies Record<string, Instrument>;
export type InstrumentId = keyof typeof INSTRUMENTS;

/** The recording that serves a note. */
export function recordedNote(id: InstrumentId, midi: number): number {
  const { step, takes = 1 }: Instrument = INSTRUMENTS[id];
  return step ? Math.round(midi / step) * step : UNPITCHED + Math.max(0, midi - UNPITCHED) % takes;
}

export function renderInstrument(id: InstrumentId, midi: number): { rate: number; channels: Float32Array[] } {
  const instrument: Instrument = INSTRUMENTS[id];
  const random = new Random(midi * 7919 + [...id].reduce((sum, letter) => sum * 31 + letter.charCodeAt(0) | 0, 7));
  return { rate: instrument.rate, channels: level(instrument.render(midi, instrument.rate, random), instrument.rate) };
}
