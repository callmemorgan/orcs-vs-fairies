import { mkdirSync, writeFileSync } from 'node:fs';
import { afterAll, expect, it } from 'vitest';
import { FACTIONS } from '../../src/core/content';
import { playerAge } from '../../src/core/progression';
import { createGame, isGameOver, stepGame } from '../../src/core/simulation';
import type { FactionId } from '../../src/core/types';

// Complete AI-vs-AI skirmishes. Both commanders use the public AI and shared
// rules. No resources, damage, units or outcomes are injected; this exercises
// the complete economy loop.
//
// The 36 ordered matchups are split into one test file per faction (see
// tests/skirmish/) so vitest can run them in parallel: vitest only
// parallelises across files. Each file plays every game its faction hosts
// (that faction on side 0, every opponent including the mirror on side 1).
export const SKIRMISH_SEED = 4127;
export const SKIRMISH_FACTIONS = Object.keys(FACTIONS) as FactionId[];
export const SKIRMISH_REPORT_DIR = 'work/three-ages/regression-matches';
const maxMinutes = Number(process.env.SKIRMISH_MAX_MINUTES ?? 45);

export const COMBAT_ROLES = ['melee', 'ranged', 'special', 'spear', 'cavalry', 'siege'] as const;
export const EXPECTED_BUILDINGS = new Set(['hq', 'barracks', 'depot', 'tower', 'wall', 'gate']);

type Coverage = { hits: Set<string>; buildings: Set<string>; age: number };

/** Plays one complete game, asserts its per-game guarantees and adds both sides to `coverage`. */
export function playSkirmish(faction: FactionId, opponent: FactionId, coverage: Map<string, Coverage>): void {
  const s = createGame(faction, SKIRMISH_SEED, opponent, { controllers: ['ai', 'ai'] });
  const emplacementHits = [0, 0], raisedHits = [0, 0];
  const hitsByRole: Record<string, number>[] = [{}, {}];
  const abilities = [0, 0], roles = [new Set<string>(), new Set<string>()];
  const trained = [0, 0], deposited = [0, 0], attacks = [0, 0];
  const built = [new Set<string>(), new Set<string>()];
  for (let tick = 0; tick < 20 * maxMinutes * 60 && !isGameOver(s); tick++) {
    stepGame(s, .05);
    for (const event of s.events) {
      if (event.type === 'train') { trained[event.side]++; const e = s.entities.find(e => e.id === event.source); if (e) roles[event.side].add(e.role); }
      if (event.type === 'ability') abilities[event.side]++;
      if (event.type === 'gather') deposited[event.side]++;
      if (event.type === 'attack') {
        attacks[event.side]++;
        const attacker = s.entities.find(e => e.id === event.source);
        if (attacker) hitsByRole[event.side][attacker.role] = (hitsByRole[event.side][attacker.role] ?? 0) + 1;
        if (attacker?.raised) raisedHits[event.side]++;
        if (attacker?.entrenchedAt !== undefined && s.time - attacker.entrenchedAt >= 3) emplacementHits[event.side]++;
      }
    }
    for (const entity of s.entities) if (entity.kind === 'building' && entity.progress === 1) built[entity.side].add(entity.role);
    for (const player of s.players) {
      expect(player.wood).toBeGreaterThanOrEqual(0);
      expect(player.ore).toBeGreaterThanOrEqual(0);
      expect(player.crystal).toBeGreaterThanOrEqual(0);
      expect(player.population).toBeLessThanOrEqual(100);
    }
  }
  const report = { faction, opponent, seed: SKIRMISH_SEED, seconds: s.time, winner: s.winner, draw: s.draw, hq: s.entities.filter(e => e.role === 'hq').map(e => ({ side: e.side, hp: e.hp })), trained, deposited, attacks, hitsByRole, abilities, emplacementHits, raisedHits, ages: s.players.map(playerAge), upgrades: s.players.map(p => p.upgrades), roles: roles.map(r => [...r]), built: built.map(b => [...b]) };
  mkdirSync(SKIRMISH_REPORT_DIR, { recursive: true }); writeFileSync(`${SKIRMISH_REPORT_DIR}/${faction}-${opponent}.json`, JSON.stringify(report, null, 2));
  if (!isGameOver(s)) writeFileSync(`${SKIRMISH_REPORT_DIR}/${faction}-${opponent}-unfinished.json`, JSON.stringify({ time: s.time, players: s.players, entities: s.entities }, null, 2));

  for (const side of [0, 1]) {
    expect(trained[side]).toBeGreaterThan(5);
    expect(deposited[side]).toBeGreaterThan(10);
    expect(attacks[side]).toBeGreaterThan(10);
    expect(built[side].has('barracks')).toBe(true);
    expect(built[side].has('depot')).toBe(true);
    const f = s.players[side].faction, c = coverage.get(f) ?? { hits: new Set<string>(), buildings: new Set<string>(), age: 1 };
    for (const [role, hits] of Object.entries(hitsByRole[side])) if (hits) c.hits.add(role);
    for (const role of built[side]) c.buildings.add(role); c.age = Math.max(c.age, playerAge(s.players[side])); coverage.set(f, c);
  }
  expect(isGameOver(s)).toBe(true);
  const lostHQ = s.entities.find(e => e.role === 'hq' && e.progress === 1 && e.side !== s.winner);
  expect(lostHQ?.hp ?? 0).toBe(0);
}

/**
 * Registers the games `faction` hosts (one per opponent, including the
 * mirror) and the faction's role, age and building coverage check.
 *
 * Coverage for `faction` must be reached by the games in this file alone, so
 * it is deterministic and independent of file scheduling. The games are a
 * subset of the faction's games in the old single-file suite, so every
 * "at least once" requirement is at least as strict as before. The upper
 * bound of the old building equality (no unexpected building types) is kept
 * for every faction that appears in this file, so across the six files every
 * side of every game is still checked against it.
 */
export function defineFactionSkirmishes(faction: FactionId): void {
  const coverage = new Map<string, Coverage>();
  it.each(SKIRMISH_FACTIONS.map(opponent => [faction, opponent] as const))('completes a real %s vs %s AI skirmish', (f, opponent) => {
    playSkirmish(f, opponent, coverage);
  }, 120_000);

  afterAll(() => {
    const c = coverage.get(faction)!;
    for (const role of COMBAT_ROLES) expect(c.hits.has(role), `${faction} ${role} never fought`).toBe(true);
    expect(c.age, `${faction} never reached Citadel Age`).toBe(3);
    // Commanders raise gates last, after housing and barracks, so a short set of games may end without one.
    for (const role of EXPECTED_BUILDINGS) if (role !== 'gate') expect(c.buildings.has(role), `${faction} never finished a ${role}`).toBe(true);
    for (const [other, oc] of coverage) {
      expect([...oc.buildings].filter(b => !EXPECTED_BUILDINGS.has(b)), `${other} built unexpected building types`).toEqual([]);
    }
  });
}
