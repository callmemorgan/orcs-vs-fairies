import type { Biome } from '../core/world-types';

/** Each biome has a sheet of its own trees, stumps and deposits. The cavern below a map counts as one. */
export type SceneryBiome = Biome | 'cavern';

/** Every tree with the stump it leaves. Names match scripts/pack_scenery.py, without the biome in front. */
export const TREES: Readonly<Record<SceneryBiome, Readonly<Record<string, string>>>> = {
  temperate: { oak: 'stump-oak', pine: 'stump-pine', birch: 'stump-birch', beech: 'stump-oak', hawthorn: 'stump-oak' },
  forest: { 'elder-oak': 'stump-broad', spruce: 'stump-pine', cedar: 'stump-pine', maple: 'stump-broad', alder: 'stump-broad' },
  desert: { acacia: 'stump-dry', palm: 'stump-palm', olive: 'stump-dry', baobab: 'stump-dry', snag: 'stump-dry' },
  marsh: { willow: 'stump-wet', cypress: 'stump-cypress', mangrove: 'stump-wet', snag: 'stump-wet', alder: 'stump-wet' },
  snow: { pine: 'stump-pine', spruce: 'stump-pine', larch: 'stump-pine', birch: 'stump-birch', oak: 'stump-pine' },
  cavern: { gloomwood: 'stump', sporewood: 'stump' },
};
export const ORES: Readonly<Record<SceneryBiome, readonly string[]>> = {
  temperate: ['ore-0', 'ore-1', 'ore-2'], forest: ['ore-0', 'ore-1', 'ore-2'], desert: ['ore-0', 'ore-1', 'ore-2'],
  marsh: ['ore-0', 'ore-1', 'ore-2'], snow: ['ore-0', 'ore-1', 'ore-2'], cavern: ['ore-0', 'ore-1'],
};
export const CRYSTALS: Readonly<Record<SceneryBiome, readonly string[]>> = {
  temperate: ['crystal-0', 'crystal-1', 'crystal-2'], forest: ['crystal-1', 'crystal-2'], desert: ['crystal-1', 'crystal-2'],
  marsh: ['crystal-1', 'crystal-2'], snow: ['crystal-1', 'crystal-2'], cavern: ['crystal-1', 'crystal-2'],
};
/** Contact shadows in world pixels. Slim trees stand on less ground than broad ones. */
const SHADOW = { wood: 107, slim: 82, ore: 102, crystal: 82 };
const SLIM = /-(birch|spruce|palm|snag|larch|alder|pine)$/;
/** Tiles in a stand, where one kind of tree is the most common. */
const STAND = 9, COMMON = 0.35;

type Maps = { world?: { biome: Biome; levels: readonly unknown[] } };
export const surfaceBiome = (state: Maps): SceneryBiome => state.world?.biome ?? 'temperate';
/** Level 1 is a cavern under every biome. */
export const biomeAt = (state: Maps, level: number): SceneryBiome => level === 1 ? 'cavern' : surfaceBiome(state);
/** What a match needs: its surface at once, and the cavern later. */
export const matchScenery = (state: Maps): SceneryBiome[] => (state.world?.levels.length ?? 1) > 1 ? [surfaceBiome(state), 'cavern'] : [surfaceBiome(state)];

/** Repeatable number from 0 to 1. */
function roll(a: number, b: number, salt: number): number {
  let h = Math.imul(a + 1, 374761393) ^ Math.imul(b + 1, 668265263) ^ Math.imul(salt + 1, 1274126177);
  h = Math.imul(h ^ (h >>> 15), 0x7feb352d);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}
const pick = <T>(list: readonly T[], share: number) => list[Math.floor(share * list.length)];

const names = Object.fromEntries(Object.entries(TREES).map(([biome, trees]) => [biome, Object.keys(trees)])) as Record<SceneryBiome, string[]>;

/**
 * The model of a deposit, chosen by its place alone. Rules, saves and replays know nothing about it, and every
 * player sees the same one. Trees of a kind gather in loose stands.
 */
export function depositArt(kind: string, x: number, y: number, biome: SceneryBiome, spent = false): string | null {
  const tx = Math.floor(x), ty = Math.floor(y);
  if (kind === 'wood') {
    const own = roll(tx, ty, 1), trees = names[biome];
    const tree = own < COMMON ? pick(trees, roll(Math.floor((tx + ty * 0.4) / STAND), Math.floor((ty - tx * 0.4) / STAND), 2)) : pick(trees, roll(tx, ty, 3));
    return `${biome}-${spent ? TREES[biome][tree] : tree}`;
  }
  if (spent) return kind === 'ore' ? `${biome}-ore-spent` : null;
  return `${biome}-${pick((kind === 'crystal' ? CRYSTALS : ORES)[biome], roll(tx, ty, 4))}`;
}

/** Whether a building stands on a spent deposit. Its stump or split stone would show through the walls. */
export const builtOver = <B extends { x: number; y: number; hp: number; kind: string }>(at: { x: number; y: number }, visible: readonly B[], size: (building: B) => number) =>
  visible.some(e => e.kind === 'building' && e.hp > 0 && Math.max(Math.abs(e.x - at.x), Math.abs(e.y - at.y)) < size(e) / 2 + 0.8);

export const depositShadow = (kind: string, model: string) => kind === 'wood' ? SLIM.test(model) ? SHADOW.slim : SHADOW.wood : kind === 'ore' ? SHADOW.ore : SHADOW.crystal;

const LEAN = 0.011;
/**
 * How far a crown leans in the wind, in radians around the foot of its trunk. Gusts cross the map from the upper
 * left, so neighboring trees move one after another. The result is a pure function of the clock.
 */
export function treeLean(id: number, x: number, y: number, seconds: number, strength = 1): number {
  const gust = 0.55 + 0.45 * Math.sin((x + y * 1.7) / 460 - seconds * 0.55);
  const pace = 1.15 + roll(id, 5, 0) * 0.5, phase = roll(id, 6, 0) * Math.PI * 2;
  return LEAN * strength * gust * (0.35 + 0.65 * Math.sin(seconds * pace + phase));
}
