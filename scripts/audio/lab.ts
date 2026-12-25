import { AmbiencePlayer, type Surroundings } from '../../src/audio/ambience-player';
import { rehearse, type Bar, type Mood, type Style } from '../../src/audio/composer';
import { EFFECTS, type EffectId } from '../../src/audio/effects';
import { EffectsPlayer, type Placement } from '../../src/audio/effects-player';
import { Mixer } from '../../src/audio/mixer';
import { MusicPlayer } from '../../src/audio/music-player';
import { SoundBank } from '../../src/audio/sound-bank';
import { DEFAULT_SOUND, type SoundLevels } from '../../src/audio/sound-settings';
import { STYLES } from '../../src/audio/styles';
import type { StyleId } from '../../src/audio/style-names';

/** One rendering. Every field except the length is optional. */
export interface SoundSpec {
  seconds: number;
  style?: StyleId;
  /** When each mood begins, in seconds. */
  moods?: [at: number, mood: Mood][];
  /** Only this part of the score. */
  solo?: string;
  place?: Surroundings;
  /** Blows per second in a crowd. */
  battle?: number;
  kinds?: EffectId[];
  effects?: [at: number, id: EffectId, placement?: Placement][];
  levels?: SoundLevels;
  seed?: number;
}

const RATE = 48000, TICK = .125;
const CROWD: EffectId[] = ['axe', 'bolt', 'thorn', 'arrow', 'axe', 'thorn', 'wall', 'fallen', 'fallenFairy'];
const everyEffect = Object.keys(EFFECTS) as EffectId[];
let last: AudioBuffer;

/** Integrated loudness after ITU-R BS.1770, with its two gates. The filters are for 48 kHz. */
function measure(buffer: AudioBuffer) {
  const block = RATE * .4, hop = block / 4, channels = [0, 1].map(channel => buffer.getChannelData(channel)), energy = new Float64Array(Math.ceil(buffer.length / hop));
  let peak = 0;
  for (const samples of channels) {
    let a1 = 0, a2 = 0, b1 = 0, b2 = 0, c1 = 0, c2 = 0;
    for (let i = 0; i < samples.length; i++) {
      const x = samples[i];
      peak = Math.max(peak, Math.abs(x));
      const y = 1.53512485958697 * x - 2.69169618940638 * a1 + 1.19839281085285 * a2 + 1.69065929318241 * b1 - .73248077421585 * b2;
      const z = y - 2 * b1 + b2 + 1.99004745483398 * c1 - .99007225036621 * c2;
      a2 = a1; a1 = x; b2 = b1; b1 = y; c2 = c1; c1 = z;
      energy[Math.floor(i / hop)] += z * z;
    }
  }
  const blocks: number[] = [];
  for (let i = 0; i + 4 <= energy.length; i++) blocks.push((energy[i] + energy[i + 1] + energy[i + 2] + energy[i + 3]) / block);
  const lufs = (power: number) => -.691 + 10 * Math.log10(power + 1e-12), mean = (list: number[]) => list.reduce((sum, value) => sum + value, 0) / (list.length || 1);
  const audible = blocks.filter(power => lufs(power) > -70), gate = lufs(mean(audible)) - 10;
  return { loudness: lufs(mean(audible.filter(power => lufs(power) > gate))), peak: 20 * Math.log10(peak + 1e-9), short: blocks.filter((_, i) => i % 10 === 0).map(power => Math.round(lufs(power))) };
}

async function render(spec: SoundSpec) {
  const { seconds, levels = DEFAULT_SOUND, seed = 5, kinds = CROWD } = spec, context = new OfflineAudioContext(2, RATE * seconds, RATE), live = context as unknown as AudioContext;
  const bank = new SoundBank(live), mixer = new Mixer(live, levels);
  let state = 12345;
  const random = () => (state = state * 48271 % 2147483647) / 2147483647;
  const effects = new EffectsPlayer(live, bank, mixer, random), ambience = new AmbiencePlayer(live, bank, mixer, effects, random), bars: { at: number; mood: Mood; notes: number }[] = [];
  if (spec.place || spec.battle || spec.effects) await Promise.all(everyEffect.map(id => bank.loadEffect(id)));
  ambience.set(spec.place);
  let music: MusicPlayer | undefined, restore = () => {};
  if (spec.style) {
    const style: Style = STYLES[spec.style];
    const parts = { ...style.parts };
    restore = () => { Object.assign(style.parts, parts); };
    if (spec.solo) for (const [name, part] of Object.entries(style.parts)) if (name !== spec.solo) (style.parts as Record<string, typeof part>)[name] = { ...part, mix: {} };
    music = new MusicPlayer(live, bank, spec.style, seed, mixer.music, mixer.musicRoom);
    await Promise.all(Array.from(rehearse(style, ['calm', 'tension', 'battle', 'victory', 'defeat'], 40), note => bank.loadNote(style.parts[note.part].instrument, note.midi)));
    music.onBar = (bar: Bar, at: number) => bars.push({ at, mood: bar.mood, notes: bar.notes.length });
    music.start(.1);
  }
  const moodAt = (time: number) => (spec.moods ?? []).filter(([at]) => at <= time).at(-1)?.[1] ?? 'calm';
  let voices = 0, scheduling = 0;
  const act = (time: number) => {
    const from = performance.now();
    music?.pump(moodAt);
    if (spec.place) ambience.tick();
    for (let left = (spec.battle ?? 0) * TICK; left > 0; left--) if (left >= 1 || random() < left) effects.play(kinds[Math.floor(random() * kinds.length)], { volume: .5 + random() * .5, pan: random() * 2 - 1 }, time + random() * TICK);
    for (const [at, id, placement] of spec.effects ?? []) if (at >= time && at < time + TICK) effects.play(id, placement, at);
    scheduling += performance.now() - from;
    voices = Math.max(voices, effects.activeVoices + (music?.activeVoices ?? 0));
  };
  act(0);
  for (let time = TICK; time < seconds; time += TICK) void context.suspend(time).then(() => { act(time); return context.resume(); });
  const from = performance.now();
  last = await context.startRendering();
  const took = performance.now() - from;
  const result = { ...measure(last), voices, effectVoices: effects.busiest, dropped: effects.dropped, missing: music?.missing ?? 0, schedulingMs: Math.round(scheduling), load: Math.round(took / seconds / 1000 * 1000) / 1000, memory: bank.status.mebibytes, bars };
  restore();
  bank.dispose();
  return result;
}

/** 16-bit samples of the last rendering, in base64 pieces that a browser driver can carry. */
function samples(from: number, frames: number): string {
  const left = last.getChannelData(0).subarray(from, from + frames), right = last.getChannelData(1).subarray(from, from + frames), out = new Int16Array(left.length * 2);
  for (let i = 0; i < left.length; i++) { out[i * 2] = Math.max(-1, Math.min(1, left[i])) * 32767; out[i * 2 + 1] = Math.max(-1, Math.min(1, right[i])) * 32767; }
  const bytes = new Uint8Array(out.buffer);
  let text = '';
  for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(text);
}

Object.assign(window, { soundLab: { render, samples, styles: Object.fromEntries(Object.entries(STYLES).map(([id, { parts }]) => [id, Object.fromEntries(Object.entries(parts).map(([name, { mix }]) => [name, mix]))])), effects: everyEffect } });
