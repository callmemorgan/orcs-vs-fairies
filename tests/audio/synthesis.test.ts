import { describe, expect, it } from 'vitest';
import { loudness, midiHz, REFERENCE_LOUDNESS } from '../../src/audio/dsp';
import { EFFECTS, renderEffect, type EffectId } from '../../src/audio/effects';
import { INSTRUMENTS, recordedNote, renderInstrument, type Instrument, type InstrumentId } from '../../src/audio/instruments';

const instruments = Object.entries(INSTRUMENTS) as [InstrumentId, Instrument][];

/** Energy at one pitch. */
function strength(samples: Float32Array, rate: number, hz: number) {
  let re = 0, im = 0;
  for (let i = 0; i < samples.length; i++) {
    const window = .5 - .5 * Math.cos(2 * Math.PI * i / samples.length), angle = 2 * Math.PI * hz * i / rate;
    re += samples[i] * window * Math.cos(angle); im += samples[i] * window * Math.sin(angle);
  }
  return Math.hypot(re, im);
}
const peak = (samples: Float32Array) => samples.reduce((most, value) => Math.max(most, Math.abs(value)), 0);

describe('instruments', () => {
  it.each(instruments)('%s is clean, in tune and as loud as the others', (id, { kind, step }) => {
    for (const midi of step ? [48, 60, 72] : [60]) {
      const { rate, channels } = renderInstrument(id, midi);
      for (const channel of channels) {
        expect(channel.every(Number.isFinite)).toBe(true);
        expect(peak(channel)).toBeLessThan(1);
        if (kind === 'hit') expect(Math.abs(channel.at(-1)!)).toBeLessThan(1e-3);
        else {
          // The step across the seam is no larger than the steps inside the loop.
          let largest = 0;
          for (let i = 1; i < channel.length; i++) largest = Math.max(largest, Math.abs(channel[i] - channel[i - 1]));
          expect(Math.abs(channel[0] - channel.at(-1)!)).toBeLessThanOrEqual(largest);
        }
      }
      const loud = loudness(channels, rate);
      expect(loud).toBeGreaterThan(REFERENCE_LOUDNESS * .5);
      expect(loud).toBeLessThan(REFERENCE_LOUDNESS * 1.01);
      if (!step) continue;
      const hz = midiHz(midi), sound = channels[0].subarray(0, rate), levels = Array.from({ length: 61 }, (_, i) => strength(sound, rate, hz * 2 ** ((i - 30) * 2 / 1200)));
      expect(Math.abs((levels.indexOf(Math.max(...levels)) - 30) * 2), `${id} ${midi} cents`).toBeLessThanOrEqual(14);
    }
  });

  it.each(['clatter', 'bones'] as const)('%s is a few dry knocks and no bubble', id => {
    for (let take = 0; take < 5; take++) {
      const { rate, channels: [sound] } = renderInstrument(id, 60 + take), block = Math.round(rate * .005), levels: number[] = [];
      for (let i = 0; i + block <= sound.length; i += block) levels.push(Math.hypot(...sound.subarray(i, i + block)));
      // From its loudest moment a knock is 20 dB down within 60 ms, or the next one has begun.
      const top = levels.indexOf(Math.max(...levels));
      expect(Math.min(...levels.slice(top, top + 12))).toBeLessThan(levels[top] * .1);
      // No single pitch carries the sound.
      const range = Array.from({ length: 120 }, (_, i) => strength(sound, rate, 150 * 2 ** (i / 24)) ** 2), sum = range.reduce((a, b) => a + b, 0);
      expect(Math.max(...range) / sum).toBeLessThan(.2);
    }
  });

  it('serves a note from a recording close to it', () => {
    for (const [id, { step }] of instruments) for (let midi = 36; midi < 96; midi++) if (step) expect(Math.abs(recordedNote(id, midi) - midi)).toBeLessThanOrEqual(step / 2);
  });
});

describe('effects', () => {
  it.each(Object.keys(EFFECTS) as EffectId[])('%s starts and ends quietly and never clips', id => {
    for (let take = 0; take < Math.min(2, EFFECTS[id].takes); take++) {
      const { rate, channels: [samples] } = renderEffect(id, take);
      expect(samples.every(Number.isFinite)).toBe(true);
      expect(peak(samples)).toBeLessThan(1);
      expect(loudness([samples], rate)).toBeGreaterThan(REFERENCE_LOUDNESS * .5);
      if (!EFFECTS[id].loop) expect(Math.abs(samples.at(-1)!)).toBeLessThan(1e-3);
    }
  });
  it('varies its takes', () => { expect(renderEffect('blade', 0).channels[0]).not.toEqual(renderEffect('blade', 1).channels[0]); });
});
