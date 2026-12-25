import { describe, expect, it } from 'vitest';
import type { AiDifficulty } from '../src/core/ai-policy';
import { volley, type Shooter } from '../src/core/ai-tactics';
import { createGame, refreshVisibility, spawnEntity, stepGame } from '../src/core/simulation';
import type { Entity, GameState } from '../src/core/types';

const field = () => { const s = createGame('orcs', 4127, 'fairies', { controllers: ['external', 'external'] }); s.entities = []; return s; };
const archer = (s: GameState, x: number, y: number): Shooter => ({ unit: spawnEntity(s, 0, 'unit', 'ranged', x, y), range: 6.5, damage: 20 });
const foe = (s: GameState, role: Entity['role'], x: number, y: number, hp: number) => Object.assign(spawnEntity(s, 1, 'unit', role, x, y), { hp });

describe('a volley', () => {
  it('finishes the weakest enemy and does not waste arrows on somebody who falls anyway', () => {
    const s = field(), shooters = [0, 1, 2, 3].map(i => archer(s, 20, 20 + i)), weak = foe(s, 'melee', 24, 21, 35), strong = foe(s, 'melee', 24, 22, 140);
    const orders = volley(shooters, [strong, weak], false);
    expect(orders).toEqual([{ type: 'attack', ids: shooters.slice(0, 2).map(a => a.unit.id), target: weak.id }, { type: 'attack', ids: shooters.slice(2).map(a => a.unit.id), target: strong.id }]);
  });
  it('gives no order to troops that already shoot at the right enemy, are dug in or see nobody in range', () => {
    const s = field(), busy = archer(s, 20, 20), dug = archer(s, 20, 21), far = archer(s, 5, 20), enemy = foe(s, 'ranged', 24, 20, 80);
    busy.unit.order = { type: 'attack', target: enemy.id }; dug.unit.entrenchedAt = 0;
    expect(volley([busy, dug, far], [enemy], true)).toEqual([]);
  });
  it('lets a target go that has left the range', () => {
    const s = field(), hunter = archer(s, 20, 20), enemy = foe(s, 'ranged', 30, 20, 80); hunter.unit.order = { type: 'attack', target: enemy.id };
    expect(volley([hunter], [enemy], true)).toEqual([{ type: 'attackMove', ids: [hunter.unit.id], x: 20, y: 20 }]);
  });
  it('steps back from a blade only while reloading, and only when asked to', () => {
    const s = field(), threatened = archer(s, 20, 20), blade = foe(s, 'melee', 21.5, 20, 140); threatened.unit.cooldown = 1;
    expect(volley([threatened], [blade], true)).toEqual([{ type: 'move', ids: [threatened.unit.id], x: 18, y: 20 }]);
    expect(volley([threatened], [blade], false)[0].type).toBe('attack');
    threatened.unit.cooldown = .1; expect(volley([threatened], [blade], true)[0].type).toBe('attack');
  });
});

describe('commander levels', () => {
  it('raises more troops and barracks from the same start than a normal commander', () => {
    const after = (difficulty: AiDifficulty) => {
      const s = createGame('orcs', 77, 'orcs', { mapSize: 'medium', controllers: ['ai', 'external'], ai: [{ difficulty }] });
      while (s.time < 240) stepGame(s, .05);
      const own = s.entities.filter(e => e.side === 0);
      return { units: own.filter(e => e.kind === 'unit').length, barracks: own.filter(e => e.role === 'barracks').length };
    };
    const [normal, hard, brutal] = (['normal', 'hard', 'brutal'] as const).map(after);
    expect(hard.units).toBeGreaterThan(normal.units); expect(hard.barracks).toBeGreaterThanOrEqual(normal.barracks);
    expect(brutal.units).toBeGreaterThan(hard.units); expect(brutal.barracks).toBeGreaterThan(hard.barracks);
  }, 60_000);
  it('lets Gravecallers raise bodies up to eight tiles away, and again after fourteen seconds', () => {
    const s = createGame('undead', 4127, 'orcs', { controllers: ['external', 'external'] }); s.terrain.fill('grass'); s.resources = []; s.entities = s.entities.filter(e => e.role === 'hq'); s.players[0].cap = 50;
    for (let i = 0; i < 4; i++) spawnEntity(s, 0, 'building', 'depot', 6 + i * 3, 30);
    spawnEntity(s, 0, 'unit', 'special', 20, 20); spawnEntity(s, 0, 'unit', 'melee', 26, 23); const body = (id: number, x: number) => s.corpses.push({ id, x, y: 20, expires: s.time + 40 });
    body(9001, 26.8); body(9002, 26.4); body(9003, 26); body(9004, 25.5); body(9005, 28.5); refreshVisibility(s);
    const raised = () => s.entities.filter(e => e.raised).length, run = (seconds: number) => { for (let i = 0; i < seconds * 20; i++) stepGame(s, .05); };
    run(1); expect(raised()).toBe(3); run(12); expect(raised()).toBe(3); run(2); expect(raised()).toBe(4); expect(s.corpses.map(c => c.id)).toEqual([9005]);
  });
});
