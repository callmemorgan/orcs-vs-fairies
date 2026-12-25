import type { Surroundings } from './ambience-player';
import type { Mood } from './composer';
import type { EffectId } from './effects';
import type { Placement } from './effects-player';
import type { SoundEngine } from './sound-engine';
import { soundSettings, type SoundLevels, type SoundSettings } from './sound-settings';
import type { StyleId } from './style-names';

/** A press of a finger, Escape or Shift does not count as permission yet, but lifting the finger or the next key does. */
const GESTURES = ['pointerdown', 'pointerup', 'click', 'keydown'] as const;
type Load = () => Promise<{ SoundEngine: new (context: AudioContext, levels: Readonly<SoundLevels>) => SoundEngine }>;

/**
 * The one door to all sound. It waits for a click or a key, as browsers require, then opens the audio
 * device and fetches the engine. Until then, and while everything is muted, it costs nothing.
 */
export class Soundscape {
  private context?: AudioContext;
  private engine?: SoundEngine;
  private loading?: Promise<void>;
  private unavailable = false;
  private installed = false;
  private style: StyleId | undefined;
  private mood: Mood = 'calm';
  private place: Surroundings | undefined;
  private paused = false;
  private unsubscribe?: () => void;
  private readonly waveform = new Float32Array(512);
  private lastCueAt = -Infinity;

  constructor(readonly settings: SoundSettings = soundSettings, private readonly load: Load = () => import('./sound-engine')) {}

  /** Starts listening for the first gesture. True for the caller that did it, who should also `dispose`. */
  install(): boolean {
    if (this.installed || typeof document === 'undefined') return false;
    this.installed = true;
    for (const type of GESTURES) document.addEventListener(type, this.gesture, true);
    document.addEventListener('click', this.click, true);
    document.addEventListener('visibilitychange', this.visibility);
    this.unsubscribe = this.settings.subscribe(levels => {
      this.engine?.apply(levels);
      if (this.settings.audible) this.open();
      else if (this.context?.state === 'running') setTimeout(() => { if (!this.settings.audible) void this.context?.suspend().catch(() => {}); }, 150);
    });
    // A click that came before this code did counts too.
    if (navigator.userActivation?.hasBeenActive) this.open();
    return true;
  }

  private readonly gesture = (event: Event) => { if (event.isTrusted) this.open(); };
  private readonly visibility = () => {
    if (!this.context || this.context.state === 'closed') return;
    if (document.hidden) void this.context.suspend().catch(() => {}); else if (this.settings.audible) void this.context.resume().catch(() => {});
  };
  /** A quiet tick for buttons that have no sound of their own. */
  private readonly click = (event: Event) => {
    if (!(event.target as Element | null)?.closest?.('button,summary,[role="tab"],input[type="checkbox"],input[type="radio"]')) return;
    setTimeout(() => { if (performance.now() - this.lastCueAt > 90) this.engine?.play('click'); }, 0);
  };

  private open() {
    if (this.unavailable || !this.settings.audible || typeof window === 'undefined' || document.hidden) return;
    try {
      if (this.context?.state === 'closed') this.close();
      if (!this.context) {
        const Constructor = window.AudioContext ?? (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!Constructor) { this.unavailable = true; return; }
        // The device opens inside the gesture itself. Some browsers accept nothing later.
        // A slightly larger buffer costs less and holds out better while the match is busy.
        this.context = new Constructor({ latencyHint: 'balanced' });
      }
      this.resume();
      this.fetch();
    } catch { this.close(); this.unavailable = true; }
  }
  private resume() {
    // Chrome leaves a refused request pending for good, so every gesture asks anew.
    if (this.context?.state !== 'running') void this.context?.resume().catch(() => { /* A later gesture can try again. */ });
  }
  private fetch() {
    const { context } = this;
    if (!context || this.engine || this.loading) return;
    this.loading = this.load().then(({ SoundEngine: Engine }) => {
      if (this.context !== context) return;
      const engine = this.engine = new Engine(context, this.settings.value);
      engine.setMood(this.mood); engine.setPlace(this.place); engine.setPaused(this.paused); engine.setStyle(this.style);
    }).catch(() => { /* The next gesture tries again. */ }).finally(() => { this.loading = undefined; });
  }

  setStyle(style: StyleId | undefined) { this.style = style; this.engine?.setStyle(style); }
  setMood(mood: Mood) { this.mood = mood; this.engine?.setMood(mood); }
  setPlace(place: Surroundings | undefined) { this.place = place; this.engine?.setPlace(place); }
  setPaused(paused: boolean) { if (paused !== this.paused) { this.paused = paused; this.engine?.setPaused(paused); } }

  play(id: EffectId, placement?: Placement): boolean {
    if (this.context?.state !== 'running') return false;
    this.lastCueAt = performance.now();
    // Trouble with the sound must not stop the match.
    try { return this.engine?.play(id, placement) ?? false; } catch { return false; }
  }
  reset() { this.mood = 'calm'; this.engine?.reset(); }

  get status() {
    let peak = 0, squares = 0;
    if (this.engine && this.context?.state === 'running') {
      this.engine.mixer.analyser.getFloatTimeDomainData(this.waveform);
      for (const value of this.waveform) { peak = Math.max(peak, Math.abs(value)); squares += value * value; }
    }
    return {
      state: this.context?.state ?? (this.unavailable ? 'unavailable' : 'locked'), ...this.settings.value,
      peak, rms: Math.sqrt(squares / this.waveform.length), activeVoices: 0, ...this.engine?.status,
    };
  }

  private close() {
    this.engine?.dispose(); this.engine = undefined;
    const { context } = this;
    this.context = undefined;
    if (context && context.state !== 'closed') void context.close().catch(() => {});
  }
  dispose() {
    if (this.installed) {
      this.installed = false;
      for (const type of GESTURES) document.removeEventListener(type, this.gesture, true);
      document.removeEventListener('click', this.click, true);
      document.removeEventListener('visibilitychange', this.visibility);
      this.unsubscribe?.();
    }
    this.close();
  }
}
export const soundscape = new Soundscape();
