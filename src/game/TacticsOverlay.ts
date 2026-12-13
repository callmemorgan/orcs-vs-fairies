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

/** Draw tactical state already permitted by the caller's observation. */
export function drawTacticsOverlay(
  g: Phaser.GameObjects.Graphics,
  state: GameState,
  side: Side,
  selected: readonly number[],
  visible: (e: Entity) => boolean,
  project: (x: number, y: number) => Vec,
  hover?: Entity,
  activeLevel = 0,
  preFiltered?: readonly Entity[],
  selectedSet?: ReadonlySet<number>,
  renderTime = state.time,
  entityPos?: (e: Entity) => Vec,
): void {
  const sel = selectedSet ?? (selected.length ? new Set(selected) : undefined);
  drawFactionOverlay(g, state, side, selected, visible, project, activeLevel, preFiltered, sel, renderTime, entityPos);
  const entities = preFiltered ?? state.entities;
  const checkVis = !preFiltered;
  let hasSelectedSiege = false;
  for (let i = 0; i < entities.length; i++) {
    const e = entities[i];
    if (e.hp <= 0 || e.kind !== 'unit') continue;
    if (checkVis && !visible(e)) continue;
    const crewless = isCrewless(e);
    const chosen = !!sel?.has(e.id);
    if (!crewless && chosen && e.side === side && e.role === 'siege') hasSelectedSiege = true;
    const t = e.tactics;
    const own = e.side === side && !crewless;
    if (!crewless && (!t || (!(t.ambush?.concealed && own) && !(own && chosen) && !(chosen && t.siegeCrew)))) continue;
    const pos = entityPos ? entityPos(e) : e;
    const p = project(pos.x, pos.y);
    if (crewless) {
      g.lineStyle(2, 0xaab4bd, 0.9).strokeRect(p.x - 13, p.y - 32, 26, 22);
      g.lineBetween(p.x - 12, p.y - 31, p.x + 12, p.y - 11);
      continue;
    }
    if (!t) continue;
    if (t.ambush?.concealed && own) {
      g.lineStyle(2, 0x76c58e, 0.8).strokeEllipse(p.x, p.y + 2, 42, 20);
      g.lineStyle(1, 0x76c58e, 0.3).strokeEllipse(p.x, p.y, t.ambush.radius * 64 * Math.SQRT2, t.ambush.radius * 32 * Math.SQRT2);
    }
    if (own && chosen) {
      if (t.formation) {
        const goal = formationDestination(t.formation, state), slot = project(goal.x, goal.y);
        g.lineStyle(1, 0xe9d28f, 0.55).lineBetween(p.x, p.y, slot.x, slot.y);
        g.strokeEllipse(slot.x, slot.y, 22, 11);
      }
      const moraleColor = t.morale < 22 ? 0xe67c6b : t.morale < 45 ? 0xf0c164 : 0x89c792;
      g.fillStyle(0x182426, 0.9).fillRect(p.x - 16, p.y + 17, 32, 4);
      g.fillStyle(moraleColor, 0.95).fillRect(p.x - 15, p.y + 18, 30 * t.morale / 100, 2);
      const angle = e.facing * Math.PI / 4, fx = Math.cos(angle), fy = Math.sin(angle);
      const facing = project(pos.x + fx * 0.85, pos.y + fy * 0.85);
      g.lineStyle(2, 0xf0e4b2, 0.85).lineBetween(p.x, p.y, facing.x, facing.y);
      if ((t.guard?.value ?? 0) + (e.shield ?? 0) > 0) {
        const behind = project(pos.x - fx * TACTICS.shieldReach, pos.y - fy * TACTICS.shieldReach);
        const left = project(pos.x - fx * TACTICS.shieldReach - fy * TACTICS.shieldWidth, pos.y - fy * TACTICS.shieldReach + fx * TACTICS.shieldWidth);
        const right = project(pos.x - fx * TACTICS.shieldReach + fy * TACTICS.shieldWidth, pos.y - fy * TACTICS.shieldReach - fx * TACTICS.shieldWidth);
        g.lineStyle(1, 0x8ebced, 0.55).strokeTriangle(p.x, p.y, left.x, left.y, right.x, right.y);
        g.lineBetween(p.x, p.y, behind.x, behind.y);
      }
      if (t.charge) {
        g.fillStyle(0x182426, 0.9).fillRect(p.x - 16, p.y + 23, 32, 4);
        g.fillStyle(0xeab177, 0.95).fillRect(p.x - 15, p.y + 24, 30 * t.charge.distance / TACTICS.chargeDistance, 2);
      }
      if (t.retreat) g.lineStyle(2, 0xe67c6b, 0.8).strokeTriangle(p.x - 5, p.y - 43, p.x + 5, p.y - 43, p.x, p.y - 36);
      if (t.capture) g.fillStyle(0x94cee5, 0.9).fillRect(p.x - 15, p.y + 28, 30 * t.capture.progress, 3);
      if (unitInFrontCover(state, e, fx, fy)) g.lineStyle(2, 0x9eaaa6, 0.85).strokeRect(p.x - 19, p.y - 39, 8, 8);
    }
    if (chosen && t.siegeCrew) {
      g.fillStyle(0x182426, 0.9).fillRect(p.x - 16, p.y + 12, 32, 4);
      g.fillStyle(0xb2c9dc, 0.9).fillRect(p.x - 15, p.y + 13, 30 * t.siegeCrew.hp / t.siegeCrew.maxHp, 2);
    }
  }
  const projectiles = state.projectiles;
  if (projectiles && projectiles.length) {
    const vis = state.visible[side], w = state.width, area = w * state.height;
    for (let i = 0; i < projectiles.length; i++) {
      const shell = projectiles[i];
      if ((shell.level ?? 0) !== activeLevel) continue;
      if (shell.side !== side && !vis?.has((shell.level ?? 0) * area + Math.floor(shell.y) * w + Math.floor(shell.x))) continue;
      const impact = project(shell.x, shell.y);
      g.lineStyle(1.5, 0xe89977, 0.8).strokeEllipse(impact.x, impact.y, shell.radius * 64 * Math.SQRT2, shell.radius * 32 * Math.SQRT2);
      const origin = (shell as { from?: Vec }).from;
      if (!origin) continue;
      const flight = Math.max(0, Math.min(1, 1 - (shell.impactAt - renderTime) / (0.25 + Math.hypot(origin.x - shell.x, origin.y - shell.y) / 12)));
      const from = project(origin.x, origin.y);
      const x = from.x + (impact.x - from.x) * flight;
      const y = from.y + (impact.y - from.y) * flight - 32 - Math.sin(flight * Math.PI) * 45;
      g.fillStyle(0xf3c377, 1).fillRect(x - 3, y - 3, 6, 6);
    }
  }
  if (hover && visible(hover) && (hasSelectedSiege || (checkVis && state.entities.some(e => !!sel?.has(e.id) && e.side === side && !isCrewless(e) && e.role === 'siege')))) {
    const p = project(hover.x, hover.y);
    const friendlyFire = (state as GameState & { rules?: { friendlyFire: boolean } }).rules?.friendlyFire ?? state.friendlyFire ?? true;
    const risk = friendlyFire && state.entities.some(e => e.hp > 0 && state.teams[e.side] === state.teams[side] && (e.level ?? 0) === (hover.level ?? 0) && Math.hypot(e.x - hover.x, e.y - hover.y) <= TACTICS.splashRadius + 0.3);
    g.lineStyle(2, risk ? 0xf16f65 : 0xe5c378, 0.8).strokeEllipse(p.x, p.y, TACTICS.splashRadius * 64 * Math.SQRT2, TACTICS.splashRadius * 32 * Math.SQRT2);
  }
}
