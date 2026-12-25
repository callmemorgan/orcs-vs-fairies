// @vitest-environment happy-dom
import EventEmitter from 'eventemitter3';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type Phaser from 'phaser';
import ArtRuntime from '../src/game/ArtRuntime';
import { wantedArtIds } from '../src/game/ArtDemand';
import { createGame } from '../src/core/simulation';
import type { Entity } from '../src/core/types';
import { mountShell } from '../src/ui/Hud';

const stream = vi.hoisted(() => ({ atlas: vi.fn() }));
vi.mock('../src/game/AtlasStream', () => ({ streamAtlas: stream.atlas }));
vi.mock('phaser', () => ({
  default: {
    Loader: { Events: { COMPLETE: 'complete' } },
    Renderer: { WebGL: { WebGLRenderer: class {} } },
  },
}));

const readJson = (path: string) => JSON.parse(readFileSync('public' + path, 'utf8'));
const manifest = readJson('/assets/manifest.json');

describe('remote-friendly asset loading', () => {
  const images: { src: string }[] = [];
  class StubImage {
    src = '';
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    removeAttribute() { this.src = ''; }
    constructor() { images.push(this); }
  }

  beforeEach(() => {
    stream.atlas.mockReset();
    images.length = 0;
    vi.stubGlobal('Image', StubImage);
    vi.stubGlobal('navigator', {});
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    document.body.replaceChildren();
  });

  function createHarness() {
    const textures = new Map<string, string[]>();
    const queuedAtlases: { key: string; image: string; data: string }[] = [];
    const emitter = new EventEmitter();
    const addAtlas = ({ key, data }: { key: string; data: string }) => textures.set(key, Object.keys(readJson(data).frames));
    const arriving: ((error?: Error) => void)[] = [];
    stream.atlas.mockImplementation((_textures, atlas) => {
      queuedAtlases.push(atlas);
      return new Promise<void>((resolve, reject) => arriving.push(error => {
        if (error) return reject(error);
        addAtlas(atlas);
        resolve();
      }));
    });
    const settle = async (error?: Error) => {
      arriving.splice(0).forEach(finish => finish(error));
      await new Promise(resolve => setTimeout(resolve));
    };
    const load = Object.assign(emitter, {
      json: vi.fn(),
      svg: vi.fn((key: string) => textures.set(key, [])),
      atlas: vi.fn((key: string, image: string, data: string) => {
        queuedAtlases.push({ key, image, data });
        addAtlas({ key, data });
      }),
      image: vi.fn((key: string) => textures.set(key, [])),
      spritesheet: vi.fn((key: string, url: string, config: { frameWidth: number }) => {
        const bytes = readFileSync('public' + url);
        // Lossless WebP stores the width, minus one, in 14 bits.
        const count = ((bytes.readUInt32LE(21) & 0x3fff) + 1) / config.frameWidth;
        textures.set(key, Array.from({ length: count }, (_, i) => String(i)));
      }),
      start: vi.fn(),
      isLoading: () => false,
    });
    let lastFrame = '';
    const sprite = {
      setTexture(_key: string, frame: string) { lastFrame = frame; },
      setOrigin() {}, setPosition() {}, setDepth() {}, setAlpha() {},
      setTint() {}, setScale() {}, setRotation: vi.fn(), setVisible: vi.fn().mockReturnThis(), setActive() {}, destroy() {},
    };
    const scene = {
      load,
      cameras: { main: { zoom: 2 } },
      cache: { json: { get: () => undefined } },
      textures: {
        exists: (key: string) => textures.has(key),
        get: (key: string) => ({
          source: [], getFrameNames: () => textures.get(key), has: (name: string) => !!textures.get(key)?.includes(name),
          add: (name: string) => { textures.get(key)!.push(name); return { setTrim() {} }; },
        }),
        remove: vi.fn(),
      },
      add: { image(_x: number, _y: number, key: string, frame: string) { sprite.setTexture(key, frame); return sprite; } },
    } as unknown as Phaser.Scene;
    return {
      scene,
      load,
      textures,
      queuedAtlases,
      /** The streamed sheets arrive, or fail with an error. */
      settle,
      sprite,
      lastFrame: () => lastFrame,
    };
  }

  it('uses AVIF atlases, skips manifest fetch when prefetched, defers retinue sheets until create(), and pauses 2x detail until deferred sheets arrive', async () => {
    const h = createHarness();
    const art = new ArtRuntime(h.scene);
    art.preload(['orcs', 'fairies'], undefined, {
      manifest,
      deferSupplemental: true,
      immediateIds: new Set(['orc-hq', 'orc-worker', 'fairy-hq', 'fairy-worker']),
    });
    expect(h.load.json).not.toHaveBeenCalled();
    expect(h.queuedAtlases.map(a => a.key).sort()).toEqual(['fairy-0', 'orc-0']);
    expect(h.queuedAtlases.every(a => a.image.endsWith('.avif'))).toBe(true);

    art.ready();
    expect(art.loaded).toBe(true);
    expect(h.textures.has('retinue-orcs-0')).toBe(false);
    expect(h.textures.has('retinue-shared-0')).toBe(false);

    // Start streaming deferred retinue atlases after match becomes playable
    art.loadDeferred();
    expect(h.queuedAtlases.map(a => a.key).sort()).toEqual([
      'fairy-0', 'fairy-1', 'fairy-2', 'fairy-3', 'orc-0', 'orc-1', 'orc-2', 'orc-3',
      'retinue-fairies-0', 'retinue-fairies-1', 'retinue-orcs-0', 'retinue-orcs-1', 'retinue-shared-0', 'retinue-shared-1',
    ]);

    // While deferred 1x sheets are in flight, 2x detail upgrades stay paused so they don't compete for bandwidth
    const state = createGame('orcs', 4127, 'fairies');
    const hq = state.entities.find(e => e.side === 0 && e.role === 'hq')!;
    art.begin();
    expect(art.entity(hq, state, 100, 100)).toBe(true);
    art.end();
    expect(images).toHaveLength(0);

    // Deferred sheets finish -> commander & creatures render and 2x detail resumes
    await h.settle();
    expect(art.creature(1, true, 120, 120, 0, 0)).toBe(true);
    expect(h.lastFrame()).toMatch(/^world-monster\/idle\/0\//);
    const commander = { ...hq, kind: 'unit', role: 'special', definitionId: 'core:orcs-commander', animation: 'idle', facing: 0 } as Entity;
    art.begin();
    expect(art.entity(commander, state, 140, 140)).toBe(true);
    art.end();
    expect(h.lastFrame()).toMatch(/^core:orcs-commander\/idle\/0\//);
    expect(images.length).toBeGreaterThan(0);

    art.dispose();
  });

  it('loads the trees and deposits of its own land, and the cavern after the start', () => {
    const h = createHarness(), art = new ArtRuntime(h.scene);
    const lands = () => h.load.image.mock.calls.map(([key]) => key).filter(key => key.startsWith('scenery:'));
    art.preload(['orcs', 'fairies'], undefined, { manifest, deferSupplemental: true, immediateIds: new Set(['orc-hq']), scenery: ['desert', 'cavern'] });
    expect(lands()).toEqual(['scenery:desert']);
    art.ready();
    expect(art.loaded).toBe(true);
    art.loadDeferred();
    expect(lands()).toEqual(['scenery:desert', 'scenery:cavern']);
    art.begin();
    // Until the names on the sheet are known, a deposit keeps its plain shape.
    expect(art.environment('resource:1', 'cavern-gloomwood', 40, 40)).toBe(false);
    h.load.emit('filecomplete-image-scenery:cavern');
    expect(art.environment('resource:1', 'cavern-gloomwood', 40, 40)).toBe(true);
    expect(h.lastFrame()).toBe('cavern-gloomwood');
    // A felled tree stops swaying, although its stump lies on the same sheet.
    art.environment('resource:2', 'desert-palm', 90, 90);
    art.lean('resource:2', 0.01);
    expect(h.sprite.setRotation).toHaveBeenLastCalledWith(0.01);
    art.environment('resource:2', 'desert-stump-palm', 90, 90);
    expect(h.lastFrame()).toBe('desert-stump-palm');
    expect(h.sprite.setRotation).toHaveBeenLastCalledWith(0);
    art.dispose();
  });

  it('loads a retinue sheet immediately during preload when one of its actors is already on the map', () => {
    const h = createHarness();
    const art = new ArtRuntime(h.scene);
    art.preload(['orcs', 'fairies'], undefined, {
      manifest,
      deferSupplemental: true,
      immediateIds: new Set(['orc-hq', 'fairy-hq', 'core:orcs-commander']),
    });
    expect(h.queuedAtlases.map(a => a.key).sort()).toEqual(['fairy-0', 'orc-0', 'retinue-orcs-1']);
    art.ready();
    expect(art.loaded).toBe(true);
  });

  it('starts with the visible faction and streams a rival that is still in the fog', async () => {
    const h = createHarness();
    const art = new ArtRuntime(h.scene);
    art.preload(['orcs', 'fairies'], undefined, { manifest, deferSupplemental: true, immediateIds: new Set(['orc-hq', 'orc-worker']) });
    expect(h.queuedAtlases.map(a => a.key)).toEqual(['orc-0']);
    art.ready();
    expect(art.loaded).toBe(true);

    art.loadDeferred();
    expect(h.queuedAtlases[1].key).toBe('fairy-0');
    const state = createGame('orcs', 4127, 'fairies');
    const rival = state.entities.find(e => e.side === 1 && e.role === 'hq')!;
    expect(art.entity(rival, state, 100, 100)).toBe(false);
    await h.settle();
    expect(art.entity(rival, state, 100, 100)).toBe(true);
    expect(art.loaded).toBe(true);
  });

  it('loads the sheets of a later age once a player reaches it, and keeps the rest out of memory', async () => {
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const h = createHarness(), state = createGame('orcs', 4127, 'fairies'), art = new ArtRuntime(h.scene);
    art.preload(['orcs', 'fairies'], undefined, {
      manifest, deferSupplemental: true, immediateIds: new Set(['orc-hq', 'orc-worker']), wantedIds: () => wantedArtIds(state),
    });
    art.ready();
    const pollArt = async () => {
      const before = new Set(h.textures.keys());
      now += 1000;
      art.begin();
      art.end();
      await h.settle();
      return [...h.textures.keys()].filter(key => !before.has(key));
    };
    art.loadDeferred();
    await h.settle();
    const opening = ['fairy-0', 'fairy-1', 'orc-0', 'orc-1', 'retinue-fairies-0', 'retinue-orcs-0', 'retinue-shared-0'];
    expect(h.queuedAtlases.map(a => a.key).sort()).toEqual(opening);
    expect(await pollArt()).toEqual([]);

    // A scenario or a captured engine can bring a unit in before its age.
    const barracks = { ...state.entities[0], id: 9001, queue: ['siege'] } as Entity;
    state.entities.push(barracks);
    expect(await pollArt()).toEqual(['orc-3']);
    state.players[1].upgrades.push('town-age');
    expect(await pollArt()).toEqual(['fairy-2', 'orc-2', 'retinue-fairies-1', 'retinue-orcs-1']);
    state.players[0].upgrades.push('citadel-age');
    expect(await pollArt()).toEqual(['fairy-3']);
    state.economy!.recruits.push({ producerId: 1, side: 0, readyAt: 1 });
    expect(await pollArt()).toEqual(['retinue-shared-1']);
    expect(art.loaded).toBe(true);
    vi.restoreAllMocks();
  });

  it('reports a sheet that fails to stream once, and tries again until it arrives', async () => {
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const h = createHarness();
    const art = new ArtRuntime(h.scene);
    art.preload(['orcs', 'fairies'], undefined, { manifest, deferSupplemental: true, immediateIds: new Set(['orc-hq']) });
    art.ready();
    const onFailed = vi.fn(), requests = () => stream.atlas.mock.calls.length;
    art.loadDeferred(onFailed);
    const firstTry = requests();
    await h.settle(new Error('offline'));
    expect(art.loaded).toBe(false);
    art.begin();
    expect(requests()).toBe(firstTry);
    now += 10_000;
    art.begin();
    expect(requests()).toBeGreaterThan(firstTry);
    await h.settle(new Error('offline'));
    now += 10_000;
    art.begin();
    await h.settle();
    expect(art.loaded).toBe(true);
    expect(onFailed).toHaveBeenCalledOnce();
    vi.restoreAllMocks();
  });

  it('keeps 2x detail while a later sheet streams', async () => {
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const h = createHarness(), state = createGame('orcs', 4127, 'fairies'), art = new ArtRuntime(h.scene);
    art.preload(['orcs', 'fairies'], undefined, {
      manifest, deferSupplemental: true, immediateIds: new Set(['orc-hq']), wantedIds: () => wantedArtIds(state),
    });
    art.ready();
    art.loadDeferred();
    await h.settle();
    state.players[0].upgrades.push('town-age');
    now += 1000;
    art.begin();
    art.entity(state.entities.find(e => e.side === 0 && e.role === 'hq')!, state, 100, 100);
    art.end();
    expect(h.textures.has('orc-2')).toBe(false);
    expect(images.length).toBeGreaterThan(0);
    art.dispose();
    vi.restoreAllMocks();
  });

  it('updates and resets the loading progress bar in the HUD overlay', () => {
    const root = document.createElement('div');
    document.body.append(root);
    const shell = mountShell(root, () => {});
    shell.showGame('orcs');
    const label = root.querySelector<HTMLElement>('#loading-label')!;
    const track = root.querySelector<HTMLElement>('.loading-track')!;
    const fill = root.querySelector<HTMLElement>('#loading-fill')!;
    expect(label.textContent).toBe('Preparing the battlefield…');
    expect(track.hidden).toBe(true);

    shell.setLoadingProgress(0, 'Loading game engine…');
    expect(label.textContent).toBe('Loading game engine…');
    expect(track.hidden).toBe(false);
    expect(fill.style.width).toBe('0%');

    shell.setLoadingProgress(0.46);
    expect(label.textContent).toBe('Preparing the battlefield… 46%');
    expect(fill.style.width).toBe('46%');

    shell.ready();
    expect(track.hidden).toBe(true);
    expect(label.textContent).toBe('Preparing the battlefield…');
    shell.destroy();
  });
});
