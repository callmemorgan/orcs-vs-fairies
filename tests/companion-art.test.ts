import { existsSync, readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import type Phaser from 'phaser';
import { contentAssetUrl, contentFactions, contentHash, createContentBundle, entityDefinition, type ContentBundle } from '../src/core/content-registry';
import { exampleMod } from '../src/core/example-mod';
import { createMatch } from '../src/core/simulation';
import type { Entity, FactionId } from '../src/core/types';
import ArtRuntime from '../src/game/ArtRuntime';
import { cosmeticImage } from '../src/game/Cosmetics';
import { COSMETICS } from '../src/online/cosmetics';

vi.mock('phaser', () => ({ default: { Renderer: { WebGL: { WebGLRenderer: class {} } } } }));

// Read production metadata so a missing atlas or a new definition without art fails here.
const read = (path: string) => JSON.parse(readFileSync('public' + path, 'utf8'));
const manifest = read('/assets/manifest.json');

function loadArt(faction: FactionId, content?: ContentBundle) {
  const textures = new Map<string, string[]>();
  const load = {
    off: vi.fn(),
    atlas(key: string, image: string, data: string) {
      expect(existsSync('public' + image)).toBe(true);
      textures.set(key, Object.keys(read(data).frames));
    },
    svg: vi.fn((key: string) => textures.set(key, [])),
    image: (key: string) => textures.set(key, []),
    spritesheet: vi.fn((key: string, url: string, config: {frameWidth: number; frameHeight: number}) => {
      const bytes = readFileSync('public' + url);
      // Lossless WebP packs both dimensions, minus one, into 14 bits each.
      expect(bytes.toString('latin1', 12, 16)).toBe('VP8L');
      const size = bytes.readUInt32LE(21);
      expect((size >>> 14 & 0x3fff) + 1).toBe(config.frameHeight);
      const count = ((size & 0x3fff) + 1) / config.frameWidth;
      textures.set(key, Array.from({length: count}, (_, i) => String(i)));
    }),
  };
  let frame = '';
  const sprite = {
    setTexture(_key: string, name: string) { frame = name; },
    setOrigin() {}, setPosition() {}, setDepth: vi.fn(), setAlpha() {},
    setTint: vi.fn(), setScale: vi.fn(), setVisible: vi.fn().mockReturnThis(), setActive: vi.fn(),
  };
  const scene = {
    load, cache: { json: { get: () => manifest } },
    textures: {
      exists: (key: string) => textures.has(key),
      get: (key: string) => ({
        source: [], getFrameNames: () => textures.get(key), has: (name: string) => !!textures.get(key)?.includes(name),
        add: (name: string) => { textures.get(key)!.push(name); return { setTrim() {} }; },
      }),
    },
    add: { image(_x: number, _y: number, key: string, name: string) { sprite.setTexture(key, name); return sprite; } },
  } as unknown as Phaser.Scene;
  const art = new ArtRuntime(scene);
  art.preload([faction], content);
  art.ready();
  expect(art.loaded).toBe(true);
  return { art, scene, textures, load, sprite, frame: () => frame };
}

const bundled = createContentBundle([exampleMod()]);
function match(factionId: FactionId, content?: ContentBundle) {
  return createMatch({ content, map: { seed: 4127, size: 'small' }, players: [
    { id: 0, teamId: 0, factionId, controller: 'human' }, { id: 1, teamId: 1, factionId, controller: 'external' },
  ] });
}

it.each(Object.values(contentFactions(bundled)))('resolves every $name definition and pose through the atlas loader', faction => {
  const content = faction.id === 'lantern:keepers' ? bundled : undefined;
  const { art, load, frame, textures } = loadArt(faction.id, content);
  expect(load.svg).not.toHaveBeenCalled();
  expect(textures.has('retinue-lantern-0')).toBe(!!content);
  const state = match(faction.id, content);
  for (const def of [...faction.unitDefinitions!, ...faction.buildingDefinitions!]) {
    const id = def.artId ?? def.id;
    const asset = art.manifest!.assets[id];
    expect(asset, def.id).toBeDefined();
    expect(existsSync('public' + contentAssetUrl(state, def.id)), def.id).toBe(true);
    const unit = asset.kind === 'unit';
    const e = { ...state.entities.find(e => e.side === 0 && e.kind === asset.kind)!,
      definitionId: def.id, role: def.role, cooldown: 0 } as Entity;
    for (const [clip, anim] of Object.entries(asset.animations!)) {
      for (let d = 0; d < (unit ? 8 : 1); d++) {
        for (let i = 0; i < anim.frames; i++) {
          e.facing = d;
          e.animation = unit ? clip as Entity['animation'] : 'idle';
          e.hp = clip === 'death' ? 0 : e.maxHp;
          e.gateOpen = clip === 'open';
          e.progress = clip === 'construction' ? (i + .5) / anim.frames : 1;
          e.animTime = (i + .5) * (clip === 'death' ? 1.2 / anim.frames : 1 / anim.fps);
          expect(art.entity(e, state, 10, 20)).toBe(true);
          expect(frame()).toBe(`${id}/${clip}/${d}/${i}`);
        }
      }
    }
  }
});

it('walks an idle unit slowly while it drifts, and stands still when it only jostles', () => {
  const { art, frame } = loadArt('orcs'), state = match('orcs');
  const unit = { ...state.entities.find(e => e.side === 0 && e.kind === 'unit')!, animation: 'idle', cooldown: 0, facing: 3 } as Entity;
  const id = entityDefinition(state, unit).artId ?? entityDefinition(state, unit).id;
  let time = 0, x = 100;
  /** Draws one second at 60 frames, moving by this many pixels each frame, and returns the clips and frames seen. */
  const second = (step: (i: number) => number) => {
    const seen = new Set<string>();
    for (let i = 0; i < 60; i++) { time += 1 / 60; x += step(i); expect(art.entity(unit, state, x, 200, 0, true, time)).toBe(true); if (i > 20) seen.add(frame()); }
    return [...seen];
  };
  const clip = (frames: string[], name: string) => frames.every(value => value.startsWith(`${id}/${name}/3/`));
  expect(clip(second(() => 0), 'idle')).toBe(true);
  // 0.4 tiles a second, along the diagonal of the screen.
  const walk = second(() => .3);
  expect(clip(walk, 'walk')).toBe(true);
  expect(walk.length).toBeGreaterThan(2); expect(walk.length).toBeLessThan(6);
  expect(clip(second(() => 0), 'idle')).toBe(true);
  expect(clip(second(i => i % 2 ? .3 : -.3), 'idle')).toBe(true);
});

it('places the health bar of a building site above its picture, not above the finished roof', () => {
  const { art, scene } = loadArt('orcs'), state = match('orcs');
  const hq = { ...state.entities.find(e => e.side === 0 && e.role === 'hq')!, progress: .1 } as Entity;
  scene.textures.getFrame = vi.fn(() => ({ y: 200 })) as unknown as typeof scene.textures.getFrame;
  const top = () => { expect(art.entity(hq, state, 100, 300)).toBe(true); return art.top(`entity:${hq.id}`)!; };
  const asset = art.manifest!.assets[entityDefinition(state, hq).artId ?? entityDefinition(state, hq).id];
  expect(top()).toBe(300 + 200 - asset.anchor[1]);
  hq.progress = 1;
  expect(top()).toBe(300 + asset.visualTop! - asset.anchor[1]);
});

it('keeps package art when an author changes a bundled mod, even with identical IDs', () => {
  const { hash, ...body } = structuredClone(exampleMod());
  expect(hash).toBe(read('/mods/lantern/manifest.json').hash);
  body.art['lantern:duelist'].svg = body.art['lantern:duelist'].svg.replace('#64c4b2', '#e86a63');
  const content = createContentBundle([{ ...body, hash: contentHash(body) }]);
  const { art, load, textures, frame } = loadArt('lantern:keepers', content);
  expect(load.svg).toHaveBeenCalledTimes(3);
  expect(textures.has('retinue-lantern-0')).toBe(false);
  expect(contentAssetUrl(match('lantern:keepers', content), 'lantern:duelist')).toMatch(/^data:image\/svg\+xml/);
  expect(textures.has('retinue-fairies-0')).toBe(true);
  expect(textures.has('retinue-orcs-0')).toBe(false);
  expect(art.creature(1, true, 10, 20, 0, 0)).toBe(true);
  expect(frame()).toMatch(/^world-monster\/idle\/0\//);
  art.creature(1, true, -22, 36, .1, 0);
  expect(frame()).toMatch(/^world-monster\/walk\/2\//);
  art.creature(1, true, -22, 36, .3, 1.3);
  expect(frame()).toBe('world-monster/attack/2/0');
  expect(art.environment('test', 'passage', 10, 20)).toBe(true);
});

it.each([true, false])('plays a visible creature fall once and drops it on sight loss (monster %s)', monster => {
  const { art, frame } = loadArt('orcs');
  const draw = (time: number, fallen: boolean) => {
    art.begin();
    const shown = art.creature(3, monster, 4, 7, time, 0, fallen);
    art.end();
    return shown;
  };
  expect(draw(0, true)).toBe(false);
  expect(draw(.3, false)).toBe(true);
  expect(draw(.5, true)).toBe(true);
  for (let i = 0; i < 6; i++) {
    expect(draw(.5 + (i + .01) / 6, true)).toBe(true);
    expect(frame()).toBe(`world-${monster ? 'monster' : 'guardian'}/death/0/${i}`);
  }
  expect(draw(1.6, true)).toBe(false);
  expect(draw(2, true)).toBe(false);
  expect(draw(3, false)).toBe(true);
  expect(draw(4, true)).toBe(true);
  art.begin();
  art.end();
  expect(draw(4.1, true)).toBe(false);
});

it('plays every field strip at its exported rate, including the loop boundary', () => {
  const { art, frame, load } = loadArt('fairies');
  const loops = Object.entries(art.manifest!.assets).filter(([,a]) => a.kind === 'environment' && a.frames);
  expect(loops.length).toBe(12);
  expect(load.spritesheet).toHaveBeenCalledTimes(loops.length);
  for (const [id,a] of loops) {
    for (let i = 0; i <= a.frames!; i++) {
      expect(art.environment(id, id, 10, 20, true, { time: (i + .1) / a.fps! })).toBe(true);
      expect(frame()).toBe(String(i % a.frames!));
    }
  }
});

it('clears a recycled flag’s team tint, scale and overlay depth when it becomes scenery', () => {
  const { art, sprite } = loadArt('orcs');
  art.begin();
  art.environment('flag', 'objective-banner', 42, 36, true, { tint: 0x81bbff, scale: .65, depth: 100000.5 });
  art.end();
  expect(sprite.setTint).toHaveBeenCalledWith(0x81bbff);
  art.begin();
  art.end();
  expect(sprite.setVisible).toHaveBeenLastCalledWith(false);
  art.begin();
  art.environment('new', 'village', 42, 36);
  art.end();
  expect(sprite.setTint).toHaveBeenLastCalledWith(0xffffff);
  expect(sprite.setScale).toHaveBeenLastCalledWith(1);
  expect(sprite.setDepth).toHaveBeenLastCalledWith(36);
  expect(sprite.setVisible).toHaveBeenLastCalledWith(true);
});

it.each(COSMETICS)('uses the exported $name in the collection and on buildings', item => {
  const url = cosmeticImage(item);
  expect(url).toBe(`/assets/cosmetic-${item.id}.webp`);
  expect(existsSync('public' + url)).toBe(true);
  if (item.slot !== 'portrait') expect(manifest.assets[item.id].kind).toBe('environment');
});

it('keeps terrain variations stable on repaint without a four-cell repeating pattern', () => {
  const { art, scene } = loadArt('orcs');
  const state = match('orcs');
  state.terrain.fill('grass');
  const stamp = vi.fn();
  const surface = { setOrigin: () => surface, setDepth: () => surface, stamp, render() {} };
  Object.assign(scene, { game: { renderer: {} } });
  Object.assign(scene.add, { renderTexture: () => surface });
  const project = (x: number, y: number) => ({ x: (x-y)*32, y: (x+y)*16 });
  expect(art.ground(state, project)).toBe(true);
  const original = stamp.mock.calls;
  const ids = original.slice(0, 32).map(args => args[0]);
  expect(new Set(ids).size).toBe(4);
  expect(ids.slice(0, 28)).not.toEqual(ids.slice(4));
  const redraw = [1, 3, 7, state.width * 2 + 17];
  stamp.mockClear();
  expect(art.ground(state, project, undefined, 0, redraw)).toBe(true);
  expect(stamp.mock.calls).toEqual(redraw.map(i => original[i]));
});
