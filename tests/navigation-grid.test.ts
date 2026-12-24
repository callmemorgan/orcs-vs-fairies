import { expect, it } from 'vitest';
import { seededRandom } from '../src/core/maps';
import { approachRoute, groundTester, hasRoute, openCells, route, routeEnds, segmentWalkable, walkable } from '../src/core/navigation';
import { createMatch } from '../src/core/simulation';
import { beginActiveIndex, endActiveIndex } from '../src/core/step-cache';
import type { Entity, GameState, Vec } from '../src/core/types';
import type { Biome } from '../src/core/world-types';

/** A map crowded with buildings, so that some places are enclosed and others are only just open. */
function crowdedMap(seed: number, biome?: Biome): GameState {
  const state = createMatch({
    map: { seed, size: 'small', ...(biome ? { biome } : {}) },
    players: [0, 1].map(id => ({ id: id as 0 | 1, teamId: id as 0 | 1, factionId: 'orcs' as const, controller: 'external' as const })),
  });
  const random = seededRandom(seed);
  for (let i = 0; i < 25; i++) state.entities.push(randomBuilding(state, random));
  return state;
}

function randomBuilding(state: GameState, random: () => number): Entity {
  const template = state.entities.find(e => e.role === 'hq')!, roles = ['barracks', 'wall', 'gate', 'tower'] as const;
  return {
    ...structuredClone(template), id: state.nextId++, role: roles[Math.floor(random() * roles.length)], definitionId: undefined,
    x: 1 + Math.floor(random() * (state.width - 2) * 4) / 4, y: 1 + Math.floor(random() * (state.height - 2) * 4) / 4,
  };
}

const randomPoint = (state: GameState, random: () => number): Vec => ({ x: random() * state.width, y: random() * state.height });

function randomOpenPoint(state: GameState, random: () => number): Vec {
  for (;;) {
    const point = randomPoint(state, random);
    if (walkable(state, point.x, point.y)) return point;
  }
}

it.each([[11, undefined], [23, 'temperate'], [37, 'marsh']] as const)('keeps an updated grid equal to a new one on seed %i %s', (seed, biome) => {
  const state = crowdedMap(seed, biome), random = seededRandom(seed + 1);
  let found = 0, missing = 0;
  for (let round = 0; round < 24; round++) {
    const buildings = state.entities.filter(e => e.kind === 'building'), pick = buildings[Math.floor(random() * buildings.length)];
    const change = round % 6;
    if (change === 0) state.entities.push(randomBuilding(state, random));
    else if (change === 1) pick.hp = 0;
    else if (change === 2) pick.gateBarred = !pick.gateBarred;
    else if (change === 3) state.resources[Math.floor(random() * state.resources.length)].amount = 0;
    else if (change === 4) state.terrain[Math.floor(random() * state.terrain.length)] = random() < .5 ? 'water' : 'road';
    else state.resources.push({ ...state.resources[0], id: state.nextId++, ...randomPoint(state, random), amount: 100 });

    // Side 0 owns every building, so its gates are open ground for it and walls for side 1.
    const side = (round >> 1) % 2 as 0 | 1;
    const cells = openCells(state, 0, 2, 3, state.width, state.height - 1, side), columns = (state.width - 2) * 4, open = groundTester(state, 0, side);
    const wrong = [...cells].findIndex((cell, i) => !!cell !== open(2 + (i % columns + .5) / 4, 3 + (Math.floor(i / columns) + .5) / 4));
    expect(wrong, `cell differs from the ground after change ${change}`).toBe(-1);

    // The navigation caches belong to a state object, so a clone starts without any.
    const fresh = structuredClone(state);
    for (let i = 0; i < 6; i++) {
      const from = randomOpenPoint(state, random), to = randomPoint(state, random), reach = i % 2 ? 1.1 : .45;
      const path = route(state, from, to, reach, side);
      expect(path).toEqual(route(fresh, from, to, reach, side));
      expect(approachRoute(state, from, to, reach, side)).toEqual(approachRoute(fresh, from, to, reach, side));
      expect(hasRoute(state, from, to, reach, side)).toBe(path.length > 0);
      const ends = routeEnds(state, from, to, reach, side);
      if (ends) expect(ends).toContainEqual(path.at(-1));
      for (let k = 1; k < path.length; k++) expect(segmentWalkable(state, path[k - 1], path[k], side)).toBe(true);
      if (path.length) found++; else missing++;
    }
  }
  expect(found).toBeGreaterThan(8);
  expect(missing).toBeGreaterThan(8);
});

it('gives the same ground and line answers with and without the index of a step', () => {
  const state = crowdedMap(51), random = seededRandom(52);
  const samples = Array.from({ length: 1500 }, () => {
    const from = randomPoint(state, random), length = random() < .3 ? 20 : 2;
    return { from, to: { x: from.x + (random() - .5) * length, y: from.y + (random() - .5) * length } };
  });
  const answers = () => samples.map(({ from, to }) => [walkable(state, from.x, from.y, 0, 0), segmentWalkable(state, from, to, 0)]);
  const open = groundTester(state, 0, 0), plain = answers();
  expect(samples.map(({ from }) => open(from.x, from.y))).toEqual(plain.map(([ground]) => ground));
  beginActiveIndex(state);
  try {
    expect(answers()).toEqual(plain);
    // Destruction and exhaustion open the ground at once, within the same step.
    for (const e of state.entities) if (e.role === 'barracks') e.hp = 0;
    for (const node of state.resources) node.amount = 0;
    const indexed = answers();
    expect(indexed).toEqual(structuredCloneAnswers(state, samples));
    expect(indexed).not.toEqual(plain);
  } finally { endActiveIndex(state); }
});

function structuredCloneAnswers(state: GameState, samples: { from: Vec; to: Vec }[]) {
  const copy = structuredClone(state);
  return samples.map(({ from, to }) => [walkable(copy, from.x, from.y, 0, 0), segmentWalkable(copy, from, to, 0)]);
}

it('returns a new path every time, because a moving unit uses its points up', () => {
  const state = crowdedMap(11), random = seededRandom(5);
  let from: Vec, to: Vec, path: Vec[];
  do {
    from = randomOpenPoint(state, random); to = randomOpenPoint(state, random); path = route(state, from, to, .45);
  } while (path.length < 5);
  const copy = structuredClone(path);
  path[0].x = -1; path.shift();
  expect(route(state, from, to, .45)).toEqual(copy);
});
