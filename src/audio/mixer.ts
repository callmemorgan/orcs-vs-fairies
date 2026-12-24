import { Random } from './dsp';
import { CHANNELS, type Channel, type SoundLevels } from './sound-settings';

/** Loudness of each group with its slider at the top. */
const FULL: Record<Channel, number> = { music: 2.7, effects: 2.4, ambience: 1.6 };
/** The browser's compressor raises everything by a fixed amount. This takes it back out. */
const LIMITER = { threshold: -9, knee: 6, ratio: 14, attack: .002, release: .16 };
const MAKEUP = .56;

/** Sliders feel even when their loudness follows a curve. */
export const sliderGain = (position: number) => position ** 1.8;

function hall(context: BaseAudioContext, seconds: number): AudioBuffer {
  const rate = context.sampleRate, length = Math.round(rate * seconds), buffer = context.createBuffer(2, length, rate), random = new Random(90125);
  for (let channel = 0; channel < 2; channel++) {
    const data = buffer.getChannelData(channel);
    let smooth = 0, low = 0;
    for (let i = 0; i < length; i++) {
      const t = i / length;
      // The far end of the tail is darker, as air and walls swallow the treble.
      smooth += (random.next() * 2 - 1 - smooth) * (.62 * (1 - t) ** 1.5 + .06);
      // No boom: the hall gives nothing back below 200 Hz.
      low += (smooth - low) * 2 * Math.PI * 200 / rate;
      data[i] = (smooth - low) * Math.exp(-5.2 * t) * Math.min(1, i / (rate * .012)) * (1 - t);
    }
  }
  return buffer;
}

/** The signal path that every sound shares: three volumes, one hall and a limiter. */
export class Mixer {
  readonly music: GainNode;
  readonly effects: GainNode;
  readonly ambience: GainNode;
  /** Sends into the hall. */
  readonly musicRoom: GainNode;
  readonly effectsRoom: GainNode;
  readonly output: GainNode;
  readonly analyser: AnalyserNode;
  private readonly duckGain: GainNode;
  private readonly duckRoom: GainNode;
  private readonly nodes: AudioNode[];

  constructor(readonly context: BaseAudioContext, levels: Readonly<SoundLevels>) {
    const gain = (value = 1) => { const node = context.createGain(); node.gain.value = value; return node; };
    this.music = gain(); this.effects = gain(); this.ambience = gain(); this.output = gain(levels.muted ? 0 : MAKEUP);
    this.musicRoom = gain(); this.effectsRoom = gain(); this.duckGain = gain(); this.duckRoom = gain();
    this.analyser = context.createAnalyser(); this.analyser.fftSize = 512;
    const limiter = context.createDynamicsCompressor();
    for (const [key, value] of Object.entries(LIMITER)) limiter[key as keyof typeof LIMITER].value = value;
    // The recordings lean on their lower harmonics. Small loudspeakers need more of the upper ones.
    const shelf = (type: 'lowshelf' | 'highshelf', hz: number, decibels: number) => { const node = context.createBiquadFilter(); node.type = type; node.frequency.value = hz; node.gain.value = decibels; return node; };
    const warmth = shelf('lowshelf', 120, -2.5), air = shelf('highshelf', 1500, 5), rumble = shelf('lowshelf', 90, -4);
    this.music.connect(warmth).connect(air).connect(this.duckGain).connect(limiter);
    this.effects.connect(rumble).connect(limiter); this.ambience.connect(limiter);
    limiter.connect(this.output).connect(this.analyser).connect(context.destination);
    // Reverb is the most expensive node by far, so music and effects share one hall and scale what they send.
    const reverb = context.createConvolver();
    reverb.buffer = hall(context, 1.8);
    this.musicRoom.connect(this.duckRoom).connect(reverb); this.effectsRoom.connect(reverb);
    reverb.connect(limiter);
    this.nodes = [this.music, this.effects, this.ambience, this.output, this.musicRoom, this.effectsRoom, this.duckGain, this.analyser, warmth, air, rumble, limiter, reverb, this.duckRoom];
    for (const channel of CHANNELS) for (const { gain } of this.faders(channel)) gain.value = FULL[channel] * sliderGain(levels[channel]);
  }

  private faders(channel: Channel): GainNode[] {
    return channel === 'music' ? [this.music, this.musicRoom] : channel === 'effects' ? [this.effects, this.effectsRoom] : [this.ambience];
  }

  apply(levels: Readonly<SoundLevels>) {
    const now = this.context.currentTime;
    for (const channel of CHANNELS) for (const { gain } of this.faders(channel)) gain.setTargetAtTime(FULL[channel] * sliderGain(levels[channel]), now, .04);
    this.output.gain.setTargetAtTime(levels.muted ? 0 : MAKEUP, now, .02);
  }

  /** Lowers the music for a moment, so that an alert or a fanfare comes through. */
  duck(depth: number, seconds: number) {
    const now = this.context.currentTime;
    for (const { gain } of [this.duckGain, this.duckRoom]) {
      gain.cancelScheduledValues(now);
      gain.setTargetAtTime(depth * this.calm, now, .05);
      gain.setTargetAtTime(this.calm, now + seconds, .5);
    }
  }
  private calm = 1;
  /** Steps back while the match is paused. */
  hush(quiet: boolean) {
    const level = quiet ? .45 : 1;
    if (level === this.calm) return;
    this.calm = level;
    const now = this.context.currentTime;
    for (const { gain } of [this.duckGain, this.duckRoom]) { gain.cancelScheduledValues(now); gain.setTargetAtTime(level, now, .35); }
  }

  dispose() { for (const node of this.nodes) node.disconnect(); }
}
