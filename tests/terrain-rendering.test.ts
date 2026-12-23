import { describe, expect, it } from 'vitest';
import { generateMap } from '../src/core/maps';
import type { TerrainKind } from '../src/core/types';
import { FOG_DETAIL, FOG_MARGIN, FogField } from '../src/game/FogField';
import { BRIDGE_AXES, TERRAIN_CODES, bridgeDecks, changedArea, packTerrain } from '../src/game/TerrainCells';
import { NOISE_SIZE, sampleNoise } from '../src/game/TerrainNoise';

const code = (packed: Uint8ClampedArray, tile: number) => packed[tile * 4] % 16;
const field = (width: number, height: number, kind: TerrainKind = 'grass') => ({ width, height, terrain: Array<TerrainKind>(width * height).fill(kind) });

describe('terrain texture data', () => {
  it('encodes ground, elevation, objects and distance from land for each tile', () => {
    const map = field(9, 9, 'water');
    for (let i = 0; i < 9; i++) map.terrain[i * 9] = 'grass';
    map.terrain[0] = 'rock';
    map.terrain[9] = 'forest';
    const packed = packTerrain({ ...map, elevation: map.terrain.map((_, i) => i === 18 ? 2 : 0) }, 7);
    expect(code(packed, 0)).toBe(TERRAIN_CODES.rock);
    expect(packed[1] % 4).toBe(1);
    expect(packed[9 * 4 + 1] % 4).toBe(3);
    expect(packed[18 * 4]).toBe(TERRAIN_CODES.grass + 32);
    expect([1, 2, 3, 4].map(x => packed[(4 * 9 + x) * 4 + 1] >> 2)).toEqual([1, 2, 3, 4]);
  });

  it('continues water beneath bridges and road beneath dry ones', () => {
    const map = field(5, 5, 'road');
    map.terrain[12] = 'bridge';
    expect(code(packTerrain(map, 1), 12)).toBe(TERRAIN_CODES.road);
    map.terrain[13] = 'shallows';
    expect(code(packTerrain(map, 1), 12)).toBe(TERRAIN_CODES.shallows);
    map.terrain[11] = 'water';
    expect(code(packTerrain(map, 1), 12)).toBe(TERRAIN_CODES.water);
  });

  it('turns bridge planks across the crossing and joins neighboring tiles into one deck', () => {
    // Rows of `~` water, `#` bridge and `.` road.
    const decks = (...rows: string[]) => bridgeDecks({
      width: rows[0].length, height: rows.length, terrain: [...rows.join('')].map(c => c === '#' ? 'bridge' : c === '~' ? 'water' : 'road'),
    });
    const axes = (layout: Map<number, number>) => new Set([...layout.values()].map(bits => bits % 4));
    expect(axes(decks('~~~~', '.##.', '~~~~'))).toEqual(new Set([0]));
    const wide = decks('~..~', '~##~', '~##~', '~..~');
    expect(axes(wide)).toEqual(new Set([1]));
    // The upper left tile joins right, down and across the corner, and rests on the road behind it.
    expect(wide.get(5)).toBe(1 | 4 | 8 | 16 | 64);
    expect(BRIDGE_AXES[[...decks('.~~~', '~#~~', '~~#~', '~~~.').values()][0] % 4]).toEqual([1, 1]);
  });

  it('marks the ground around a bridge for the shader without disturbing its depth', () => {
    const map = field(5, 5, 'water');
    map.terrain[12] = 'bridge';
    const packed = packTerrain(map, 1);
    expect(packed[12 * 4 + 1] % 4).toBe(2);
    expect([0, 6, 12, 18, 24].map(tile => packed[tile * 4 + 1] >= 32)).toEqual([false, true, true, true, false]);
  });

  it('limits a repaint to the changed tile and the borders blending into it', () => {
    const map = generateMap(4127, 'huge'), before = packTerrain(map, 4127);
    expect(changedArea(before, packTerrain(map, 4127), map.width)).toBeNull();
    const x = 8, y = 9, terrain = [...map.terrain];
    terrain[y * map.width + x] = 'mud';
    const area = changedArea(before, packTerrain({ ...map, terrain }, 4127), map.width)!;
    expect(area.width).toBeLessThan(260);
    expect(area.height).toBeLessThan(140);
    // All eight neighbors can change where their edges meet the new tile.
    for (const dy of [-1, 0, 1]) for (const dx of [-1, 0, 1]) {
      const cx = (x + dx - y - dy) * 32, cy = (x + dx + y + dy + 1) * 16;
      expect(cx >= area.x && cx <= area.x + area.width && cy >= area.y && cy <= area.y + area.height).toBe(true);
    }
  });

  it('includes water whose depth tint changes with a new bank', () => {
    const map = field(15, 15, 'water'), before = packTerrain(map, 1);
    map.terrain[7 * 15 + 7] = 'grass';
    expect(changedArea(before, packTerrain(map, 1), 15)!.width).toBeGreaterThan(300);
  });
});

describe('fog field', () => {
  const W = 12, H = 10;
  const alpha = (fog: FogField, x: number, y: number) =>
    fog.pixels[((Math.floor((y + FOG_MARGIN) * FOG_DETAIL)) * fog.width + Math.floor((x + FOG_MARGIN) * FOG_DETAIL)) * 4 + 3];
  const all = () => new Set(Array.from({ length: W * H }, (_, i) => i));

  it('keeps visible ground clear, unexplored ground opaque and explored ground in between', () => {
    const fog = new FogField(W, H), explored = new Set([...all()].filter(i => i % W < 8)), visible = new Set([...all()].filter(i => i % W < 4));
    expect(fog.update(visible, explored)).toBe(true);
    expect(alpha(fog, 1.5, 5)).toBe(0);
    expect(alpha(fog, 10.8, 5)).toBe(255);
    expect(alpha(fog, 6, 5)).toBeGreaterThan(70);
    expect(alpha(fog, 6, 5)).toBeLessThan(190);
    // Beyond the map, fog repeats the nearest tile so scenery leaning over the edge stays lit.
    expect(alpha(fog, -3, 5)).toBe(0);
    expect(alpha(fog, 1.5, -4)).toBe(0);
  });

  it('skips unchanged updates and reaches the same result incrementally', () => {
    const fog = new FogField(W, H), explored = all(), visible = new Set<number>();
    fog.update(visible, explored);
    expect(fog.update(visible, explored)).toBe(false);
    for (const tile of [0, 5, 47, 63, W * H - 1]) {
      visible.add(tile);
      expect(fog.update(visible, explored)).toBe(true);
    }
    visible.delete(47);
    fog.update(visible, explored);
    const fresh = new FogField(W, H);
    fresh.update(visible, explored);
    expect(fog.pixels).toEqual(fresh.pixels);
  });

  it('fades a gradual change in over several uploads and ends at the exact state', () => {
    const fog = new FogField(W, H), explored = all();
    expect(fog.update(new Set(), explored, 0, true)).toBe(true);
    const before = alpha(fog, 6, 5), visible = all();
    expect(fog.update(visible, explored, 0, true)).toBe(false);
    expect(alpha(fog, 6, 5)).toBe(before);
    expect(fog.ease(10)).toBe(false);
    expect(fog.ease(50)).toBe(true);
    expect(alpha(fog, 6, 5)).toBeLessThan(before);
    expect(alpha(fog, 6, 5)).toBeGreaterThan(0);
    for (let i = 0; i < 12; i++) fog.ease(60);
    const settled = new FogField(W, H);
    settled.update(visible, explored);
    expect(fog.pixels).toEqual(settled.pixels);
    expect(fog.ease(1000)).toBe(false);
  });

  it('reads the tiles of the selected map level', () => {
    const fog = new FogField(W, H), upper = all();
    fog.update(upper, upper, W * H);
    expect(alpha(fog, 6, 5)).toBe(255);
  });
});

it('uses seamless noise', () => {
  for (const v of [0.1, 0.63]) {
    expect(sampleNoise(1.25, v, 0)).toBeCloseTo(sampleNoise(0.25, v, 0));
    expect(Math.abs(sampleNoise(0.5 / NOISE_SIZE, v, 1) - sampleNoise(1 - 0.5 / NOISE_SIZE, v, 1))).toBeLessThan(0.12);
  }
});
