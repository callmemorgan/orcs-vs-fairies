import { fadeEnd, filter, harmonics, knock, level, mix, noise, pluck, Random, saturate, shape, silence, spectrumLoop, struck, sweep, type Overtone } from './dsp';

export const EFFECT_RATE = 44100;
const RATE = EFFECT_RATE;

type Make = (random: Random) => Float32Array;
interface Effect { /** Different takes, so repeats do not sound like a machine. */ takes: number; make: Make; /** Loops keep their exact ends. */ loop?: boolean }

const burst = (random: Random, seconds: number, kind: 'low' | 'high' | 'band', hz: number, decay: number, attack = .001, q = .7, to = hz) =>
  shape(filter(noise(RATE, seconds, random), RATE, kind, hz, q, to), RATE, attack, decay);
const thump = (from: number, to: number, seconds: number, decay = seconds * .8) => shape(sweep(RATE, seconds, from, to, .4, [1, .2]), RATE, .0015, decay);
/** Weight without a note: low noise and a tone that hardly moves, both gone before the ear can name a pitch. */
const blow = (random: Random, hz: number, seconds = .13) => {
  const out = burst(random, seconds * 1.3, 'low', hz * 4, seconds, .0015, .6, hz * 1.8);
  return mix(out, shape(sweep(RATE, seconds, hz * 1.25, hz * .92, .3, [1, .3]), RATE, .002, seconds * .8), .4);
};
/** A dry knock whose resonances differ a little each time. */
const crack = (random: Random, hz: number, decay = .03, contact = .004) =>
  knock(RATE, [[hz * random.range(.9, 1.1), 1, decay], [hz * random.range(1.55, 1.9), .7, decay * .75], [hz * random.range(2.7, 3.4), .4, decay * .5]], random, contact);
/** Dry pieces that fall and settle: the gaps are uneven, and the later ones are lighter. */
const debris = (random: Random, seconds: number, count: number, low: number, high: number, decay = .024) => {
  const out = silence(RATE, seconds);
  for (let i = 0; i < count; i++) {
    const at = seconds * .88 * random.next() ** 1.5;
    mix(out, crack(random, low * (high / low) ** random.next(), decay * random.range(.7, 1.3), random.range(.002, .006)), random.range(.25, 1) * (1 - at / seconds * .7), RATE, at);
  }
  return out;
};
/** Breath through a throat, without the buzz of a voice. */
const sigh = (random: Random, seconds: number, throat: number, mouth: number) => {
  const air = noise(RATE, seconds, random), out = filter(air.slice(), RATE, 'band', throat, 2.2, throat * .62);
  mix(out, filter(air, RATE, 'band', mouth, 2.6, mouth * .7), .5);
  return shape(out, RATE, .035, seconds * 1.1);
};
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
const brass = (random: Random, hz: number, seconds: number, attack = .035, open = 2600) => {
  const loop = spectrumLoop(RATE, 1 << 15, 1, random, harmonics(hz, 5000, 6, (n, at) => n ** -.6 / (1 + (at / 2200) ** 3)))[0], out = silence(RATE, seconds);
  for (let i = 0; i < out.length; i++) out[i] = loop[i % loop.length] * Math.min(1, i / (RATE * attack)) * Math.min(1, (out.length - i) / (RATE * .12));
  return filter(out, RATE, 'low', 900, .7, open);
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
  const swell = (i: number) => 1 + movement * (Math.sin(2 * Math.PI * (i / size + phases[0])) * .5 + Math.sin(2 * Math.PI * (2 * i / size + phases[1])) * .3 + Math.sin(2 * Math.PI * (5 * i / size + phases[2])) * .2);
  for (let from = 0, now = swell(0); from < size; from += 256) {
    const next = swell(from + 256);
    for (let i = 0; i < 256; i++) out[from + i] *= now + (next - now) * i / 256;
    now = next;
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
  place: { takes: 2, make: r => layered(.45, [blow(r, 95, .22), 1], [burst(r, .14, 'band', 700, .08), .3], [debris(r, .3, 5, 350, 900), .5, .04]) },
  alert: {
    // The same call twice, and the second time it climbs: come here, not go home.
    takes: 1, make: r => layered(1.35, ...([[293.7, 0, .13], [293.7, .17, .13], [392, .34, .2], [293.7, .62, .13], [440, .79, .46]] as const).flatMap(([hz, at, long]) =>
      [[brass(r, hz, long, .02, 1900), .85, at], [brass(r, hz / 2, long, .03, 1200), .45, at]] as [Float32Array, number, number][])),
  },
  finished: { takes: 1, make: r => layered(1.6, [thump(140, 80, .2), .5], [notes(r, 1.5, [[C5, .06], [E5, .16], [G5, .26]], (hz, x) => bell(hz, 1.1, x)), .7]) },
  learned: { takes: 1, make: r => notes(r, 2, [[D5, 0], [A5, .1], [D5 * 2, .2], [A5 * 2, .32]], (hz, x) => bell(hz, 1.4, x)) },
  age: {
    // Ends on the fifth, looking ahead. Only a victory comes home.
    takes: 1, make: r => {
      const out = layered(3.4, [thump(95, 42, .8), .8], [metal(r, 240, 2600, 20, 2), .2], [struck(RATE, 1.5, [[73.4, .6, 1.4], [146.8, .5, 1.2], [220, .3, 1]], r, .01), .5]);
      mix(out, notes(r, 3.1, [[293.7, .35], [370, .55], [440, .75], [493.9, .95], [659.3, 1.15]], (hz, x) => layered(1.8, [brass(x, hz, hz > 600 ? 1.5 : .7), .5], [bell(hz * 2, 1.6, x), .45])), .9);
      return mix(out, brass(r, 220, 1.5, .08, 1500), .35, RATE, 1.15);
    },
  },
  // Each faction greets a recruit in its own way.
  recruitOrcs: { takes: 1, make: r => layered(1, [blow(r, 80, .22), 1], [blow(r, 95, .14), .8, .2], [blow(r, 80, .3), 1.1, .34], [brass(r, 110, .13, .015, 1500), .7, .2], [brass(r, 116.5, .42, .02, 1700), .9, .34], [crack(r, 330, .05), .5, .34]) },
  recruitFairies: { takes: 1, make: r => notes(r, 1.8, [[392, 0], [493.9, .07], [587.3, .14], [740, .21], [784, .28]], (hz, x) => pluck(RATE, 1.3, hz, x, { bright: .45, decay: 1.2, position: .4 })) },
  recruitDwarves: { takes: 1, make: r => layered(1.7, [metal(r, 900, 4600, 9, .8), .75], [crack(r, 420, .04), .5], [metal(r, 900, 4600, 9, .5), .4, .3], [brass(r, 130.8, 1, .12, 1100), .6, .32], [brass(r, 196, 1, .16, 1100), .4, .32], [brass(r, 65.4, 1, .1, 700), .4, .32]) },
  recruitUndead: { takes: 1, make: r => layered(2, [struck(RATE, 1.9, [[123.5, .6, 1.8], [247, 1, 1.6], [294, .5, 1.1], [494, .4, .9], [740, .2, .5]], r, .003), 1], [debris(r, .6, 7, 600, 1900), .5, .12]) },
  recruitTideborn: {
    // One long breath through a shell that slides up into its note.
    takes: 1, make: r => {
      const call = sweep(RATE, 1.35, 172, 247, .22, [1, .5, .34, .16, .08]);
      for (let i = 0; i < call.length; i++) call[i] *= Math.sin(Math.PI * (i / call.length) ** .75) ** 1.3;
      return layered(1.6, [filter(call, RATE, 'low', 1100), .6], [whoosh(r, 1.5, 420, 1500), .55]);
    },
  },
  recruitAutomata: { takes: 1, make: r => layered(1.4, [notes(r, 1.3, [[440, 0], [659.3, .08], [830.6, .16], [880, .24]], (hz, x) => bell(hz, .9, x)), .8], [debris(r, .3, 6, 1500, 3200, .014), .35]) },
  // Close combat, by what the attacker swings
  blade: { takes: 5, make: r => layered(.42, [whoosh(r, .1, 1500, 3400), .22], [blow(r, 135, .09), .75, .035], [burst(r, .14, 'band', 3600, .09, .001, 1.2, 2500), .7, .035], [metal(r, 2100, 7600, 16, .26), .36, .037], [crack(r, 620, .02), .4, .036]) },
  axe: { takes: 5, make: r => layered(.42, [whoosh(r, .1, 500, 1200), .25], [blow(r, r.range(92, 118), .16), 1.1, .04], [crack(r, r.range(270, 340), .035, .008), .9, .04], [burst(r, .07, 'band', 900, .05), .45, .042], [metal(r, 1300, 4600, 9, .1), .13, .042]) },
  hammer: { takes: 5, make: r => layered(.5, [blow(r, r.range(74, 90), .2), 1.2, .03], [crack(r, 230, .05, .01), .8, .03], [burst(r, .06, 'low', 1500, .04), .5, .03], [metal(r, 900, 3600, 10, .18), .22, .032]) },
  bone: { takes: 5, make: r => layered(.32, [whoosh(r, .08, 700, 1500), .15], [crack(r, r.range(520, 680), .028, .002), 1, .03], [crack(r, r.range(900, 1300), .02, .0015), 1, .03 + r.range(.014, .03)], [blow(r, 150, .07), .25, .03]) },
  thorn: { takes: 5, make: r => {
    // A green stem tears, faster and faster, and then the thorn strikes.
    const out = silence(RATE, .42);
    for (let i = 0; i < 7; i++) mix(out, burst(r, .03, 'band', r.range(1100, 2300), .016, .001, 1.4), .25 + i * .07, RATE, .085 * (1 - (1 - i / 7) ** 1.7) + r.range(0, .004));
    mix(out, crack(r, r.range(420, 540), .04, .003), 1, RATE, .095);
    mix(out, debris(r, .2, 6, 900, 2300, .014), .45, RATE, .105);
    return mix(out, blow(r, 165, .08), .8, RATE, .095);
  } },
  shell: { takes: 5, make: r => layered(.42, [blow(r, r.range(98, 122), .15), 1, .02], [burst(r, .15, 'band', 850, .1, .005, .9, 420), .6, .022], [crack(r, r.range(360, 460), .032), .7, .02]) },
  piston: { takes: 5, make: r => layered(.42, [burst(r, .1, 'high', 3200, .07, .012), .13], [blow(r, r.range(88, 106), .13), 1, .05], [crack(r, r.range(300, 380), .045), .8, .05], [metal(r, 1500, 4800, 9, .12), .18, .052]) },
  wall: { takes: 4, make: r => layered(.6, [blow(r, r.range(66, 82), .24), 1.2], [burst(r, .16, 'low', 900, .1), .6], [debris(r, .45, 6, 240, 700, .035), .6, .03]) },
  /** Many blows far away, dull and uneven, for the depth of a large battle. */
  throng: {
    takes: 4, make: r => {
      const out = silence(RATE, 2.6);
      for (let at = r.range(0, .12); at < 2.3; at += .05 + r.next() ** 2 * .42) {
        const near = r.range(.35, 1);
        mix(out, r.chance(.6) ? blow(r, r.range(68, 125), r.range(.1, .2)) : layered(.2, [burst(r, .16, 'band', r.range(900, 1700), .09, .003, .9), .7], [metal(r, 900, 2600, 12, .14), .2], [crack(r, r.range(240, 420), .05, .008), .8]), near, RATE, at);
      }
      filter(out, RATE, 'low', 1300, .5);
      for (let i = 0; i < out.length; i++) out[i] *= Math.min(1, i / (RATE * .35), (out.length - i) / (RATE * .7));
      return out;
    },
  },
  // Ranged attacks
  arrow: { takes: 5, make: r => layered(.4, [knock(RATE, [[r.range(170, 215), 1, .09], [r.range(350, 440), .75, .06], [r.range(700, 860), .35, .035]], r, .002), 1], [crack(r, r.range(700, 900), .012, .001), .4], [burst(r, .2, 'band', r.range(1700, 2700), r.range(.08, .15), r.range(.02, .045), r.range(2.5, 5), 1300), r.range(.1, .22), .03]) },
  bolt: { takes: 5, make: r => layered(.38, [crack(r, r.range(250, 310), .045, .005), 1], [blow(r, 130, .08), .8], [burst(r, .2, 'band', 1700, .16, .03, 3, 900), .3, .03]) },
  musket: { takes: 5, make: r => saturate(layered(.8, [burst(r, .6, 'low', 5200, .26, .0006, .6, 380), 1.3], [thump(165, 48, .24), 1], [burst(r, .02, 'high', 2600, .01), .8]), 1.6) },
  harpoon: { takes: 5, make: r => layered(.46, [blow(r, 115, .11), .9], [knock(RATE, [[96, 1, .12], [290, .5, .06]], r, .008), .8], [burst(r, .32, 'band', 1200, .26, .05, 1.8, 520), .55, .03]) },
  beam: {
    takes: 4, make: r => {
      const tone = sweep(RATE, .34, r.range(1750, 2000), 520, .55, [.7, .3, .2]), ring = sweep(RATE, .34, 236, 118, 1);
      for (let i = 0; i < tone.length; i++) tone[i] *= .65 + .35 * ring[i];
      return layered(.5, [shape(tone, RATE, .004, .24), .8], [bell(2637, .4, r), .2], [burst(r, .03, 'high', 4000, .015), .4]);
    },
  },
  orb: { takes: 4, make: r => layered(.7, [shape(sweep(RATE, .5, r.range(360, 420), 780, .7, [.7, .2, .1]), RATE, .05, .36), .7], [whoosh(r, .42, 900, 2600), .6], [bell(1174 * r.range(.97, 1.03), .6, r), .16, .1]) },
  cannon: { takes: 3, make: r => saturate(layered(1.5, [thump(105, 32, .8), 1.4], [burst(r, 1.2, 'low', 3000, .7, .001, .6, 160), 1.3], [burst(r, .03, 'band', 1800, .02), .8]), 2) },
  catapult: { takes: 3, make: r => layered(1, [knock(RATE, [[176, 1, .16], [262, .6, .12], [415, .4, .08]], r, .01), 1, .07], [blow(r, 82, .28), .9, .09], [whoosh(r, .55, 420, 1100), .7, .12], [debris(r, .14, 4, 420, 900), .5]) },
  impact: { takes: 4, make: r => saturate(layered(1.7, [thump(88, 28, 1), 1.5], [burst(r, 1.3, 'low', 2400, .8, .002, .6, 130), 1.4], [debris(r, 1.1, 12, 220, 900, .035), .9, .08]), 1.8) },
  // Magic
  cast: { takes: 3, make: r => layered(1.3, [whoosh(r, .7, 700, 3200), .45], [notes(r, 1.2, [[587.3, .05], [880, .12], [1174.7, .19], [1760, .26]], (hz, x) => bell(hz * r.range(.998, 1.002), .8, x)), .6]) },
  heal: { takes: 2, make: r => layered(1.8, [notes(r, 1.7, [[C5, 0], [G5, .11], [C6, .22], [E5 * 2, .33]], (hz, x) => shape(sweep(RATE, 1.2, hz, hz, 1, [1, .12]), RATE, .09, .95)), .8], [whoosh(r, 1.1, 1800, 4200), .14]) },
  curse: { takes: 2, make: r => layered(1.7, [voice(r, 1.4, 98, 74, 420, 860, .5), 1], [whoosh(r, 1.3, 260, 900), .8], [struck(RATE, 1.4, [[185, .5, 1.2], [277, .4, .9]], r, .05), .3]) },
  ward: { takes: 2, make: r => layered(1.3, [shape(sweep(RATE, 1, 220, 440, .5, [.6, .3, .2, .1]), RATE, .1, .8), .6], [bell(1318.5, 1, r), .4, .12], [bell(1975.5, .9, r), .3, .2]) },
  horn: { takes: 2, make: r => layered(1.3, [brass(r, 110, 1.05), 1], [brass(r, 165, .9), .7, .12], [thump(120, 56, .4), .7]) },

  // Work
  chop: { takes: 5, make: r => layered(.4, [blow(r, r.range(125, 150), .1), 1], [knock(RATE, [[r.range(190, 230), 1, .08], [r.range(330, 390), .8, .06], [r.range(620, 740), .35, .035]], r, .007), 1], [debris(r, .12, 5, 700, 1500, .018), 1.1, .018], [burst(r, .08, 'band', 1200, .06, .004), .4, .012]) },
  mine: { takes: 5, make: r => layered(.5, [knock(RATE, [[r.range(300, 370), 1, .05], [r.range(780, 960), .8, .035], [r.range(2100, 2600), .35, .02]], r, .003), 1], [blow(r, 120, .08), .6], [metal(r, 1900, 5200, 7, .2), .26], [debris(r, .45, 12, 380, 1500, .02), .85, .06]) },
  crystal: { takes: 5, make: r => layered(.8, [bell(r.range(1480, 1620), .7, r), .8], [bell(r.range(2650, 2900), .5, r), .4, .012], [burst(r, .02, 'high', 3500, .01), .4]) },
  build: { takes: 5, make: r => layered(.3, [crack(r, r.range(430, 520), .045), 1], [blow(r, 140, .07), .6], [burst(r, .02, 'high', 2000, .01), .15]) },
  // The end of a unit or a building
  fallen: { takes: 5, make: r => { const size = r.range(.88, 1.15); return layered(.95, [sigh(r, .34, 560 / size, 1250 / size), .55], [blow(r, 78 * size, .22), 1.1, .27], [burst(r, .24, 'band', 480, .18, .012), .4, .28], [crack(r, 260, .04, .01), .4, .39]); } },
  fallenFairy: {
    // Two soft notes that sink as they fade, and then only air.
    takes: 4, make: r => {
      const tune = r.pick([.84, .92, 1, 1.12]), sink = (hz: number, long: number) => { const tone = sweep(RATE, long, hz * tune, hz * tune * .84, 1.3, [1, .1]); for (let i = 0; i < tone.length; i++) tone[i] *= Math.sin(Math.PI * (i / tone.length) ** .5) ** 1.5; return tone; };
      return layered(1.1, [sink(784, .36), .07], [sink(622, .5), .055, .18], [sigh(r, .42, 760, 1900), .9], [burst(r, .8, 'band', 2300, .7, .16, 1, 600), .9, .12], [blow(r, 125, .1), .5, .38]);
    },
  },
  fallenBones: { takes: 4, make: r => layered(1, [blow(r, 120, .1), .3, .04], [crack(r, r.range(480, 600), .035, .003), 1, .04], [debris(r, .42, 8, 560, 1300, .026), 1.2, .07], [debris(r, .62, 8, 1000, 2300, .016), 1.1, .2]) },
  fallenMachine: { takes: 4, make: r => layered(1.15, [shape(sweep(RATE, .75, r.range(480, 560), 58, .8, [.6, .3, .25, .15]), RATE, .004, .7), .45], [blow(r, 84, .2), 1, .37], [burst(r, .2, 'low', 1300, .12, .003), .6, .37], [metal(r, 800, 3400, 14, .2), .25, .375], [debris(r, .4, 6, 320, 1100, .035), .6, .45], [burst(r, .4, 'high', 4200, .3, .03), .12, .1]) },
  collapse: { takes: 3, make: r => saturate(layered(3.2, [thump(72, 26, 1.8), 1.2], [burst(r, 2.8, 'low', 1500, 1.9, .02, .6, 120), 1.5], [debris(r, 2.5, 30, 160, 800, .04), 1.3], [blow(r, 62, .4), 1, .55], [blow(r, 55, .45), .9, 1.05]), 1.5) },
  // The world
  wind: { takes: 1, loop: true, make: r => bed(r, hz => 1 / (1 + (hz / 260) ** 1.6) * (hz > 60 ? 1 : 0) + .07 * Math.exp(-(((hz - 720) / 260) ** 2)), .15) },
  coldwind: { takes: 1, loop: true, make: r => bed(r, hz => .7 / (1 + (hz / 220) ** 1.5) * (hz > 60 ? 1 : 0) + .5 * Math.exp(-(((hz - 610) / 70) ** 2)) + .3 * Math.exp(-(((hz - 930) / 90) ** 2)), .2) },
  leaves: { takes: 1, loop: true, make: r => bed(r, hz => hz < 250 ? 0 : .5 * Math.exp(-(((hz - 1300) / 900) ** 2)) + .12 * Math.exp(-(((hz - 3000) / 1200) ** 2)), .35) },
  water: { takes: 1, loop: true, make: r => bed(r, hz => hz < 120 ? 0 : 1 / (1 + (hz / 420) ** 2), .5) },
  /** The bright edge of leaves, water and rain, which comes and goes on its own. */
  canopy: { takes: 1, loop: true, make: r => bed(r, hz => hz < 1500 ? 0 : .6 * Math.exp(-(((hz - 4300) / 1900) ** 2)), .2, 1 << 17) },
  spray: { takes: 1, loop: true, make: r => bed(r, hz => hz < 700 ? 0 : 1 / (1 + ((hz - 1600) / 1500) ** 2) ** 2, .2, 1 << 17) },
  drizzle: { takes: 1, loop: true, make: r => bed(r, hz => hz < 1200 ? 0 : .7 / (1 + ((hz - 4600) / 2800) ** 4), .2, 1 << 17) },
  /** Single drops on leaves, wood and puddles. Longer than the other loops, so that no drop becomes a rhythm. */
  drops: {
    takes: 1, loop: true, make: r => {
      const out = silence(RATE, 9), wrap = (drop: Float32Array, loud: number) => { const from = Math.floor(r.next() * out.length); for (let i = 0; i < drop.length; i++) out[(from + i) % out.length] += drop[i] * loud; };
      for (let i = 0; i < 110; i++) wrap(r.chance(.65) ? burst(r, .03, 'band', 900 * 4 ** r.next(), r.range(.008, .02), .0015, .7) : crack(r, 450 * 4 ** r.next(), r.range(.004, .009), r.range(.002, .006)), .12 + r.next() ** 3 * .45);
      for (let i = 0; i < 5; i++) { const hz = r.range(600, 1100); wrap(shape(sweep(RATE, .05, hz, hz * 1.25, .8), RATE, .004, .03), r.range(.03, .08)); }
      return out;
    },
  },
  /** Water that folds over itself at the shore. */
  laps: {
    takes: 1, loop: true, make: r => {
      const out = silence(RATE, 11);
      for (let i = 0; i < 14; i++) {
        const long = r.range(.35, 1.2), lap = filter(noise(RATE, long, r), RATE, 'band', r.range(260, 1100), .8), from = Math.floor(r.next() * out.length), loud = r.range(.2, 1), lean = r.range(.5, .9);
        for (let j = 0; j < lap.length; j++) out[(from + j) % out.length] += lap[j] * loud * Math.sin(Math.PI * (j / lap.length) ** lean) ** 2;
      }
      return out;
    },
  },
  rain: { takes: 1, loop: true, make: r => bed(r, hz => hz < 200 ? .05 : .7 / (1 + (hz / 1700) ** 2.4), .3) },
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
  /** One branch moves and is still again. */
  rustle: {
    takes: 4, make: r => {
      const long = r.range(.5, 1.3), out = silence(RATE, long + .1), count = Math.round(long * 46);
      for (let i = 0; i < count; i++) {
        const at = r.next(), hz = r.range(1200, 3600);
        mix(out, fadeEnd(burst(r, .13, 'band', hz, r.range(.04, .1), .024, .7), RATE, .04), Math.sin(Math.PI * at) * r.range(.15, 1), RATE, at * long);
      }
      return out;
    },
  },
  finch: { takes: 4, make: r => chirp(r, 3 + Math.floor(r.next() * 4), r.range(3300, 4200), r.range(4300, 5200), .055, .05) },
  thrush: { takes: 4, make: r => { const a = chirp(r, 2, r.range(1900, 2400), r.range(2500, 3000), .13, .06), b = chirp(r, 1, 2900, 2100, .22, .04); return layered(1, [a, 1], [b, .8, .44]); } },
  warbler: { takes: 3, make: r => chirp(r, 9, r.range(4600, 5200), r.range(3500, 3900), .034, .026) },
  owl: { takes: 2, make: r => { const out = silence(RATE, 1.5); for (const [at, long] of [[0, .22], [.42, .16], [.66, .55]]) { const hoot = sweep(RATE, long, 372, 338, 1, [1, .12]); for (let i = 0; i < hoot.length; i++) hoot[i] *= Math.sin(Math.PI * i / hoot.length); mix(out, hoot, r.range(.8, 1), RATE, at); } return filter(out, RATE, 'low', 1400); } },
  frog: {
    // Two croaks: a short one and a longer one that opens the mouth. The throat rings with every flap of the voice.
    takes: 4, make: r => {
      const out = silence(RATE, .62), size = r.range(.88, 1.14), flap = r.range(52, 64);
      for (const [from, long, mouth, loud] of [[0, .13, 1, .75], [.21, .24, 1.28, 1]] as const) {
        const croak = silence(RATE, long + .05);
        for (let at = 0; at < long; at += 1 / flap / r.range(.94, 1.06)) mix(croak, knock(RATE, [[330 * size, .8, .035], [640 * size * mouth, 1, .03], [1480 * size * mouth, .35, .014]], r, .003), Math.sin(Math.PI * (at + .012) / (long + .024)) ** .8, RATE, at);
        mix(out, croak, loud, RATE, from);
      }
      return out;
    },
  },
  drip: { takes: 4, make: r => { const hz = r.range(900, 1500); return shape(sweep(RATE, .14, hz, hz * 1.9, .7), RATE, .002, .1); } },
  ice: { takes: 3, make: r => notes(r, 1.1, [[r.range(2500, 3000), 0], [r.range(3100, 3600), .09], [r.range(2100, 2400), .21]], (hz, x) => bell(hz, .6, x)) },
  dune: { takes: 2, make: r => whoosh(r, 2.6, r.range(900, 1300), 420) },
  gull: {
    // Three cries far out, none like the one before. Each swells, breaks upwards and falls away.
    takes: 2, make: r => {
      const out = silence(RATE, 2.6);
      let at = 0;
      for (let i = 0; i < 3; i++) {
        const long = r.range(.3, .62), top = r.range(880, 1080) * (1 - i * .05), half = long * r.range(.25, .4), cry = silence(RATE, long);
        mix(cry, sweep(RATE, half, top * .74, top, .7, [1, .45, .2]));
        mix(cry, sweep(RATE, long - half, top, top * .7, 1.5, [1, .45, .2]), 1, RATE, half);
        for (let j = 0; j < cry.length; j++) cry[j] = (cry[j] + (r.next() - .5) * .3) * Math.sin(Math.PI * (j / cry.length) ** .8) ** 1.6;
        mix(out, cry, [.7, 1, .45][i], RATE, at);
        at += long + r.range(.08, .4);
      }
      return filter(out, RATE, 'low', 1700, .5);
    },
  },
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
