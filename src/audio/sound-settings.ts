export type Channel = 'music' | 'effects' | 'ambience';
export interface SoundLevels { muted: boolean; music: number; effects: number; ambience: number }
export const SOUND_STORAGE_KEY = 'ovf.sound.v1';
/** Where the mute button used to keep its state. */
const OLD_MUTE_KEY = 'orcs-vs-fairies.audio-muted';
/** Slider positions from 0 to 1. The music sits behind the battle. */
export const DEFAULT_SOUND: Readonly<SoundLevels> = Object.freeze({ muted: false, music: .5, effects: .8, ambience: .6 });
export const CHANNELS: readonly Channel[] = ['music', 'effects', 'ambience'];

type PreferenceStorage = Pick<Storage, 'getItem' | 'setItem'>;
function browserStorage(): PreferenceStorage | null { try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; } }
const validLevel = (value: unknown): value is number => typeof value === 'number' && value >= 0 && value <= 1;

/** Volume choices for this device. They never enter a match, a save or a replay. */
export class SoundSettings {
  private levels: SoundLevels = { ...DEFAULT_SOUND };
  private readonly listeners = new Set<(levels: Readonly<SoundLevels>) => void>();

  constructor(private readonly storage: PreferenceStorage | null = browserStorage()) {
    try {
      const saved = JSON.parse(storage?.getItem(SOUND_STORAGE_KEY) ?? 'null');
      if (saved?.version === 1) {
        if (typeof saved.muted === 'boolean') this.levels.muted = saved.muted;
        for (const channel of CHANNELS) if (validLevel(saved[channel])) this.levels[channel] = saved[channel];
      } else this.levels.muted = storage?.getItem(OLD_MUTE_KEY) === 'true';
    } catch { /* A damaged or denied preference leaves the defaults. */ }
  }

  get value(): Readonly<SoundLevels> { return this.levels; }
  get audible() { return !this.levels.muted && CHANNELS.some(channel => this.levels[channel] > 0); }

  set(patch: Partial<SoundLevels>) {
    const next = { ...this.levels };
    if (typeof patch.muted === 'boolean') next.muted = patch.muted;
    for (const channel of CHANNELS) if (validLevel(patch[channel])) next[channel] = patch[channel];
    if (next.muted === this.levels.muted && CHANNELS.every(channel => next[channel] === this.levels[channel])) return;
    this.levels = next;
    try { this.storage?.setItem(SOUND_STORAGE_KEY, JSON.stringify({ version: 1, ...next })); } catch { /* Keep the choice for this visit. */ }
    for (const listener of this.listeners) listener(next);
  }
  reset() { this.set({ ...DEFAULT_SOUND }); }
  subscribe(listener: (levels: Readonly<SoundLevels>) => void) { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; }
}
export const soundSettings = new SoundSettings();
