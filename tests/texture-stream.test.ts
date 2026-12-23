import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type Phaser from 'phaser';
import { HitMask, TextureStream } from '../src/game/TextureStream';

class FakeWorker {
  static last: FakeWorker;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: (() => void) | null = null;
  sent: { id: number; url: string; mask: boolean; pixels: boolean }[] = [];
  terminate = vi.fn();
  constructor() { FakeWorker.last = this; }
  postMessage(message: FakeWorker['sent'][number]) { this.sent.push(message); }
  reply(data: object) { this.onmessage!({ data }); }
}

function setup() {
  let lost = false;
  const gl = { LINEAR: 1, CLAMP_TO_EDGE: 2, RGBA: 3, TEXTURE_2D: 4, UNSIGNED_BYTE: 5, isContextLost: () => lost, texSubImage2D: vi.fn() };
  const renderer = {
    gl, glTextureUnits: { bind: vi.fn() }, glWrapper: { updateTexturing: vi.fn() }, deleteTexture: vi.fn(),
    createTexture2D: vi.fn((..._args: unknown[]) => ({ width: 8, height: 6 })),
  };
  const stream = TextureStream.create({ game: { renderer } } as unknown as Phaser.Scene)!;
  const strips = (...rows: number[]) => rows.map(y => ({ y, bitmap: { close: vi.fn() } }));
  return { gl, renderer, stream, strips, loseContext: (value: boolean) => { lost = value; } };
}

beforeEach(() => {
  vi.stubGlobal('Worker', FakeWorker);
  vi.stubGlobal('OffscreenCanvas', class {});
  vi.stubGlobal('createImageBitmap', () => {});
  vi.stubGlobal('location', { href: 'https://game.example/play' });
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('background texture uploads', () => {
  it('spreads the strips of a sheet over frames and hands it over when complete', () => {
    const { gl, stream, strips } = setup(), done = vi.fn(), cut = strips(4, 2, 0);
    // Every upload seems to take five milliseconds, which is over the frame budget.
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now += 5);
    stream.load('/assets/orc-0.avif', true, done);
    expect(FakeWorker.last.sent[0]).toMatchObject({ url: 'https://game.example/assets/orc-0.avif', mask: true, pixels: true });
    stream.pump();
    expect(gl.texSubImage2D).not.toHaveBeenCalled();
    FakeWorker.last.reply({ id: 1, ok: true, width: 8, height: 6, strips: cut, mask: new Uint8Array([0b100, 0, 0, 0, 0, 0]) });
    for (const uploads of [1, 2, 3]) {
      expect(done).not.toHaveBeenCalled();
      stream.pump();
      expect(gl.texSubImage2D).toHaveBeenCalledTimes(uploads);
    }
    stream.pump();
    expect(gl.texSubImage2D.mock.calls.map(call => call[3])).toEqual([4, 2, 0]);
    expect(cut.every(strip => strip.bitmap.close.mock.calls.length === 1)).toBe(true);
    const mask: HitMask = done.mock.calls[0][0].mask;
    expect([mask.solid(2, 0), mask.solid(3, 0), mask.solid(2, 1)]).toEqual([true, false, false]);
  });

  it('waits while the graphics context is lost', () => {
    const { gl, stream, strips, loseContext } = setup();
    stream.load('/assets/a.avif', false, vi.fn());
    FakeWorker.last.reply({ id: 1, ok: true, width: 8, height: 6, strips: strips(0) });
    loseContext(true);
    stream.pump();
    expect(gl.texSubImage2D).not.toHaveBeenCalled();
    loseContext(false);
    stream.pump();
    expect(gl.texSubImage2D).toHaveBeenCalledOnce();
  });

  it('starts a half uploaded sheet again after a lost context', () => {
    const { gl, renderer, stream, strips } = setup(), done = vi.fn(), first = strips(3, 0), waiting = first[1].bitmap;
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now += 5);
    stream.load('/assets/a.avif', false, done);
    FakeWorker.last.reply({ id: 1, ok: true, width: 8, height: 6, strips: first });
    stream.pump();
    stream.restart();
    expect(waiting.close).toHaveBeenCalledOnce();
    expect(FakeWorker.last.sent).toHaveLength(2);
    expect(FakeWorker.last.sent[1]).toEqual(FakeWorker.last.sent[0]);
    stream.pump();
    expect(done).not.toHaveBeenCalled();
    FakeWorker.last.reply({ id: 1, ok: true, width: 8, height: 6, strips: strips(3, 0) });
    for (let i = 0; i < 3; i++) stream.pump();
    expect(gl.texSubImage2D.mock.calls.map(call => call[3])).toEqual([3, 3, 0]);
    expect(renderer.createTexture2D).toHaveBeenCalledOnce();
    expect(done).toHaveBeenCalledOnce();
  });

  it('reports failures so that callers can use the ordinary loader', () => {
    const { stream } = setup(), first = vi.fn(), second = vi.fn(), third = vi.fn();
    stream.load('/assets/a.avif', false, first);
    FakeWorker.last.reply({ id: 1, ok: false });
    expect(first).toHaveBeenCalledWith(null);
    stream.load('/assets/b.avif', false, second);
    FakeWorker.last.onerror!();
    expect(second).toHaveBeenCalledWith(null);
    stream.load('/assets/c.avif', false, third);
    expect(third).toHaveBeenCalledWith(null);
  });

  it('works out a mask without touching the GPU, and frees unfinished textures on disposal', () => {
    const { renderer, stream, strips } = setup(), done = vi.fn(), cut = strips(3, 0);
    stream.loadMask('/assets/a.avif', done);
    FakeWorker.last.reply({ id: 1, ok: true, width: 8, height: 1, strips: [], mask: new Uint8Array([1]) });
    expect(done.mock.calls[0][0].solid(0, 0)).toBe(true);
    expect(renderer.createTexture2D).not.toHaveBeenCalled();
    stream.load('/assets/b.avif', false, done);
    FakeWorker.last.reply({ id: 2, ok: true, width: 8, height: 6, strips: cut });
    stream.dispose();
    expect(renderer.deleteTexture).toHaveBeenCalledOnce();
    expect(cut.every(strip => strip.bitmap.close.mock.calls.length === 1)).toBe(true);
    expect(done).toHaveBeenCalledOnce();
  });
});
