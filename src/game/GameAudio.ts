export type GameCue = 'selection' | 'order' | 'denied' | 'attack' | 'shot' | 'death' | 'collapse' | 'alert' | 'build' | 'train' | 'victory' | 'defeat';
type Note = readonly [frequency:number, offset:number, duration:number, volume:number];
const PREFERENCE = 'orcs-vs-fairies.audio-muted';
const CUES:Record<GameCue,readonly Note[]> = {
  selection:[[520,0,.055,.14]],
  order:[[350,0,.065,.14],[465,.055,.07,.11]],
  denied:[[196,0,.07,.10],[165,.07,.09,.10]],
  attack:[[145,0,.07,.18],[92,.025,.065,.12]],
  shot:[[620,0,.05,.055],[310,.012,.06,.05]],
  death:[[170,0,.13,.11],[110,.05,.16,.10]],
  collapse:[[82,0,.34,.24],[55,.06,.46,.22],[123,.02,.16,.10]],
  alert:[[587,0,.11,.13],[440,.13,.11,.13],[587,.26,.16,.13]],
  build:[[392,0,.13,.15],[494,.08,.13,.13],[587,.16,.16,.12]],
  train:[[523,0,.10,.14],[698,.09,.17,.13]],
  victory:[[392,0,.20,.14],[494,.12,.20,.13],[587,.24,.30,.13]],
  defeat:[[330,0,.20,.14],[294,.14,.20,.13],[220,.28,.28,.13]],
};

/** Shortest gap between two plays of a cue, so a large battle stays readable. */
const INTERVALS:Partial<Record<GameCue,number>> = {attack:.18,shot:.16,death:.25,collapse:.4,selection:.075,order:.10,denied:.25,alert:4};
/** Combat cues slide down in pitch and vary slightly between plays. */
const COMBAT:ReadonlySet<GameCue> = new Set(['attack','shot','death','collapse']);

/** Quiet procedural cues. A trusted input gesture must create/resume the graph. */
export default class GameAudio {
  private context?: AudioContext;
  private master?: GainNode;
  private analyser?: AnalyserNode;
  private readonly waveform = new Float32Array(256);
  private readonly voices = new Map<OscillatorNode, GainNode>();
  private readonly lastCue = new Map<GameCue, number>();
  private readonly scheduledCues: Partial<Record<GameCue, number>> = {};
  private unavailable = false;
  private disposed = false;
  private resuming?: AudioContext;
  private animationFrame?: number;
  private currentPeak = 0;
  private currentRms = 0;
  private lastSignalPeak = 0;
  private lastSignalRms = 0;
  private lastSignalAt: number | null = null;
  private _muted = false;
  /** Browsers let sound start when a finger leaves the glass, not when it lands. */
  private readonly gesture = (event: Event) => {
    if (event.isTrusted && !(event.type === 'pointerdown' && (event as PointerEvent).pointerType === 'touch')) this.unlock();
  };
  private readonly inputRoot = typeof document === 'undefined' ? undefined : document;

  constructor() {
    try { this._muted = localStorage.getItem(PREFERENCE) === 'true'; } catch { /* Storage may be disabled. */ }
    for (const type of ['pointerdown', 'pointerup', 'keydown']) this.inputRoot?.addEventListener(type, this.gesture, true);
  }

  get muted() { return this._muted; }

  toggleMuted() {
    this._muted = !this._muted;
    try { localStorage.setItem(PREFERENCE, String(this._muted)); } catch { /* Keep the session preference. */ }
    const context = this.context;
    if (context && context.state !== 'closed' && this.master) {
      this.master.gain.cancelScheduledValues(context.currentTime);
      this.master.gain.setTargetAtTime(this._muted ? 0 : .12, context.currentTime, .005);
      if (this._muted) {
        if (context.state === 'running') {
          for (const voice of this.voices.keys()) {
            try { voice.stop(context.currentTime + .006); } catch { this.release(voice); }
          }
        } else {
          this.reset();
        }
      }
    }
    return this._muted;
  }

  private unlock() {
    if (this.disposed || this.unavailable || typeof window === 'undefined') return;
    try {
      if (this.context?.state === 'closed') this.releaseGraph();
      if (!this.context) {
        const AudioConstructor = window.AudioContext ?? (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!AudioConstructor) {
          this.unavailable = true;
          return;
        }
        this.context = new AudioConstructor();
        this.master = this.context.createGain();
        this.master.gain.value = this._muted ? 0 : .12;
        this.analyser = this.context.createAnalyser();
        this.analyser.fftSize = this.waveform.length;
        this.master.connect(this.analyser);
        this.analyser.connect(this.context.destination);
      }
      const context = this.context;
      if (context.state !== 'running' && this.resuming !== context) {
        this.resuming = context;
        void context.resume().then(
          () => { if (this.context === context && this.voices.size) this.monitor(); },
          () => { /* A later gesture can retry. */ },
        ).finally(() => { if (this.resuming === context) this.resuming = undefined; });
      }
    } catch {
      this.releaseGraph();
      this.unavailable = true;
    }
  }

  play(cue: GameCue, level = 1) {
    const context = this.context, master = this.master;
    if (this.disposed || this._muted || !context || context.state !== 'running' || !master) return;
    const now = context.currentTime;
    const interval = INTERVALS[cue] ?? .3, combat = COMBAT.has(cue), pitch = combat ? .92 + Math.random() * .16 : 1;
    if (now - (this.lastCue.get(cue) ?? -Infinity) < interval) return;
    this.lastCue.set(cue, now);
    try {
      for (const [frequency, offset, duration, volume] of CUES[cue]) {
        const oscillator = context.createOscillator(), gain = context.createGain();
        this.voices.set(oscillator, gain);
        oscillator.onended = () => this.release(oscillator);
        try {
          const start = now + offset, end = start + duration;
          oscillator.type = combat ? 'triangle' : 'sine';
          oscillator.frequency.setValueAtTime(frequency * pitch, start);
          if (combat) oscillator.frequency.exponentialRampToValueAtTime(frequency * pitch * .65, end);
          gain.gain.setValueAtTime(0, start);
          gain.gain.linearRampToValueAtTime(volume * level, start + .008);
          gain.gain.exponentialRampToValueAtTime(.0001, end);
          oscillator.connect(gain);
          gain.connect(master);
          oscillator.start(start);
          oscillator.stop(end + .015);
        } catch (error) {
          try { oscillator.stop(); } catch { /* The oscillator may not have started. */ }
          this.release(oscillator);
          throw error;
        }
      }
      this.scheduledCues[cue] = (this.scheduledCues[cue] ?? 0) + 1;
    } catch { /* Audio failure must not interrupt the game. */ }
    if (this.voices.size) this.monitor();
  }

  private release(oscillator: OscillatorNode) {
    const gain = this.voices.get(oscillator);
    if (!gain) return;
    this.voices.delete(oscillator);
    oscillator.onended = null;
    oscillator.disconnect();
    gain.disconnect();
  }

  /** Keep restart from overlapping the previous match's result chord. */
  reset() {
    for (const voice of this.voices.keys()) {
      try { voice.stop(); } catch { /* The voice may already have ended. */ }
      this.release(voice);
    }
    if (this.animationFrame !== undefined) {
      cancelAnimationFrame(this.animationFrame);
      this.animationFrame = undefined;
    }
    this.currentPeak = this.currentRms = 0;
    this.lastCue.clear();
  }

  private measure() {
    if (!this.analyser || this.context?.state !== 'running') {
      this.currentPeak = this.currentRms = 0;
      return;
    }
    this.analyser.getFloatTimeDomainData(this.waveform);
    let peak = 0, squares = 0;
    for (const value of this.waveform) {
      peak = Math.max(peak, Math.abs(value));
      squares += value * value;
    }
    this.currentPeak = peak;
    this.currentRms = Math.sqrt(squares / this.waveform.length);
    if (peak > .00001) {
      this.lastSignalPeak = peak;
      this.lastSignalRms = this.currentRms;
      this.lastSignalAt = Date.now();
    }
  }

  private monitor() {
    if (this.animationFrame !== undefined || this.disposed || this.context?.state !== 'running' ||
        typeof requestAnimationFrame !== 'function') return;
    this.animationFrame = requestAnimationFrame(() => {
      this.animationFrame = undefined;
      this.measure();
      if (this.voices.size) this.monitor();
    });
  }

  get status() {
    this.measure();
    return {
      state: this.disposed ? 'closed' : this.context?.state ?? (this.unavailable ? 'unavailable' : 'locked'),
      muted: this._muted, scheduledCues: { ...this.scheduledCues }, activeVoices: this.voices.size,
      currentPeak: this.currentPeak, currentRms: this.currentRms,
      lastSignalPeak: this.lastSignalPeak, lastSignalRms: this.lastSignalRms, lastSignalAt: this.lastSignalAt,
    };
  }

  private releaseGraph() {
    this.reset();
    this.master?.disconnect();
    this.analyser?.disconnect();
    const context = this.context;
    this.context = this.master = this.analyser = this.resuming = undefined;
    if (context && context.state !== 'closed') void context.close().catch(() => {});
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    for (const type of ['pointerdown', 'pointerup', 'keydown']) this.inputRoot?.removeEventListener(type, this.gesture, true);
    this.releaseGraph();
  }
}
