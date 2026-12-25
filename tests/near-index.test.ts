import { afterEach, expect, it } from 'vitest';
import { beginNear, endNear, entitiesNear, noteMoved } from '../src/core/near-index';
import { createGame, spawnEntity } from '../src/core/simulation';
import type { Entity } from '../src/core/types';

afterEach(endNear);

it('finds everyone within reach, in the order of the entity list, while they move and new ones appear', () => {
  const state = createGame('orcs', 3, 'fairies', { mapSize: 'large' });
  let seed = 1;
  const random = () => (seed = seed * 48271 % 2147483647) / 2147483647;
  for (let index = 0; index < 90; index++) spawnEntity(state, index % 2 as 0 | 1, 'unit', 'melee', random() * state.width, random() * state.height);
  beginNear(state);
  const out: Entity[] = [];
  for (let round = 0; round < 400; round++) {
    const mover = state.entities[Math.floor(random() * state.entities.length)];
    mover.x = Math.min(state.width, Math.max(0, mover.x + random() * 30 - 15));
    mover.y = Math.min(state.height, Math.max(0, mover.y + random() * 30 - 15));
    noteMoved(mover);
    if (round % 4 === 0) spawnEntity(state, 0, 'unit', 'worker', random() * state.width, random() * state.height);
    const x = random() * state.width, y = random() * state.height, reach = 1 + random() * 11;
    const near = entitiesNear(state, x, y, reach, out), within = (e: Entity) => Math.abs(e.x - x) <= reach && Math.abs(e.y - y) <= reach;
    expect(near.filter(within)).toEqual(state.entities.filter(within));
    expect(near.map(e => state.entities.indexOf(e))).toEqual([...near].map(e => state.entities.indexOf(e)).sort((a, b) => a - b));
  }
  expect(entitiesNear(state, 5, 5, 3, out).length).toBeLessThan(state.entities.length / 2);
});

it('returns all entities when nothing is tracked, or for another state', () => {
  const state = createGame('orcs', 3), other = createGame('orcs', 4);
  expect(entitiesNear(state, 1, 1, 1, [])).toBe(state.entities);
  beginNear(other);
  expect(entitiesNear(state, 1, 1, 1, [])).toBe(state.entities);
});
