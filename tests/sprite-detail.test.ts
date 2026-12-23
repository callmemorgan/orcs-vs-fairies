import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type Phaser from 'phaser';
import ArtRuntime from '../src/game/ArtRuntime';
import SpriteDetail, { type DetailGrid } from '../src/game/SpriteDetail';

vi.mock('phaser', () => ({ default: { Loader: { Events: { COMPLETE: 'complete' } } } }));

const images: TestImage[] = [];
class TestImage {
  src = '';
  naturalWidth = 40;
  naturalHeight = 26;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  removeAttribute() { this.src = ''; }
  constructor() { images.push(this); }
}
const grid = (name: string, type = 'avif'): DetailGrid => ({
  image: '/assets/detail/' + name + '.' + type, cols: 2, x: 4, y: 8, w: 20, h: 26,
});
const frames = (name: string) => [name + '/idle/0/0', name + '/walk/0/0'];
const pageBytes = 40 * 26 * 4;

function setup(limit = 2 * pageBytes) {
  const setTrim = vi.fn();
  const add = vi.fn(() => ({ setTrim }));
  const textures = {
    addImage: vi.fn(() => ({ add })),
    get: vi.fn(() => ({})),
    remove: vi.fn(),
    exists: vi.fn(() => true),
    getPixelAlpha: vi.fn(() => 200),
  };
  const detail = new SpriteDetail(textures as unknown as Phaser.Textures.TextureManager, limit);
  for (const id of ['a', 'b', 'c', 'd']) detail.register(grid(id), 24, 32, frames(id));
  const draw = (zoom: number, ...ids: string[]) => {
    detail.begin(zoom);
    const visible = ids.map(id => detail.resolve(frames(id)[0]));
    detail.end();
    return visible;
  };
  return { detail, textures, add, setTrim, draw };
}

beforeEach(() => {
  images.length = 0;
  vi.stubGlobal('Image', TestImage);
  vi.stubGlobal('navigator', {});
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('optional close-up sheets', () => {
  it('stays at native size during normal play and preserves clip order and trim on zoom', () => {
    const { detail, draw, add, setTrim } = setup();
    draw(1, 'a');
    draw(1.2, 'a');
    draw(1.8);
    expect(images).toHaveLength(0);
    expect(draw(1.8, 'a', 'a')).toEqual([undefined, undefined]);
    expect(images.map(i => i.src)).toEqual(['/assets/detail/a.avif']);
    images[0].onload!();
    expect(add.mock.calls).toEqual([['a/idle/0/0', 0, 0, 0, 20, 26], ['a/walk/0/0', 0, 20, 0, 20, 26]]);
    expect(setTrim).toHaveBeenCalledWith(48, 64, 4, 8, 20, 26);
    expect(draw(1.17, 'a')[0]).toBe('detail:/assets/detail/a.avif');
    expect(detail.resolve('a/walk/0/0')).toBe('detail:/assets/detail/a.avif');
    expect(draw(1, 'a')[0]).toBeUndefined();
    expect(draw(1.8, 'a')[0]).toBeDefined();
    expect(images).toHaveLength(1);
  });

  it('skips cropped poses outside the camera even when they are retained by the sprite pool', () => {
    const { detail } = setup();
    const view = { left: 0, top: 0, width: 100, height: 60, right: 100, bottom: 60 } as Phaser.Geom.Rectangle;
    detail.begin(2, view);
    detail.resolve(frames('a')[0], 101, 0);
    detail.resolve(frames('b')[0], 0, -20);
    detail.resolve(frames('c')[0], -10, 17);
    detail.resolve(frames('d')[0], 0, 54, 2);
    detail.end();
    expect(images.map(i => i.src)).toEqual(['/assets/detail/c.avif']);
  });

  it('counts in-flight bytes, pins visible art and never cycles through an over-budget crowd', () => {
    const { detail, draw, textures } = setup();
    draw(2, 'a', 'b', 'c');
    expect(images).toHaveLength(2);
    expect(detail.decodedMiB * 1048576).toBe(2 * pageBytes);
    images[1].onload!();
    images[0].onload!();
    for (let i = 0; i < 6; i++) draw(2, 'c', 'a', 'b');
    expect(textures.remove).not.toHaveBeenCalled();
    expect(images).toHaveLength(2);
    draw(2, 'c', 'b');
    expect(textures.remove).toHaveBeenCalledExactlyOnceWith('detail:/assets/detail/a.avif');
    expect(images[2].src).toBe('/assets/detail/c.avif');
    detail.clear();
    expect(detail.decodedMiB).toBe(0);
    expect(images[2].onload).toBeNull();
    expect(images[2].src).toBe('');
    expect(textures.remove).toHaveBeenCalledTimes(2);
  });

  it('tolerates malformed metadata, bad dimensions, network errors and data saver', () => {
    const { detail, draw, textures } = setup(8 * pageBytes);
    detail.register({ ...grid('x'), cols: 0 }, 24, 32, frames('x'));
    detail.register({ ...grid('y'), image: 'https://invalid.example/a.webp' }, 24, 32, frames('y'));
    detail.register({ ...grid('z'), x: 48 }, 24, 32, frames('z'));
    draw(2, 'x', 'y', 'z');
    expect(images).toHaveLength(0);
    vi.stubGlobal('navigator', { connection: { saveData: true } });
    draw(2, 'a');
    expect(images).toHaveLength(0);
    vi.stubGlobal('navigator', {});
    draw(2, 'a', 'b', 'c');
    expect(images).toHaveLength(2);
    images[0].onerror!();
    images[1].naturalWidth--;
    images[1].onload!();
    expect(textures.addImage).not.toHaveBeenCalled();
    expect(detail.decodedMiB).toBe(0);
    expect(draw(2, 'a', 'b', 'c')).toEqual([undefined, undefined, undefined]);
    expect(images.map(i => i.src)).toEqual(['a', 'b', 'c'].map(id => grid(id).image));
    textures.addImage.mockImplementationOnce(() => { throw new Error('Texture allocation failed'); });
    images[2].onload!();
    draw(2, 'a', 'b', 'c');
    expect(images).toHaveLength(3);
    expect(detail.decodedMiB).toBe(0);
  });
});

it('keeps click masks, overhead markers, tint and size stable while switching and pooling', () => {
  const { textures } = setup();
  const data = { schemaVersion: 1, atlases: [], assets: {
    fire: { kind: 'environment', width: 24, height: 32, anchor: [12, 24], visualTop: 5,
      image: '/assets/fire.webp', frames: 2, fps: 4, detail: [grid('fire', 'webp')] },
  } };
  const sprite = {
    x: 84, y: 96, originX: .5, originY: .5,
    setOrigin: vi.fn(), setTexture: vi.fn(), setScale: vi.fn(), setDepth: vi.fn(),
    setVisible: vi.fn(), setActive: vi.fn(), setTint: vi.fn(), setAlpha: vi.fn(), destroy: vi.fn(),
  };
  const camera = { zoom: 1 };
  const scene = {
    cache: { json: { get: () => data } }, cameras: { main: camera }, textures,
    add: { image: vi.fn(() => sprite) }, load: { off: vi.fn() },
  };
  const art = new ArtRuntime(scene as unknown as Phaser.Scene);
  art.preload([]);
  const draw = (visible: boolean, key = 'field') => {
    art.begin();
    art.environment(key, 'fire', 84, 96, visible, { time: .3, scale: 1.5, tint: 0xbb6622 });
    art.end();
  };
  const check = () => {
    expect(art.top('field')).toBe(96 + (5 - 24) * 1.5);
    expect(art.contains('field', 81, 90)).toBe(true);
    expect(textures.getPixelAlpha).toHaveBeenLastCalledWith(10, 20, 'env:fire', '1');
    expect(art.contains('field', 65, 96)).toBe(false);
  };
  draw(true);
  check();
  camera.zoom = 1.8;
  draw(false);
  expect(images).toHaveLength(0);
  draw(true);
  images[0].onload!();
  draw(true);
  check();
  expect(sprite.setScale).toHaveBeenLastCalledWith(.75);
  expect(sprite.setTexture).toHaveBeenLastCalledWith('detail:/assets/detail/fire.webp', '1');
  expect(sprite.setTint).toHaveBeenCalledExactlyOnceWith(0xbb6622);
  draw(false);
  expect(art.contains('field', 81, 90)).toBe(false);
  expect(sprite.setTexture).toHaveBeenLastCalledWith('env:fire', '1');
  draw(true);
  art.begin();
  art.end();
  camera.zoom = 1;
  draw(true, 'replacement');
  expect(scene.add.image).toHaveBeenCalledTimes(1);
  expect(sprite.setScale).toHaveBeenLastCalledWith(1.5);
  expect(sprite.setTexture).toHaveBeenLastCalledWith('env:fire', '1');
  art.dispose();
  expect(textures.remove).toHaveBeenCalledExactlyOnceWith('detail:/assets/detail/fire.webp');
});
