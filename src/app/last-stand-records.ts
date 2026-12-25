import { BATTLEFIELD_IDS, type BattlefieldId } from '../core/last-stand-map';

export interface StandResult { waves: number; seconds: number }
export interface StandBest extends StandResult { day: string }
interface Stored { version: 1; best: Record<string, StandBest>; daily: Record<string, StandResult> }
export const STAND_RECORDS_KEY = 'orcs-vs-fairies:last-stand:v1';
/** Old daily results have nobody left to compare with. */
const DAYS_KEPT = 30;

const isResult = (value: unknown): value is StandResult => {
  const result = value as StandResult;
  return !!result && typeof result === 'object' && Number.isSafeInteger(result.waves) && result.waves >= 0 && Number.isFinite(result.seconds) && result.seconds >= 0;
};
/** More waves win. With equally many, the longer stand does. */
export const isBetter = (result: StandResult, than: StandResult | undefined) => !than || result.waves > than.waves || result.waves === than.waves && result.seconds > than.seconds;

/** The best stands of this browser, for each faction and battlefield, alone and with an ally. */
export class StandRecords {
  constructor(private readonly storage: Pick<Storage, 'getItem' | 'setItem'> | null) {}

  private read(): Stored {
    const empty: Stored = { version: 1, best: {}, daily: {} };
    try {
      const stored = JSON.parse(this.storage?.getItem(STAND_RECORDS_KEY) ?? 'null') as Stored | null;
      if (stored?.version !== 1 || !stored.best || !stored.daily) return empty;
      const [faction, day] = [/^[a-z]+\/[a-z]+(\/ally)?$/, /^\d{4}-\d{2}-\d{2}$/];
      for (const [key, value] of Object.entries(stored.best)) if (faction.test(key) && BATTLEFIELD_IDS.includes(key.split('/')[1] as BattlefieldId) && isResult(value)) empty.best[key] = { waves: value.waves, seconds: value.seconds, day: day.test(String(value.day)) ? String(value.day) : '' };
      for (const [key, value] of Object.entries(stored.daily)) if (day.test(key) && isResult(value)) empty.daily[key] = { waves: value.waves, seconds: value.seconds };
    } catch { /* Unreadable results count as none. */ }
    return empty;
  }
  private key = (faction: string, battlefield: BattlefieldId, allied: boolean) => `${faction}/${battlefield}${allied ? '/ally' : ''}`;

  best(faction: string, battlefield: BattlefieldId, allied: boolean): StandBest | undefined { return this.read().best[this.key(faction, battlefield, allied)]; }
  daily(day: string): StandResult | undefined { return this.read().daily[day]; }

  /** Keeps a finished stand if it is the best of its kind. Returns the best before it, and whether it was beaten. */
  add(result: StandResult, { faction, battlefield, allied, day, daily }: { faction: string; battlefield: BattlefieldId; allied: boolean; day: string; daily?: string }): { previous?: StandResult; best: boolean } {
    const stored = this.read(), key = this.key(faction, battlefield, allied), kept = { waves: result.waves, seconds: Math.round(result.seconds) };
    const previous = daily ? stored.daily[daily] : stored.best[key], best = isBetter(kept, previous);
    if (isBetter(kept, stored.best[key])) stored.best[key] = { ...kept, day };
    if (daily && isBetter(kept, stored.daily[daily])) stored.daily[daily] = kept;
    for (const old of Object.keys(stored.daily).sort().slice(0, -DAYS_KEPT)) delete stored.daily[old];
    try { this.storage?.setItem(STAND_RECORDS_KEY, JSON.stringify(stored)); } catch { /* A full or closed storage keeps nothing. */ }
    return { ...(previous ? { previous } : {}), best };
  }
}
