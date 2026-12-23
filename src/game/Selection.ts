import type { Vec } from '../core/types';

export interface Box { left: number; right: number; top: number; bottom: number }
interface Selectable { id: number; role: string }

export const boxBetween = (a: Vec, b: Vec): Box => ({
  left: Math.min(a.x, b.x), right: Math.max(a.x, b.x), top: Math.min(a.y, b.y), bottom: Math.max(a.y, b.y),
});

/** A unit counts when the box touches its body, not only the ground point below it. */
export function boxTouchesUnit(box: Box, foot: Vec): boolean {
  return foot.x + 9 >= box.left && foot.x - 9 <= box.right && foot.y + 3 >= box.top && foot.y - 30 <= box.bottom;
}

/** A box over a mixed crowd takes the soldiers. Workers are chosen when no soldier is inside. */
export function preferMilitary<T extends Selectable>(units: readonly T[]): T[] {
  const soldiers = units.filter(unit => unit.role !== 'worker');
  return soldiers.length ? soldiers : [...units];
}

/** Shift adds units. When all of them are already selected, it removes them instead. */
export function toggleSelection(selected: readonly number[], ids: readonly number[]): number[] {
  if (ids.length && ids.every(id => selected.includes(id))) return selected.filter(id => !ids.includes(id));
  return [...new Set([...selected, ...ids])];
}

/** The next id after the current one, wrapping round. */
export function nextInCycle(ids: readonly number[], current: number | undefined): number | undefined {
  const sorted = [...ids].sort((a, b) => a - b);
  return sorted.find(id => current !== undefined && id > current) ?? sorted[0];
}

/** The member nearest the group's average position, so the camera never lands between two far detachments. */
export function centralMember<T extends Vec>(units: readonly T[]): T | undefined {
  if (!units.length) return undefined;
  const x = units.reduce((sum, unit) => sum + unit.x, 0) / units.length, y = units.reduce((sum, unit) => sum + unit.y, 0) / units.length;
  return units.reduce((best, unit) => Math.hypot(unit.x - x, unit.y - y) < Math.hypot(best.x - x, best.y - y) ? unit : best);
}

/** Recognizes a second press of the same key or unit soon after the first. */
export class DoubleTap {
  private last: { key: string | number; at: number } | null = null;
  constructor(private readonly windowMs = 350) {}
  press(key: string | number, now: number): boolean {
    const repeated = this.last?.key === key && now - this.last.at <= this.windowMs;
    // A third press starts again rather than counting as another double.
    this.last = repeated ? null : { key, at: now };
    return repeated;
  }
  reset(): void { this.last = null; }
}
