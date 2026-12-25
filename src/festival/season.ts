/** The winter festival is decoration only. Nothing here may reach the simulation, saves or replays. */
export const FESTIVAL_STORAGE_KEY = 'ovf.festival.v1';

type PreferenceStorage = Pick<Storage, 'getItem' | 'setItem'>;

/** From 18 December to 6 January by the player's own calendar, every year. */
export function inSeason(date: Date): boolean {
  const month = date.getMonth(), day = date.getDate();
  return month === 11 && day >= 18 || month === 0 && day <= 6;
}

/** `?festival=on` or `?festival=off` decides for this page, whatever the date and the setting say. */
export function forcedFestival(search: string): boolean | undefined {
  const value = new URLSearchParams(search).get('festival');
  return value === 'on' ? true : value === 'off' ? false : undefined;
}

export interface FestivalOptions {
  storage?: PreferenceStorage | null;
  forced?: boolean;
  /** Benchmarks and automated browsers, whose results must not depend on the date. */
  measured?: boolean;
  now?: () => Date;
}

export class Festival {
  private wanted = true;
  private shown: boolean;
  private readonly listeners = new Set<(active: boolean) => void>();

  constructor(private readonly options: FestivalOptions = {}) {
    try { this.wanted = options.storage?.getItem(FESTIVAL_STORAGE_KEY) !== 'off'; } catch { /* Keep the default. */ }
    this.shown = this.decide();
  }

  /** The player's setting. It lasts from year to year. */
  get enabled(): boolean { return this.wanted; }
  /** Whether to decorate now. The date counts when the page opens, so nothing changes during a match. */
  get active(): boolean { return this.shown; }

  set(enabled: boolean): void {
    if (enabled === this.wanted) return;
    this.wanted = enabled;
    try { this.options.storage?.setItem(FESTIVAL_STORAGE_KEY, enabled ? 'on' : 'off'); } catch { /* It lasts for this visit. */ }
    this.shown = this.decide();
    for (const listener of this.listeners) listener(this.shown);
  }

  /** Reports every change of the setting. */
  subscribe(listener: (active: boolean) => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  private decide(): boolean {
    const { forced, measured, now } = this.options;
    return forced ?? (!measured && this.wanted && inSeason(now?.() ?? new Date()));
  }
}

function browserFestival(): Festival {
  if (typeof location === 'undefined') return new Festival({ forced: false });
  let storage: Storage | null = null;
  try { storage = localStorage; } catch { /* Storage is blocked. */ }
  const measured = !!globalThis.navigator?.webdriver || new URLSearchParams(location.search).get('benchmark') === '1';
  return new Festival({ storage, measured, forced: forcedFestival(location.search) });
}

export const festival = browserFestival();
