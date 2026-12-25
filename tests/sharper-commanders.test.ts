import { describe, expect, it } from 'vitest';
import { counterWeights, normalizeAiConfig, type AiDifficulty } from '../src/core/ai-policy';
import { volley, type Shooter } from '../src/core/ai-tactics';
import { FACTIONS } from '../src/core/content';
import { createGame, spawnEntity, stepGame } from '../src/core/simulation';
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
  it('trains more troops from the same start the higher the level', () => {
    const after = (difficulty: AiDifficulty) => {
      const s = createGame('orcs', 77, 'orcs', { mapSize: 'large', controllers: ['ai', 'external'], ai: [{ difficulty }] });
      while (s.time < 270) stepGame(s, .05);
      return s.entities.filter(e => e.side === 0 && e.kind === 'unit' && e.role !== 'worker').length;
    };
    const [normal, hard, brutal] = (['normal', 'hard', 'brutal'] as const).map(after);
    expect(hard).toBeGreaterThan(normal * 1.3); expect(brutal).toBeGreaterThan(hard);
  });
  it('has the Ashen Host field more Gravecallers than others field specialists', () => {
    const share = (faction: 'undead' | 'orcs') => { const weights = counterWeights(FACTIONS[faction], normalizeAiConfig(), []); return weights.special! / Object.values(weights).reduce((sum, weight) => sum + weight, 0); };
    expect(share('undead')).toBeGreaterThan(share('orcs') * 1.4);
  });
});
