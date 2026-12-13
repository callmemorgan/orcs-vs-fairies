// @vitest-environment happy-dom
import EventEmitter from 'eventemitter3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import GameScene, { project } from '../src/game/GameScene';
import ArtRuntime from '../src/game/ArtRuntime';
import GameAudio from '../src/game/GameAudio';
import { FrameCollector } from '../src/qa/performance';
import { createGame, issueCommand, refreshVisibility } from '../src/core/simulation';

vi.mock('phaser', () => ({
  default: {
    Scene: class {},
    Math: { Vector2: class { x = 0; y = 0; }, Clamp: (value: number, min: number, max: number) => Math.max(min, Math.min(max, value)) },
    Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
    Renderer: { Events: { RESTORE_WEBGL: 'restorewebgl' }, WebGL: { WebGLRenderer: class {} } },
    Loader: { Events: { COMPLETE: 'complete' } },
  },
}));

function sceneHarness(cachedManifest?: unknown) {
  const state = createGame('orcs', 4127, 'fairies', { controllers: ['external', 'external'] });
  const scene = new GameScene({ state, onSelection: vi.fn(), onNotice: vi.fn() });
  const canvas = document.createElement('canvas');
  const events = new EventEmitter(), renderer = new EventEmitter();
  const load = Object.assign(new EventEmitter(), { svg: vi.fn(), json: vi.fn(), atlas: vi.fn(), image: vi.fn() });
  const camera = {
    height: 800, zoom: 1, scrollX: 0, scrollY: 0,
    setBackgroundColor: vi.fn().mockReturnThis(), setBounds: vi.fn().mockReturnThis(),
    setZoom: vi.fn().mockReturnThis(), centerOn: vi.fn().mockReturnThis(),
    getWorldPoint: (x: number, y: number) => ({ x, y }),
  };
  const pointer = { x: 0, y: 0 };
  const input = Object.assign(new EventEmitter(), { activePointer: pointer });
  const layers: { clear: ReturnType<typeof vi.fn> }[] = [];
  const graphics = () => {
    const layer = new Proxy({ visible: true } as Record<string, unknown>, {
      get(target, name: string) {
        return target[name] ??= vi.fn().mockReturnThis();
      },
    });
    layer.setVisible = vi.fn((visible: boolean) => { layer.visible = visible; return layer; });
    layers.push(layer as (typeof layers)[number]);
    return layer;
  };
  const texture = {
    setOrigin: vi.fn().mockReturnThis(), setDepth: vi.fn().mockReturnThis(),
    draw: vi.fn().mockReturnThis(), stamp: vi.fn().mockReturnThis(),
    render: vi.fn().mockReturnThis(), destroy: vi.fn(),
  };
  Object.assign(scene, {
    events, game: { canvas, renderer }, cameras: { main: camera }, input, load,
    cache: { json: { get: () => cachedManifest } }, textures: { exists: () => false },
    add: { graphics, renderTexture: vi.fn(() => texture) }, time: { now: 0 },
  });
  return { scene, state, events, renderer, load, layers, texture, canvas, input };
}

describe('scene rendering and lifecycle', () => {
  beforeEach(() => history.replaceState(null, '', '/?art=placeholder'));

  it('keeps the baked ground across live frames, pauses and selection changes', () => {
    const { scene, state, events, layers, texture } = sceneHarness();
    scene.preload();
    scene.create();
    const [ground,,actors,,fog] = layers;
    scene.update(0, 0);
    scene.update(16, 16);
    scene.paused = true;
    scene.selectEntities([state.entities.find(e=>e.side===0 && e.kind==='unit')!.id]);
    scene.update(32, 16);
    expect(ground.clear).toHaveBeenCalledTimes(2);
    expect(texture.render).toHaveBeenCalledOnce();
    expect(actors.clear).toHaveBeenCalled();
    expect(fog.clear).toHaveBeenCalledOnce();
    events.emit('shutdown');
  });

  it('clears pointer gestures on blur and on a pause transition', () => {
    const { scene, state, events, input } = sceneHarness();
    scene.preload();
    scene.create();
    const worker = state.entities.find(entity => entity.side === 0 && entity.role === 'worker');
    if (!worker) throw new Error('Missing fixture worker');
    const pointer = { ...project(worker.x, worker.y), id: 0, button: 0, middleButtonDown:()=>false, rightButtonDown:()=>false };
    input.emit('pointerdown', pointer);
    window.dispatchEvent(new Event('blur'));
    input.emit('pointerup', pointer);
    expect(scene.selected).toEqual([]);

    input.emit('pointerdown', pointer);
    scene.paused = true;
    scene.paused = false;
    input.emit('pointerup', pointer);
    expect(scene.selected).toEqual([]);

    input.emit('pointerdown', pointer);
    input.emit('pointerup', pointer);
    expect(scene.selected).toEqual([worker.id]);
    events.emit('destroy');
  });

  it('bakes and restores the ground, and releases DOM/audio resources on direct destruction', () => {
    const { scene, events, renderer, texture, canvas, layers } = sceneHarness();
    const remove = vi.spyOn(document, 'removeEventListener');
    scene.preload();
    scene.create();
    expect(texture.draw).toHaveBeenCalledWith(layers[0], expect.any(Number), 80);
    expect(texture.render).toHaveBeenCalledTimes(1);
    const contextMenu = () => new Event('contextmenu', { cancelable: true });
    expect(canvas.dispatchEvent(contextMenu())).toBe(false);

    renderer.emit('restorewebgl');
    expect(texture.render).toHaveBeenCalledTimes(2);
    expect(texture.destroy).toHaveBeenCalledTimes(1);
    events.emit('destroy');

    expect(canvas.dispatchEvent(contextMenu())).toBe(true);
    expect(texture.destroy).toHaveBeenCalledTimes(2);
    expect(renderer.listenerCount('restorewebgl')).toBe(0);
    expect(events.listenerCount('shutdown')).toBe(0);
    expect(remove).toHaveBeenCalledWith('pointerdown', expect.any(Function), true);
    remove.mockRestore();
  });

  it('retains the placeholder ground if render texture baking fails', () => {
    const { scene, events, texture, layers } = sceneHarness();
    texture.render.mockImplementationOnce(() => { throw new Error('Render target allocation failed'); });
    scene.preload();
    scene.create();
    expect(layers[0].clear).toHaveBeenCalledTimes(1);
    expect(texture.destroy).toHaveBeenCalledTimes(1);
    events.emit('destroy');
    expect(texture.destroy).toHaveBeenCalledTimes(1);
  });

  it('falls back safely for malformed cached art and removes pending manifest listeners', () => {
    history.replaceState(null, '', '/');
    const broken = sceneHarness({ schemaVersion: 1, assets: null, atlases: [] });
    broken.scene.preload();
    expect(broken.load.json).not.toHaveBeenCalled();
    broken.scene.create();
    expect(broken.scene.artStatus.loaded).toBe(false);
    expect(broken.texture.render).toHaveBeenCalledTimes(1);
    broken.events.emit('destroy');

    const pending = sceneHarness();
    pending.scene.preload();
    expect(pending.load.listenerCount('filecomplete-json-rts-manifest')).toBe(1);
    pending.events.emit('shutdown');
    expect(pending.load.listenerCount('filecomplete-json-rts-manifest')).toBe(0);
    expect(pending.events.listenerCount('destroy')).toBe(0);
  });

  it('patches dirty ground tiles in place without recreating the baked render texture', () => {
    const { scene, state, events, texture } = sceneHarness();
    scene.preload();
    scene.create();
    expect(scene.add.renderTexture).toHaveBeenCalledTimes(1);
    expect(texture.render).toHaveBeenCalledTimes(1);
    expect(texture.destroy).not.toHaveBeenCalled();

    const idx = 5 * state.width + 5;
    state.terrain[idx] = state.terrain[idx] === 'bridge' ? 'grass' : 'bridge';
    scene.update(16, 16);
    expect(scene.add.renderTexture).toHaveBeenCalledTimes(1);
    expect(texture.destroy).not.toHaveBeenCalled();
    expect(texture.render).toHaveBeenCalledTimes(2);

    // Unchanged terrain performs no extra ground draw or render.
    scene.update(32, 16);
    expect(texture.render).toHaveBeenCalledTimes(2);
    events.emit('destroy');
  });

  it('interpolates moving unit render coordinates between 20Hz simulation ticks and snaps on pause or teleport', () => {
    const { scene, state, events } = sceneHarness();
    scene.preload();
    scene.create();
    const worker = state.entities.find(entity => entity.side === 0 && entity.role === 'worker');
    if (!worker) throw new Error('Missing fixture worker');
    const startX = worker.x, startY = worker.y;
    expect(issueCommand(state, 0, { type: 'move', ids: [worker.id], x: startX + 4, y: startY })).toBe(true);

    // Advance one 50ms tick + 25ms remainder -> renderAlpha = 0.5.
    scene.update(75, 75);
    const mid = (scene as unknown as { renderCoords: Map<number, { x: number; y: number }> }).renderCoords.get(worker.id);
    expect(mid).toBeDefined();
    expect(worker.x).toBeGreaterThan(startX);
    expect(mid!.x).toBeGreaterThan(startX);
    expect(mid!.x).toBeLessThan(worker.x);

    // Pausing snaps rendered position to exact simulation state without lag.
    scene.paused = true;
    scene.update(90, 15);
    const paused = (scene as unknown as { renderCoords: Map<number, { x: number; y: number }> }).renderCoords.get(worker.id);
    expect(paused!.x).toBeCloseTo(worker.x, 6);
    expect(paused!.y).toBeCloseTo(worker.y, 6);
    events.emit('destroy');
  });
});

describe('audio lifecycle', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    globalThis.localStorage?.clear?.();
  });

  it('retries a failed resume and releases each voice even while suspended', async () => {
    const parameter = () => ({
      value: 0, setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(),
    });
    const oscillator = {
      frequency: parameter(), connect: vi.fn(), disconnect: vi.fn(), start: vi.fn(), stop: vi.fn(), onended: null,
    };
    const node = () => ({ gain: parameter(), connect: vi.fn(), disconnect: vi.fn() });
    const graph = {
      state: 'suspended', currentTime: 1, destination: {},
      resume: vi.fn().mockRejectedValueOnce(new Error('Gesture blocked')).mockImplementation(async () => { graph.state = 'running'; }),
      createGain: vi.fn(node), createAnalyser: vi.fn(() => ({ ...node(), getFloatTimeDomainData: vi.fn() })),
      createOscillator: vi.fn(() => oscillator), close: vi.fn().mockResolvedValue(undefined),
    };
    vi.stubGlobal('AudioContext', function () { return graph; });
    vi.stubGlobal('requestAnimationFrame', vi.fn(() => 17));
    const cancel = vi.fn();
    vi.stubGlobal('cancelAnimationFrame', cancel);
    const trustedInput = () => {
      const event = new Event('pointerdown');
      Object.defineProperty(event, 'isTrusted', { value: true });
      document.dispatchEvent(event);
    };
    const audio = new GameAudio();
    try {
      trustedInput();
      trustedInput();
      expect(graph.resume).toHaveBeenCalledTimes(1);
      await Promise.resolve();
      await Promise.resolve();
      trustedInput();
      expect(graph.resume).toHaveBeenCalledTimes(2);
      audio.play('selection');
      expect(audio.status.activeVoices).toBe(1);
      graph.state = 'suspended';
      audio.reset();
      expect(audio.status.activeVoices).toBe(0);
      expect(oscillator.disconnect).toHaveBeenCalledOnce();
      expect(graph.createGain.mock.results[1].value.disconnect).toHaveBeenCalledOnce();
      expect(cancel).toHaveBeenCalledWith(17);
    } finally {
      audio.dispose();
    }
    expect(graph.close).toHaveBeenCalledOnce();
    expect(audio.status.state).toBe('closed');
  });
});

describe('benchmark and art runtime edge cases', () => {
  it('invalidates benchmark samples hidden between frames and isolates cached size objects', () => {
    const collector = new FrameCollector(100, 1000);
    const sharedSize = { width: 1920, height: 1080 };
    const meta = () => ({
      units: { alive: 100, visible: 100, onScreen: 100 },
      viewport: sharedSize,
      canvas: sharedSize,
      drawingBuffer: sharedSize,
      devicePixelRatio: 1,
      renderDensity: 1,
      documentVisible: true,
      artLoaded: true,
      paused: false,
    });
    collector.record(0, meta());
    collector.record(100, meta());
    collector.noteHidden(250);
    collector.record(1100, {
      ...meta(),
      drawingBuffer: { width: 100, height: 80 },
    });
    const summary = collector.summary();
    expect(summary.valid).toBe(false);
    expect(summary.invalidReasons).toContain('Document was hidden during sampling');
    expect(summary.lastMetadata?.viewport).toEqual({ width: 1920, height: 1080 });
    expect(summary.lastMetadata?.canvas).toEqual({ width: 1920, height: 1080 });
    expect(summary.lastMetadata?.drawingBuffer).toEqual({ width: 100, height: 80 });
  });

  it('retries failed same-faction atlas loads and requires fallback facing frames for units', () => {
    const load = Object.assign(new EventEmitter(), {
      svg: vi.fn(), json: vi.fn(),
      atlas: vi.fn(),
      image: vi.fn(),
      start: vi.fn(),
    });
    const manifest = {
      atlases: { 'orc-worker-0': { key: 'orc-worker-0', texture: '/a.png', atlas: '/a.json', width: 64, height: 64 } },
      assets: {
        'orc-worker': {
          kind: 'unit',
          width: 64,
          height: 64,
          anchor: [32, 32],
          visualTop: 8,
          pages: ['orc-worker-0'],
          animations: { idle: { fps: 5, loop: true, frames: 1, directions: { '3': ['f3'] } } },
        },
      },
    };
    const scene = {
      load,
      cache: { json: { get: () => manifest } },
      textures: {
        exists: (key: string) => key === 'orc-worker-0',
        get: () => ({ getFrameNames: () => ['f3'] }),
      },
    } as unknown as Phaser.Scene;
    const art = new ArtRuntime(scene, true);
    art.preload(['orcs']);
    art.ready();
    expect(art.loaded).toBe(false);
    art.useFactions(['orcs'], vi.fn());
    expect(load.start).toHaveBeenCalledOnce();
  });
});
