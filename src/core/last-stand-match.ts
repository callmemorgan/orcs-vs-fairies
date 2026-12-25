import type { AiConfig } from './ai-policy';
import { FACTIONS } from './content';
import { BATTLEFIELDS, BATTLEFIELD_IDS, generateStandMap, type BattlefieldId } from './last-stand-map';
import { seededRandom } from './maps';
import { createMatch } from './simulation';
import type { BuiltinFactionId, Controller, GameState, MatchPlayerConfig } from './types';

export interface StandSetup {
  faction: BuiltinFactionId;
  raiders: BuiltinFactionId;
  battlefield: BattlefieldId;
  seed: number;
  /** A computer player with a settlement inside the same ring. */
  ally?: BuiltinFactionId;
  daily?: string;
}

export function createStand({ faction, raiders, battlefield, seed, ally, daily }: StandSetup, controller: Controller = 'human', ai?: Partial<AiConfig>): GameState {
  const defenders: MatchPlayerConfig[] = [{ id: 0, teamId: 0, factionId: faction, controller, ai }];
  if (ally) defenders.push({ id: 1, teamId: 0, factionId: ally, controller: 'ai', ai: { difficulty: 'normal', personality: 'fortify' } });
  return createMatch({
    map: { seed, size: 'large', biome: BATTLEFIELDS[battlefield].biome, world: generateStandMap(battlefield, seed, ally ? 2 : 1) },
    players: [...defenders, { id: defenders.length as 1 | 2, teamId: 1, factionId: raiders, controller: 'ai' }],
    rules: {
      mode: 'survival', standardDefeat: false, startingAge: 2, friendlyFire: false,
      startingResources: { wood: 450, ore: 280, crystal: 40 }, stand: { battlefield, ...(daily ? { daily } : {}) },
    },
  });
}

/** The day in the player's own calendar, as YYYY-MM-DD. */
export const dayOf = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
/** Everybody who plays on the same day gets the same land, banner and raiders. */
export function dailyStand(day: string): StandSetup & { daily: string } {
  let hash = 2166136261;
  for (const letter of day) hash = Math.imul(hash ^ letter.charCodeAt(0), 16777619);
  const random = seededRandom(hash >>> 0), pick = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)], factions = Object.keys(FACTIONS) as BuiltinFactionId[];
  const faction = pick(factions), raiders = pick(factions.filter(id => id !== faction));
  return { faction, raiders, battlefield: pick(BATTLEFIELD_IDS), seed: Math.floor(random() * 1_000_000), daily: day };
}
