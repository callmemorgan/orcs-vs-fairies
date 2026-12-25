import type Phaser from 'phaser';
import { unitFor } from '../core/content-registry';
import type { Entity, GameState, Vec } from '../core/types';

/** How far each aimed ability reaches and how wide it works, in tiles, as src/core/specialist-systems.ts applies them. */
export const ABILITY_REACH: Readonly<Record<string, { range: number; area?: number }>> = {
  'iron-command': { range: 8, area: 5 }, 'queen-step': { range: 7, area: 4 }, 'thane-ward': { range: 8 }, 'soul-drain': { range: 7 },
  'admiral-wave': { range: 8, area: 4 }, 'prime-shield': { range: 8 }, 'forest-leap': { range: 5 }, 'shield-dash': { range: 4 },
};
/** Everything an engineer places or repairs is within this many tiles. */
const ENGINEER_REACH = 4;

const REACH = 0xe9d28f, GOOD = 0xa6d99a, BAD = 0xe27964;

interface AimView { state: GameState; ids: readonly number[]; ability: boolean; point: Vec; visible: boolean; position: (entity: Entity) => Vec; project: (x: number, y: number) => Vec }

/** Shows on the ground how far the chosen units can reach, and what an ability would cover where the pointer is. */
export function drawAbilityAim(g: Phaser.GameObjects.Graphics, { state, ids, ability, point, visible, position, project }: AimView): void {
  let area = 0, inReach = false;
  for (const unit of state.entities) {
    if (unit.hp <= 0 || !ids.includes(unit.id)) continue;
    const reach = ability ? ABILITY_REACH[unitFor(state, unit).ability ?? ''] : { range: ENGINEER_REACH, area: 0 };
    if (!reach) continue;
    const at = position(unit), centre = project(at.x, at.y), wide = reach.range * 64 * Math.SQRT2;
    area = Math.max(area, reach.area ?? 0);
    inReach ||= Math.hypot(unit.x - point.x, unit.y - point.y) <= reach.range;
    // A whole army of rings would say nothing.
    if (ids.length <= 4) {
      g.fillStyle(REACH, 0.05).fillEllipse(centre.x, centre.y, wide, wide / 2);
      g.lineStyle(2, REACH, 0.55).strokeEllipse(centre.x, centre.y, wide, wide / 2, 96);
    }
  }
  if (!area) return;
  const color = inReach && visible ? GOOD : BAD, to = project(point.x, point.y), wide = area * 64 * Math.SQRT2;
  g.fillStyle(color, 0.16).fillEllipse(to.x, to.y, wide, wide / 2);
  g.lineStyle(3, color, 0.85).strokeEllipse(to.x, to.y, wide, wide / 2, 96);
}
