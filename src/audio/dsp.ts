/** Sound building blocks. Plain arithmetic, so they run in a worker, in a test and in Node alike. */

export class Random {
  private state: number;
  constructor(seed: number) { this.state = seed >>> 0; }
  next(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  range(from: number, to: number): number { return from + (to - from) * this.next(); }
  chance(share: number): boolean { return this.next() < share; }
  pick<T>(items: readonly T[]): T { return items[Math.floor(this.next() * items.length)]; }
}

export const midiHz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);
const cents = (hz: number, amount: number) => hz * (2 ** (amount / 1200) - 1);

/** In-place inverse FFT without scaling. The length must be a power of two. */
export function inverseFft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1, angle = 2 * Math.PI / size, stepRe = Math.cos(angle), stepIm = Math.sin(angle);
    for (let start = 0; start < n; start += size) {
      let wr = 1, wi = 0;
      for (let k = start; k < start + half; k++) {
        const m = k + half, xr = re[m] * wr - im[m] * wi, xi = re[m] * wi + im[m] * wr;
        re[m] = re[k] - xr; im[m] = im[k] - xi; re[k] += xr; im[k] += xi;
        const next = wr * stepRe - wi * stepIm; wi = wr * stepIm + wi * stepRe; wr = next;
      }
    }
  }
}

/** One band of a spectrum: a pitch smeared over a width, like several players in unison. */
export interface Band { hz: number; level: number; width: number }

/**
 * Turns a spectrum into a sound that repeats without a seam. Every phase is random, so narrow
 * bands become ensembles and wide ones become wind. Two channels get independent phases.
 */
export function spectrumLoop(rate: number, size: number, channels: 1 | 2, random: Random, bands: readonly Band[], shape?: (hz: number) => number): Float32Array[] {
  const half = size / 2, bin = rate / size, magnitude = new Float64Array(half);
  for (const { hz, level, width } of bands) {
    const spread = Math.max(width, bin * .6), from = Math.max(1, Math.floor((hz - spread * 3) / bin)), to = Math.min(half - 1, Math.ceil((hz + spread * 3) / bin));
    let energy = 0;
    for (let k = from; k <= to; k++) energy += Math.exp(-(((k * bin - hz) / spread) ** 2));
    if (energy > 0) for (let k = from; k <= to; k++) magnitude[k] += level * Math.sqrt(Math.exp(-(((k * bin - hz) / spread) ** 2)) / energy);
  }
  if (shape) for (let k = 1; k < half; k++) magnitude[k] += shape(k * bin) * Math.sqrt(bin);
  const re = new Float64Array(size), im = new Float64Array(size);
  for (let k = 1; k < half; k++) {
    const level = magnitude[k];
    if (level < 1e-6) continue;
    const a = random.next() * 2 * Math.PI, ar = Math.cos(a) * level, ai = Math.sin(a) * level;
    re[k] += ar; im[k] += ai; re[size - k] += ar; im[size - k] -= ai;
    if (channels === 2) {
      // A second real signal travels in the imaginary part of the same transform.
      const b = random.next() * 2 * Math.PI, br = Math.cos(b) * level, bi = Math.sin(b) * level;
      re[k] -= bi; im[k] += br; re[size - k] += bi; im[size - k] += br;
    }
  }
  inverseFft(re, im);
  return channels === 2 ? [Float32Array.from(re), Float32Array.from(im)] : [Float32Array.from(re)];
}

/** Harmonics of a note as bands for `spectrumLoop`. `level` receives the harmonic's number and pitch. */
export function harmonics(hz: number, top: number, spreadCents: number, level: (n: number, hz: number) => number): Band[] {
  const bands: Band[] = [];
  for (let n = 1; n * hz < top; n++) bands.push({ hz: n * hz, level: level(n, n * hz), width: cents(n * hz, spreadCents) });
  return bands;
}

export type FilterKind = 'low' | 'high' | 'band';
/** Filters in place and returns the same array. The cutoff may move from `hz` to `to`. */
export function filter(samples: Float32Array, rate: number, kind: FilterKind, hz: number, q = .707, to = hz): Float32Array {
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0, b0 = 0, b1 = 0, b2 = 0, a1 = 0, a2 = 0;
  const moving = to !== hz;
  for (let i = 0; i < samples.length; i++) {
    if (i === 0 || moving && i % 32 === 0) {
      const f = Math.min(rate * .47, hz * (to / hz) ** (i / samples.length)), w = 2 * Math.PI * f / rate, c = Math.cos(w), alpha = Math.sin(w) / (2 * q), a0 = 1 + alpha;
      if (kind === 'low') { b0 = b2 = (1 - c) / 2 / a0; b1 = (1 - c) / a0; }
      else if (kind === 'high') { b0 = b2 = (1 + c) / 2 / a0; b1 = -(1 + c) / a0; }
      else { b0 = alpha / a0; b1 = 0; b2 = -b0; }
      a1 = -2 * c / a0; a2 = (1 - alpha) / a0;
    }
    const x = samples[i], y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x; y2 = y1; y1 = y; samples[i] = y;
  }
  return samples;
}

export const silence = (rate: number, seconds: number) => new Float32Array(Math.ceil(rate * seconds));

export function noise(rate: number, seconds: number, random: Random): Float32Array {
  const out = silence(rate, seconds);
  for (let i = 0; i < out.length; i++) out[i] = random.next() * 2 - 1;
  return out;
}

/** Multiplies by a rise of `attack` seconds and a fall that loses 60 dB in `decay` seconds. */
export function shape(samples: Float32Array, rate: number, attack: number, decay: number): Float32Array {
  const rise = Math.max(1, attack * rate), fall = Math.exp(-6.91 / (decay * rate));
  let level = 1;
  for (let i = 0; i < samples.length; i++) {
    if (i < rise) samples[i] *= i / rise;
    else { samples[i] *= level; level *= fall; }
  }
  return samples;
}

/** Adds `source` into `target`, starting at `seconds`. */
export function mix(target: Float32Array, source: Float32Array, level = 1, rate = 1, seconds = 0): Float32Array {
  const start = Math.round(seconds * rate), end = Math.min(target.length, start + source.length);
  for (let i = Math.max(0, start); i < end; i++) target[i] += source[i - start] * level;
  return target;
}

/** A partial of something struck: pitch, loudness and the time it takes to fade by 60 dB. */
export type Overtone = readonly [hz: number, level: number, decay: number];
export function struck(rate: number, seconds: number, partials: readonly Overtone[], random: Random, attack = .0015): Float32Array {
  const out = silence(rate, seconds);
  for (const [hz, level, decay] of partials) {
    if (hz >= rate * .46) continue;
    const step = 2 * Math.PI * hz / rate, cos = 2 * Math.cos(step), fall = Math.exp(-6.91 / (decay * rate)), phase = random.next() * 2 * Math.PI;
    let a = Math.sin(phase - step), b = Math.sin(phase), gain = level;
    for (let i = 0; i < out.length && gain > 1e-5; i++) {
      out[i] += b * gain;
      const next = cos * b - a; a = b; b = next; gain *= fall;
    }
  }
  const rise = Math.max(1, attack * rate);
  for (let i = 0; i < rise && i < out.length; i++) out[i] *= i / rise;
  return out;
}

/**
 * Something dry and stiff is hit. A burst of noise goes through resonances that lose 60 dB in `decay` seconds,
 * so the ear hears wood, bone or hide but no note: the pitches do not agree and none of them lasts.
 */
export function knock(rate: number, bodies: readonly Overtone[], random: Random, contact = .004): Float32Array {
  const seconds = Math.max(...bodies.map(([, , decay]) => decay)) * 1.2 + contact, out = silence(rate, seconds), hit = shape(noise(rate, seconds, random), rate, .0004, contact);
  for (const [hz, level, decay] of bodies) mix(out, filter(hit.slice(), rate, 'band', hz, Math.max(.6, hz * decay * .455)), level * Math.sqrt(1 + hz * decay * .3));
  return fadeEnd(out, rate, seconds * .2);
}

/** A tone that slides from one pitch to another. `bend` below 1 does most of the slide early. */
export function sweep(rate: number, seconds: number, from: number, to: number, bend = 1, overtones: readonly number[] = [1]): Float32Array {
  const out = silence(rate, seconds);
  let phase = 0;
  for (let i = 0; i < out.length; i++) {
    phase += 2 * Math.PI * from * (to / from) ** ((i / out.length) ** bend) / rate;
    for (let n = 0; n < overtones.length; n++) out[i] += Math.sin(phase * (n + 1)) * overtones[n];
  }
  return out;
}

/** A plucked string: a burst of noise that circulates in a delay as long as one vibration. */
export function pluck(rate: number, seconds: number, hz: number, random: Random, { bright = .5, decay = 3, position = .2, touch = .0018, top = 16 } = {}): Float32Array {
  const period = rate / hz, damping = .5 - bright * .45, whole = Math.floor(period - damping - .4), fraction = period - damping - whole;
  const allpass = (1 - fraction) / (1 + fraction), line = new Float32Array(whole), out = silence(rate, seconds), keep = .001 ** (period / rate / decay);
  let smooth = 0;
  for (let i = 0; i < whole; i++) { smooth += (random.next() * 2 - 1 - smooth) * (.25 + bright * .7); line[i] = smooth; }
  // Plucking away from the end of the string removes the harmonics that have a node there.
  const comb = Math.max(1, Math.round(whole * position)), excited = line.slice();
  let mean = 0;
  for (let i = 0; i < whole; i++) { line[i] = excited[i] - excited[(i + whole - comb) % whole]; mean += line[i] / whole; }
  for (let i = 0; i < whole; i++) line[i] -= mean;
  let previous = 0, apIn = 0, apOut = 0;
  for (let i = 0, at = 0; i < out.length; i++) {
    const value = line[at];
    out[i] = value;
    const damped = ((1 - damping) * value + damping * previous) * keep;
    previous = value;
    apOut = allpass * damped + apIn - allpass * apOut; apIn = damped;
    line[at] = apOut;
    if (++at === whole) at = 0;
  }
  // A finger takes a moment to let go. Without it every note begins with a click.
  const rise = Math.round(rate * touch);
  for (let i = 0; i < rise; i++) out[i] *= .5 - .5 * Math.cos(Math.PI * i / rise);
  return filter(out, rate, 'low', Math.min(6500, hz * top), .6);
}

export function saturate(samples: Float32Array, drive: number): Float32Array {
  const scale = 1 / Math.tanh(drive);
  for (let i = 0; i < samples.length; i++) samples[i] = Math.tanh(samples[i] * drive) * scale;
  return samples;
}

/** Ends at exact silence, so nothing clicks when the sample runs out. */
export function fadeEnd(samples: Float32Array, rate: number, seconds: number): Float32Array {
  const length = Math.min(samples.length, Math.round(rate * seconds));
  for (let i = 0; i < length; i++) samples[samples.length - 1 - i] *= i / length;
  return samples;
}

/** Loudest 200 ms, weighted roughly like hearing: less bass, more of the range around 3 kHz. */
export function loudness(channels: readonly Float32Array[], rate: number): number {
  const block = Math.max(1, Math.round(rate * .2)), hop = Math.max(1, block >> 1);
  let energy = new Float64Array(0);
  for (const channel of channels) {
    const low = filter(channel.slice(), rate, 'high', 90, .6), presence = filter(channel.slice(), rate, 'high', 1700, .7);
    const sums = new Float64Array(Math.max(1, Math.ceil(channel.length / hop)));
    for (let i = 0; i < channel.length; i++) sums[Math.floor(i / hop)] += (low[i] + presence[i] * .5) ** 2;
    if (!energy.length) energy = sums; else for (let i = 0; i < sums.length; i++) energy[i] += sums[i];
  }
  let most = 0;
  for (let i = 0; i < energy.length; i++) most = Math.max(most, energy[i] + (energy[i + 1] ?? 0));
  return Math.sqrt(most / block / channels.length);
}

export const REFERENCE_LOUDNESS = .1;
/** Gives every sound the same loudness, so a part's level says how loud it will be. Peaks stay below 1. */
export function level(channels: Float32Array[], rate: number, target = REFERENCE_LOUDNESS): Float32Array[] {
  let peak = 1e-9;
  for (const channel of channels) for (const value of channel) peak = Math.max(peak, Math.abs(value));
  const scale = Math.min(target / Math.max(1e-9, loudness(channels, rate)), .98 / peak);
  for (const channel of channels) for (let i = 0; i < channel.length; i++) channel[i] *= scale;
  return channels;
}
