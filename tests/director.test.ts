import { expect, it } from 'vitest';
import { createGame } from '../src/core/simulation';
import type { GameEvent, GameState } from '../src/core/types';
import { Director } from '../src/game/Director';
import { DirectorCamera, shotZoom } from '../src/game/DirectorCamera';
import { EveryoneView } from '../src/game/EveryoneView';

/** Two bases, with everything in view. */
function battlefield() {
  const state = new EveryoneView().of(createGame('orcs', 5, 'fairies', { mapSize: 'medium', controllers: ['ai', 'ai'] }));
  const worker = (side: number) => state.entities.find(entity => entity.side === side && entity.role === 'worker')!;
  return { state, worker };
}
const hit = (state: GameState, target: number, amount = 20): GameEvent => ({ type: 'attack', side: 0, source: 1, target, amount, x: 0, y: 0 });
const near = (shot: { x: number; y: number }, at: { x: number; y: number }) => Math.hypot(shot.x - at.x, shot.y - at.y) < 6;

it('goes to a fight, holds the shot, and only leaves for much bigger news', () => {
  const { state, worker } = battlefield(), director = new Director(), ours = worker(0), theirs = worker(1);
  const fight = (target: number, hits: number) => { state.time += .5; director.observe(state, 0, Array.from({ length: hits }, () => hit(state, target))); };
  fight(ours.id, 4);
  expect(near(director.shoot(state, 0, 0)!, ours)).toBe(true);
  fight(ours.id, 4); fight(theirs.id, 8);
  // A little more action elsewhere does not pull the camera back and forth.
  expect(near(director.shoot(state, 0, 2)!, ours)).toBe(true);
  fight(theirs.id, 40);
  expect(near(director.shoot(state, 0, 3)!, theirs)).toBe(true);
  // Once the fight is over it looks elsewhere.
  state.time += 60;
  director.observe(state, 0, []);
  const quiet = director.shoot(state, 0, 12)!;
  expect(quiet.key).toMatch(/^army/);
});

it('follows one player and never looks where the viewer cannot see', () => {
  const { state, worker } = battlefield(), director = new Director(), theirs = worker(1);
  director.setFocus(0);
  director.observe(state, 0, Array.from({ length: 20 }, () => ({ ...hit(state, theirs.id), side: 1 as const })));
  expect(near(director.shoot(state, 0, 0)!, theirs)).toBe(false);
  const hidden = createGame('orcs', 5, 'fairies', { mapSize: 'medium' }), enemy = hidden.entities.find(entity => entity.side === 1)!, fogged = new Director();
  fogged.observe(hidden, 0, Array.from({ length: 20 }, () => hit(hidden, enemy.id)));
  for (let now = 0; now < 60; now += 5) expect(near(fogged.shoot(hidden, 0, now)!, enemy)).toBe(false);
});

const camera = () => ({ width: 1600, height: 900, zoom: 1, scrollX: 0, scrollY: 0, setZoom(zoom: number) { this.zoom = zoom; } });
const frame = { top: 0, bottom: 900 };

it('glides without overshoot or jitter, cuts to far places and yields to the viewer', () => {
  const view = camera(), motion = new DirectorCamera(), goal = { key: 'a', x: 1400, y: 450, zoom: 1 };
  let last = view.scrollX;
  for (let index = 0; index < 400; index++) {
    // The subject trembles by a few pixels, which must not reach the screen.
    expect(motion.update(view, { ...goal, x: 1400 + index % 2 * 20 }, frame, 16)).toBe(true);
    expect(view.scrollX).toBeGreaterThanOrEqual(last - .001);
    expect(view.scrollX - last).toBeLessThan(30);
    last = view.scrollX;
  }
  expect(view.scrollX + 800).toBeCloseTo(1400, 0);
  motion.update(view, { key: 'b', x: 9000, y: 450, zoom: 1.2 }, frame, 16);
  expect([view.scrollX + 800, view.zoom]).toEqual([9000, 1.2]);
  view.scrollX += 5;
  expect(motion.update(view, { key: 'b', x: 9000, y: 450, zoom: 1.2 }, frame, 16)).toBe(false);
});

it('does not glide when motion is reduced, and keeps the shot between the bars', () => {
  const view = camera(), motion = new DirectorCamera(true);
  motion.update(view, { key: 'a', x: 1400, y: 450, zoom: 1 }, { top: 60, bottom: 640 }, 16);
  expect(view.scrollX + 800).toBe(1400);
  expect(view.scrollY + 350).toBe(450);
  expect(shotZoom(5, { width: 1600, height: 600 }, 1, { x: 64, y: 32 })).toBeGreaterThan(shotZoom(12, { width: 1600, height: 600 }, 1, { x: 64, y: 32 }));
});

it('shows everything without touching what the players can see', () => {
  const state = createGame('orcs', 5, 'fairies', { mapSize: 'small' }), before = state.visible[0].size, view = new EveryoneView(), all = view.of(state);
  expect(all.visible[0].size).toBeGreaterThanOrEqual(state.width * state.height);
  expect([state.visible[0].size, all.entities]).toEqual([before, state.entities]);
  expect(view.of(state)).toBe(all);
});
