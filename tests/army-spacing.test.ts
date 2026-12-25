import { describe, expect, it } from 'vitest';
import { fitOffsets, groupOffsets, groupRadius, personalSpace } from '../src/core/group-slots';
import type { SlotUnit } from '../src/core/group-slots';
import { captureRuntime, createGame, createMatch, issueCommand, refreshVisibility, spawnEntity, stepGame } from '../src/core/simulation';
import type { Entity, GameState, UnitRole } from '../src/core/types';

const ROLES: UnitRole[] = ['melee', 'ranged', 'special', 'melee', 'cavalry', 'siege', 'spear', 'ranged'];
const group = (count: number, x = 10, y = 10): SlotUnit[] => Array.from({ length: count }, (_, i) => ({ id: i + 1, role: ROLES[i % ROLES.length], x: x + i % 4 * .3, y: y + Math.floor(i / 4) * .3 }));
const gap = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);

/** An empty field with only the two strongholds, far from both groups. */
function field(): GameState {
  const s = createGame('orcs', 4127, 'orcs', { controllers: ['external', 'external'] });
  s.terrain.fill('grass'); s.resources = []; s.entities = s.entities.filter(e => e.kind === 'building');
  return s;
}
function run(s: GameState, seconds: number): void { for (let i = 0; i < seconds * 20; i++) stepGame(s, .05); }

describe('places for a group order', () => {
  it.each([2, 3, 8, 16, 40])('gives each of %i units its own room around the ordered point', count => {
    const units = group(count), offsets = groupOffsets(units, { x: 30, y: 24 }, 1);
    for (let i = 0; i < count; i++) {
      expect(Math.hypot(offsets[i].x, offsets[i].y)).toBeLessThan(groupRadius(count));
      for (let j = 0; j < i; j++) expect(gap(offsets[i], offsets[j])).toBeGreaterThan((personalSpace(units[i]) + personalSpace(units[j])) * .85);
    }
  });
  it('mirrors the layout for opposite corners', () => {
    const units = group(11), turned = units.map(u => ({ ...u, x: 60 - u.x, y: 48 - u.y }));
    const a = groupOffsets(units, { x: 33, y: 20 }, 1), b = groupOffsets(turned, { x: 27, y: 28 }, -1);
    a.forEach((offset, i) => { expect(b[i].x).toBeCloseTo(-offset.x, 9); expect(b[i].y).toBeCloseTo(-offset.y, 9); });
  });
  it('puts front fighters ahead of archers and engines in the direction of the march', () => {
    for (const to of [{ x: 40, y: 40 }, { x: 40, y: -20 }, { x: -20, y: -20 }]) {
      const units = group(16), offsets = groupOffsets(units, to, 1), dx = to.x - 10, dy = to.y - 10;
      const ahead = (roles: string[]) => { const picked = offsets.filter((_, i) => roles.includes(units[i].role)); return picked.reduce((sum, o) => sum + o.x * dx + o.y * dy, 0) / picked.length; };
      expect(ahead(['melee', 'spear', 'cavalry'])).toBeGreaterThan(ahead(['ranged']));
      expect(ahead(['ranged'])).toBeGreaterThan(ahead(['siege']));
    }
  });
  it('keeps the present arrangement after a short move in any direction', () => {
    const units = group(16), offsets = groupOffsets(units, { x: 30, y: 24 }, 1), standing = units.map((u, i) => ({ ...u, x: 30 + offsets[i].x, y: 24 + offsets[i].y }));
    for (const [dx, dy] of [[0, 0], [2, 0], [-2, 0], [0, -2], [1, -1]]) groupOffsets(standing, { x: 30 + dx, y: 24 + dy }, 1).forEach((offset, i) => expect(gap(offset, offsets[i])).toBeLessThan(.6));
  });
  it('moves the layout inward at the edge of the map instead of stacking units there', () => {
    const units = group(16), corner = { x: 59, y: 1 }, places = fitOffsets(groupOffsets(units, corner, 1), corner, 60, 48, .6).map(o => ({ x: corner.x + o.x, y: corner.y + o.y }));
    places.forEach((a, i) => {
      expect(a.x).toBeGreaterThan(.59); expect(a.y).toBeGreaterThan(.59); expect(a.x).toBeLessThan(59.41); expect(a.y).toBeLessThan(47.41);
      for (const b of places.slice(0, i)) expect(gap(a, b)).toBeGreaterThan(.9);
    });
  });
});

describe('spacing in the running simulation', () => {
  it('settles a marching group apart and then stands still', () => {
    const s = field(), army = Array.from({ length: 12 }, (_, i) => spawnEntity(s, 0, 'unit', 'melee', 18 + i % 4 * .6, 14 + Math.floor(i / 4) * .6));
    expect(issueCommand(s, 0, { type: 'move', ids: army.map(e => e.id), x: 27, y: 22 })).toBe(true);
    run(s, 15); expect(army.every(e => e.order.type === 'idle')).toBe(true);
    for (const a of army) for (const b of army) if (a !== b) expect(gap(a, b)).toBeGreaterThan(.85);
    const settled = army.map(e => ({ x: e.x, y: e.y })); run(s, 5);
    army.forEach((e, i) => expect(gap(e, settled[i])).toBeLessThan(.02));
  });
  it('spreads idle troops but leaves holding troops exactly where they are', () => {
    const s = field(), place = (x: number): Entity[] => Array.from({ length: 5 }, (_, i) => spawnEntity(s, 0, 'unit', 'ranged', x + i * .6, 20));
    const idle = place(20), holding = place(28); issueCommand(s, 0, { type: 'hold', ids: holding.map(e => e.id) }); const before = holding.map(e => e.x);
    run(s, 6);
    for (let i = 1; i < idle.length; i++) expect(gap(idle[i], idle[i - 1])).toBeGreaterThan(.95);
    expect(holding.map(e => e.x)).toEqual(before);
  });
  it('closes ranks beside a wall instead of sending part of the group behind it', () => {
    const s = field(); for (let y = 14; y < 27; y++) spawnEntity(s, 0, 'building', 'wall', 24.5, y + .5);
    const army = Array.from({ length: 12 }, (_, i) => spawnEntity(s, 0, 'unit', 'melee', 15 + i % 4, 19 + Math.floor(i / 4)));
    refreshVisibility(s); issueCommand(s, 0, { type: 'move', ids: army.map(e => e.id), x: 23, y: 20.5 });
    expect(army.every(e => e.order.type === 'move' && e.order.x < 24)).toBe(true);
    run(s, 12); expect(army.every(e => e.order.type === 'idle' && e.x < 24)).toBe(true);
  });
});

describe('computer player timing', () => {
  it('lets at most one player decide in a step and keeps every player on its own interval', () => {
    const s = createMatch({ map: { seed: 91, size: 'large' }, players: Array.from({ length: 6 }, (_, i) => ({ id: i as never, teamId: i % 2 as never, factionId: 'orcs', controller: 'ai' as const })) });
    let before = captureRuntime(s).aiDecisionTurns;
    for (let tick = 0; tick < 200; tick++) {
      stepGame(s, .05); const now = captureRuntime(s).aiDecisionTurns;
      expect(now.reduce((sum, n, i) => sum + n - before[i], 0)).toBeLessThanOrEqual(1); before = now;
    }
    // The turn of the eleventh round starts in the last step.
    expect(before.reduce((sum, n) => sum + n, 0)).toBeLessThanOrEqual(61); for (const turns of before) expect([10, 11]).toContain(turns);
  });
});
