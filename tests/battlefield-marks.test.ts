import { describe, expect, it, vi } from 'vitest';
import type Phaser from 'phaser';
import { createGame } from '../src/core/simulation';
import { TACTICS } from '../src/core/tactics';
import type { Entity } from '../src/core/types';
import { Ambience } from '../src/game/Ambience';
import type { SceneSprites } from '../src/game/SceneSprites';
import { activityOf, planStatusBars, type StatusSubject } from '../src/game/StatusBars';
import { drawTacticsOverlay, type TacticsView } from '../src/game/TacticsOverlay';

const unit = (id: number, x: number, y: number, extra: Partial<StatusSubject> = {}): StatusSubject => ({ id, x, y, building: false, health: 0.6, focus: false, ...extra });

describe('status bar layout', () => {
  it('gives units with room a full bar', () => {
    expect(planStatusBars([unit(1, 0, 0), unit(2, 200, 0)], 1)).toEqual(new Map([[1, { compact: false, lift: 0 }], [2, { compact: false, lift: 0 }]]));
  });

  it('compacts a crowd, never overlaps two bars, and keeps the focused and critical units', () => {
    const crowd = Array.from({ length: 20 }, (_, i) => unit(i + 1, i % 5 * 9, Math.floor(i / 5) * 4));
    crowd[18].focus = true;
    crowd[19].health = 0.1;
    const plans = planStatusBars(crowd, 1);
    expect(plans.get(19)).toEqual({ compact: false, lift: 0 });
    expect(plans.has(20)).toBe(true);
    expect(plans.size).toBeLessThan(crowd.length);
    const bars = [...plans].map(([id, plan]) => ({ x: crowd[id - 1].x, y: crowd[id - 1].y - plan.lift, half: plan.compact ? 10 : 15 }));
    for (const a of bars) for (const b of bars) if (a !== b) expect(Math.abs(a.y - b.y) >= 5 || Math.abs(a.x - b.x) >= a.half + b.half).toBe(true);
  });

  it('keeps bars in place while their neighbors shuffle', () => {
    const pair = [unit(1, 0, 0), unit(2, 4, 0)], first = planStatusBars(pair, 1);
    expect(first.get(2)!.lift).toBe(5);
    // Unit 2 no longer needs to step aside, but its neighbor is still close.
    pair[1].y = -8;
    expect(planStatusBars(pair, 1).get(2)!.lift).toBe(0);
    expect(planStatusBars(pair, 1, first).get(2)!.lift).toBe(5);
    pair[1].x = 200;
    expect(planStatusBars(pair, 1, first).get(2)!.lift).toBe(0);
  });

  it('drops light wounds when zoomed out', () => {
    const plans = planStatusBars([unit(1, 0, 0, { health: 0.95 }), unit(2, 100, 0, { health: 0.5 }), unit(3, 200, 0, { health: 0.95, focus: true })], 0.5);
    expect([...plans.keys()].sort()).toEqual([2, 3]);
  });

  it('shows morale only to its owner and only once it matters', () => {
    const state = createGame('orcs', 4127, 'fairies'), soldier = state.entities.find(e => e.kind === 'unit' && e.side === 0)!;
    soldier.tactics = { ...soldier.tactics, morale: 90 } as Entity['tactics'];
    expect(activityOf(state, soldier, true, true)).toBeUndefined();
    soldier.tactics!.morale = 30;
    expect(activityOf(state, soldier, true, false)?.value).toBe(0.3);
    expect(activityOf(state, soldier, false, false)).toBeUndefined();
  });
});

describe('tactical ground marks', () => {
  const pen = () => {
    const g: Record<string, ReturnType<typeof vi.fn>> = {};
    for (const name of ['lineStyle', 'fillStyle', 'lineBetween', 'strokeEllipse', 'fillEllipse', 'fillTriangle', 'fillRect']) g[name] = vi.fn(() => g);
    return g;
  };
  function draw(change: (view: TacticsView, army: Entity[]) => void) {
    const state = createGame('orcs', 4127, 'fairies'), army = state.entities.filter(e => e.kind === 'unit' && e.side === 0).slice(0, 3);
    for (const e of army) e.tactics = { ...e.tactics, morale: 100, guard: { value: 5 } } as unknown as Entity['tactics'];
    const view: TacticsView = {
      state, side: 0, level: 0, selected: new Set(army.map(e => e.id)), shown: army, hoveredId: 0, detailed: false, time: 0,
      position: e => e, project: (x, y) => ({ x: (x - y) * 32, y: (x + y) * 16 }),
    };
    change(view, army);
    const ground = pen(), air = pen();
    drawTacticsOverlay(ground as unknown as Phaser.GameObjects.Graphics, air as unknown as Phaser.GameObjects.Graphics, view);
    return { ground, air };
  }

  it('stays silent for a selected army without an active order', () => {
    const { ground, air } = draw(() => {});
    for (const g of [ground, air]) for (const call of Object.values(g)) expect(call).not.toHaveBeenCalled();
  });

  it('explains the unit under the pointer, or everyone while the tactics panel is open', () => {
    // One guard strip and two triangles for the facing arrow per unit.
    expect(draw((view, army) => { view.hoveredId = army[0].id; }).ground.fillTriangle).toHaveBeenCalledTimes(3);
    expect(draw(view => { view.detailed = true; }).ground.fillTriangle).toHaveBeenCalledTimes(9);
  });

  it('marks a formation place only until the unit arrives', () => {
    const formation = (offset: number) => (view: TacticsView, army: Entity[]) => {
      const e = army[0];
      e.tactics!.formation = { kind: 'line', group: '1', slot: 0, count: 1, spacing: 1, facing: 0, anchor: { x: e.x + offset, y: e.y }, phase: 'moving' };
    };
    expect(draw(formation(6)).ground.strokeEllipse).toHaveBeenCalled();
    expect(draw(formation(0)).ground.strokeEllipse).not.toHaveBeenCalled();
  });

  it('draws the blast radius on the ground beneath a siege target', () => {
    const { ground, air } = draw((view, army) => { view.siegeTarget = army[0]; });
    expect(ground.strokeEllipse.mock.calls[0][2]).toBeCloseTo(TACTICS.splashRadius * 64 * Math.SQRT2);
    expect(air.strokeEllipse).not.toHaveBeenCalled();
  });
});

describe('ambience', () => {
  const view = { left: -500, right: 500, top: -500, bottom: 500 };
  const run = (still: boolean) => {
    const sprites = { addGlint: vi.fn(), addCloud: vi.fn(), addPuff: vi.fn(), addBubble: vi.fn() }, ambience = new Ambience(sprites as unknown as SceneSprites, still);
    const water = Array.from({ length: 400 }, (_, tile) => ({ tile, x: tile % 20 * 20, y: Math.floor(tile / 20) * 20 }));
    ambience.advance(3);
    ambience.water(water, view, tile => tile < 300);
    ambience.clouds(view);
    ambience.building(1, 'orc-hq', 0, 0);
    ambience.building(2, 'orc-wall', 0, 0);
    return sprites;
  };

  it('thins sparkles out over the whole view when much of it is water', () => {
    const addGlint = vi.fn<(x: number, y: number) => void>(), ambience = new Ambience({ addGlint } as unknown as SceneSprites, false);
    const water = Array.from({ length: 1600 }, (_, tile) => ({ tile, x: tile % 40 * 20 - 400, y: Math.floor(tile / 40) * 20 - 400 }));
    ambience.water(water, view, () => true);
    addGlint.mockClear();
    ambience.water(water, view, () => true);
    expect(addGlint.mock.calls.length).toBeGreaterThan(35);
    expect(addGlint.mock.calls.length).toBeLessThan(110);
    expect(addGlint.mock.calls.filter(([, y]) => y > 200).length).toBeGreaterThan(5);
  });

  it('draws smoke only from real chimneys', () => {
    const { addGlint, addPuff } = run(false);
    expect(addGlint.mock.calls.length).toBeGreaterThan(5);
    expect(addPuff).toHaveBeenCalledTimes(5);
  });

  it('does nothing when the player asks for reduced motion', () => {
    for (const call of Object.values(run(true))) expect(call).not.toHaveBeenCalled();
  });
});
