import EventEmitter from 'eventemitter3';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type Phaser from 'phaser';
import { createGame } from '../src/core/simulation';
import { Ambience, BUILDING_LIFE } from '../src/game/Ambience';
import ArtRuntime from '../src/game/ArtRuntime';
import type { SceneSprites } from '../src/game/SceneSprites';
import { TerrainPainter } from '../src/game/TerrainPainter';

vi.mock('phaser', () => ({
  default: {
    WEBGL: 2, Core: { Events: { STEP: 'step' } }, Textures: { FilterMode: { NEAREST: 1 } }, Renderer: { Events: { RESTORE_WEBGL: 'restorewebgl' } },
    Loader: { Events: { COMPLETE: 'complete' }, FILE_LOADING: 11, File: class { constructor(public loader: unknown, public config: object) {} } },
  },
}));

class FakeWorker {
  static last: FakeWorker;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  sent: { id: number; url: string }[] = [];
  terminate() {}
  constructor() { FakeWorker.last = this; }
  postMessage(message: { id: number; url: string }) { this.sent.push(message); }
}

beforeEach(() => {
  vi.stubGlobal('Worker', FakeWorker);
  vi.stubGlobal('OffscreenCanvas', class {});
  vi.stubGlobal('createImageBitmap', () => {});
  vi.stubGlobal('location', { href: 'https://game.example/play' });
  vi.stubGlobal('navigator', {});
  vi.stubGlobal('fetch', async () => ({ ok: true, json: async () => ({ frames: {} }) }));
});
afterEach(() => { vi.unstubAllGlobals(); });

it('streams the opening atlas in strips while the loader waits for it', async () => {
  const gl = { isContextLost: () => false, texSubImage2D: vi.fn() }, events = new EventEmitter(), textures = new Set<string>();
  const renderer = {
    gl, glTextureUnits: { bind() {} }, glWrapper: { updateTexturing() {} }, on() {}, off() {},
    createTexture2D: () => ({ width: 8, height: 4 }), deleteTexture() {},
  };
  const files: { load(): void }[] = [], load = Object.assign(new EventEmitter(), {
    atlas: vi.fn(), image: vi.fn(), addFile: (file: typeof files[number]) => files.push(file), nextFile: vi.fn(),
  });
  const scene = {
    load, game: { renderer, events }, cache: { json: { get: () => undefined } }, cameras: { main: { zoom: 1 } },
    textures: {
      exists: (key: string) => textures.has(key), remove() {},
      get: () => ({ source: [], getFrameNames: () => [] }), addAtlasJSONHash: (key: string) => { textures.add(key); return {}; },
    },
  } as unknown as Phaser.Scene;
  const art = new ArtRuntime(scene);
  art.preload(['orcs'], undefined, {
    deferSupplemental: true, immediateIds: new Set(['orc-hq']), manifest: {
      schemaVersion: 1, atlases: [{ key: 'orc-0', image: '/assets/orc-0.avif', data: '/assets/orc-0.json' }],
      assets: { 'orc-hq': { kind: 'building', width: 4, height: 4, anchor: [2, 3], pages: ['orc-0'], animations: { idle: { frames: 1, fps: 1, loop: true, directions: { 0: ['a'] } } } } },
    },
  });
  expect(load.atlas).not.toHaveBeenCalled();
  expect(files).toHaveLength(1);
  files[0].load();
  const strips = [2, 0].map(y => ({ y, bitmap: { close: vi.fn() } }));
  FakeWorker.last.onmessage!({ data: { id: FakeWorker.last.sent[0].id, ok: true, width: 8, height: 4, strips } });
  expect(load.nextFile).not.toHaveBeenCalled();
  events.emit('step');
  await vi.waitFor(() => expect(load.nextFile).toHaveBeenCalledWith(files[0], true));
  expect(gl.texSubImage2D).toHaveBeenCalledTimes(2);
  expect(textures).toContain('orc-0');
  art.ready();
  expect(events.listenerCount('step')).toBe(0);
});

it('tests clicks against the mirrored picture', () => {
  const sprite = { originX: 0, originY: 0, depth: 0, alpha: 1, setFlipX: vi.fn(), setTexture() {}, setOrigin() {}, setPosition() {}, setDepth() {}, setAlpha() {}, setTint() {}, setScale() {}, setVisible() {} };
  // Only the pixel column 2 is solid, on a canvas of 8 with its anchor in the middle.
  const textures = { exists: () => true, get: () => ({}), getPixelAlpha: (x: number) => x === 2 ? 255 : 0 };
  const art = new ArtRuntime({ textures, add: { image: () => sprite }, cameras: { main: { zoom: 1 } } } as unknown as Phaser.Scene);
  art.manifest = { schemaVersion: 1, atlases: [], assets: { ore: { kind: 'environment', width: 8, height: 8, anchor: [4, 6], image: 'x' } } };
  const solid = () => [...Array(8)].map((_, i) => art.contains('r', 100 - 4 + i + 0.5, 98)).indexOf(true);
  art.environment('r', 'ore', 100, 100, true, {});
  expect(solid()).toBe(2);
  art.environment('r', 'ore', 100, 100, true, { flip: true });
  expect(sprite.setFlipX).toHaveBeenLastCalledWith(true);
  expect(solid()).toBe(5);
});

it('limits building life to its budget and gives every faction some', () => {
  const sprites = { addPuff: vi.fn(), addBubble: vi.fn() }, ambience = new Ambience(sprites as unknown as SceneSprites, false);
  for (const faction of ['orc', 'fairy', 'dwarf', 'undead', 'tideborn', 'automata']) expect(BUILDING_LIFE[`${faction}-barracks`]).toBeDefined();
  ambience.advance(2);
  for (const _ of [1, 2]) {
    sprites.addPuff.mockClear();
    ambience.begin();
    for (let id = 0; id < 60; id++) ambience.building(id, 'fairy-hq', 0, 0);
    expect(sprites.addPuff.mock.calls.length).toBeGreaterThan(60);
    expect(sprites.addPuff.mock.calls.length).toBeLessThanOrEqual(96);
  }
  expect(sprites.addPuff.mock.calls.every(([x, y]) => Math.abs(x) <= 76 && Math.abs(y + 76) <= 58)).toBe(true);
});

function ground() {
  const surfaces: { width: number; visible: boolean; draws: number }[] = [];
  const renderTexture = (_x: number, _y: number, width: number) => {
    const surface = { width, visible: true, draws: 0, draw() { this.draws++; return this; }, render() {}, destroy() {}, setOrigin() { return this; }, setDepth() { return this; }, setScale() { return this; }, setPosition() { return this; }, setVisible(v: boolean) { this.visible = v; return this; } };
    surfaces.push(surface);
    return surface;
  };
  const shader = { setOrigin() { return this; }, setTextures() {}, setPosition() { return this; }, setSize() { return this; }, setUniform() {}, destroy() {} };
  const canvas = { getContext: () => ({ createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData() {} }), refresh() {}, setFilter() {} };
  const scene = {
    textures: { exists: () => true, get: () => canvas, createCanvas: () => canvas, remove() {} },
    game: { renderer: { type: 2, getMaxTextureSize: () => 8192 } }, make: { shader: () => shader }, add: { renderTexture },
  } as unknown as Phaser.Scene;
  return { surfaces, painter: new TerrainPainter(scene, 0, 0) };
}

it('repaints the visible ground at twice the resolution, a little per frame and within its memory limit', () => {
  const { surfaces, painter } = ground(), state = createGame('orcs', 4127, 'fairies');
  expect(painter.paint(state, 0)).toBe(true);
  const base = surfaces.length, patches = () => surfaces.slice(base), look = (left: number, top: number) => ({ left, top, right: left + 1600, bottom: top + 900 });
  painter.focus(look(-800, 300), 1);
  expect(patches()).toHaveLength(0);
  painter.focus(look(-800, 300), 2);
  expect(patches().length).toBeLessThanOrEqual(2);
  for (let i = 0; i < 40; i++) painter.focus(look(-800, 300), 2);
  const settled = patches().length;
  expect(settled).toBeGreaterThan(5);
  painter.focus(look(-800, 300), 2);
  expect(patches()).toHaveLength(settled);
  // Wandering over the map reuses the oldest surfaces.
  for (let x = -1500; x < 1500; x += 50) for (let y = 0; y < 1500; y += 400) painter.focus(look(x, y), 2);
  expect(patches().length).toBeLessThanOrEqual(24);
  // Not a power of two, which Phaser would repeat at the edges.
  expect(patches().every(patch => Math.log2(patch.width) % 1 !== 0)).toBe(true);
  painter.focus(look(0, 0), 1);
  expect(patches().every(patch => !patch.visible)).toBe(true);
});

it('keeps sharp ground through online frames and repaints only what is on screen', () => {
  const { surfaces, painter } = ground(), state = createGame('orcs', 4127, 'undead'), view = { left: -800, right: 800, top: 300, bottom: 1200 };
  const hidden = new Set([1 as const]), start = state.starts[1];
  state.starts[1] = { x: state.width / 2, y: state.height / 2 };
  painter.paint(state, 0, hidden);
  const base = surfaces.length, drawn = () => surfaces.reduce((sum, surface) => sum + surface.draws, 0);
  for (let i = 0; i < 40; i++) painter.focus(view, 2);
  const settled = surfaces.length, before = drawn();
  // A new array with the same terrain, and a rival's start that is only a placeholder.
  state.terrain = [...state.terrain];
  expect(painter.patch(state, 0, hidden)).toBe(true);
  expect(drawn()).toBe(before);
  // Seeing the rival's base dresses the ground there once. It stays dressed when the base is hidden again.
  state.starts[1] = start;
  painter.patch(state, 0);
  const seen = drawn();
  expect(seen).toBeGreaterThan(before);
  state.starts[1] = { x: state.width / 2, y: state.height / 2 };
  painter.patch(state, 0, hidden);
  expect(drawn()).toBe(seen);
  // While zoomed out, a change drops the patches it touches, and their surfaces are used again.
  painter.focus(view, 1);
  const close = surfaces.slice(base).reduce((sum, surface) => sum + surface.draws, 0);
  state.terrain = state.terrain.map(() => 'sand' as const);
  painter.patch(state, 0, hidden);
  expect(surfaces.slice(base).reduce((sum, surface) => sum + surface.draws, 0)).toBe(close);
  for (let i = 0; i < 40; i++) painter.focus(view, 2);
  expect(surfaces).toHaveLength(settled);
});

it('sharpens all of a very large screen, or none of it', () => {
  const { surfaces, painter } = ground();
  painter.paint(createGame('orcs', 4127, 'fairies', { mapSize: 'huge' }), 0);
  const base = surfaces.length, look = (width: number, height: number) => { for (let i = 0; i < 60; i++) painter.focus({ left: -width / 2, right: width / 2, top: 800, bottom: 800 + height }, 2); };
  look(4200, 2600);
  expect(surfaces).toHaveLength(base);
  look(2560, 1440);
  expect(surfaces.length - base).toBeGreaterThan(12);
  expect(surfaces.length - base).toBeLessThanOrEqual(40);
});
