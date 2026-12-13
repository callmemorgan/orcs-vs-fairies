// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import ArtRuntime from '../src/game/ArtRuntime';
import { createGame, issueCommand, refreshVisibility } from '../src/core/simulation';
import { route } from '../src/core/navigation';
import { PlayerView } from '../src/core/observation';
import { mountShell, type HudCallbacks } from '../src/ui/Hud';

const project = (x: number, y: number) => ({ x: 1600 + (x - y) * 32, y: 80 + (x + y) * 16 });

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

function createMockScene() {
  const textures = new Map<string, { frames: string[]; w: number; h: number }>();
  const rts: Array<{
    x: number; y: number; w: number; h: number;
    visible: boolean; stamps: number; rendered: boolean; destroyed: boolean;
    setOrigin: () => any; setDepth: () => any; setVisible: (v: boolean) => any;
    stamp: () => void; render: () => void; destroy: () => void;
  }> = [];
  const images: Array<{
    x: number; y: number; tex: string; frame: string | undefined;
    originX: number; originY: number; depth: number; alpha: number; visible: boolean;
    displayOriginX: number; displayOriginY: number; width: number; height: number;
    texture: { key: string }; frameObj: { name: string };
    setterCalls: Record<string, number>; destroyed: boolean;
    setOrigin: (ox: number, oy: number) => any;
    setPosition: (x: number, y: number) => any;
    setDepth: (d: number) => any;
    setAlpha: (a: number) => any;
    setTexture: (t: string, f?: string) => any;
    setVisible: (v: boolean) => any;
    destroy: () => void;
  }> = [];

  const scene = {
    textures: {
      exists: (k: string) => textures.has(k),
      get: (k: string) => {
        const entry = textures.get(k)!;
        return {
          getFrameNames: () => entry.frames,
          source: [{ width: entry.w, height: entry.h }],
        };
      },
      getPixelAlpha: () => 255,
    },
    add: {
      renderTexture: (x: number, y: number, w: number, h: number) => {
        const rt: any = {
          x, y, w, h, visible: true, stamps: 0, rendered: false, destroyed: false,
          setOrigin() { return rt; },
          setDepth() { return rt; },
          setVisible(v: boolean) { rt.visible = v; return rt; },
          stamp() { rt.stamps++; },
          render() { rt.rendered = true; },
          destroy() { rt.destroyed = true; },
        };
        rts.push(rt);
        return rt;
      },
      image: (x: number, y: number, tex: string, frame?: string) => {
        const calls: Record<string, number> = { texture: 0, origin: 0, position: 0, depth: 0, alpha: 0, visible: 0 };
        const img: any = {
          x, y, tex, originX: 0.5, originY: 0.5, depth: 0, alpha: 1, visible: true,
          displayOriginX: 80, displayOriginY: 120, width: 160, height: 192,
          texture: { key: tex },
          get frame() { return { name: img._frameName ?? '__BASE' }; },
          _frameName: frame,
          setterCalls: calls, destroyed: false,
          setOrigin(ox: number, oy: number) { calls.origin++; img.originX = ox; img.originY = oy; return img; },
          setPosition(nx: number, ny: number) { calls.position++; img.x = nx; img.y = ny; return img; },
          setDepth(d: number) { calls.depth++; img.depth = d; return img; },
          setAlpha(a: number) { calls.alpha++; img.alpha = a; return img; },
          setTexture(t: string, f?: string) { calls.texture++; img.tex = t; img.texture = { key: t }; img._frameName = f; return img; },
          setVisible(v: boolean) { calls.visible++; img.visible = v; return img; },
          destroy() { img.destroyed = true; },
        };
        images.push(img);
        return img;
      },
    },
  };
  return { scene, textures, rts, images };
}

describe('performance runtime optimizations', () => {
  it('chunks large/huge terrain into <= 1600x1024 RenderTextures, skips empty diamond corners, and culls off-screen chunks', () => {
    const { scene, textures, rts } = createMockScene();
    textures.set('env:tile-grass-0', { frames: ['__BASE'], w: 64, h: 32 });
    const art = new ArtRuntime(scene as any, true);
    art.manifest = {
      schemaVersion: 1,
      atlases: [],
      assets: {
        'tile-grass-0': { kind: 'environment', width: 64, height: 32, anchor: [32, 16], image: '/assets/tile-grass-0.png' },
      },
    };
    art.ready();
    const state = createGame('orcs', 4127, 'fairies', { mapSize: 'huge', controllers: ['external', 'external'] });
    state.terrain.fill('grass');
    const ok = art.ground(state, project, {
      textureKey: 'fx', diamondFrame: 'diamond', colors: { grass: 0x536b48, road: 0, mud: 0, shallows: 0, water: 0, rock: 0, bridge: 0 },
    });
    expect(ok).toBe(true);
    // Huge map spans 5760x3136 (4x4 = 16 grid slots); skipping empty diamond corners allocates fewer chunks.
    expect(rts.length).toBeGreaterThan(1);
    expect(rts.length).toBeLessThan(16);
    for (const rt of rts) {
      expect(rt.w).toBeLessThanOrEqual(1600);
      expect(rt.h).toBeLessThanOrEqual(1024);
      expect(rt.rendered).toBe(true);
      expect(rt.stamps).toBeGreaterThan(0);
    }
    // Culling to a narrow viewport around map center hides peripheral chunks.
    const center = project(44, 44);
    art.cullTerrain(center.x - 400, center.y - 300, center.x + 400, center.y + 300);
    const visibleCount = rts.filter(r => r.visible).length;
    expect(visibleCount).toBeGreaterThan(0);
    expect(visibleCount).toBeLessThan(rts.length);

    art.destroyTerrain();
    expect(rts.every(r => r.destroyed)).toBe(true);
  });

  it('reuses ArtRuntime sprites without invoking redundant Phaser setters and hides/restores unseen sprites cleanly', () => {
    const { scene, textures, images } = createMockScene();
    textures.set('orc-melee-0', { frames: ['orc-melee/idle/0/0'], w: 1960, h: 1960 });
    const art = new ArtRuntime(scene as any, true);
    art.manifest = {
      schemaVersion: 1,
      atlases: [{ key: 'orc-melee-0', image: '/assets/orc-melee-0.png', data: '/assets/orc-melee-0.json' }],
      assets: {
        'orc-melee': {
          kind: 'unit', width: 160, height: 192, anchor: [80, 120], visualTop: 40, pages: ['orc-melee-0'],
          animations: { idle: { frames: 1, fps: 4, loop: true, directions: { '0': ['orc-melee/idle/0/0'] } } },
        },
      },
    };
    art.ready();
    const state = createGame('orcs', 4127, 'fairies', { controllers: ['external', 'external'] });
    const unit = state.entities.find(e => e.side === 0 && e.role === 'melee')!;
    unit.facing = 0;

    art.begin();
    expect(art.entity(unit, state, 500, 300)).toBe(true);
    art.end();
    expect(images).toHaveLength(1);
    expect(art.entityTop(unit.id)).toBe(220);
    expect(art.top(`entity:${unit.id}`)).toBe(220);

    // Repeat identical placement: zero setter invocations.
    const before = { ...images[0].setterCalls };
    art.begin();
    art.entity(unit, state, 500, 300);
    art.end();
    expect(images[0].setterCalls).toEqual(before);

    // Hide when unseen for 1 frame (pooled, not destroyed), then restore cleanly.
    art.begin();
    art.end();
    expect(images[0].visible).toBe(false);
    expect(images[0].destroyed).toBe(false);
    art.begin();
    art.entity(unit, state, 500, 300);
    art.end();
    expect(images[0].visible).toBe(true);
    expect(images).toHaveLength(1);
  });

  it('invalidates cached unreachable navigation components when a gate opens', () => {
    const s = createGame('orcs', 4127, 'fairies', { controllers: ['external', 'external'] });
    s.terrain.fill('grass');
    s.resources = [];
    const hq = s.entities.find(e => e.side === 0 && e.role === 'hq')!;
    const unit = s.entities.find(e => e.side === 0 && e.role === 'melee')!;
    s.entities = [hq, unit];
    // Build a closed 3x3 ring of walls + 1 gate around (24, 24).
    const gate = { ...structuredClone(hq), id: s.nextId++, role: 'gate' as const, x: 24, y: 27, gateOpen: false, progress: 1 };
    s.entities.push(gate);
    const wallSpots: [number, number][] = [
      [21.5, 22], [21.5, 23], [21.5, 24], [21.5, 25], [21.5, 26], [21.5, 27],
      [26.5, 22], [26.5, 23], [26.5, 24], [26.5, 25], [26.5, 26], [26.5, 27],
      [22.5, 21.5], [23.5, 21.5], [24.5, 21.5], [25.5, 21.5],
      [22.5, 27], [25.5, 27],
    ];
    for (const [x, y] of wallSpots) {
      s.entities.push({ ...structuredClone(hq), id: s.nextId++, role: 'wall' as const, x, y, progress: 1 });
    }
    unit.x = 24; unit.y = 24;
    refreshVisibility(s);

    // Closed gate -> unreachable twice (second call exercises component early-exit).
    expect(route(s, unit, { x: 24, y: 31 }, 0.5, 0)).toEqual([]);
    expect(route(s, unit, { x: 24, y: 31 }, 0.5, 0)).toEqual([]);

    // Opening the gate must immediately invalidate the obstacle grid and find a path.
    expect(issueCommand(s, 0, { type: 'toggleGate', ids: [gate.id] })).toBe(true);
    expect(route(s, unit, { x: 24, y: 31 }, 0.5, 0).length).toBeGreaterThan(0);
  });

  it('keeps PlayerView.remembered aligned with PlayerView.resourcesFor without mutating visibility semantics', () => {
    const s = createGame('orcs', 4127, 'fairies', { controllers: ['external', 'external'] });
    const pv = new PlayerView(0);
    const full = pv.resourcesFor(s);
    const fast = [...pv.remembered(s)];
    expect(fast.map(r => [r.id, r.amount, r.kind])).toEqual(full.map(r => [r.id, r.amount, r.kind]));
  });

  it('caches HUD battlefieldBounds and avoids per-tile minimap fillRects and forced reflows on steady-state updates', () => {
    let fillRects = 0, drawImages = 0, putImageDatas = 0, layoutReads = 0;
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      fillStyle: '', strokeStyle: '', lineWidth: 1, imageSmoothingEnabled: true,
      fillRect: () => { fillRects++; },
      drawImage: () => { drawImages++; },
      createImageData: (w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
      putImageData: () => { putImageDatas++; },
      beginPath: () => {}, moveTo: () => {}, lineTo: () => {}, closePath: () => {}, stroke: () => {},
    } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      layoutReads++;
      if (this.className.includes('resource-bar')) return { top: 0, bottom: 49, left: 0, right: 1920, width: 1920, height: 49 } as DOMRect;
      if (this.className.includes('tactical-bar')) return { top: 880, bottom: 1080, left: 0, right: 1920, width: 1920, height: 200 } as DOMRect;
      return { top: 0, bottom: 100, left: 0, right: 100, width: 100, height: 100 } as DOMRect;
    });

    const root = document.createElement('div');
    document.body.append(root);
    const shell = mountShell(root, () => {});
    shell.showGame('orcs');
    const state = createGame('orcs', 4127, 'fairies', { controllers: ['external', 'external'] });
    for (let i = 0; i < state.width * state.height; i++) state.explored[0].add(i);
    const cb = {
      isMuted: () => false,
      groups: () => ({}),
      cameraCorners: () => {
        shell.battlefieldBounds();
        return [{ x: 1, y: 1 }, { x: 20, y: 1 }, { x: 20, y: 20 }, { x: 1, y: 20 }];
      },
    } as unknown as HudCallbacks;

    // First call initializes caches.
    shell.update(state, [], cb);
    expect(drawImages).toBe(1);
    expect(putImageDatas).toBe(1);
    expect(layoutReads).toBe(2);

    // Next 10 steady-state ticks: 0 layout reads, 0 terrain buffer re-uploads, 1 blit per tick.
    fillRects = 0; drawImages = 0; putImageDatas = 0; layoutReads = 0;
    for (let i = 0; i < 10; i++) shell.update(state, [], cb);
    expect(layoutReads).toBe(0);
    expect(putImageDatas).toBe(0);
    expect(drawImages).toBe(10);
    // Only resource + entity dots use fillRect, never the 2,304 terrain tiles.
    expect(fillRects / 10).toBeLessThan(100);
  });
});
