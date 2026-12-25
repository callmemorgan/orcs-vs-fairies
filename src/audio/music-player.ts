import { Composer, rehearse, type Bar, type Mood, type Note, type Style } from './composer';
import { INSTRUMENTS, type Instrument } from './instruments';
import { STYLES } from './styles';
import type { StyleId } from './style-names';
import { SoundBank } from './sound-bank';

/** A bar is written this long before it sounds, which also covers a stall of the main thread. */
const LEAD = 1.1;
/** A note that is later than this is left out. */
const LATE = .09;
const VIBRATO_CENTS = 9;
const MOODS: readonly Mood[] = ['calm', 'tension', 'battle'];

interface Desk { level: GainNode; nodes: AudioNode[]; /** Sways the pitch of a held melody. */ vibrato?: { wave: OscillatorNode; depth: GainNode } }
interface Voice { nodes: AudioNode[]; sway?: GainNode; detune: AudioParam }

/** Plays one style. The composer writes bar by bar, and the mood is read when a bar begins. */
export class MusicPlayer {
  readonly style: Style;
  private readonly composer: Composer;
  private readonly desks = new Map<string, Desk>();
  private readonly voices = new Map<AudioBufferSourceNode, Voice>();
  private readonly out: GainNode;
  private readonly room: GainNode;
  private nextBar = Infinity;
  private quiet = false;
  private stopped = false;
  /** For checks: what was played last, and the most voices at once. */
  onBar?: (bar: Bar, at: number) => void;
  missing = 0;
  busiest = 0;

  constructor(private readonly context: BaseAudioContext, private readonly bank: SoundBank, readonly id: StyleId, seed: number, out: AudioNode, room: AudioNode) {
    this.style = STYLES[id];
    this.composer = new Composer(this.style, seed);
    this.out = context.createGain(); this.room = context.createGain();
    this.out.gain.value = this.room.gain.value = this.style.trim ?? 1;
    this.out.connect(out); this.room.connect(room);
  }

  get activeVoices() { return this.voices.size; }
  get playing() { return this.nextBar < Infinity; }

  /** Asks for the recordings in the order they matter: the opening first, then the rest of each mood. */
  async prepare(mood: Mood): Promise<void> {
    const load = (notes: Iterable<Note>) => Promise.all(Array.from(notes, note => this.bank.loadNote(this.style.parts[note.part].instrument, note.midi)));
    await load(rehearse(this.style, [mood], 4));
    if (this.stopped) return;
    void load(rehearse(this.style, MOODS, 24)).then(() => { if (!this.stopped) void load(rehearse(this.style, ['victory', 'defeat'], 10)); });
  }
  /** The recordings this style can use, for clearing out the others. */
  get wanted(): Set<string> {
    const keys = new Set<string>();
    for (const note of rehearse(this.style, [...MOODS, 'victory', 'defeat'], 24)) keys.add(SoundBank.noteKey(this.style.parts[note.part].instrument, note.midi));
    return keys;
  }

  start(at = this.context.currentTime + .12) { if (!this.stopped) this.nextBar = at; }

  /** Writes every bar that begins before `until`. */
  pump(mood: Mood | ((time: number) => Mood), until = this.context.currentTime + LEAD) {
    if (this.stopped) return;
    const now = this.context.currentTime;
    // After a long stall the music carries on from here instead of rushing through what it missed.
    if (this.nextBar < now - .5) this.nextBar = now + .05;
    while (this.nextBar < until) {
      const bar = this.composer.next(typeof mood === 'function' ? mood(this.nextBar) : mood), beat = 60 / bar.tempo, at = this.nextBar;
      this.quiet = this.composer.finished;
      // Move on first: a browser that refuses a note must not hear the same bar again on every tick.
      this.nextBar += bar.beats * beat;
      for (const note of bar.notes) this.play(note, at + note.at * beat, note.beats * beat);
      this.onBar?.(bar, at);
    }
  }
  /** The closing music has ended. */
  get finished() { return this.quiet; }

  private desk(name: string): Desk {
    let desk = this.desks.get(name);
    if (desk) return desk;
    const { context } = this, { pan = 0, room = .3 } = this.style.parts[name], level = context.createGain(), place = context.createStereoPanner(), send = context.createGain();
    place.pan.value = pan; send.gain.value = room;
    level.connect(place).connect(this.out);
    level.connect(send).connect(this.room);
    desk = { level, nodes: [level, place, send] };
    const { play, instrument } = this.style.parts[name];
    // The flute carries its own.
    if (play.kind === 'lead' && INSTRUMENTS[instrument].kind === 'loop' && instrument !== 'flute') {
      const wave = context.createOscillator(), depth = context.createGain();
      wave.frequency.value = 4.9; depth.gain.value = VIBRATO_CENTS;
      wave.connect(depth); wave.start();
      desk.vibrato = { wave, depth };
      desk.nodes.push(wave, depth);
    }
    this.desks.set(name, desk);
    return desk;
  }

  private play(note: Note, at: number, seconds: number, retry = true) {
    const { context } = this, now = context.currentTime;
    if (at < now - LATE) return;
    const id = this.style.parts[note.part].instrument, instrument: Instrument = INSTRUMENTS[id], recording = this.bank.note(id, note.midi);
    if (!recording) {
      // It is made within a moment, and the bar was written ahead of time.
      if (retry) void this.bank.loadNote(id, note.midi).then(() => { if (!this.stopped) this.play(note, at, seconds, false); });
      else this.missing++;
      return;
    }
    const start = Math.max(at, now), source = context.createBufferSource(), gain = context.createGain(), nodes: AudioNode[] = [source, gain];
    source.buffer = recording.buffer;
    source.playbackRate.value = recording.speed;
    const level = gain.gain;
    let end: number, offset = 0;
    if (instrument.kind === 'loop') {
      const attack = Math.min(instrument.attack, seconds * .45), release = Math.min(instrument.release, .12 + seconds * .5);
      source.loop = true;
      offset = Math.abs(Math.sin(at * 12.9898 + note.midi * 78.233)) * recording.buffer.duration;
      end = start + seconds + release;
      // The first frame can come a fraction before the scheduled time, so the gain starts there too.
      level.value = 0;
      level.setValueAtTime(0, start);
      level.linearRampToValueAtTime(note.velocity, start + attack);
      level.setValueAtTime(note.velocity, start + Math.max(attack, seconds));
      level.linearRampToValueAtTime(0, end);
    } else {
      const natural = recording.buffer.duration / recording.speed, riff = this.style.parts[note.part].play.kind === 'riff', held = start + seconds + (riff ? .1 : .5);
      end = Math.min(start + natural, held + instrument.release);
      level.value = note.velocity;
      if (end < start + natural) { level.setValueAtTime(note.velocity, held); level.linearRampToValueAtTime(0, end); }
    }
    let tail: AudioNode = source;
    if (instrument.blow) {
      const hz = 440 * 2 ** ((note.midi - 69) / 12), lip = context.createBiquadFilter(), [peak, settled] = instrument.blow, force = .55 + note.velocity * .6;
      lip.type = 'lowpass'; lip.Q.value = .4;
      lip.frequency.value = hz * 1.6;
      lip.frequency.setValueAtTime(hz * 1.6, start);
      lip.frequency.linearRampToValueAtTime(Math.min(9000, hz * peak * force), start + instrument.attack);
      lip.frequency.setTargetAtTime(Math.min(7000, hz * settled * force), start + instrument.attack, .18);
      tail = source.connect(lip);
      nodes.push(lip);
    }
    const desk = this.desk(note.part), sway = seconds > .5 && source.detune ? desk.vibrato?.depth : undefined; // Older Safari has no detune.
    sway?.connect(source.detune);
    tail.connect(gain).connect(desk.level);
    source.start(start, offset);
    source.stop(end + .01);
    this.voices.set(source, { nodes, sway, detune: source.detune });
    this.busiest = Math.max(this.busiest, this.voices.size);
    source.onended = () => this.release(source);
  }

  private release(source: AudioBufferSourceNode) {
    const voice = this.voices.get(source);
    if (!voice) return;
    this.voices.delete(source);
    source.onended = null;
    voice.sway?.disconnect(voice.detune);
    for (const node of voice.nodes) node.disconnect();
  }

  /** Fades out and gives everything back. */
  stop(seconds = 1.4) {
    if (this.stopped) return;
    this.stopped = true;
    this.nextBar = Infinity;
    const now = this.context.currentTime, end = now + seconds;
    for (const { gain } of [this.out, this.room]) {
      gain.setValueAtTime(gain.value, now);
      gain.linearRampToValueAtTime(0, end);
    }
    for (const source of this.voices.keys()) try { source.stop(end + .02); } catch { /* It has already ended. */ }
    const clear = () => this.dispose();
    if (this.context.state === 'running') setTimeout(clear, seconds * 1000 + 300); else clear();
  }
  dispose() {
    this.stopped = true;
    this.nextBar = Infinity;
    for (const source of [...this.voices.keys()]) { try { source.stop(); } catch { /* It has already ended. */ } this.release(source); }
    for (const { nodes, vibrato } of this.desks.values()) { vibrato?.wave.stop(); for (const node of nodes) node.disconnect(); }
    this.desks.clear();
    this.out.disconnect(); this.room.disconnect();
  }
}
