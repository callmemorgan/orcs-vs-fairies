import { buildingFor } from './content-registry';
import { FACTION_STRUCTURE_INFO, TROPHY_STANDARD } from './faction-systems-content';
import type { Entity, GameState, ResourceNode } from './types';

export const ENCHANTED_GROVE_ID = FACTION_STRUCTURE_INFO['enchanted-grove'].definition.id;
export const NECROPOLIS_ID = FACTION_STRUCTURE_INFO.necropolis.definition.id;
export const SHIELD_FACTIONS: ReadonlySet<string> = new Set(['dwarves', 'tideborn', 'automata']);

export interface ActiveEntityIndex {
  stepId: number;
  depth: number;
  entityById: Map<number, Entity>;
  resourceById: Map<number, ResourceNode>;
  enchantedGroves: Entity[];
  trophyStandards: Entity[];
  necropolises: Entity[];
  beacons: Entity[];
  buildings: Entity[];
  closedBuildings: Array<{ e: Entity; level: number; r: number }>;
  liveResources: ResourceNode[];
  shieldBearers: Entity[];
  obstacleDirty: boolean;
}

const activeIndices = new WeakMap<GameState, ActiveEntityIndex>();
const visibilityRevisions = new WeakMap<GameState, number>();
let nextStepId = 1;

export function visibilityRevision(s: GameState): number {
  return visibilityRevisions.get(s) ?? 0;
}

export function bumpVisibilityRevision(s: GameState): number {
  const next = (visibilityRevisions.get(s) ?? 0) + 1;
  visibilityRevisions.set(s, next);
  return next;
}

export function getActiveIndex(s: GameState): ActiveEntityIndex | undefined {
  return activeIndices.get(s);
}

export function getEntityById(s: GameState, id: number): Entity | undefined {
  const index = activeIndices.get(s);
  if (index) return index.entityById.get(id);
  const entities = s.entities;
  for (let i = 0; i < entities.length; i++) if (entities[i].id === id) return entities[i];
  return undefined;
}

export function getResourceById(s: GameState, id: number): ResourceNode | undefined {
  const index = activeIndices.get(s);
  if (index) return index.resourceById.get(id);
  const resources = s.resources;
  for (let i = 0; i < resources.length; i++) if (resources[i].id === id) return resources[i];
  return undefined;
}

export function beginActiveIndex(s: GameState): ActiveEntityIndex {
  const existing = activeIndices.get(s);
  if (existing) {
    existing.depth++;
    return existing;
  }
  const entityById = new Map<number, Entity>();
  const resourceById = new Map<number, ResourceNode>();
  const enchantedGroves: Entity[] = [];
  const trophyStandards: Entity[] = [];
  const necropolises: Entity[] = [];
  const beacons: Entity[] = [];
  const buildings: Entity[] = [];
  const closedBuildings: Array<{ e: Entity; level: number; r: number }> = [];
  const liveResources: ResourceNode[] = [];
  const shieldBearers: Entity[] = [];

  const entities = s.entities;
  for (let i = 0; i < entities.length; i++) {
    const e = entities[i];
    entityById.set(e.id, e);
    if (e.hp <= 0) continue;
    if (e.kind === 'building') {
      buildings.push(e);
      const def = buildingFor(s, e);
      if (!e.gateOpen) closedBuildings.push({ e, level: e.level ?? 0, r: def.size / 2 + 0.27 });
      if (def.tags?.includes('beacon')) beacons.push(e);
      const defId = e.definitionId;
      if (defId === ENCHANTED_GROVE_ID) enchantedGroves.push(e);
      else if (defId === TROPHY_STANDARD.id) trophyStandards.push(e);
      else if (defId === NECROPOLIS_ID) necropolises.push(e);
    } else if (!e.illusion) {
      const f = e.definitionFaction ?? s.players[e.side]?.faction;
      if (e.maxShield || e.tactics?.guard || (e.role === 'melee' && f && SHIELD_FACTIONS.has(f))) {
        shieldBearers.push(e);
      }
    }
  }

  const resources = s.resources;
  for (let i = 0; i < resources.length; i++) {
    const r = resources[i];
    resourceById.set(r.id, r);
    if (r.amount > 0) liveResources.push(r);
  }

  const index: ActiveEntityIndex = {
    stepId: nextStepId++,
    depth: 1,
    entityById,
    resourceById,
    enchantedGroves,
    trophyStandards,
    necropolises,
    beacons,
    buildings,
    closedBuildings,
    liveResources,
    shieldBearers,
    obstacleDirty: false,
  };
  activeIndices.set(s, index);
  return index;
}

export function indexSpawnedEntity(s: GameState, e: Entity): void {
  const index = activeIndices.get(s);
  if (!index) return;
  index.entityById.set(e.id, e);
  if (e.hp <= 0) return;
  if (e.kind === 'building') {
    index.buildings.push(e);
    const def = buildingFor(s, e);
    if (!e.gateOpen) index.closedBuildings.push({ e, level: e.level ?? 0, r: def.size / 2 + 0.27 });
    if (def.tags?.includes('beacon')) index.beacons.push(e);
    const defId = e.definitionId;
    if (defId === ENCHANTED_GROVE_ID) index.enchantedGroves.push(e);
    else if (defId === TROPHY_STANDARD.id) index.trophyStandards.push(e);
    else if (defId === NECROPOLIS_ID) index.necropolises.push(e);
  } else if (!e.illusion) {
    const f = e.definitionFaction ?? s.players[e.side]?.faction;
    if (e.maxShield || e.tactics?.guard || (e.role === 'melee' && f && SHIELD_FACTIONS.has(f))) {
      index.shieldBearers.push(e);
    }
  }
}

export function indexAddedResource(s: GameState, r: ResourceNode): void {
  const index = activeIndices.get(s);
  if (!index) return;
  index.resourceById.set(r.id, r);
  if (r.amount > 0) index.liveResources.push(r);
}

export function markObstaclesDirty(s: GameState): void {
  const index = activeIndices.get(s);
  if (index) index.obstacleDirty = true;
}

export function endActiveIndex(s: GameState): void {
  const index = activeIndices.get(s);
  if (!index) return;
  if (--index.depth <= 0) activeIndices.delete(s);
}
