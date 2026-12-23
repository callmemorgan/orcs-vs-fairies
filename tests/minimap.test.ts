// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { createGame } from '../src/core/simulation';
import type { GameState } from '../src/core/types';
import { AppearancePreferences } from '../src/game/Appearance';
import { Minimap, paintTerrain } from '../src/ui/Minimap';

afterEach(() => vi.restoreAllMocks());
const GRASS = 0, WATER = 3;

it('repaints one part of the ground exactly as a full paint would', () => {
  const width = 12, height = 9, columns = 100, rows = 75;
  const tiles = Uint8Array.from({ length: width * height }, (_, index) => (index * 7 + Math.floor(index / 5)) % 5);
  const full = new Uint8ClampedArray(columns * rows * 4);
  paintTerrain(tiles, width, height, full, columns, rows);
  const area = { left: 13, top: 21, right: 61, bottom: 50 }, part = new Uint8ClampedArray((area.right - area.left) * (area.bottom - area.top) * 4);
  paintTerrain(tiles, width, height, part, columns, rows, area);
  for (let y = area.top; y < area.bottom; y++) {
    const from = (y * columns + area.left) * 4, to = (y - area.top) * (area.right - area.left) * 4, length = (area.right - area.left) * 4;
    expect(part.slice(to, to + length)).toEqual(full.slice(from, from + length));
  }
});

/** A map whose ground paints can be read back as [x, y, width, height]. */
function setup() {
  const painted: number[][] = [];
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => new Proxy({} as Record<string, unknown>, {
    get: (own, name: string) => own[name] ?? (name === 'createImageData' ? (width: number, height: number) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) })
      : name === 'putImageData' ? (image: ImageData, x: number, y: number) => { painted.push([x, y, image.width, image.height]); } : () => undefined),
  }) as unknown as CanvasRenderingContext2D);
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = 360;
  const state: GameState = createGame('orcs', 4127, 'fairies', { controllers: ['external', 'external'], mapSize: 'small', biome: 'forest' });
  state.entities = [];
  const map = new Minimap(canvas), appearance = new AppearancePreferences().current;
  const draw = (level = 0) => { painted.length = 0; state.tick++; map.draw(state, { side: 0, level, appearance, forEachResource: () => {}, alerts: [], corners: [] }); return [...painted]; };
  const terrain = (map as unknown as { terrain: Uint8Array });
  return { state, draw, at: (tile: number) => terrain.terrain[tile] };
}

it('reads a tile when it is explored, even if it is already out of sight, and repaints only around it', () => {
  const { state, draw, at } = setup(), tile = 20 * state.width + 25;
  state.visible[0].delete(tile); state.explored[0].delete(tile); state.terrain[tile] = 'grass'; draw(); expect(at(tile)).toBe(GRASS);
  state.terrain[tile] = 'water'; expect(draw()).toEqual([]);
  state.explored[0].add(tile);
  // Tiles are ten pixels wide here. The borders of the neighbouring tiles change too.
  expect(draw()).toEqual([[240, 190, 30, 30]]); expect(at(tile)).toBe(WATER);
});

it('remembers the ground of a level while another one is shown', () => {
  const { state, draw, at } = setup(), tile = 20 * state.width + 25;
  state.visible[0].delete(tile); state.explored[0].add(tile); state.terrain[tile] = 'grass'; draw();
  state.terrain[tile] = 'water'; draw(1); draw(0); expect(at(tile)).toBe(GRASS);
  state.visible[0].add(tile); draw(); expect(at(tile)).toBe(WATER);
});
