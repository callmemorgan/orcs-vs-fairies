import { AmbiencePlayer, type Surroundings } from './ambience-player';
import type { Mood } from './composer';
import type { EffectId } from './effects';
import { EffectsPlayer, type Placement } from './effects-player';
import { Mixer } from './mixer';
import { MusicPlayer } from './music-player';
import { SoundBank } from './sound-bank';
import type { SoundLevels } from './sound-settings';
import type { StyleId } from './style-names';

const TICK_MS = 125;
/** Ready before the first click or order. */
const FIRST: readonly EffectId[] = ['click', 'select', 'order', 'denied', 'place'];
const BATTLE: readonly EffectId[] = [
  'alert', 'finished', 'learned', 'chop', 'mine', 'crystal', 'build', 'blade', 'axe', 'hammer', 'bone', 'thorn', 'shell', 'piston', 'wall', 'throng', 'arrow', 'bolt', 'musket', 'harpoon', 'beam', 'orb',
  'fallen', 'fallenFairy', 'fallenBones', 'fallenMachine', 'cannon', 'catapult', 'impact', 'collapse', 'cast', 'heal', 'curse', 'ward', 'horn', 'age',
];

/** Everything that makes sound, once the player has allowed it. `Soundscape` loads this file. */
export class SoundEngine {
  readonly bank: SoundBank;
  readonly mixer: Mixer;
  readonly effects: EffectsPlayer;
  readonly ambience: AmbiencePlayer;
  private music?: MusicPlayer;
  private mood: Mood = 'calm';
  private style: StyleId | undefined;
  private levels: Readonly<SoundLevels>;
  private timer: ReturnType<typeof setInterval>;
  private seed = Math.floor(Math.random() * 2 ** 31);
  private spent = 0;
  private ticks = 0;

  constructor(private readonly context: AudioContext, levels: Readonly<SoundLevels>) {
    this.levels = levels;
    this.bank = new SoundBank(context);
    this.mixer = new Mixer(context, levels);
    this.effects = new EffectsPlayer(context, this.bank, this.mixer);
    this.ambience = new AmbiencePlayer(context, this.bank, this.mixer, this.effects);
    for (const id of FIRST) void this.bank.loadEffect(id);
    this.timer = setInterval(() => this.tick(), TICK_MS);
  }

  apply(levels: Readonly<SoundLevels>) {
    const before = this.levels;
    this.levels = levels;
    this.mixer.apply(levels);
    // Silent music costs nothing: it stops and begins again later.
    if (!levels.music && before.music) { this.music?.stop(.3); this.music = undefined; }
    else if (levels.music && !before.music) this.begin();
  }

  /** The style to play, or none. Another style takes over with a crossfade. */
  setStyle(style: StyleId | undefined) {
    if (style === this.style) return;
    this.style = style;
    // The worker makes one recording after another, so the opening bars come first.
    this.begin();
    if (style && style !== 'menu') for (const id of BATTLE) void this.bank.loadEffect(id);
  }
  setMood(mood: Mood) {
    if (mood === this.mood) return;
    const ending = mood === 'victory' || mood === 'defeat', ended = this.mood === 'victory' || this.mood === 'defeat';
    this.mood = mood;
    // The other moods wait for the next bar. A result does not.
    if (ending || ended) this.begin(ending ? .5 : 1.4);
  }
  setPlace(place: Surroundings | undefined) { this.ambience.set(place); }
  setPaused(paused: boolean) { this.mixer.hush(paused); }

  play(id: EffectId, placement?: Placement): boolean {
    if (this.levels.muted || !this.levels.effects) return false;
    const played = this.effects.play(id, placement);
    if (played && id === 'alert') this.mixer.duck(.55, .9);
    if (played && id === 'age') this.mixer.duck(.4, 2.6);
    return played;
  }

  private begin(fade?: number) {
    this.music?.stop(fade);
    this.music = undefined;
    const { style } = this;
    if (!style || !this.levels.music) return;
    const music = this.music = new MusicPlayer(this.context, this.bank, style, this.seed = (this.seed * 48271 + 11) % 2147483647, this.mixer.music, this.mixer.musicRoom);
    void music.prepare(this.mood).then(() => {
      if (this.music !== music) return;
      music.start(this.context.currentTime + .15);
      this.bank.keepNotes(music.wanted);
    });
  }

  private tick() {
    if (this.context.state !== 'running' || this.levels.muted) return;
    const from = performance.now();
    this.music?.pump(this.mood);
    if (this.levels.ambience) this.ambience.tick();
    this.spent += performance.now() - from;
    this.ticks++;
  }

  get status() {
    const { context, bank, music, effects, ambience } = this;
    return {
      style: this.style, mood: this.mood, activeVoices: (music?.activeVoices ?? 0) + effects.activeVoices, musicVoices: music?.activeVoices ?? 0, mostMusicVoices: music?.busiest ?? 0, missingNotes: music?.missing ?? 0,
      effectVoices: effects.activeVoices, mostEffectVoices: effects.busiest, droppedEffects: effects.dropped, scheduledCues: { ...effects.played }, beds: ambience.activeBeds,
      bank: bank.status, schedulingMs: Math.round(this.spent * 100) / 100, ticks: this.ticks, clock: context.currentTime,
    };
  }

  /** Between two matches. */
  reset() { this.effects.reset(); this.setMood('calm'); }
  dispose() {
    clearInterval(this.timer);
    this.music?.dispose(); this.music = undefined;
    this.effects.dispose(); this.ambience.dispose(); this.mixer.dispose(); this.bank.dispose();
  }
}
