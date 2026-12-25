import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { generateMap } from '../src/core/maps';
import type { TerrainKind } from '../src/core/types';
import { resourceLook } from '../src/game/ResourceLook';
import { DRESSING, packDressing, type DressingInput } from '../src/game/TerrainDressing';
import { SHEET, SHEET_DENSITY, SHEET_SLOTS } from '../src/game/TerrainShader';

const field = (size: number, kind: TerrainKind): DressingInput => ({ width: size, height: size, terrain: Array(size * size).fill(kind), seed: 9 });
const names = (map: DressingInput) => {
  const packed = packDressing(map);
  return map.terrain.map((_, tile) => packed[tile * 4] ? DRESSING[packed[tile * 4] - 1] : null);
};

it('dresses the same map the same way, and another seed differently', () => {
  const map = generateMap(4127, 'medium');
  expect(packDressing(map)).toEqual(packDressing({ ...map, terrain: [...map.terrain] }));
  expect(packDressing({ ...map, seed: 5 })).not.toEqual(packDressing(map));
});

it('covers some of the open ground and leaves roads, water and rock with their borders bare', () => {
  for (const seed of [4127, 12, 99]) {
    const map = generateMap(seed, 'large'), found = names(map);
    const share = found.filter(Boolean).length / map.terrain.filter(kind => kind === 'grass').length;
    expect(share).toBeGreaterThan(0.1);
    expect(share).toBeLessThan(0.6);
    found.forEach((name, tile) => {
      if (!name) return;
      const x = tile % map.width, y = Math.floor(tile / map.width);
      expect(['water', 'shallows', 'road', 'bridge', 'rock', 'forest', 'ice']).not.toContain(map.terrain[tile]);
      for (const dy of [-1, 0, 1]) for (const dx of [-1, 0, 1]) {
        if (x + dx < 0 || x + dx >= map.width) continue;
        expect(['road', 'bridge']).not.toContain(map.terrain[(y + dy) * map.width + x + dx]);
      }
    });
  }
});

it('suits the terrain, the shore, the cavern and the faction that lives there', () => {
  expect(new Set(names(field(40, 'snow')).filter(Boolean))).toEqual(new Set(['frost-grass', 'pebbles', 'twigs', 'snowy-shrub', 'snow-mound', 'winter-berries']));
  expect(names(field(40, 'grass'))).not.toContain('bones');
  expect(names(field(40, 'sand'))).toContain('prickly-pear');
  expect(names(field(40, 'mud'))).toContain('cattails');
  expect(names({ ...field(20, 'grass'), homes: [{ x: 10, y: 10, faction: 'undead' }] })).toContain('bones');
  expect(names({ ...field(40, 'road'), cavern: true })).toEqual(expect.arrayContaining(['glowcaps', 'stalagmites']));
  expect(names(field(40, 'road')).every(name => name === null)).toBe(true);
  const coast = field(40, 'sand'), terrain = coast.terrain.map((kind, tile) => tile % 4 === 0 ? 'water' as const : kind);
  expect(names({ ...coast, terrain })).toContain('driftwood');
});

it('uses the sheet layout of the packing script', () => {
  const script = readFileSync('scripts/pack_terrain.py', 'utf8'), list = script.match(/^DRESSING = \[([\s\S]*?)\]/m)![1];
  expect([...list.matchAll(/"([\w-]+)"/g)].map(match => match[1])).toEqual([...DRESSING]);
  const number = (pattern: RegExp) => script.match(pattern)!.slice(1).map(Number);
  expect(number(/WIDTH, HEIGHT, CENTER = (\d+), (\d+), (\d+), (\d+), \((\d+), (\d+)\)/))
    .toEqual([SHEET.cell, SHEET.columns, SHEET.width, SHEET.height, SHEET.centerX, SHEET.centerY]);
  expect(number(/MEAN_Y, MEAN_SIZE = (\d+), (\d+)/)).toEqual([SHEET.meanY, SHEET.meanSize]);
  expect(number(/DRESSING_COLUMNS = (\d+), \((\d+), (\d+)\), (\d+)/)).toEqual([SHEET.dressY, SHEET.dressWidth, SHEET.dressHeight, SHEET.dressColumns]);
  const image = readFileSync('public/assets/terrain-sheet.webp'), bits = image.readUInt32LE(21);
  expect([(bits & 0x3fff) + 1, (bits >> 14 & 0x3fff) + 1]).toEqual([SHEET.width * SHEET_DENSITY, SHEET.height * SHEET_DENSITY]);
  expect(Object.keys(SHEET_SLOTS)).toHaveLength(22);
});

it('varies deposits by their number and keeps each one stable', () => {
  const looks = Array.from({ length: 40 }, (_, id) => resourceLook(id, 'wood'));
  expect(new Set(looks.map(look => look.flip)).size).toBe(2);
  expect(new Set(looks.map(look => look.tint)).size).toBeGreaterThan(3);
  expect(looks.every(look => look.scale! >= 0.88 && look.scale! <= 1.1)).toBe(true);
  expect(resourceLook(7, 'wood')).toBe(looks[7]);
  expect(Math.max(...looks.map((_, id) => Math.abs(resourceLook(id, 'ore').scale! - 1)))).toBeLessThanOrEqual(0.05);
});
