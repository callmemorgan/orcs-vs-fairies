import type { TerrainKind } from '../core/types';

/** How far a flake drifts out of the window before it comes back on the other side. */
const MARGIN = 16;

/** How many flakes suit a window, in CSS pixels. */
export function flakeCount(width: number, height: number): number {
  return Math.round(Math.min(260, Math.max(90, width * height / 7000)));
}

/** Wraps a screen position into the window and its margin. */
export function wrap(value: number, size: number): number {
  const span = size + MARGIN * 2;
  return ((value + MARGIN) % span + span) % span - MARGIN;
}

/** No snow falls into caverns, and a desert gets a dusting. */
export function snowOnLevel(snow: number, terrain: readonly TerrainKind[], level: number): number {
  if (!snow || level !== 0) return 0;
  return terrain.filter(kind => kind === 'sand').length > terrain.length * 0.35 ? snow * 0.5 : snow;
}
