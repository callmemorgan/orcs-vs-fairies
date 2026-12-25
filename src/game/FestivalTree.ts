export interface Spot { x: number; y: number }
export interface Obstacle extends Spot {
  /** Tiles to keep free around it. */
  radius: number;
  /** Half of its width on the screen, for things that a tree in front of them would hide. */
  halfWidth: number;
  height: number;
}

/** Around the headquarters: left and right corner first, then beside the rear walls. In tiles from its center. */
const PLACES: readonly Spot[] = [{ x: -1.75, y: 2.15 }, { x: 2.15, y: -1.75 }, { x: -2.5, y: 0.9 }, { x: 0.9, y: -2.5 }, { x: -2.5, y: -0.6 }, { x: -0.6, y: -2.5 }, { x: -3.2, y: 1.7 }, { x: 1.7, y: -3.2 }, { x: -3.6, y: 0 }, { x: 0, y: -3.6 }];
/** What a tree covers, in pixels from its foot. */
export const TREE_HALF_WIDTH = 42, TREE_HEIGHT = 128;

/** Whether a tree at `tree` would stand in front of something at `other`. */
export function treeCovers(tree: Spot, other: Spot, halfWidth: number, height: number): boolean {
  const across = ((other.x - other.y) - (tree.x - tree.y)) * 32, down = ((other.x + other.y) - (tree.x + tree.y)) * 16;
  return down < 0 && Math.abs(across) < TREE_HALF_WIDTH + halfWidth && down > -TREE_HEIGHT && down - height < 0;
}

/**
 * Finds a free place for the festival tree. The tree is only a picture, so anyone may walk or build there:
 * then it moves, or stays away when nothing is free. `current` keeps a tree where it is for as long as it fits.
 */
export function treeSpot(home: Spot, obstacles: readonly Obstacle[], open: (x: number, y: number) => boolean, current?: Spot | null): Spot | null {
  const fits = (spot: Spot) => open(spot.x, spot.y) && obstacles.every(other =>
    Math.hypot(other.x - spot.x, other.y - spot.y) >= other.radius + 0.4 && !treeCovers(spot, other, other.halfWidth, other.height));
  if (current && fits(current)) return current;
  return PLACES.map(({ x, y }) => ({ x: home.x + x, y: home.y + y })).find(fits) ?? null;
}

/** Pixels from a unit's middle to its back, and whether that lies in front of the unit or behind it. */
export function onBack(facing: number): { x: number; y: number; depth: number } {
  const angle = facing * Math.PI / 4, reach = 0.3, dx = -Math.cos(angle) * reach, dy = -Math.sin(angle) * reach;
  return { x: (dx - dy) * 32, y: (dx + dy) * 16, depth: dx + dy > 1e-6 ? 0.01 : -0.01 };
}
