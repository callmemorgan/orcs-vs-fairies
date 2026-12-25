import { describe, expect, it } from 'vitest';
import { validateCommand } from '../src/core/commands';
import { hasRoute, route, walkable } from '../src/core/navigation';
import { PlayerView } from '../src/core/observation';
import { loadGame, saveGame } from '../src/core/saves';
import { createMatch, issueCommand, refreshVisibility, spawnEntity, stepGame, wallPlan } from '../src/core/simulation';
import { MAX_WALL_SEGMENTS, wallCells } from '../src/core/wall-line';
import type { Command, Entity, GameState, Side } from '../src/core/types';
import { wallLabel } from '../src/game/WallPlacement';

/** Open ground with three strongholds: sides 0 and 2 are allies, side 1 is hostile. */
function field(): GameState {
  const s = createMatch({ map: { seed: 4127, size: 'medium' }, rules: { startingAge: 2 }, players: ([0, 1, 0] as const).map((teamId, id) => ({ id: id as Side, teamId, factionId: 'orcs' as const, controller: 'external' as const, handicap: { startingResources: { wood: 5000, ore: 5000, crystal: 500 } } })) });
  s.terrain.fill('grass'); s.resources = []; s.entities = s.entities.filter(e => e.role === 'hq');
  s.entities.forEach((hq, i) => { hq.x = [6, 44, 6][i]; hq.y = [6, 44, 44][i]; });
  return s;
}
const run = (s: GameState, seconds: number) => { for (let i = 0; i < seconds * 20; i++) stepGame(s, .05); };
/** A wall across the whole map at row 24 with one gate of side 0 in it. */
function divided(): { s: GameState; gate: Entity } {
  const s = field();
  for (let x = 0; x < s.width; x++) if (x !== 23 && x !== 24) spawnEntity(s, 0, 'building', 'wall', x + .5, 24.5);
  const gate = spawnEntity(s, 0, 'building', 'gate', 24, 24);
  refreshVisibility(s); return { s, gate };
}

describe('gates', () => {
  it('lets the owner and allies through, opens for them, and closes behind them', () => {
    const { s, gate } = divided();
    for (const side of [0, 2] as Side[]) {
      const unit = spawnEntity(s, side, 'unit', 'melee', 24, 18); refreshVisibility(s);
      expect(hasRoute(s, unit, { x: 24, y: 30 }, .5, side)).toBe(true);
      expect(issueCommand(s, side, { type: 'move', ids: [unit.id], x: 24, y: 30 })).toBe(true);
      let opened = false;
      for (let i = 0; i < 300 && unit.order.type !== 'idle'; i++) { stepGame(s, .05); opened ||= !!gate.gateOpen; if (Math.abs(unit.y - gate.y) < 1) expect(gate.gateOpen).toBe(true); }
      expect(opened).toBe(true); expect(unit.y).toBeGreaterThan(29); run(s, 1); expect(gate.gateOpen).toBeUndefined();
    }
  });
  it('keeps enemies out even while a friend holds it open', () => {
    const { s, gate } = divided(), friend = spawnEntity(s, 0, 'unit', 'worker', 24, 24), enemy = spawnEntity(s, 1, 'unit', 'cavalry', 24, 32);
    refreshVisibility(s); run(s, .5); expect(gate.gateOpen).toBe(true);
    expect(walkable(s, 24, 24, 0, 0)).toBe(true); expect(walkable(s, 24, 24, 0, 1)).toBe(false); expect(walkable(s, 24, 24)).toBe(false);
    expect(hasRoute(s, enemy, { x: 24, y: 18 }, .5, 1)).toBe(false); expect(route(s, enemy, { x: 24, y: 18 }, .5, 1)).toEqual([]);
    issueCommand(s, 1, { type: 'move', ids: [enemy.id], x: 24, y: 18 }); friend.hp = friend.maxHp = 1e6;
    for (let i = 0; i < 200; i++) { stepGame(s, .05); expect(enemy.y).toBeGreaterThan(25); }
  });
  it('shuts for everybody when it is barred, and not on somebody in the doorway', () => {
    const { s, gate } = divided(), unit = spawnEntity(s, 0, 'unit', 'melee', 24, 24), toggle: Command = { type: 'toggleGate', ids: [gate.id] };
    refreshVisibility(s);
    expect(issueCommand(s, 0, toggle)).toBe(false); expect(issueCommand(s, 2, toggle)).toBe(false);
    unit.y = 18; expect(issueCommand(s, 0, toggle)).toBe(true); expect(gate.gateBarred).toBe(true);
    expect(hasRoute(s, unit, { x: 24, y: 30 }, .5, 0)).toBe(false);
    const saved = loadGame(saveGame(s)); expect(saved.entities.find(e => e.id === gate.id)!.gateBarred).toBe(true);
    const seen = (side: Side) => new PlayerView(side).observe(s).entities.find(e => e.id === gate.id) as { gateBarred?: boolean } | undefined;
    expect(seen(2)!.gateBarred).toBe(true);
    spawnEntity(s, 1, 'unit', 'melee', 24, 30); refreshVisibility(s); expect(seen(1)).toBeDefined(); expect(seen(1)!.gateBarred).toBeUndefined();
    expect(issueCommand(s, 0, toggle)).toBe(true); expect(gate.gateBarred).toBeUndefined(); expect(hasRoute(s, unit, { x: 24, y: 30 }, .5, 0)).toBe(true);
  });
  it('blocks everybody while it is being built and keeps routes current when it falls', () => {
    const { s, gate } = divided(), friend = spawnEntity(s, 0, 'unit', 'melee', 24, 18), enemy = spawnEntity(s, 1, 'unit', 'melee', 24, 18.8), there = { x: 24, y: 30 };
    gate.progress = .5; expect(hasRoute(s, friend, there, .5, 0)).toBe(false);
    gate.progress = 1; expect(hasRoute(s, friend, there, .5, 0)).toBe(true); expect(hasRoute(s, enemy, there, .5, 1)).toBe(false);
    gate.hp = 0; expect(hasRoute(s, enemy, there, .5, 1)).toBe(true);
  });
});

describe('wall lines', () => {
  it('connects every tile to the next by an edge, whatever the slope', () => {
    for (const to of [{ x: 20, y: 10 }, { x: 3, y: 10 }, { x: 14, y: 19 }, { x: 2, y: 4 }, { x: 17, y: 5 }, { x: 10, y: 10 }]) {
      const cells = wallCells({ x: 10.2, y: 10.9 }, to);
      expect(cells[0]).toEqual({ x: 10.5, y: 10.5 }); expect(cells.at(-1)).toEqual({ x: Math.floor(to.x) + .5, y: Math.floor(to.y) + .5 });
      expect(new Set(cells.map(c => `${c.x},${c.y}`)).size).toBe(cells.length);
      for (let i = 1; i < cells.length; i++) expect(Math.abs(cells[i].x - cells[i - 1].x) + Math.abs(cells[i].y - cells[i - 1].y)).toBe(1);
    }
    expect(wallCells({ x: 0, y: 0 }, { x: 200, y: 200 })).toHaveLength(MAX_WALL_SEGMENTS);
  });
  it('lets one group of workers build the line, a second line from its corner and a gate in an opening', () => {
    const s = field(), workers = [0, 1, 2].map(i => spawnEntity(s, 0, 'unit', 'worker', 14 + i, 13)), ids = workers.map(e => e.id);
    refreshVisibility(s); const wood = s.players[0].wood;
    const plan = wallPlan(s, 0, { x: 14, y: 15 }, { x: 17, y: 15 }); expect(plan).toMatchObject({ segments: 4, blocked: 0, tooLong: false, cost: { wood: 120, ore: 100, crystal: 0 } });
    expect(issueCommand(s, 0, { type: 'buildWall', ids, x: 14, y: 15, toX: 17, toY: 15 })).toBe(true); expect(s.players[0].wood).toBe(wood - 120);
    expect(wallPlan(s, 0, { x: 17, y: 15 }, { x: 17, y: 18 })).toMatchObject({ segments: 3, blocked: 0 });
    expect(issueCommand(s, 0, { type: 'buildWall', ids, x: 17, y: 15, toX: 17, toY: 18, queued: true })).toBe(true);
    const restored = loadGame(saveGame(s)); run(s, 60); run(restored, 60); expect(saveGame(restored)).toEqual(saveGame(s));
    const walls = s.entities.filter(e => e.role === 'wall'); expect(walls).toHaveLength(7); expect(walls.every(e => e.progress === 1)).toBe(true);
    expect(workers.every(e => e.order.type === 'idle')).toBe(true);
    expect(issueCommand(s, 0, { type: 'buildWall', ids, x: 10, y: 15, toX: 11, toY: 15 })).toBe(true);
    expect(issueCommand(s, 0, { type: 'build', ids, role: 'gate', x: 13, y: 15 })).toBe(true);
  });
  it('takes harvesting workers off their deposit for the first of several queued lines', () => {
    const s = field(), worker = spawnEntity(s, 0, 'unit', 'worker', 14, 13), ids = [worker.id];
    const node = { id: s.nextId++, kind: 'wood' as const, x: 13.5, y: 10.5, amount: 5000, maxAmount: 5000 }; s.resources.push(node); refreshVisibility(s);
    expect(issueCommand(s, 0, { type: 'gather', ids, target: node.id })).toBe(true); run(s, 1);
    expect(issueCommand(s, 0, { type: 'buildWall', ids, x: 14, y: 15, toX: 15, toY: 15, queued: true })).toBe(true); expect(worker.order.type).toBe('build');
    expect(issueCommand(s, 0, { type: 'buildWall', ids, x: 16, y: 15, toX: 17, toY: 15, queued: true })).toBe(true); expect(worker.orderQueue).toHaveLength(3);
    // A gate for the opening may follow without giving up the rest of the line.
    expect(issueCommand(s, 0, { type: 'build', ids, role: 'gate', x: 13, y: 15, queued: true })).toBe(true); expect(worker.orderQueue).toHaveLength(4);
    run(s, 140); expect(s.entities.filter(e => e.role === 'wall' || e.role === 'gate').map(e => e.progress)).toEqual([1, 1, 1, 1, 1]);
  });
  it('skips blocked tiles, and refuses a line that is too dear, too long or too much for one group', () => {
    const s = field(), worker = spawnEntity(s, 0, 'unit', 'worker', 14, 12), line = (x: number, toX: number, extra = {}): Command => ({ type: 'buildWall', ids: [worker.id], x, y: 15, toX, toY: 15, ...extra });
    s.resources.push({ id: s.nextId++, kind: 'ore', x: 16.5, y: 15.5, amount: 100, maxAmount: 100 }); refreshVisibility(s);
    const plan = wallPlan(s, 0, { x: 13, y: 15 }, { x: 20, y: 15 }); expect(plan.blocked).toBeGreaterThan(0); expect(plan.cells.find(c => c.x === 16.5)!.state).toBe('blocked');
    s.players[0].wood = plan.cost.wood - 1; expect(issueCommand(s, 0, line(13, 20))).toBe(false); expect(s.entities.some(e => e.role === 'wall')).toBe(false);
    s.players[0].wood = 5000; expect(issueCommand(s, 0, line(13, 20))).toBe(true); expect(s.entities.filter(e => e.role === 'wall')).toHaveLength(plan.segments);
    expect(issueCommand(s, 1, line(13, 14))).toBe(false); s.players[0].upgrades = []; expect(issueCommand(s, 0, line(11, 12))).toBe(false);
  });
  it('accepts only small, finite, plain commands', () => {
    const good = { type: 'buildWall', ids: [1], x: 1, y: 1, toX: 5, toY: 9 };
    expect(validateCommand(good)).toBe(true); expect(validateCommand({ ...good, queued: true, level: 1 })).toBe(true);
    for (const bad of [{ toX: 1 + MAX_WALL_SEGMENTS, toY: 1 }, { toX: NaN }, { x: -1 }, { toY: 1e9 }, { toX: '4' }, { ids: [] }, { level: 2 }, { queued: 1 }, { role: 'wall' }]) expect(validateCommand({ ...good, ...bad }), JSON.stringify(bad)).toBe(false);
    const { toY: _, ...missing } = good; expect(validateCommand(missing)).toBe(false);
  });
  it('explains the planned wall in one line', () => {
    const s = field(); spawnEntity(s, 0, 'unit', 'worker', 14, 12); refreshVisibility(s);
    const plan = wallPlan(s, 0, { x: 14, y: 15 }, { x: 17, y: 15 });
    expect(wallLabel(plan, s.players[0])).toEqual({ text: '4 segments · 120 wood, 100 ore', ok: true });
    expect(wallLabel(plan, { wood: 0, ore: 500, crystal: 0 })).toEqual({ text: '4 segments · 120 wood, 100 ore\nNot enough wood', ok: false });
  });
});

describe('a gate in a finished wall', () => {
  /** A row of finished walls at y 14.5 with a worker of side 0 beside it. */
  const wall = (side: Side = 0) => {
    const s = field(), worker = spawnEntity(s, 0, 'unit', 'worker', 14, 17);
    const segments = Array.from({ length: 7 }, (_, i) => spawnEntity(s, side, 'building', 'wall', 10.5 + i, 14.5));
    refreshVisibility(s);
    return { s, worker, segments, build: { type: 'build', ids: [worker.id], role: 'gate', x: 13, y: 14 } as Command };
  };
  it('takes the place of the segments under it, without counting them as lost', () => {
    const { s, worker, segments, build } = wall(), wood = s.players[0].wood;
    expect(issueCommand(s, 0, build)).toBe(true); expect(s.players[0].wood).toBe(wood - 90);
    const events = []; for (let i = 0; i < 40 * 20; i++) { stepGame(s, .05); events.push(...s.events); }
    const standing = s.entities.filter(e => e.role === 'wall').map(e => e.id);
    expect(standing).toEqual(segments.filter(e => e.x !== 12.5 && e.x !== 13.5).map(e => e.id));
    expect(events.some(e => e.type === 'death')).toBe(false);
    expect(s.entities.find(e => e.role === 'gate')).toMatchObject({ progress: 1, x: 13, y: 14 });
    expect(hasRoute(s, worker, { x: 13, y: 11 }, .5, 0)).toBe(true);
  });
  it('survives a save made right after the order', () => {
    const { s, build } = wall(); issueCommand(s, 0, build);
    const saved = loadGame(saveGame(s)); stepGame(s, .05); stepGame(saved, .05);
    expect(saved.entities.filter(e => e.role === 'wall').map(e => e.id)).toEqual(s.entities.filter(e => e.role === 'wall').map(e => e.id));
  });
  it('leaves unfinished walls, those of others and every other building alone', () => {
    const { s, segments, build } = wall(); segments[2].progress = .5; expect(issueCommand(s, 0, build)).toBe(false);
    const foreign = wall(2); expect(issueCommand(foreign.s, 0, foreign.build)).toBe(false);
    const tower = wall(); expect(issueCommand(tower.s, 0, { ...tower.build, role: 'tower', x: 13.5, y: 14.5 } as Command)).toBe(false);
  });
});
