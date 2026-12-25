import { fadeEnd, filter, harmonics, level, mix, noise, pluck, Random, saturate, shape, silence, spectrumLoop, struck, sweep, type Overtone } from './dsp';

export const EFFECT_RATE = 44100;
const RATE = EFFECT_RATE;

type Make = (random: Random) => Float32Array;
interface Effect { /** Different takes, so repeats do not sound like a machine. */ takes: number; make: Make; /** Loops keep their exact ends. */ loop?: boolean }

const burst = (random: Random, seconds: number, kind: 'low' | 'high' | 'band', hz: number, decay: number, attack = .001, q = .7, to = hz) =>
  shape(filter(noise(RATE, seconds, random), RATE, kind, hz, q, to), RATE, attack, decay);
const thump = (from: number, to: number, seconds: number, decay = seconds * .8) => shape(sweep(RATE, seconds, from, to, .4, [1, .2]), RATE, .0015, decay);
/** Ringing metal: partials without a common pitch. */
const metal = (random: Random, low: number, high: number, count: number, seconds: number) => {
  const partials: Overtone[] = [];
  for (let i = 0; i < count; i++) partials.push([low * (high / low) ** ((i + random.next() * .7) / count), random.range(.35, 1) / (1 + i * .16), seconds * random.range(.35, 1)]);
  return struck(RATE, seconds, partials, random, .0006);
};
const layered = (seconds: number, ...layers: [sound: Float32Array, level: number, at?: number][]) => {
  const out = silence(RATE, seconds);
  for (const [sound, loud, at = 0] of layers) mix(out, sound, loud, RATE, at);
  return out;
};
const whoosh = (random: Random, seconds: number, from: number, to: number) => {
  const out = filter(noise(RATE, seconds, random), RATE, 'band', from, 1.1, to);
  for (let i = 0; i < out.length; i++) out[i] *= Math.sin(Math.PI * i / out.length) ** 2;
  return out;
};
/** A voice: a buzz through two moving resonances. */
const voice = (random: Random, seconds: number, from: number, to: number, first: number, second: number, rough = .2) => {
  const buzz = silence(RATE, seconds);
  let phase = 0, jitter = 0;
  for (let i = 0; i < buzz.length; i++) {
    jitter += (random.next() * 2 - 1 - jitter) * .02;
    phase = (phase + from * (to / from) ** (i / buzz.length) * (1 + jitter * rough) / RATE) % 1;
    buzz[i] = (1 - 2 * phase) * .7 + (random.next() * 2 - 1) * rough * .5;
  }
  const out = filter(buzz.slice(), RATE, 'band', first, 3, first * .8);
  mix(out, filter(buzz, RATE, 'band', second, 5, second * .85), .55);
  return shape(out, RATE, .025, seconds * .9);
};
const bell = (hz: number, seconds: number, random: Random) => struck(RATE, seconds, [[hz, 1, seconds], [hz * 2, .3, seconds * .6], [hz * 2.99, .16, seconds * .35], [hz * 5.1, .06, seconds * .15]], random, .002);
const notes = (random: Random, seconds: number, tune: readonly (readonly [hz: number, at: number])[], play: (hz: number, random: Random) => Float32Array) => {
  const out = silence(RATE, seconds);
  for (const [hz, at] of tune) mix(out, play(hz, random), .7, RATE, at);
  return out;
};
const brass = (random: Random, hz: number, seconds: number) => {
  const loop = spectrumLoop(RATE, 1 << 15, 1, random, harmonics(hz, 5000, 6, (n, at) => n ** -.6 / (1 + (at / 2200) ** 3)))[0], out = silence(RATE, seconds);
  for (let i = 0; i < out.length; i++) out[i] = loop[i % loop.length] * Math.min(1, i / (RATE * .035)) * Math.min(1, (out.length - i) / (RATE * .12));
  return filter(out, RATE, 'low', 900, .7, 2600);
};
const chirp = (random: Random, count: number, from: number, to: number, seconds: number, gap: number) => {
  const out = silence(RATE, count * (seconds + gap) + .1);
  for (let i = 0; i < count; i++) {
    const tune = random.range(.94, 1.06), note = sweep(RATE, seconds, from * tune, to * tune, random.range(.6, 1.5));
    for (let j = 0; j < note.length; j++) note[j] *= Math.sin(Math.PI * j / note.length) ** 1.5;
    mix(out, note, random.range(.5, 1), RATE, i * (seconds + gap) + random.range(0, gap * .3));
  }
  return out;
};
/** Several seconds of filtered noise without a seam. */
const bed = (random: Random, spectrum: (hz: number) => number, movement = .35, size = 1 << 18) => {
  const out = spectrumLoop(RATE, size, 1, random, [], spectrum)[0];
  // Slow swells that return to their start with the loop.
  const phases = [random.next(), random.next(), random.next()];
  for (let i = 0; i < size; i++) out[i] *= 1 + movement * (Math.sin(2 * Math.PI * (i / size + phases[0])) * .5 + Math.sin(2 * Math.PI * (2 * i / size + phases[1])) * .3 + Math.sin(2 * Math.PI * (5 * i / size + phases[2])) * .2);
  return out;
};
const crackle = (random: Random, seconds: number, count: number, low: number, high: number, early = 1.6) => {
  const out = silence(RATE, seconds);
  for (let i = 0; i < count; i++) {
    const at = seconds * .85 * random.next() ** early, hz = random.range(low, high);
    mix(out, layered(.12, [struck(RATE, .1, [[hz, 1, .05], [hz * 1.7, .5, .035]], random, .0008), 1], [burst(random, .04, 'band', hz * 2, .02), .5]), random.range(.15, .8) * (1 - at / seconds * .6), RATE, at);
  }
  return out;
};

const C5 = 523.25, E5 = 659.26, G5 = 783.99, C6 = 1046.5, D5 = 587.33, A5 = 880;

const LIBRARY = {
  // Interface
  click: { takes: 2, make: r => layered(.06, [struck(RATE, .05, [[1500, .6, .025], [2350, .3, .015]], r, .0008), 1], [burst(r, .012, 'high', 2500, .006), .25]) },
  select: { takes: 2, make: r => layered(.2, [struck(RATE, .18, [[C5, 1, .13], [C5 * 2, .3, .08]], r, .003), 1], [struck(RATE, .05, [[1900, .5, .02]], r), .3]) },
  order: { takes: 2, make: r => layered(.26, [struck(RATE, .12, [[392, 1, .1], [784, .3, .06]], r, .002), .8], [struck(RATE, .18, [[C5, 1, .15], [C6, .3, .09]], r, .002), .9, .06]) },
  denied: { takes: 1, make: r => layered(.3, [struck(RATE, .14, [[196, 1, .1], [392, .5, .06], [588, .25, .04]], r, .003), 1], [struck(RATE, .18, [[156, 1, .13], [312, .5, .07], [468, .25, .05]], r, .003), 1, .1]) },
  place: { takes: 2, make: r => layered(.45, [thump(150, 70, .3), 1], [burst(r, .14, 'band', 700, .08), .5], [crackle(r, .3, 5, 500, 1200), .3, .04]) },
  alert: { takes: 1, make: r => layered(1.15, [brass(r, 293.7, .3), 1], [brass(r, 440, .55), 1, .26], [brass(r, 220, .55), .5, .26]) },
  finished: { takes: 1, make: r => layered(1.6, [thump(140, 80, .2), .5], [notes(r, 1.5, [[C5, .06], [E5, .16], [G5, .26]], (hz, x) => bell(hz, 1.1, x)), .7]) },
  learned: { takes: 1, make: r => notes(r, 2, [[D5, 0], [A5, .1], [D5 * 2, .2], [A5 * 2, .32]], (hz, x) => bell(hz, 1.4, x)) },
  age: {
    takes: 1, make: r => {
      const out = layered(4, [thump(95, 38, 1.2), 1.1], [metal(r, 180, 2600, 24, 3.6), .3], [struck(RATE, 3.6, [[73.4, .8, 3.4], [146.8, .5, 2.8], [220, .3, 2.2]], r, .01), .7]);
      mix(out, notes(r, 3.4, [[293.7, .5], [370, .72], [440, .94], [587.3, 1.16]], (hz, x) => layered(1.9, [brass(x, hz, 1.6), .5], [bell(hz * 2, 1.8, x), .5])), .9);
      return out;
    },
  },
  // Each faction greets a recruit in its own way.
  recruitOrcs: { takes: 1, make: r => layered(.9, [thump(130, 60, .4), .8], [brass(r, 146.8, .3), .9, .05], [brass(r, 220, .4), .9, .26]) },
  recruitFairies: { takes: 1, make: r => notes(r, 1.8, [[392, 0], [493.9, .07], [587.3, .14], [740, .21], [784, .28]], (hz, x) => pluck(RATE, 1.3, hz, x, { bright: .45, decay: 1.2, position: .4 })) },
  recruitDwarves: { takes: 1, make: r => layered(1.2, [metal(r, 900, 5200, 9, .9), .7], [brass(r, 130.8, .5), .8, .08], [metal(r, 900, 5200, 9, .9), .45, .22]) },
  recruitUndead: { takes: 1, make: r => layered(2, [struck(RATE, 1.9, [[123.5, .6, 1.8], [247, 1, 1.6], [294, .5, 1.1], [494, .4, .9], [740, .2, .5]], r, .003), 1], [crackle(r, .5, 8, 900, 2300, 1), .35, .12]) },
  recruitTideborn: { takes: 1, make: r => layered(1.3, [brass(r, 164.8, .42), .7], [brass(r, 246.9, .55), .7, .24], [whoosh(r, .9, 500, 1600), .3]) },
  recruitAutomata: { takes: 1, make: r => layered(1.4, [notes(r, 1.3, [[440, 0], [659.3, .08], [830.6, .16], [880, .24]], (hz, x) => bell(hz, .9, x)), .8], [crackle(r, .3, 7, 2200, 4300, 1), .3]) },

  // Close combat, by what the attacker swings
  blade: { takes: 5, make: r => layered(.5, [whoosh(r, .09, 1800, 4200), .3], [metal(r, 1900, 7800, 12, .34), .85, .035], [burst(r, .03, 'high', 3000, .014), .55, .035], [thump(230, 120, .08), .5, .035]) },
  axe: { takes: 5, make: r => layered(.5, [whoosh(r, .1, 700, 1900), .35], [thump(170, 66, .22), 1, .04], [metal(r, 850, 4300, 9, .22), .5, .04], [burst(r, .07, 'band', 1300, .045), .7, .04]) },
  hammer: { takes: 5, make: r => layered(.6, [thump(140, 52, .28), 1.1, .03], [metal(r, 620, 3300, 8, .4), .6, .03], [burst(r, .05, 'low', 2200, .03), .6, .03]) },
  bone: { takes: 5, make: r => layered(.4, [whoosh(r, .08, 1200, 2600), .25], [struck(RATE, .16, [[r.range(780, 980), 1, .06], [r.range(1500, 1900), .7, .045], [r.range(2700, 3300), .35, .03]], r, .0006), 1, .03], [thump(210, 110, .1), .5, .03], [metal(r, 2400, 6000, 5, .16), .22, .035]) },
  thorn: { takes: 5, make: r => layered(.4, [whoosh(r, .11, 2300, 5600), .5], [struck(RATE, .2, [[r.range(1150, 1350), .7, .09], [r.range(2500, 2900), .5, .07]], r, .0008), .7, .05], [burst(r, .05, 'band', 2600, .03), .6, .05], [thump(250, 150, .07), .4, .05]) },
  shell: { takes: 5, make: r => layered(.45, [thump(200, 82, .16), .9, .02], [struck(RATE, .2, [[r.range(420, 520), .8, .09], [r.range(980, 1200), .5, .06]], r, .001), .8, .02], [burst(r, .16, 'band', 1500, .1, .004, .8, 700), .5, .03]) },
  piston: { takes: 5, make: r => layered(.45, [burst(r, .1, 'high', 3600, .07, .01), .22], [thump(165, 74, .16), .9, .05], [metal(r, 1300, 5200, 8, .2), .5, .05], [struck(RATE, .1, [[r.range(300, 360), .8, .05]], r), .6, .05]) },
  wall: { takes: 4, make: r => layered(.7, [thump(120, 46, .3), 1.1], [burst(r, .16, 'low', 1100, .1), .9], [crackle(r, .5, 7, 350, 1100), .5, .03]) },
  // Ranged attacks
  arrow: { takes: 5, make: r => layered(.42, [pluck(RATE, .16, r.range(150, 190), r, { bright: .8, decay: .16, position: .1 }), .8], [whoosh(r, .26, 3400, 1700), .7, .03]) },
  bolt: { takes: 5, make: r => layered(.42, [struck(RATE, .07, [[r.range(420, 520), 1, .04], [1250, .6, .025]], r, .0005), .9], [thump(190, 92, .1), .7], [whoosh(r, .22, 2600, 1100), .55, .025]) },
  musket: { takes: 5, make: r => saturate(layered(.8, [burst(r, .6, 'low', 5200, .26, .0006, .6, 380), 1.3], [thump(165, 48, .24), 1], [burst(r, .02, 'high', 2600, .01), .8]), 1.6) },
  harpoon: { takes: 5, make: r => layered(.5, [thump(240, 105, .12), .7], [pluck(RATE, .3, r.range(92, 110), r, { bright: .6, decay: .3, position: .14 }), .7], [whoosh(r, .34, 1500, 600), .7, .03]) },
  beam: {
    takes: 4, make: r => {
      const tone = sweep(RATE, .34, r.range(1750, 2000), 520, .55, [.7, .3, .2]), ring = sweep(RATE, .34, 236, 118, 1);
      for (let i = 0; i < tone.length; i++) tone[i] *= .65 + .35 * ring[i];
      return layered(.5, [shape(tone, RATE, .004, .24), .8], [bell(2637, .4, r), .2], [burst(r, .03, 'high', 4000, .015), .4]);
    },
  },
  orb: { takes: 4, make: r => layered(.7, [shape(sweep(RATE, .5, r.range(360, 420), 780, .7, [.7, .2, .1]), RATE, .05, .36), .7], [whoosh(r, .42, 900, 2600), .6], [bell(1174 * r.range(.97, 1.03), .6, r), .16, .1]) },
  cannon: { takes: 3, make: r => saturate(layered(1.5, [thump(105, 32, .8), 1.4], [burst(r, 1.2, 'low', 3000, .7, .001, .6, 160), 1.3], [burst(r, .03, 'band', 1800, .02), .8]), 2) },
  catapult: { takes: 3, make: r => layered(1, [struck(RATE, .4, [[176, .8, .2], [262, .5, .14], [415, .3, .09]], r, .002), .9, .07], [thump(120, 60, .3), .8, .09], [whoosh(r, .55, 420, 1100), .8, .12], [crackle(r, .12, 4, 700, 1300, 1), .4]) },
  impact: { takes: 4, make: r => saturate(layered(1.7, [thump(88, 28, 1), 1.5], [burst(r, 1.3, 'low', 2400, .8, .002, .6, 130), 1.4], [crackle(r, 1.1, 12, 300, 1200), .5, .08]), 1.8) },
  // Magic
  cast: { takes: 3, make: r => layered(1.3, [whoosh(r, .7, 700, 3200), .45], [notes(r, 1.2, [[587.3, .05], [880, .12], [1174.7, .19], [1760, .26]], (hz, x) => bell(hz * r.range(.998, 1.002), .8, x)), .6]) },
  heal: { takes: 2, make: r => layered(1.8, [notes(r, 1.7, [[C5, 0], [G5, .11], [C6, .22], [E5 * 2, .33]], (hz, x) => shape(sweep(RATE, 1.2, hz, hz, 1, [1, .12]), RATE, .09, .95)), .8], [whoosh(r, 1.1, 1800, 4200), .14]) },
  curse: { takes: 2, make: r => layered(1.7, [voice(r, 1.4, 98, 74, 420, 860, .5), 1], [whoosh(r, 1.3, 260, 900), .8], [struck(RATE, 1.4, [[185, .5, 1.2], [277, .4, .9]], r, .05), .3]) },
  ward: { takes: 2, make: r => layered(1.3, [shape(sweep(RATE, 1, 220, 440, .5, [.6, .3, .2, .1]), RATE, .1, .8), .6], [bell(1318.5, 1, r), .4, .12], [bell(1975.5, .9, r), .3, .2]) },
  horn: { takes: 2, make: r => layered(1.3, [brass(r, 110, 1.05), 1], [brass(r, 165, .9), .7, .12], [thump(120, 56, .4), .7]) },

  // Work
  chop: { takes: 5, make: r => layered(.36, [thump(r.range(230, 280), 128, .09), .9], [struck(RATE, .13, [[r.range(480, 580), .8, .06], [r.range(1050, 1250), .5, .04]], r, .0008), .9], [burst(r, .05, 'band', 1700, .028), .8], [crackle(r, .2, 3, 1500, 2600), .2, .03]) },
  mine: { takes: 5, make: r => layered(.5, [metal(r, 1500, 5600, 7, .36), .7], [burst(r, .03, 'band', 2600, .015), .8], [thump(210, 120, .07), .5], [crackle(r, .3, 5, 700, 1700), .3, .05]) },
  crystal: { takes: 5, make: r => layered(.8, [bell(r.range(1480, 1620), .7, r), .8], [bell(r.range(2650, 2900), .5, r), .4, .012], [burst(r, .02, 'high', 3500, .01), .4]) },
  build: { takes: 5, make: r => layered(.3, [struck(RATE, .16, [[r.range(610, 720), 1, .07], [r.range(1400, 1600), .5, .045], [2700, .25, .02]], r, .0006), 1], [thump(200, 120, .08), .6], [burst(r, .02, 'high', 2000, .01), .4]) },

  // The end of a unit or a building
  fallen: { takes: 5, make: r => { const deep = r.range(.85, 1.25); return layered(.95, [voice(r, .36, 150 * deep, 84 * deep, 620, 1150, .35), .9], [thump(120, 58, .2), .9, .3], [burst(r, .2, 'band', 900, .12, .006), .5, .31]); } },
  fallenFairy: { takes: 4, make: r => layered(1.2, [voice(r, .3, 420 * r.range(.92, 1.1), 260, 900, 2100, .2), .5], [notes(r, 1, [[1760, .12], [1318, .2], [988, .28], [740, .36]], (hz, x) => bell(hz * r.range(.98, 1.02), .5, x)), .5], [burst(r, .16, 'band', 1300, .1, .01), .3, .34]) },
  fallenBones: { takes: 4, make: r => layered(1, [crackle(r, .8, 15, 750, 2300, 1.3), 1], [thump(130, 70, .14), .5, .05], [whoosh(r, .6, 500, 240), .4]) },
  fallenMachine: { takes: 4, make: r => layered(1.1, [shape(sweep(RATE, .75, r.range(480, 560), 58, .8, [.6, .3, .25, .15]), RATE, .004, .7), .5], [metal(r, 700, 4100, 9, .4), .6, .36], [thump(120, 52, .22), .8, .36], [burst(r, .4, 'high', 4200, .3, .03), .14, .1]) },
  collapse: { takes: 3, make: r => saturate(layered(3.2, [thump(72, 26, 1.8), 1.2], [burst(r, 2.8, 'low', 1500, 1.9, .02, .6, 120), 1.5], [crackle(r, 2.5, 34, 180, 950, 1.3), .9], [thump(95, 40, .5), .8, .55], [thump(84, 34, .6), .7, 1.05]), 1.5) },

  // The world
  wind: { takes: 1, loop: true, make: r => bed(r, hz => 1 / (1 + (hz / 260) ** 1.6) * (hz > 60 ? 1 : 0) + .16 * Math.exp(-(((hz - 720) / 240) ** 2)), .15) },
  coldwind: { takes: 1, loop: true, make: r => bed(r, hz => .7 / (1 + (hz / 220) ** 1.5) * (hz > 60 ? 1 : 0) + .5 * Math.exp(-(((hz - 610) / 70) ** 2)) + .3 * Math.exp(-(((hz - 930) / 90) ** 2)), .2) },
  leaves: { takes: 1, loop: true, make: r => bed(r, hz => hz < 900 ? 0 : .6 * Math.exp(-(((hz - 3600) / 2300) ** 2)), .2) },
  water: { takes: 1, loop: true, make: r => bed(r, hz => hz < 180 ? 0 : 1 / (1 + (hz / 900) ** 1.8), .3) },
  rain: { takes: 1, loop: true, make: r => bed(r, hz => hz < 500 ? .1 : .7 / (1 + ((hz - 4200) / 4600) ** 4), .15) },
  crickets: {
    takes: 1, loop: true, make: r => {
      const size = 1 << 18, out = new Float32Array(size), step = 2 * Math.PI / size;
      for (const [hz, pulses, loud] of [[4320, 84, .6], [4910, 66, .4], [3870, 105, .3]] as const) {
        const cycles = Math.round(hz * size / RATE), offset = r.next();
        for (let i = 0; i < size; i++) out[i] += Math.sin(step * cycles * i) * Math.max(0, Math.sin(step * pulses * i + offset * 6)) ** 3 * Math.max(0, Math.sin(step * 7 * i + offset * 9) + .5) * loud;
      }
      return out;
    },
  },
  cave: { takes: 1, loop: true, make: r => bed(r, hz => 1 / (1 + (hz / 110) ** 2) * (hz > 40 ? 1 : 0) + .12 * Math.exp(-(((hz - 330) / 60) ** 2)), .15) },
  finch: { takes: 4, make: r => chirp(r, 3 + Math.floor(r.next() * 4), r.range(3300, 4200), r.range(4300, 5200), .055, .05) },
  thrush: { takes: 4, make: r => { const a = chirp(r, 2, r.range(1900, 2400), r.range(2500, 3000), .13, .06), b = chirp(r, 1, 2900, 2100, .22, .04); return layered(1, [a, 1], [b, .8, .44]); } },
  warbler: { takes: 3, make: r => chirp(r, 9, r.range(4600, 5200), r.range(3500, 3900), .034, .026) },
  owl: { takes: 2, make: r => { const out = silence(RATE, 1.5); for (const [at, long] of [[0, .22], [.42, .16], [.66, .55]]) { const hoot = sweep(RATE, long, 372, 338, 1, [1, .12]); for (let i = 0; i < hoot.length; i++) hoot[i] *= Math.sin(Math.PI * i / hoot.length); mix(out, hoot, r.range(.8, 1), RATE, at); } return filter(out, RATE, 'low', 1400); } },
  frog: { takes: 4, make: r => { const base = r.range(105, 150), out = silence(RATE, .5); for (let i = 0; i < 9; i++) mix(out, shape(struck(RATE, .06, [[base * 4.2, 1, .03], [base * 9.5, .5, .02]], r, .002), RATE, .003, .04), Math.sin(Math.PI * (i + 1) / 11), RATE, i * .034); return out; } },
  drip: { takes: 4, make: r => { const hz = r.range(900, 1500); return shape(sweep(RATE, .14, hz, hz * 1.9, .7), RATE, .002, .1); } },
  ice: { takes: 3, make: r => notes(r, 1.1, [[r.range(2500, 3000), 0], [r.range(3100, 3600), .09], [r.range(2100, 2400), .21]], (hz, x) => bell(hz, .6, x)) },
  dune: { takes: 2, make: r => whoosh(r, 2.6, r.range(900, 1300), 420) },
  gull: { takes: 3, make: r => { const out = silence(RATE, 1.2); for (let i = 0; i < 3; i++) mix(out, voice(r, .24, r.range(1050, 1200), 760, 1500, 2900, .08), 1 - i * .22, RATE, i * .32); return out; } },
} satisfies Record<string, Effect>;

export type EffectId = keyof typeof LIBRARY;
export const EFFECTS: Readonly<Record<EffectId, Effect>> = LIBRARY;

export function renderEffect(id: EffectId, take: number): { rate: number; channels: Float32Array[] } {
  const effect = EFFECTS[id], random = new Random(take * 7919 + [...id].reduce((sum, letter) => sum * 31 + letter.charCodeAt(0) | 0, 3));
  const made = effect.make(random);
  // Nothing useful lies below the range of small loudspeakers, and it would eat into the headroom.
  const samples = effect.loop ? made : fadeEnd(filter(made, RATE, 'high', 34), RATE, Math.min(.08, made.length / RATE / 4));
  return { rate: RATE, channels: level([samples], RATE) };
}
