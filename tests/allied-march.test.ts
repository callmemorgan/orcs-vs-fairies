import { describe, expect, it } from 'vitest';
import { loadGame, saveGame } from '../src/core/saves';
import { captureRuntime, createMatch, issueCommand, refreshVisibility, spawnEntity, stepGame } from '../src/core/simulation';
import type { TeamMarch } from '../src/core/team-march';
import type { Controller, Entity, GameState, Side, UnitRole } from '../src/core/types';

const distance = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);
const marches = (s: GameState): TeamMarch[] => captureRuntime(s).teamAI?.marches ?? [];
const middle = (units: Entity[]) => ({ x: units.reduce((sum, e) => sum + e.x, 0) / units.length, y: units.reduce((sum, e) => sum + e.y, 0) / units.length });

/** Sides 0 to 2 fight side 3 in the far corner. Side 1 stands closer to it than side 2. */
function campaign(controllers: Controller[], factions = ['orcs', 'fairies', 'orcs', 'orcs'] as const): GameState {
  const s = createMatch({ map: { seed: 4127, size: 'large' }, players: controllers.map((controller, id) => ({ id: id as Side, teamId: id === 3 ? 1 : 0, factionId: factions[id], controller })) });
  s.terrain.fill('grass'); s.resources = []; s.entities = s.entities.filter(e => e.role === 'hq');
  s.starts = [{ x: 8, y: 8 }, { x: 36, y: 22 }, { x: 8, y: 34 }, { x: 54, y: 54 }];
  for (const hq of s.entities) Object.assign(hq, s.starts[hq.side], { hp: 50000, maxHp: 50000 });
  for (const p of s.players) p.wood = p.ore = p.crystal = 0;
  return s;
}
const squad = (s: GameState, side: Side, count: number, role: UnitRole = 'melee', from = s.starts[side]) => Array.from({ length: count }, (_, i) => spawnEntity(s, side, 'unit', role, from.x + 4 + i % 4, from.y + 4 + Math.floor(i / 4)));
/** Commanders coordinate only while they can recruit, so give them workers and deposits. */
function economy(s: GameState, side: Side): void {
  spawnEntity(s, side, 'unit', 'worker', s.starts[side].x + 3, s.starts[side].y); spawnEntity(s, side, 'building', 'barracks', s.starts[side].x - 4, s.starts[side].y);
  for (const [kind, dy] of [['wood', 3], ['ore', 6]] as const) s.resources.push({ id: s.nextId++, kind, x: s.starts[side].x - 3, y: s.starts[side].y + dy, amount: 5000, maxAmount: 5000 });
}

describe('allied armies', () => {
  it('meet before the target, whoever has the shorter way waiting for the other, and attack as one', () => {
    const s = campaign(['external', 'ai', 'ai', 'external']); s.time = 200; economy(s, 1); economy(s, 2);
    const near = squad(s, 1, 8), far = squad(s, 2, 8); refreshVisibility(s);
    for (let i = 0; i < 400 && !marches(s).length; i++) stepGame(s, .05);
    const [march] = marches(s); expect(march.phase).toBe('gather'); expect(march.participants.map(p => p.side)).toEqual([1, 2]);
    expect(distance(march.staging, s.starts[3])).toBeGreaterThan(14); expect(distance(march.staging, s.starts[3])).toBeLessThan(26);
    let restored: GameState | undefined, waited = false;
    for (let i = 0; i < 20 * 120 && marches(s)[0]?.phase === 'gather'; i++) {
      stepGame(s, .05); if (restored) stepGame(restored, .05); if (i === 200) restored = loadGame(saveGame(s));
      waited ||= near.filter(e => distance(e, s.starts[1]) < 9).length >= 6 && distance(middle(far), s.starts[2]) > 12;
    }
    expect(waited).toBe(true); expect(marches(s)[0].phase).toBe('assault'); expect(saveGame(restored!)).toEqual(saveGame(s));
    expect(distance(middle(near), middle(far))).toBeLessThan(10);
    // One soldier may have scouted ahead, so three count as an arrival.
    const arrival = (units: Entity[]) => units.filter(e => e.hp > 0 && distance(e, s.starts[3]) < 8).length >= 3;
    const arrived: number[] = []; for (let i = 0; i < 20 * 60 && !(arrived[0] && arrived[1]); i++) { stepGame(s, .05); if (arrival(near)) arrived[0] ??= s.time; if (arrival(far)) arrived[1] ??= s.time; }
    expect(Math.abs(arrived[0] - arrived[1])).toBeLessThan(5);
  });

  function assault(controllers: Controller[] = ['human', 'external', 'ai', 'external']) {
    const s = campaign(controllers); s.time = 100; economy(s, 2);
    const own = squad(s, 0, 7), ally = squad(s, 2, 7); refreshVisibility(s);
    expect(issueCommand(s, 0, { type: 'attackMove', ids: own.map(e => e.id), x: 53, y: 52 })).toBe(true);
    const notices: string[] = []; const step = () => { stepGame(s, .05); for (const e of s.events) if (e.type === 'message' && e.side === 0 && e.text) notices.push(e.text); };
    for (let i = 0; i < 100 && !marches(s).length; i++) step();
    return { s, own, ally, notices, step };
  }
  it('join the attack of a human ally and arrive with it', () => {
    const { s, own, ally, notices, step } = assault();
    expect(marches(s)).toMatchObject([{ leader: 0, participants: [{ side: 2, ids: ally.map(e => e.id) }] }]);
    expect(notices.filter(text => text === 'Ironclad joins your attack.')).toHaveLength(1);
    const reached: number[] = [];
    for (let i = 0; i < 20 * 90 && !(reached[0] && reached[1]); i++) { step(); [own, ally].forEach((units, k) => { if (units.some(e => e.hp > 0 && distance(e, s.starts[3]) < 9)) reached[k] ??= s.time; }); }
    expect(Math.abs(reached[0] - reached[1])).toBeLessThan(12);
    expect(own.every(e => e.side === 0)).toBe(true);
  });
  it('go home again when the human ally breaks off before the fight', () => {
    const { s, own, ally, step } = assault(); for (let i = 0; i < 300; i++) step();
    expect(marches(s)[0].phase).toBe('gather');
    issueCommand(s, 0, { type: 'move', ids: own.map(e => e.id), x: 10, y: 12 }); for (let i = 0; i < 60; i++) step();
    expect(marches(s)).toEqual([]); expect(ally.every(e => e.order.type === 'move' && distance(e.order, s.starts[2]) < 14)).toBe(true);
  });
  it('ignore small parties and attacks they cannot see', () => {
    for (const hidden of [false, true]) {
      const s = campaign(['human', 'external', 'ai', 'external']); s.sharedVision = !hidden; s.time = 100; economy(s, 2); squad(s, 2, 7);
      const own = squad(s, 0, hidden ? 7 : 3); refreshVisibility(s); issueCommand(s, 0, { type: 'attackMove', ids: own.map(e => e.id), x: 53, y: 52 });
      for (let i = 0; i < 60; i++) stepGame(s, .05); expect(marches(s).some(m => m.leader === 0)).toBe(false);
    }
  });
  it('are checked strictly when a save is loaded', () => {
    const { s } = assault(), save = saveGame(s) as unknown as { runtime: { teamAI: { marches: Record<string, unknown>[] } } };
    for (const change of [
      (m: any) => { m.leader = 3; }, (m: any) => { m.phase = 'retreat'; }, (m: any) => { m.participants[0].ids.push(m.participants[0].ids[0]); }, (m: any) => { m.participants[0].side = 3; },
      (m: any) => { m.participants = []; }, (m: any) => { m.target.x = 1e6; }, (m: any) => { m.startedAt = s.time + 1; }, (m: any) => { m.extra = 1; }, (m: any) => { m.id = 1e6; }, (m: any) => { m.raid = false; },
    ]) { const copy = structuredClone(save); change(copy.runtime.teamAI.marches[0]); expect(() => loadGame(copy)).toThrow(); }
    expect(() => loadGame(structuredClone(save))).not.toThrow();
  });
});
