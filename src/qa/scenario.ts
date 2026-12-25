import { FACTIONS } from '../core/content';
import { BATTLEFIELDS, type BattlefieldId } from '../core/last-stand-map';
import { createStand } from '../core/last-stand-match';
import { MAP_SIZES } from '../core/maps';
import { createGame, isGameOver, stepGame } from '../core/simulation';
import type { BuiltinFactionId, FactionId, GameState, MapSize } from '../core/types';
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

export function parseScenario(params: URLSearchParams): Scenario {
  const biome = params.get('biome');
  return {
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

export function setupScenario({ faction, opponent, mapSize, seed, biome, stand, ally }: Scenario) {
  if (stand) return createStand({ faction: faction as BuiltinFactionId, raiders: opponent as BuiltinFactionId, battlefield: stand, seed, ally }, 'ai', { personality: 'fortify' });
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
