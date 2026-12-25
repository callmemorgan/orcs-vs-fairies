// @vitest-environment happy-dom
import EventEmitter from 'eventemitter3';
import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import type Phaser from 'phaser';
import ArtRuntime from '../src/game/ArtRuntime';
import { builtOver } from '../src/game/Scenery';

const masks = vi.hoisted(() => ({ ready: true }));
vi.mock('phaser', () => ({ default: { Loader: { Events: { COMPLETE: 'complete' } }, Renderer: { Events: {}, WebGL: { WebGLRenderer: class {} } } } }));
vi.mock('../src/game/AtlasStream', () => ({ streamAtlas: () => new Promise(() => {}) }));
vi.mock('../src/game/TextureStream', () => ({ TextureStream: { create: () => ({
  pump() {}, restart() {}, dispose() {}, load() {},
  loadMask: (_url: string, done: (mask: unknown) => void) => done(masks.ready ? { solid: () => true } : null),
}) } }));

// Close-up pictures are not part of this test.
vi.stubGlobal('Image', undefined);

const manifest = JSON.parse(readFileSync('public/assets/manifest.json', 'utf8'));

/** A forest map whose unit is far taller than wide, with its tree in front. */
function glade() {
  const sheets = new Map<string, object>(), alphas: number[] = [];
  const add = (key: string) => {
    const names = new Set<string>();
    sheets.set(key, { source: [], getFrameNames: () => [...names], has: (name: string) => names.has(name), add: (name: string) => { names.add(name); return { setTrim() {} }; } });
  };
  const load = Object.assign(new EventEmitter(), { json() {}, svg: add, atlas: add, spritesheet: add, image: add, start() {}, isLoading: () => true });
  const image = () => {
    const sprite: Record<string, unknown> = { originX: 0, originY: 0, depth: 0, alpha: 1 };
    for (const name of ['setTexture', 'setOrigin', 'setPosition', 'setDepth', 'setTint', 'setScale', 'setFlipX', 'setRotation', 'setVisible', 'setActive', 'destroy']) sprite[name] = () => sprite;
    sprite.setAlpha = (alpha: number) => { alphas.push(alpha); return sprite; };
    return sprite;
  };
  const scene = {
    load, cache: { json: { get: () => undefined } }, add: { image }, game: { renderer: { on() {}, off() {} } },
    textures: {
      exists: (key: string) => sheets.has(key), get: (key: string) => sheets.get(key), remove() {},
      getFrame: () => ({ x: 0, y: 0, cutX: 0, cutY: 0, cutWidth: 512, cutHeight: 512 }), getPixelAlpha: () => 255,
    },
  } as unknown as Phaser.Scene;
  const art = new ArtRuntime(scene);
  art.preload(['orcs', 'fairies'], undefined, { manifest, deferSupplemental: true, immediateIds: new Set(), scenery: ['forest', 'cavern'] });
  art.ready();
  art.loadDeferred();
  load.emit('filecomplete-image-scenery:cavern');
  /** One frame with a tree or its stump, and a fake unit made of scenery behind it. */
  const frame = (seconds: number, tree = 'cavern-gloomwood') => {
    art.begin(seconds);
    art.environment('entity:7', 'cavern-sporewood', 100, 90);
    art.environment('resource:1', tree, 100, 100);
    if (tree === 'cavern-gloomwood') art.lean('resource:1', 0);
    art.end();
  };
  return { art, frame, alphas, load };
}

it('fades a tree in front of a unit and brings it back, without a silhouette', () => {
  const { art, frame, alphas } = glade();
  frame(0.02);
  expect(art.covered([7])).toEqual([7]);
  art.veilTrees([7]);
  expect(art.covered([7])).toEqual([]);
  frame(0.05);
  expect(alphas.at(-1)).toBeLessThan(1);
  expect(alphas.at(-1)).toBeGreaterThan(0.3);
  for (let i = 0; i < 9; i++) frame(0.05);
  expect(alphas.at(-1)).toBeCloseTo(0.3);
  art.veilTrees([]);
  for (let i = 0; i < 9; i++) frame(0.05);
  expect(alphas.at(-1)).toBe(1);
  // With reduced motion there is nothing in between.
  art.veilTrees([7], true);
  alphas.length = 0;
  frame(0.001);
  expect(alphas).toEqual([0.3]);
  // A stump hides nobody.
  frame(0.02, 'cavern-stump');
  art.veilTrees([7], true);
  frame(0.02, 'cavern-stump');
  expect(alphas.at(-1)).toBe(1);
  art.dispose();
});

it('fades and lists a snowed tree like the ordinary one', () => {
  const { art, alphas, load } = glade(), arrived = vi.fn();
  // The player switches the festival on during the match.
  art.requestSnowed('forest', arrived);
  load.emit('filecomplete-image-terrain-snowed');
  load.emit('filecomplete-image-scenery:forest-snowed');
  expect(arrived).toHaveBeenCalledTimes(1);
  const frame = (seconds: number) => {
    art.begin(seconds);
    art.environment('entity:7', 'forest-spruce', 100, 90);
    expect(art.environment('resource:1', 'snowed-forest-spruce', 100, 100)).toBe(true);
    art.lean('resource:1', 0);
    art.end();
  };
  expect([art.hasEnvironment('snowed-forest-cedar'), art.hasEnvironment('snowed-marsh-willow'), art.hasEnvironment('snowed-cavern-sporewood')]).toEqual([true, false, false]);
  frame(0.02);
  art.veilTrees([7], true);
  frame(0.02);
  expect(alphas.at(-1)).toBeCloseTo(0.3);
  // A festival tree fades by its own reckoning.
  art.begin(0);
  art.environment('festival:tree:1', 'forest-spruce', 300, 300, true, { alpha: 0.5 });
  art.end();
  expect(alphas.at(-1)).toBe(0.5);
  art.dispose();
});

it('keeps trees solid and leaves the silhouette when no hit mask could be made', () => {
  masks.ready = false;
  const { art, frame, alphas } = glade();
  frame(0.02);
  art.veilTrees([7], true);
  frame(0.02);
  expect(alphas).toEqual([]);
  expect(art.covered([7])).toEqual([7]);
  art.dispose();
});

it('clears stumps and split stone under a building that stands on them', () => {
  const size = () => 3, hall = { x: 20, y: 20, hp: 100, kind: 'building' };
  expect(builtOver({ x: 21.5, y: 21.5 }, [hall], size)).toBe(true);
  expect(builtOver({ x: 23, y: 20 }, [hall], size)).toBe(false);
  expect(builtOver({ x: 20, y: 20 }, [{ ...hall, hp: 0 }, { ...hall, kind: 'unit' }], size)).toBe(false);
});
