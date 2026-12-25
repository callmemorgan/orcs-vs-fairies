import { expect, it } from 'vitest';
import { createMatch, refreshVisibility, stepGame } from '../src/core/simulation';
import { loadGame, saveGame } from '../src/core/saves';
import type { GameState } from '../src/core/types';

const match = (sharedVision: boolean): GameState => createMatch({
  map: { seed: 11, size: 'small' }, rules: { sharedVision },
  players: [0, 1, 2, 3].map(id => ({ id: id as 0, teamId: (id >> 1) as 0, factionId: 'orcs' as const, controller: 'ai' as const })),
});
const fog = (state: GameState) => [...state.visible, ...state.explored].map(tiles => [...tiles]);

it.each([true, false])('keeps the order of the fog, which saves record, whether or not its caches are new (shared vision %s)', sharedVision => {
  const state = match(sharedVision);
  for (let round = 0; round < 12; round++) {
    for (let tick = 0; tick < 25; tick++) stepGame(state, .05);
    const fresh = loadGame(saveGame(state));
    refreshVisibility(state);
    refreshVisibility(fresh);
    expect(fog(fresh)).toEqual(fog(state));
  }
  expect(state.visible[0].size === state.visible[1].size && [...state.visible[0]].every(tile => state.visible[1].has(tile))).toBe(sharedVision);
});

it('gives allies ground that was added to one of them from outside', () => {
  const state = match(true), hidden = state.width * state.height - 1 - state.width * 2;
  for (const side of [0, 1]) expect(state.explored[side].has(hidden)).toBe(false);
  state.explored[1].add(hidden);
  refreshVisibility(state);
  expect(state.explored[0].has(hidden)).toBe(true);
  expect(state.explored[2]).not.toBe(state.explored[3]);
});
