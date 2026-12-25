import { FACTIONS } from '../core/content';
import { BATTLEFIELDS, type BattlefieldId } from '../core/last-stand-map';
import { createStand } from '../core/last-stand-match';
import { MAP_SIZES } from '../core/maps';
import { createGame, createMatch, isGameOver, stepGame } from '../core/simulation';
import type { BuiltinFactionId, FactionId, GameState, MapSize, Side } from '../core/types';
import { BIOMES } from '../core/world-map';
import type { Biome } from '../core/world-types';

export interface Scenario {
  faction: FactionId;
  opponent: FactionId;
  mapSize: MapSize;
  seed: number;
  ticks: number;
  /** A generated world with caverns. Without it, the classic map. */
  biome?: Biome;
  /** A Last Stand on this battlefield instead of a skirmish. */
  stand?: BattlefieldId;
  ally?: BuiltinFactionId;
  /** Players in each team, such as `4v4`. The factions then follow the seed. Missing for a duel. */
  teams?: string;
}

function choice<T extends string>(value: string, options: Record<T, unknown>): T {
  if (!Object.hasOwn(options, value)) {
    throw new Error(`Invalid "${value}". Choose from ${Object.keys(options).join(', ')}.`);
  }
  return value as T;
}

export function integer(name: string, value: string, max: number, min = 0) {
  if (!/^\d+$/.test(value) || Number(value) < min || Number(value) > max) {
    throw new Error(`${name} must be an integer from ${min} to ${max}.`);
  }
  return Number(value);
}

const teamCounts = (teams: string) => teams.split('v').map(Number);

export function parseScenario(params: URLSearchParams): Scenario {
  const biome = params.get('biome');
  const teams = params.get('teams');
  if (teams !== null && (!/^[1-7](v[1-7])+$/.test(teams) || teamCounts(teams).reduce((a, b) => a + b) > 8)) throw new Error('teams must look like 4v4, with 8 players at most.');
  return {
    ...(teams ? { teams } : {}),
    faction: choice(params.get('faction') ?? 'orcs', FACTIONS),
    opponent: choice(params.get('opponent') ?? 'fairies', FACTIONS),
    mapSize: choice(params.get('mapSize') ?? 'medium', MAP_SIZES),
    seed: integer('seed', params.get('seed') ?? '4127', 0xffffffff),
    ticks: integer('ticks', params.get('ticks') ?? '0', 54000),
    ...(biome === null ? {} : { biome: choice(biome, Object.fromEntries(BIOMES.map(id => [id, id])) as Record<Biome, Biome>) }),
    ...(params.has('stand') ? { stand: choice(params.get('stand')!, BATTLEFIELDS) } : {}),
    ...(params.has('ally') ? { ally: choice(params.get('ally')!, FACTIONS) as BuiltinFactionId } : {}),
  };
}

export function scenarioUrl(scenario: Scenario) {
  const url = new URL('http://127.0.0.1:5173/?lab=1');
  for (const [key, value] of Object.entries(scenario)) url.searchParams.set(key, String(value));
  return url.href;
}

export function setupScenario({ faction, opponent, mapSize, seed, biome, stand, ally, teams }: Scenario) {
  if (stand) return createStand({ faction: faction as BuiltinFactionId, raiders: opponent as BuiltinFactionId, battlefield: stand, seed, ally }, 'ai', { personality: 'fortify' });
  if (teams) {
    const factions = Object.keys(FACTIONS) as FactionId[], slots = teamCounts(teams).flatMap((count, teamId) => Array<number>(count).fill(teamId));
    return createMatch({ map: { seed, size: mapSize }, players: slots.map((teamId, id) => ({ id: id as Side, teamId: teamId as Side, factionId: factions[(id + seed) % factions.length], controller: 'ai' })) });
  }
  return createGame(faction, seed, opponent, { mapSize, biome, controllers: ['ai', 'ai'] });
}

export function advance(state: GameState, ticks: number) {
  for (let i = 0; i < ticks && !isGameOver(state); i++) stepGame(state, .05);
}

// Yield while seeking so a late-game link doesn't freeze the development tab.
export async function prepareTakeover(scenario: Scenario, yieldFrame: () => Promise<void>) {
  const state = setupScenario(scenario);
  while (state.tick < scenario.ticks && !isGameOver(state)) {
    advance(state, Math.min(100, scenario.ticks - state.tick));
    if (state.tick < scenario.ticks && !isGameOver(state)) await yieldFrame();
  }
  state.controllers[0] = 'human';
  return state;
}
