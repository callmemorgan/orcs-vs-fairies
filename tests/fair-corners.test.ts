import { describe, expect, it } from 'vitest';
import { route } from '../src/core/navigation';
import { createGame, runAI, stepGame } from '../src/core/simulation';
import type { Entity } from '../src/core/types';

/** The two bases of a map are the same base turned by half a turn, so equal play must give equal results in both. */
describe('opposite corners', () => {
  it('gets the same ways through the same ground', () => {
    const s = createGame('orcs', 4127, 'orcs', { mapSize: 'medium', controllers: ['external', 'external'] });
    const turned = (at: { x: number; y: number }) => ({ x: s.width - at.x, y: s.height - at.y });
    let compared = 0;
    for (const from of [{ x: 8.5, y: 13 }, { x: 11.35, y: 12.5 }, { x: 14, y: 9.25 }]) for (const node of s.resources) {
      const there = route(s, from, node, 1.1, 0), back = route(s, turned(from), turned(node), 1.1, 1);
      if (there.length) compared++;
      expect(back.map(turned)).toEqual(there);
    }
    expect(compared).toBeGreaterThan(20);
  });

  it.each(['orcs', 'fairies', 'automata'] as const)('lets two %s commanders build the same base at the same time', faction => {
    const s = createGame(faction, 21, faction, { mapSize: 'large', controllers: ['external', 'external'] });
    for (let tick = 0; tick < 20 * 70; tick++) {
      if (tick % 20 === 0) { runAI(s, 0); runAI(s, 1); }
      stepGame(s, .05);
    }
    const [first, second] = [0, 1].map(side => s.entities.filter(e => e.side === side));
    expect(first.length).toBeGreaterThan(12); expect(second.length).toBe(first.length);
    const place = (e: Entity) => `${e.role} ${e.order.type} ${Math.round(e.x * 20)},${Math.round(e.y * 20)}`;
    expect(second.map(e => place({ ...e, x: s.width - e.x, y: s.height - e.y }))).toEqual(first.map(place));
    for (const kind of ['wood', 'ore', 'crystal'] as const) expect(s.players[1][kind]).toBeCloseTo(s.players[0][kind], 6);
  });
});
