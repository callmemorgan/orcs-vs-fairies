/** Battle effects are decoration only. Nothing here may reach the simulation, saves or replays. */
export const EFFECTS_STORAGE_KEY = 'ovf.effects.v1';

export const EFFECT_CHOICES = ['auto', 'full', 'reduced', 'low'] as const;
export type EffectChoice = typeof EFFECT_CHOICES[number];
export interface EffectSettings {
  detail: EffectChoice;
  /** The view trembles when a shell lands or a building falls. */
  shake: boolean;
  /** Dusk and night darken maps that have a calendar. */
  night: boolean;
}
export const EFFECT_DEFAULTS: Readonly<EffectSettings> = { detail: 'auto', shake: true, night: true };

type PreferenceStorage = Pick<Storage, 'getItem' | 'setItem'>;

export class EffectPreferences {
  private settings: EffectSettings = { ...EFFECT_DEFAULTS };
  private readonly listeners = new Set<(settings: Readonly<EffectSettings>) => void>();

  constructor(private readonly storage: PreferenceStorage | null = null) {
    try {
      const saved = JSON.parse(storage?.getItem(EFFECTS_STORAGE_KEY) ?? '{}') as Partial<EffectSettings> | null;
      if (EFFECT_CHOICES.includes(saved?.detail as EffectChoice)) this.settings.detail = saved!.detail!;
      for (const name of ['shake', 'night'] as const) if (typeof saved?.[name] === 'boolean') this.settings[name] = saved[name];
    } catch { /* Keep the defaults. */ }
  }

  get value(): Readonly<EffectSettings> { return this.settings; }

  set(change: Partial<EffectSettings>): void {
    this.settings = { ...this.settings, ...change };
    try { this.storage?.setItem(EFFECTS_STORAGE_KEY, JSON.stringify(this.settings)); } catch { /* It lasts for this visit. */ }
    for (const listener of this.listeners) listener(this.settings);
  }
  reset(): void { this.set(EFFECT_DEFAULTS); }

  subscribe(listener: (settings: Readonly<EffectSettings>) => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }
}

function browserStorage(): Storage | null {
  try { return globalThis.localStorage ?? null; } catch { return null; }
}
export const effectPreferences = new EffectPreferences(browserStorage());

/** 0 is low, 1 is reduced and 2 is full. */
export type EffectLevel = 0 | 1 | 2;
/** Share of the particles, and the most that live at once. */
export const EFFECT_LEVELS = [{ amount: 0.25, limit: 160 }, { amount: 0.55, limit: 380 }, { amount: 1, limit: 700 }] as const;

/** Frames in one measurement. Slower than SLOW on average is too slow, faster than FAST leaves room for more. */
const WINDOW = 120, SLOW = 24, FAST = 18.5;
/** Measurements to wait after finding that fewer effects do not help. Each time in a row doubles it, so that a slow display does not blink. */
const PATIENCE = 20, MOST_PATIENCE = 160;

/**
 * Chooses the level for the "auto" setting from the time between frames. It tries one level less when frames run
 * long. If that does not help, something else is slow or the display is, and the effects come back.
 */
export class EffectGovernor {
  level: EffectLevel = 2;
  private frames = 0;
  private total = 0;
  private before: number | null = null;
  private wait = 0;
  private good = 0;
  private climb = 6;
  private patience = PATIENCE;

  /** Call once per drawn frame with the milliseconds since the last one. */
  record(milliseconds: number): void {
    // A hidden page or a loading pause says nothing about drawing.
    if (!(milliseconds > 0) || milliseconds > 250) return;
    this.total += milliseconds;
    if (++this.frames < WINDOW) return;
    const average = this.total / this.frames;
    this.frames = this.total = 0;
    this.judge(average);
  }

  private judge(average: number): void {
    if (this.before !== null) {
      if (average > this.before * 0.92) { this.level = (this.level + 1) as EffectLevel; this.wait = this.patience; this.patience = Math.min(MOST_PATIENCE, this.patience * 2); }
      else this.patience = PATIENCE;
      this.before = null;
      return;
    }
    if (this.wait > 0) { this.wait--; return; }
    if (average > SLOW && this.level > 0) {
      this.before = average;
      this.good = 0;
      this.level = (this.level - 1) as EffectLevel;
    } else if (average < FAST && this.level < 2) {
      if (++this.good < this.climb) return;
      // Each climb that is followed by a fall makes the next one wait longer.
      this.good = 0;
      this.climb = Math.min(48, this.climb * 2);
      this.level = (this.level + 1) as EffectLevel;
    } else this.good = 0;
  }
}

export function effectLevel(choice: EffectChoice, governor: Pick<EffectGovernor, 'level'>): EffectLevel {
  return choice === 'auto' ? governor.level : choice === 'full' ? 2 : choice === 'reduced' ? 1 : 0;
}

/** At most three bright flashes in any second, whatever the playback speed. */
export class FlashLimit {
  private readonly times: number[] = [];
  allow(now: number): boolean {
    while (this.times.length && (now - this.times[0] >= 1000 || now < this.times[0])) this.times.shift();
    if (this.times.length >= 3) return false;
    this.times.push(now);
    return true;
  }
}
