// @vitest-environment happy-dom
import type Phaser from 'phaser';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { streamAtlas } from '../src/game/AtlasStream';

const atlas = { key: 'orc-2', image: '/assets/orc-2.avif', data: '/assets/orc-2.json' };
const bitmap = { close: vi.fn() };

/** Loads at once, like a picture that is already in memory. */
class StubImage {
  onload?: () => void;
  set src(_url: string) { queueMicrotask(() => this.onload?.()); }
}

function createTextures(gl: object | null) {
  const uploaded: unknown[] = [];
  const source = { source: undefined as unknown, image: undefined as unknown, glTexture: { pixels: undefined as unknown } };
  const addAtlasJSONHash = vi.fn((_key: string, picture: unknown) => {
    uploaded.push(picture);
    source.source = source.image = source.glTexture.pixels = picture;
    return { source: [source] };
  });
  return { uploaded, source, textures: { game: { renderer: { gl } }, addAtlasJSONHash } as unknown as Phaser.Textures.TextureManager };
}

beforeEach(() => {
  bitmap.close.mockClear();
  vi.stubGlobal('Image', StubImage);
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{"frames":{}}')));
  vi.stubGlobal('createImageBitmap', vi.fn(async () => bitmap));
});
afterEach(() => vi.unstubAllGlobals());

it('uploads a decoded bitmap, then keeps only the compressed picture', async () => {
  const { textures, uploaded, source } = createTextures({});
  await streamAtlas(textures, atlas, new AbortController().signal);
  expect(uploaded).toEqual([bitmap]);
  expect(createImageBitmap).toHaveBeenCalledWith(expect.anything(), { imageOrientation: 'flipY', premultiplyAlpha: 'premultiply' });
  for (const kept of [source.source, source.image, source.glTexture.pixels]) expect(kept).toBeInstanceOf(StubImage);
  expect(bitmap.close).toHaveBeenCalledOnce();
});

it('uses the plain picture without WebGL, or when the browser cannot make a bitmap', async () => {
  const canvas = createTextures(null);
  await streamAtlas(canvas.textures, atlas, new AbortController().signal);
  expect(createImageBitmap).not.toHaveBeenCalled();
  expect(canvas.uploaded[0]).toBeInstanceOf(StubImage);

  vi.mocked(createImageBitmap).mockRejectedValue(new Error('unsupported'));
  const webgl = createTextures({});
  await streamAtlas(webgl.textures, atlas, new AbortController().signal);
  expect(webgl.uploaded[0]).toBeInstanceOf(StubImage);
});

it('adds nothing when the match ends during decoding or the server refuses the file', async () => {
  const { textures, uploaded } = createTextures({}), match = new AbortController();
  vi.mocked(createImageBitmap).mockImplementation(async () => { match.abort(); return bitmap as never; });
  await expect(streamAtlas(textures, atlas, match.signal)).rejects.toThrow();
  expect(bitmap.close).toHaveBeenCalledOnce();
  vi.mocked(fetch).mockImplementation(async () => new Response('', { status: 404 }));
  await expect(streamAtlas(textures, atlas, new AbortController().signal)).rejects.toThrow('answered 404');
  expect(uploaded).toEqual([]);
});
