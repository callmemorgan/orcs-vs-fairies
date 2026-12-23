import { drawFactionOverlay } from './FactionOverlay';
import type Phaser from 'phaser';
import type { Entity, GameState, Side, Vec } from '../core/types';
import { formationDestination, isCrewless, rangedCoverFactor, TACTICS } from '../core/tactics';

interface CoverCacheEntry { x: number; y: number; facing: number; level: number; tick: number; inCover: boolean }
const coverCache = new WeakMap<GameState, Map<number, CoverCacheEntry>>();

function unitInFrontCover(state: GameState, e: Entity, fx: number, fy: number): boolean {
  let map = coverCache.get(state);
  if (!map) { map = new Map(); coverCache.set(state, map); }
  const level = e.level ?? 0;
  const entry = map.get(e.id);
  if (entry && entry.tick === state.tick && entry.x === e.x && entry.y === e.y && entry.facing === e.facing && entry.level === level) {
    return entry.inCover;
  }
  const inCover = rangedCoverFactor(state, { x: e.x + fx * 6, y: e.y + fy * 6, level: e.level }, e) < 1;
  map.set(e.id, { x: e.x, y: e.y, facing: e.facing, level, tick: state.tick, inCover });
  return inCover;
}

/** Everything the overlay needs to know about the current view. */
export interface TacticsView {
  state: GameState;
  side: Side;
  level: number;
  selected: ReadonlySet<number>;
  /** Living and dead entities the viewer can observe. */
  shown: readonly Entity[];
  /** Entity under the pointer. */
  hoveredId: number;
  /** Explain every selected unit, for example while the tactics panel is open. */
  detailed: boolean;
  /** Target under the pointer when siege engines are selected. */
  siegeTarget?: Entity;
  time: number;
  position: (e: Entity) => Vec;
  project: (x: number, y: number) => Vec;
}

const INK = { facing: 0xf0e4b2, guard: 0x8ebced, slot: 0xe9d28f, hidden: 0x76c58e, retreat: 0xe67c6b, stone: 0xb9c2bb } as const;

/**
 * Tactical state as quiet marks on the ground, beneath the sprites. A selected army shows only
 * what its current order needs. Facing, shield cover and terrain cover appear for the unit
 * under the pointer, a lone selected unit, or everyone while the tactics panel is open.
 */
export function drawTacticsOverlay(ground: Phaser.GameObjects.Graphics, air: Phaser.GameObjects.Graphics, view: TacticsView): void {
  const { state, side, selected, project } = view;
  drawFactionOverlay(ground, state, side, [], () => true, project, view.level, view.shown, selected, view.time, view.position);
  for (const e of view.shown) {
    const t = e.tactics;
    if (e.hp <= 0 || e.kind !== 'unit' || e.side !== side || !t || isCrewless(e)) continue;
    const chosen = selected.has(e.id), hovered = e.id === view.hoveredId;
    if (!chosen && !hovered && !t.ambush?.concealed) continue;
    const explained = hovered || chosen && (view.detailed || selected.size === 1);
    const pos = view.position(e), p = project(pos.x, pos.y);
    if (t.ambush?.concealed) {
      ground.lineStyle(1.5, INK.hidden, 0.7).strokeEllipse(p.x, p.y + 1, 48, 24);
      if (explained) ground.lineStyle(1, INK.hidden, 0.3).strokeEllipse(p.x, p.y, t.ambush.radius * 64 * Math.SQRT2, t.ambush.radius * 32 * Math.SQRT2);
    }
    if (t.retreat && chosen) ground.lineStyle(2, INK.retreat, 0.75).strokeEllipse(p.x, p.y + 1, 50, 25);
    if (chosen && t.formation) drawFormationSlot(ground, view, e, pos, p, explained);
    if (explained) drawStance(ground, view, e, pos);
  }
  drawShells(ground, air, view);
  if (view.siegeTarget) drawSplash(ground, view, view.siegeTarget);
}

/** Marks the place a unit is walking to. Units already in line need no mark. */
function drawFormationSlot(g: Phaser.GameObjects.Graphics, view: TacticsView, e: Entity, pos: Vec, p: Vec, line: boolean): void {
  const goal = formationDestination(e.tactics!.formation!, view.state);
  if (Math.hypot(goal.x - pos.x, goal.y - pos.y) < 0.6) return;
  const slot = view.project(goal.x, goal.y);
  if (line) g.lineStyle(1, INK.slot, 0.3).lineBetween(p.x, p.y, slot.x, slot.y);
  g.fillStyle(INK.slot, 0.18).fillEllipse(slot.x, slot.y, 26, 13);
  g.lineStyle(1, INK.slot, 0.6).strokeEllipse(slot.x, slot.y, 26, 13);
}

/** Facing, the area behind a raised shield, and cover from the terrain in front. */
function drawStance(g: Phaser.GameObjects.Graphics, view: TacticsView, e: Entity, pos: Vec): void {
  const angle = e.facing * Math.PI / 4, fx = Math.cos(angle), fy = Math.sin(angle);
  const at = (ahead: number, aside: number) => view.project(pos.x + fx * ahead - fy * aside, pos.y + fy * ahead + fx * aside);
  if ((e.tactics?.guard?.value ?? 0) + (e.shield ?? 0) > 0) {
    // The protected strip widens behind the shield and ends where its reach does.
    const reach = TACTICS.shieldReach, width = TACTICS.shieldWidth;
    const near = at(-0.3, 0), left = at(-reach, -width), right = at(-reach, width);
    g.fillStyle(INK.guard, 0.13).fillTriangle(near.x, near.y, left.x, left.y, right.x, right.y);
    g.lineStyle(1, INK.guard, 0.35).lineBetween(left.x, left.y, right.x, right.y);
  }
  const tip = at(1.02, 0), left = at(0.74, -0.24), right = at(0.74, 0.24);
  g.fillStyle(0x101a1c, 0.5).fillTriangle(tip.x, tip.y + 1.5, left.x, left.y + 1.5, right.x, right.y + 1.5);
  g.fillStyle(INK.facing, 0.9).fillTriangle(tip.x, tip.y, left.x, left.y, right.x, right.y);
  if (!unitInFrontCover(view.state, e, fx, fy)) return;
  for (const aside of [-0.5, 0, 0.5]) {
    const stone = at(1.35 - Math.abs(aside) * 0.3, aside);
    g.fillStyle(0x101a1c, 0.5).fillEllipse(stone.x, stone.y + 1, 9, 5);
    g.fillStyle(INK.stone, 0.95).fillEllipse(stone.x, stone.y, 8, 4);
  }
}

/** Where a shot would land, in red if it would also hit your own team. */
function drawSplash(g: Phaser.GameObjects.Graphics, view: TacticsView, target: Entity): void {
  const { state, side } = view, p = view.project(target.x, target.y);
  const friendlyFire = (state as GameState & { rules?: { friendlyFire: boolean } }).rules?.friendlyFire ?? state.friendlyFire ?? true;
  const risk = friendlyFire && state.entities.some(e => e.hp > 0 && state.teams[e.side] === state.teams[side] && (e.level ?? 0) === (target.level ?? 0) && Math.hypot(e.x - target.x, e.y - target.y) <= TACTICS.splashRadius + 0.3);
  const color = risk ? 0xf16f65 : 0xe5c378, width = TACTICS.splashRadius * 64 * Math.SQRT2;
  g.fillStyle(color, 0.12).fillEllipse(p.x, p.y, width, width / 2);
  g.lineStyle(2, color, 0.8).strokeEllipse(p.x, p.y, width, width / 2);
}

/** Shells in flight, with their point of impact on the ground. */
function drawShells(ground: Phaser.GameObjects.Graphics, air: Phaser.GameObjects.Graphics, view: TacticsView): void {
  const { state, side, project } = view;
  const projectiles = state.projectiles;
  if (projectiles && projectiles.length) {
    const vis = state.visible[side], w = state.width, area = w * state.height;
    for (let i = 0; i < projectiles.length; i++) {
      const shell = projectiles[i];
      if ((shell.level ?? 0) !== view.level) continue;
      if (shell.side !== side && !vis?.has((shell.level ?? 0) * area + Math.floor(shell.y) * w + Math.floor(shell.x))) continue;
      const impact = project(shell.x, shell.y);
      ground.lineStyle(1.5, 0xe89977, 0.8).strokeEllipse(impact.x, impact.y, shell.radius * 64 * Math.SQRT2, shell.radius * 32 * Math.SQRT2);
      const origin = (shell as { from?: Vec }).from;
      if (!origin) continue;
      const flight = Math.max(0, Math.min(1, 1 - (shell.impactAt - view.time) / (0.25 + Math.hypot(origin.x - shell.x, origin.y - shell.y) / 12)));
      const from = project(origin.x, origin.y);
      const x = from.x + (impact.x - from.x) * flight;
      const y = from.y + (impact.y - from.y) * flight - 32 - Math.sin(flight * Math.PI) * 45;
      air.fillStyle(0x2b2019, 1).fillEllipse(x, y, 9, 9);
      air.fillStyle(0xf3c377, 1).fillEllipse(x - 1, y - 1, 5, 5);
    }
  }
}
