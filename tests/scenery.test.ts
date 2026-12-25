import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { generateWorldMap } from '../src/core/world-map';
import { createGame } from '../src/core/simulation';
import { CRYSTALS, ORES, TREES, biomeAt, depositArt, depositShadow, matchScenery, treeLean, type SceneryBiome } from '../src/game/Scenery';

const { assets } = JSON.parse(readFileSync('public/assets/manifest.json', 'utf8'));
const biomes = Object.keys(TREES) as SceneryBiome[];

it('has every model on the sheet of its biome, and no model without a use', () => {
  for (const biome of biomes) {
    const used = new Set([...Object.keys(TREES[biome]), ...Object.values(TREES[biome]), ...ORES[biome], ...CRYSTALS[biome], 'ore-spent'].map(name => `${biome}-${name}`));
    const packed = Object.keys(assets).filter(id => assets[id].biome === biome);
    expect(packed.sort()).toEqual([...used].sort());
    for (const id of packed) expect(assets[id].image).toBe(`/assets/scenery-${biome}.avif`);
  }
});

it('picks a model by place alone, and shows several kinds on every map', () => {
  for (const biome of ['temperate', 'forest', 'desert', 'marsh', 'snow'] as const) {
    const wood = generateWorldMap(4127, 'large', 4, biome === 'temperate' ? 'forest' : biome).resources.filter(r => r.kind === 'wood' && r.level === 0);
    const kinds = wood.map(r => depositArt('wood', r.x, r.y, biome));
    expect(new Set(kinds).size).toBeGreaterThanOrEqual(3);
    expect(wood.map(r => depositArt('wood', r.x, r.y, biome))).toEqual(kinds);
  }
  const all = Array.from({ length: 900 }, (_, i) => depositArt('wood', i % 30, Math.floor(i / 30), 'marsh'));
  expect(new Set(all).size).toBe(Object.keys(TREES.marsh).length);
});

it('leaves the stump of the tree that stood there, and split stone where ore was', () => {
  for (let i = 0; i < 60; i++) {
    const tree = depositArt('wood', i, 7, 'snow')!, stump = depositArt('wood', i, 7, 'snow', true);
    expect(stump).toBe(`snow-${TREES.snow[tree.slice('snow-'.length)]}`);
  }
  expect(depositArt('ore', 4, 5, 'desert', true)).toBe('desert-ore-spent');
  expect(depositArt('crystal', 4, 5, 'desert', true)).toBeNull();
  expect(depositShadow('wood', 'snow-birch')).toBeLessThan(depositShadow('wood', 'forest-elder-oak'));
});

it('loads the surface of a map first and its cavern later', () => {
  const plain = createGame('orcs', 1, 'fairies'), desert = createGame('orcs', 1, 'fairies', { biome: 'desert' });
  expect(matchScenery(plain)).toEqual(['temperate']);
  expect(matchScenery(desert)).toEqual(['desert', 'cavern']);
  expect([biomeAt(desert, 0), biomeAt(desert, 1), biomeAt(plain, 0)]).toEqual(['desert', 'cavern', 'temperate']);
});

it('moves crowns gently, each in its own time', () => {
  const leans = Array.from({ length: 400 }, (_, i) => treeLean(3, 200, 900, i / 10));
  expect(Math.max(...leans.map(Math.abs))).toBeLessThan(0.012);
  expect(Math.max(...leans) - Math.min(...leans)).toBeGreaterThan(0.01);
  // Less than half a pixel at the top of a tree from one frame to the next.
  expect(Math.max(...leans.slice(1).map((lean, i) => Math.abs(lean - leans[i])))).toBeLessThan(0.003);
  expect(treeLean(4, 200, 900, 3)).not.toBe(treeLean(3, 200, 900, 3));
});
