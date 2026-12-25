import { describe, expect, it } from 'vitest';
import { BaseLayout, isPocket } from '../src/core/base-layout';
import { walkable } from '../src/core/navigation';
import { captureRuntime, createGame, issueCommand, refreshVisibility, restoreRuntime, spawnEntity, stepGame } from '../src/core/simulation';
import { SIMULATION_REVISION } from '../src/core/versions';
import type { FactionId, GameState } from '../src/core/types';
import { CameraMotion, edgeDirection } from '../src/game/CameraMotion';
import { CombatEffects } from '../src/game/CombatEffects';
import { DoubleTap, centralMember } from '../src/game/Selection';

/** Open grass with both strongholds and nothing else. */
function field(faction: FactionId = 'orcs'): GameState {
  const state = createGame(faction, 4127, 'fairies', { controllers: ['external', 'external'], mapSize: 'small', biome: 'forest' });
  state.entities = state.entities.filter(e => e.role === 'hq'); state.resources = [];
  state.terrain.fill('grass');
  for (const level of state.world!.levels) { level.terrain.fill('grass'); level.elevation.fill(0); }
  Object.assign(state.world!, { sites: [], creatures: [], bridges: [], fires: [], iceTiles: [], dayLength: 10000, weatherLength: 10000 });
  refreshVisibility(state); return state;
}
const advance = (state: GameState, seconds: number) => { for (let i = 0; i < Math.round(seconds * 20); i++) stepGame(state, .05); };
const deposit = (id: number, x: number, y: number, kind: 'wood' | 'ore' = 'wood', amount = 500) => ({ id, kind, x, y, amount, maxAmount: 500 });

describe('workers', () => {
  it('start gathering when their stronghold rallies on a visible deposit', () => {
    const state = field(), hq = state.entities.find(e => e.side === 0)!;
    state.resources = [deposit(900, hq.x + 5, hq.y)]; refreshVisibility(state);
    expect(walkable(state, hq.x + 5, hq.y)).toBe(false);
    expect(issueCommand(state, 0, { type: 'setRally', ids: [hq.id], x: hq.x + 5, y: hq.y })).toBe(true);
    expect(issueCommand(state, 0, { type: 'train', id: hq.id, role: 'worker' })).toBe(true); advance(state, 12.2);
    expect(state.entities.find(e => e.role === 'worker')!.order).toEqual({ type: 'gather', target: 900 });
  });
  it('do not learn of an exhausted deposit in the fog through the rally point', () => {
    const state = field(), hq = state.entities.find(e => e.side === 0)!;
    state.resources = [deposit(900, hq.x + 5, hq.y)]; refreshVisibility(state);
    state.visible[0].clear();
    expect(issueCommand(state, 0, { type: 'setRally', ids: [hq.id], x: hq.x + 5, y: hq.y })).toBe(false);
  });
  it('use a drop-off they just finished, but keep queued orders', () => {
    const state = field(), hq = state.entities.find(e => e.side === 0)!;
    state.resources = [deposit(900, hq.x + 9.5, hq.y + 4)]; state.players[0].wood = 900;
    const builder = spawnEntity(state, 0, 'unit', 'worker', hq.x + 4, hq.y + 3); refreshVisibility(state);
    const build = (y: number) => issueCommand(state, 0, { type: 'build', ids: [builder.id], role: 'depot', x: hq.x + 6, y });
    expect(build(hq.y + 3)).toBe(true); advance(state, 26);
    expect(builder.order).toEqual({ type: 'gather', target: 900 });
    expect(build(hq.y - 1)).toBe(true);
    expect(issueCommand(state, 0, { type: 'move', ids: [builder.id], x: hq.x, y: hq.y + 5, queued: true })).toBe(true);
    advance(state, 30); expect(builder.order.type).toBe('idle'); expect(Math.hypot(builder.x - hq.x, builder.y - hq.y - 5)).toBeLessThan(1);
  });
  it('get past each other in a one-tile lane to a deposit', () => {
    const state = field(), hq = state.entities.find(e => e.side === 0)!, x = hq.x + 8, y = hq.y;
    for (let i = 0; i < 6; i++) for (const side of [-1, 1]) state.resources.push(deposit(910 + i * 2 + (side > 0 ? 1 : 0), x - i, y + side * 1.05, 'ore'));
    state.resources.push(deposit(900, x + 1, y));
    const workers = [0, 1, 2, 3].map(i => spawnEntity(state, 0, 'unit', 'worker', hq.x + 2.2, y - 1 + i * .6)); refreshVisibility(state);
    const wood = state.players[0].wood;
    expect(issueCommand(state, 0, { type: 'gather', ids: workers.map(e => e.id), target: 900 })).toBe(true); advance(state, 60);
    // Four workers complete at least three loads each in a minute when nobody is blocked.
    expect(state.players[0].wood - wood).toBeGreaterThanOrEqual(4 * 3 * 18 - 1);
  });
});

describe('soldiers', () => {
  it('answer a visible attacker outside their watch radius, but not one hidden in the fog', () => {
    for (const visible of [true, false]) {
      const state = field(), idle = spawnEntity(state, 0, 'unit', 'melee', 15, 15), siege = spawnEntity(state, 1, 'unit', 'siege', 23.4, 15);
      if (visible) spawnEntity(state, 0, 'unit', 'worker', 19, 15);
      refreshVisibility(state);
      idle.lastAttacker = siege.id; idle.lastDamagedAt = state.time; siege.order = { type: 'hold' }; siege.cooldown = 99;
      advance(state, 1);
      if (visible) expect(idle.x).toBeGreaterThan(15.5); else expect(idle.x).toBeCloseTo(15, 1);
    }
  });
  it('walk as near as they can to a place that is walled off', () => {
    const state = field(), soldier = spawnEntity(state, 0, 'unit', 'melee', 14, 18);
    for (let y = 0; y < state.height; y++) for (const x of [22, 23]) { state.terrain[y * state.width + x] = 'water'; state.world!.levels[0].terrain[y * state.width + x] = 'water'; }
    refreshVisibility(state);
    expect(issueCommand(state, 0, { type: 'move', ids: [soldier.id], x: 27, y: 18 })).toBe(true); advance(state, 8);
    expect(soldier.x).toBeGreaterThan(20.5); expect(soldier.x).toBeLessThan(22);
  });
});

describe('long matches', () => {
  it('sends regrouped soldiers back to the fight when no reinforcement ever comes', () => {
    const state = createGame('orcs', 4127, 'fairies', { controllers: ['ai', 'external'], mapSize: 'small', biome: 'forest' });
    const hq = state.entities.find(e => e.side === 0 && e.role === 'hq')!;
    state.entities = state.entities.filter(e => e.kind === 'building' || e.role === 'worker');
    const soldier = spawnEntity(state, 0, 'unit', 'melee', hq.x + 4, hq.y + 4); refreshVisibility(state);
    const runtime = captureRuntime(state);
    runtime.retreating![0] = [[soldier.id, { until: 5, produced: 99, afterId: 1e6 }]];
    restoreRuntime(state, runtime);
    // Wood on the map keeps income recoverable, so only the time limit can release this soldier.
    advance(state, 40); expect(captureRuntime(state).retreating![0]).toHaveLength(1);
    advance(state, 13); expect(captureRuntime(state).retreating![0]).toHaveLength(0);
  });
  it('marches on the stronghold instead of gathering round an abandoned siege engine', () => {
    const state = field('dwarves'), [home, target] = state.entities.filter(e => e.role === 'hq');
    state.controllers = ['ai', 'external']; state.players[0].wood = 0;
    const archer = spawnEntity(state, 0, 'unit', 'ranged', 18, 18), engine = spawnEntity(state, 1, 'unit', 'siege', 13, 17);
    engine.tactics = { morale: 100, recentLoss: 0, siegeCrew: { hp: 0, maxHp: 42, uncrewed: true } }; refreshVisibility(state);
    const gap = Math.hypot(archer.x - target.x, archer.y - target.y); state.time = 200;
    advance(state, 6);
    expect(home.hp).toBeGreaterThan(0);
    expect(Math.hypot(archer.x - target.x, archer.y - target.y)).toBeLessThan(gap - 3);
  });
  it('lets Fury fade within half a minute of the last attack', () => {
    const state = field(), orc = spawnEntity(state, 0, 'unit', 'melee', 14, 14); orc.momentum = 1; refreshVisibility(state);
    advance(state, 10); expect(orc.momentum).toBeCloseTo(.65, 2);
    advance(state, 19); expect(orc.momentum).toBe(0);
  });
});

describe('base layout', () => {
  /** A ring of buildings around a yard, open on one side. */
  function yard() {
    const state = field(), hq = state.entities.find(e => e.side === 0)!, x = hq.x + 6, y = hq.y + 6;
    for (const [dx, dy] of [[0, -3], [-3, 0], [3, 0], [-3, -3], [3, -3], [-3, 3], [3, 3]]) spawnEntity(state, 0, 'building', 'barracks', x + dx, y + dy);
    return { state, hq, x, y };
  }
  it('refuses the building that would wall in a unit and accepts one that would not', () => {
    const { state, hq, x, y } = yard(); spawnEntity(state, 0, 'unit', 'melee', x, y);
    const layout = new BaseLayout(state, 0, hq);
    expect(layout.keepsPassage(x, y + 3, 3)).toBe(false);
    expect(layout.keepsPassage(x, y + 8, 3)).toBe(true);
  });
  it('recognizes a sealed gap', () => {
    const { state, x, y } = yard();
    expect(isPocket(state, { x, y })).toBe(false);
    spawnEntity(state, 0, 'building', 'barracks', x, y + 3);
    expect(isPocket(state, { x, y })).toBe(true);
  });
  it('leaves no computer soldier or worker shut inside its own base for a long match', () => {
    // This pairing used to seal troops between two depots and stall until the time limit.
    const state = createGame('orcs', 77, 'fairies', { mapSize: 'medium', controllers: ['ai', 'ai'] });
    let sealed = 0;
    while (state.tick < 9000 && state.winner === null) {
      stepGame(state, .05);
      if (state.tick % 400) continue;
      for (const e of state.entities) if (e.kind === 'unit' && e.hp > 0 && walkable(state, e.x, e.y, e.level) && isPocket(state, e)) sealed++;
    }
    expect(sealed).toBe(0);
  }, 180000);
});

describe('presentation helpers', () => {
  const camera = () => ({ width: 1600, height: 900, zoom: 1, scrollX: 100, scrollY: 50, setZoom(zoom: number) { this.zoom = zoom; } });
  const worldAt = (c: ReturnType<typeof camera>, x: number, y: number) => ({ x: c.scrollX + c.width / 2 + (x - c.width / 2) / c.zoom, y: c.scrollY + c.height / 2 + (y - c.height / 2) / c.zoom });
  it('zooms toward the cursor and respects the limits', () => {
    const c = camera(), motion = new CameraMotion(), cursor = { x: 1200, y: 200 }, before = worldAt(c, 1200, 200);
    motion.zoom(c, 4, .55, 1.8, cursor);
    for (let i = 0; i < 80; i++) { motion.update(c, 16); const now = worldAt(c, 1200, 200); expect(now.x).toBeCloseTo(before.x, 6); expect(now.y).toBeCloseTo(before.y, 6); }
    expect(c.zoom).toBe(1.8);
  });
  it('moves at once when the player prefers reduced motion', () => {
    const c = camera(), motion = new CameraMotion(true);
    motion.pan(40, -10); motion.zoom(c, 1.5, .55, 1.8); motion.update(c, 16);
    expect(c).toMatchObject({ scrollX: 140, scrollY: 40, zoom: 1.5 });
  });
  it('reads window edges', () => {
    expect(edgeDirection({ x: 3, y: 500 }, 1600, 900)).toEqual({ x: -1, y: 0 });
    expect(edgeDirection({ x: 1599, y: 899 }, 1600, 900)).toEqual({ x: 1, y: 1 });
    expect(edgeDirection(null, 1600, 900)).toEqual({ x: 0, y: 0 });
  });
  it('separates double taps by key and time', () => {
    const taps = new DoubleTap(300);
    expect([taps.press('1', 0), taps.press('2', 100), taps.press('2', 200), taps.press('2', 300), taps.press('2', 900)]).toEqual([false, false, true, false, false]);
  });
  it('centers on a real member of a split group', () => {
    expect(centralMember([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 30, y: 0 }])).toEqual({ x: 1, y: 0 });
  });
  it('bounds combat effects and drops them when they end', () => {
    const effects = new CombatEffects(), g = new Proxy({}, { get: (_t, _k, self) => () => self }) as never;
    for (let i = 0; i < 500; i++) effects.target({ x: i, y: 0 }, 40, 0xffffff, 10);
    expect(effects.count).toBe(60);
    effects.draw(g, 10.05, () => true); expect(effects.count).toBe(60);
    effects.draw(g, 11, () => true); expect(effects.count).toBe(0);
  });
  it('identifies the new rules for replays', () => { expect(SIMULATION_REVISION).toBe('4.4.0'); });
});
