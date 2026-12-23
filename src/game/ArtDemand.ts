import { contentFactions, entityDefinition, queuedUnitFor } from '../core/content-registry';
import type { ContentBundle } from '../core/content-registry';
import { ECONOMY_CARAVAN } from '../core/economy-definitions';
import { playerAge } from '../core/progression';
import type { Age, FactionId, GameState } from '../core/types';

interface ArtDefinition { id: string; artId?: string; age?: Age }

export const CREATURE_ART = ['world-guardian', 'world-monster'] as const;
/** The terrain artwork at two texels per world pixel, for TerrainPainter. */
export const TERRAIN_SHEET = { key: 'terrain-sheet', url: '/assets/terrain-sheet.webp' } as const;

const artIdOf = (definition: ArtDefinition) => definition.artId ?? definition.id;

/**
 * Art for everything a faction can recruit or build, or only what one age allows.
 * The latter leaves caravans out: they need a trade economy, and have their own sheet.
 */
export function factionArtIds(faction: FactionId, content?: ContentBundle, age?: Age): string[] {
  const { units, buildings, unitDefinitions, buildingDefinitions } = contentFactions(content)[faction];
  const definitions: ArtDefinition[] = [
    ...(unitDefinitions ?? Object.values(units)), ...(buildingDefinitions ?? Object.values(buildings)),
  ];
  return definitions
    .filter(definition => !age || (definition.age ?? 1) <= age && definition.id !== ECONOMY_CARAVAN.id)
    .map(artIdOf);
}

/**
 * Art the match needs now or within one training time: what the most advanced
 * player can make, plus everything already on the map or in a queue. A client
 * cannot see how far a hidden rival is, so all factions count as equally advanced.
 */
export function wantedArtIds(state: GameState): Set<string> {
  const age = Math.max(1, ...state.players.map(playerAge)) as Age;
  const ids = new Set<string>(CREATURE_ART);
  for (const faction of new Set(state.players.map(player => player.faction))) {
    for (const id of factionArtIds(faction, state.content, age)) ids.add(id);
  }
  for (const entity of state.entities) {
    ids.add(artIdOf(entityDefinition(state, entity)));
    for (let i = 0; i < entity.queue.length; i++) ids.add(artIdOf(queuedUnitFor(state, entity, i)));
  }
  if (state.economy?.recruits.length) ids.add(ECONOMY_CARAVAN.id);
  return ids;
}
