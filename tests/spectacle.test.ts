import { readFileSync } from 'node:fs';
import type Phaser from 'phaser';
import { describe, expect, it, vi } from 'vitest';
import { environmentPhase } from '../src/core/environment';
import { createGame, issueCommand, refreshVisibility, spawnEntity, stepGame } from '../src/core/simulation';
import type { Entity, FactionId, GameState, Vec } from '../src/core/types';
import { ABILITY_REACH } from '../src/game/AbilityAim';
import type ArtRuntime from '../src/game/ArtRuntime';
import { FIRES_BELOW, firesAt } from '../src/game/effects/BuildingFires';
import { BUILDING_LIGHTS } from '../src/game/effects/BuildingLights';
import { groundBelow, sunk } from '../src/game/effects/Crumble';
import { lampLight, skyColor } from '../src/game/effects/DayLight';
import { EFFECTS_STORAGE_KEY, EFFECT_DEFAULTS, EffectGovernor, EffectPreferences, FlashLimit, effectLevel } from '../src/game/effects/EffectQuality';
import { layOut } from '../src/game/effects/EffectSheet';
import { waterInView } from '../src/game/effects/LivingWater';
import { Particles, landing } from '../src/game/effects/Particles';
import { MAX_SHOTS, Shots, onArc } from '../src/game/effects/Shots';
import { Spectacle, type SpectacleFrame } from '../src/game/effects/Spectacle';

vi.mock('phaser', () => ({ default: { BlendModes: { ADD: 1, MULTIPLY: 2 } } }));

interface FakeImage { x: number; y: number; visible: boolean; alpha: number; frame: { name: string } }
function fakeScene() {
  const images: FakeImage[] = [];
  const make = () => {
    const image: Record<string, unknown> & FakeImage = { x: 0, y: 0, visible: true, alpha: 1, rotation: 0, frame: { name: '' } };
    const chain = (run: (...args: never[]) => void) => (...args: never[]) => { run(...args); return image; };
    Object.assign(image, {
      setVisible: chain((visible: boolean) => { image.visible = visible; }), setAlpha: chain((alpha: number) => { image.alpha = alpha; }),
      setPosition: chain((x: number, y: number) => { image.x = x; image.y = y; }), setFrame: chain((name: string) => { image.frame = { name }; }),
      destroy: () => { images.splice(images.indexOf(image), 1); },
    });
    for (const name of ['setDepth', 'setScale', 'setTint', 'setBlendMode', 'setOrigin', 'setCrop']) image[name] = chain(() => {});
    images.push(image);
    return image;
  };
  const scene = { add: { image: make }, textures: { createCanvas: () => null, exists: () => true }, cameras: { main: { zoom: 1, width: 1600, shake: vi.fn() } } };
  return { scene: scene as unknown as Phaser.Scene, images, shake: scene.cameras.main.shake };
}
const everywhere = { left: -1e6, right: 1e6, top: -1e6, bottom: 1e6 };

describe('the effect sheet', () => {
  it('holds every picture without overlap', () => {
    const spots = layOut();
    for (const [i, a] of spots.entries()) for (const b of spots.slice(i + 1)) {
      expect(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y, `${a.name} and ${b.name}`).toBe(true);
    }
  });
});

describe('particles', () => {
  const spark = { layer: 'glow', picture: 'core', x: 100, y: 50, vx: 40, life: 1 } as const;
  it('depend on their age alone, so a pause holds them still and speed changes nothing', () => {
    const { scene, images } = fakeScene(), particles = new Particles(scene);
    particles.add(spark, 10);
    for (const time of [10.1, 10.2, 10.5]) particles.draw(time, everywhere);
    const slow = { x: images[0].x, alpha: images[0].alpha };
    particles.draw(10.5, everywhere);
    expect(images[0]).toMatchObject(slow);
    expect(slow.x).toBeCloseTo(120);
    particles.draw(11, everywhere);
    expect(particles.count).toBe(0);
    expect(images[0].visible).toBe(false);
  });
  it('reuse their images, wait for their turn and stay within the limit', () => {
    const { scene, images } = fakeScene(), particles = new Particles(scene);
    particles.limit = 20;
    for (let round = 0; round < 5; round++) {
      for (let i = 0; i < 40; i++) particles.add({ ...spark, extra: i % 2 === 0 }, round * 2);
      expect(particles.count).toBeLessThanOrEqual(20);
      particles.draw(round * 2 + 0.1, everywhere);
    }
    expect(images.length).toBeLessThanOrEqual(20);
    particles.clear();
    particles.add({ ...spark, delay: 0.5 }, 20);
    particles.draw(20.1, everywhere);
    expect(images.filter(image => image.visible)).toHaveLength(0);
    particles.draw(20.6, everywhere);
    expect(images.filter(image => image.visible)).toHaveLength(1);
  });
  it('replace the oldest mark instead of refusing a new one', () => {
    const { scene } = fakeScene(), marks = new Particles(scene);
    marks.limit = 3; marks.recycles = true;
    for (let i = 0; i < 9; i++) expect(marks.add(spark, i / 100)).toBe(true);
    expect(marks.count).toBe(3);
  });
  it('come to rest on the ground', () => {
    const seconds = landing(20, 60, 400);
    expect(20 + 60 * seconds - 400 * seconds * seconds / 2).toBeCloseTo(0);
    expect(landing(20, 60, 0)).toBe(Infinity);
  });
});

describe('shots', () => {
  it('arrive exactly once, also when a crowd fires at the same moment', () => {
    const { scene } = fakeScene(), shots = new Shots(scene), hit = vi.fn();
    const total = MAX_SHOTS + 25;
    for (let i = 0; i < total; i++) shots.add({ style: 'arrow', from: { x: 0, y: 0 }, to: { x: 100, y: 0 }, color: 0xffffff, born: 0, travel: 0.2, hit });
    expect(shots.count).toBe(MAX_SHOTS);
    for (const time of [0.1, 0.25, 0.3]) { shots.begin(); shots.draw(time); shots.end(); }
    expect(hit).toHaveBeenCalledTimes(total);
    expect(shots.count).toBe(0);
  });
  it('do not show a shell over ground the player cannot see', () => {
    const { scene, images } = fakeScene(), shots = new Shots(scene), shell = { from: { x: 0, y: 0 }, to: { x: 400, y: 0 }, share: 0.5, seconds: 1, color: 0, burning: true };
    shots.begin(); shots.shell({ ...shell, seen: () => false }); shots.end();
    expect(images).toHaveLength(0);
    // The enemy's own side of the flight stays hidden, smoke included.
    shots.begin(); shots.shell({ ...shell, seen: at => at.x > 190 }); shots.end();
    expect(images.length).toBeGreaterThan(0);
    for (const image of images) expect(image.x).toBeGreaterThan(190);
  });
  it('fly in an arc that ends on the target', () => {
    expect(onArc({ x: 0, y: 0 }, { x: 10, y: 4 }, 1, 30).y).toBeCloseTo(4);
    expect(onArc({ x: 0, y: 0 }, { x: 10, y: 0 }, 0.5, 30)).toMatchObject({ x: 5, y: -30 });
  });
});

describe('damaged buildings', () => {
  it('burn in stages, and repairs put the fires out', () => {
    expect([1, 0.6, 0.45, 0.3, 0.2, 0.05].map(health => firesAt(health).count)).toEqual([0, 0, 1, 2, 3, FIRES_BELOW.length]);
    for (let health = 0; health < 1; health += 0.01) { const { newest } = firesAt(health); expect(newest).toBeGreaterThanOrEqual(0); expect(newest).toBeLessThanOrEqual(1); }
  });
  it('sink without rising again and are cut off along their base', () => {
    for (let t = 0; t < 1; t += 0.05) expect(sunk(t + 0.05)).toBeGreaterThan(sunk(t));
    expect(sunk(-1)).toBe(0);
    expect(groundBelow(0, 64)).toBe(32);
    expect(groundBelow(80, 64)).toBe(0);
  });
});

describe('the light of the day', () => {
  const field = () => createGame('orcs', 4127, 'fairies', { controllers: ['external', 'external'], mapSize: 'small', biome: 'forest' });
  it('follows the calendar of the match and never gets too dark to read', () => {
    const state = field(), day = state.world!.dayLength, brightness = (color: number) => ((color >> 16) * 0.3 + (color >> 8 & 255) * 0.59 + (color & 255) * 0.11) / 255;
    for (let i = 0; i < 100; i++) {
      state.time = day * i / 100;
      const phase = environmentPhase(state);
      expect(brightness(skyColor(phase.dayProgress))).toBeGreaterThan(0.6);
      if (phase.day === 'night') expect(lampLight(phase.dayProgress)).toBeGreaterThan(0.85);
    }
    expect(skyColor(0)).toBe(0xffffff); expect(skyColor(0.3)).toBe(0xffffff); expect(skyColor(1)).toBe(0xffffff);
    expect(lampLight(0.3)).toBe(0);
  });
  it('knows only lamps on buildings that exist', () => {
    const { assets } = JSON.parse(readFileSync('public/assets/manifest.json', 'utf8')) as { assets: Record<string, { kind: string; anchor: number[] }> };
    for (const [id, { spots }] of Object.entries(BUILDING_LIGHTS)) {
      expect(assets[id]?.kind, id).toBe('building');
      for (const [x, y] of spots) { expect(Math.abs(x)).toBeLessThan(110); expect(y).toBeGreaterThan(-assets[id].anchor[1]); expect(y).toBeLessThan(40); }
    }
  });
});

describe('effect quality', () => {
  const run = (governor: EffectGovernor, milliseconds: number | (() => number), measurements: number) => { for (let i = 0; i < measurements * 120; i++) governor.record(typeof milliseconds === 'number' ? milliseconds : milliseconds()); };
  it('draws less while that makes frames shorter, and more again when there is time', () => {
    const governor = new EffectGovernor();
    run(governor, 16.7, 20); expect(governor.level).toBe(2);
    run(governor, () => [14, 22, 40][governor.level], 3); expect(governor.level).toBe(1);
    run(governor, 14, 7); expect(governor.level).toBe(2);
  });
  it('gives up when fewer effects do not help, as on a slow display', () => {
    const governor = new EffectGovernor();
    run(governor, 33.3, 2); expect(governor.level).toBe(2);
    run(governor, 33.3, 18); expect(governor.level).toBe(2);
  });
  it('tries less and less often on a display that is always slow', () => {
    const governor = new EffectGovernor();
    let tries = 0;
    for (let i = 0; i < 700; i++) { run(governor, 33.3, 1); if (governor.level < 2) tries++; }
    expect(tries).toBeGreaterThan(1);
    expect(tries).toBeLessThanOrEqual(7);
  });
  it('ignores hidden pages', () => { const governor = new EffectGovernor(); run(governor, 900, 20); expect(governor.level).toBe(2); });
  it('remembers the choice and survives a damaged one', () => {
    const saved = new Map<string, string>(), storage = { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => { saved.set(key, value); } };
    new EffectPreferences(storage).set({ detail: 'low', shake: false });
    expect(new EffectPreferences(storage).value).toEqual({ detail: 'low', shake: false, night: true });
    saved.set(EFFECTS_STORAGE_KEY, '{"detail":"huge","shake":3}');
    expect(new EffectPreferences(storage).value).toEqual(EFFECT_DEFAULTS);
    expect(effectLevel('low', { level: 2 })).toBe(0); expect(effectLevel('auto', { level: 1 })).toBe(1);
  });
  it('allows three bright flashes a second at most', () => {
    const limit = new FlashLimit(), shown: number[] = [];
    for (let time = 0; time < 5000; time += 20) if (limit.allow(time)) shown.push(time);
    for (const start of shown) expect(shown.filter(time => time >= start && time < start + 1000).length).toBeLessThanOrEqual(3);
  });
});

describe('living water', () => {
  it('covers only water in view', () => {
    const view = { left: 0, right: 1000, top: 0, bottom: 600 }, tile = (x: number, y: number) => ({ tile: 0, x, y });
    expect(waterInView([tile(3000, 100)], view)).toBeNull();
    expect(waterInView([tile(500, 300), tile(3000, 100)], view)).toEqual({ left: 428, right: 572, top: 260, bottom: 340 });
  });
});

describe('ability areas', () => {
  /** A caster in the open with everything in sight. */
  function caster(faction: FactionId, ability: string) {
    const state = createGame(faction, 4127, 'orcs', { controllers: ['external', 'external'], mapSize: 'medium', biome: 'forest' });
    state.entities = state.entities.filter(e => e.role === 'hq'); state.resources = [];
    state.terrain.fill('grass'); for (const level of state.world!.levels) { level.terrain.fill('grass'); level.elevation.fill(0); }
    state.world!.sites = []; state.world!.creatures = [];
    const mounted = ability === 'forest-leap' || ability === 'shield-dash';
    const unit = mounted ? spawnEntity(state, 0, 'unit', 'cavalry', 24, 24) : spawnEntity(state, 0, 'unit', 'special', 24, 24, 1, `core:${faction}-commander`);
    refreshVisibility(state);
    for (let i = 0; i < state.width * state.height; i++) state.visible[0].add(i);
    return { state, unit };
  }
  it('match what the rules accept', () => {
    for (const [faction, ability] of [['orcs', 'iron-command'], ['fairies', 'queen-step'], ['tideborn', 'admiral-wave'], ['fairies', 'forest-leap'], ['automata', 'shield-dash']] as const) {
      for (const [offset, accepted] of [[-0.1, true], [0.1, false]] as const) {
        const { state, unit } = caster(faction, ability);
        expect(issueCommand(state, 0, { type: 'ability', ids: [unit.id], x: unit.x + ABILITY_REACH[ability].range + offset, y: unit.y }), `${ability} ${offset}`).toBe(accepted);
      }
    }
  });
});

describe('the spectacle', () => {
  const project = (x: number, y: number): Vec => ({ x: 1600 + (x - y) * 32, y: 80 + (x + y) * 16 }), unproject = (x: number, y: number): Vec => ({ x: ((x - 1600) / 32 + (y - 80) / 16) / 2, y: ((y - 80) / 16 - (x - 1600) / 32) / 2 });
  const art = () => ({ react: vi.fn(), top: () => 0, contains: () => true, environment: vi.fn(() => true), standing: () => null }) as unknown as ArtRuntime;
  function battle() {
    const state = createGame('undead', 4127, 'tideborn', { controllers: ['external', 'external'], mapSize: 'small', biome: 'forest' });
    const roles = ['melee', 'ranged', 'special', 'siege', 'cavalry'] as const, ids: number[][] = [[], []];
    for (const side of [0, 1] as const) for (let i = 0; i < 10; i++) ids[side].push(spawnEntity(state, side, 'unit', roles[i % 5], 15 + side * 4 + i % 2, 13 + i * 0.7).id);
    refreshVisibility(state);
    for (const side of [0, 1] as const) issueCommand(state, side, { type: 'attackMove', ids: ids[side], x: 17, y: 16 });
    return state;
  }
  const frame = (state: GameState, change: Partial<SpectacleFrame> = {}): SpectacleFrame => {
    const shown = state.entities.filter(e => e.side === 0 || state.visible[0].has(Math.floor(e.y) * state.width + Math.floor(e.x)));
    return { state, level: 0, side: 0, now: state.time, shown, at: new Map(shown.map(e => { const p = project(e.x, e.y); return [e.id, { x: e.x, y: e.y, wx: p.x, wy: p.y }]; })), view: everywhere, sees: () => true, project, unproject, ...change };
  };
  function play(spectacle: Spectacle, state: GameState, steps: number, every = 1) {
    const by = (id: number | undefined): Entity | undefined => state.entities.find(e => e.id === id);
    let most = 0;
    for (let i = 0; i < steps; i++) {
      stepGame(state, 0.05);
      for (const event of state.events) {
        const source = by(event.source), target = by(event.target);
        if (event.type === 'attack' && source && target) spectacle.attack(source, target, project(source.x, source.y), project(target.x, target.y), state.time);
        spectacle.event(event, source, project(event.x, event.y), state);
      }
      if (i % every === 0) spectacle.draw(frame(state));
      most = Math.max(most, spectacle.status.particles);
    }
    return most;
  }

  it('leaves the match untouched, at every speed', () => {
    const watched = battle(), alone = battle(), { scene } = fakeScene(), spectacle = new Spectacle(scene, art(), new EffectPreferences(), false);
    spectacle.draw(frame(watched));
    expect(play(spectacle, watched, 200)).toBeGreaterThan(20);
    play(spectacle, watched, 200, 8);
    for (let i = 0; i < 400; i++) stepGame(alone, 0.05);
    expect(JSON.stringify(watched.entities)).toBe(JSON.stringify(alone.entities));
    expect(watched.tick).toBe(alone.tick);
  });
  it('keeps to its limits, draws less on request and forgets everything on a jump', () => {
    const { scene, images, shake } = fakeScene(), settings = new EffectPreferences(), spectacle = new Spectacle(scene, art(), settings, false), state = battle();
    spectacle.draw(frame(state));
    const full = play(spectacle, state, 160);
    expect(full).toBeLessThanOrEqual(700);
    expect(shake).toHaveBeenCalled();
    spectacle.draw(frame(state, { now: state.time - 30 }));
    expect(spectacle.status).toMatchObject({ particles: 0, marks: 0, shots: 0 });
    expect(images.some(image => image.visible)).toBe(false);
    settings.set({ detail: 'low' });
    const low = new Spectacle(fakeScene().scene, art(), settings, false), again = battle();
    low.draw(frame(again));
    expect(play(low, again, 160)).toBeLessThan(full * 0.6);
  });
  it('starts afresh for another player, except where a replay shows everything', () => {
    for (const everyone of [false, true]) {
      const { scene } = fakeScene(), spectacle = new Spectacle(scene, art(), new EffectPreferences(), false), state = battle(), everything = new Set<number>();
      const seen = { ...state, visible: everyone ? state.players.map(() => everything) : state.visible }, [unit] = state.entities, at = project(unit.x, unit.y);
      spectacle.draw(frame(seen));
      spectacle.event({ type: 'death', side: 0, x: unit.x, y: unit.y, source: unit.id }, unit, at, seen);
      expect(spectacle.status.particles).toBeGreaterThan(0);
      spectacle.draw(frame(seen, { side: 1 }));
      expect(spectacle.status.particles > 0).toBe(everyone);
    }
  });
  it('never shakes the view with reduced motion or when that is turned off', () => {
    for (const [still, wanted] of [[true, true], [false, false]] as const) {
      const { scene, shake } = fakeScene(), settings = new EffectPreferences(), state = battle();
      settings.set({ shake: wanted });
      const spectacle = new Spectacle(scene, art(), settings, still);
      spectacle.draw(frame(state));
      play(spectacle, state, 160);
      expect(shake).not.toHaveBeenCalled();
    }
  });
  it('shows an ability that came without an event, once', () => {
    const { scene } = fakeScene(), spectacle = new Spectacle(scene, art(), new EffectPreferences(), false), state = battle();
    const caster = state.entities.find(e => e.side === 0 && e.role === 'special')!;
    spectacle.draw(frame(state));
    spectacle.draw(frame(state, { now: state.time + 0.05 }));
    const before = spectacle.status.particles;
    caster.abilityReadyAt = state.time + 22;
    spectacle.draw(frame(state, { now: state.time + 0.1 }));
    const after = spectacle.status.particles;
    expect(after).toBeGreaterThan(before);
    spectacle.draw(frame(state, { now: state.time + 0.15 }));
    expect(spectacle.status.particles).toBeLessThanOrEqual(after + 2);
  });
  it('says nothing about an ability used out of sight', () => {
    const { scene } = fakeScene(), spectacle = new Spectacle(scene, art(), new EffectPreferences(), false), state = battle();
    const caster = state.entities.find(e => e.side === 1 && e.role === 'special')!;
    state.entities = [caster];
    const draw = (after: number, shown = [caster]) => spectacle.draw(frame(state, { now: state.time + after, shown }));
    draw(0); draw(0.05); draw(0.1, []);
    caster.abilityReadyAt = state.time + 22;
    draw(0.15, []); draw(0.2); draw(0.25);
    expect(spectacle.status.particles).toBe(0);
    caster.abilityReadyAt = state.time + 44;
    draw(0.3);
    expect(spectacle.status.particles).toBeGreaterThan(0);
  });
  it('lights a body up at most three times a second of real time, also at 8x', () => {
    const clock = vi.spyOn(performance, 'now').mockReturnValue(1000);
    try {
      const { scene } = fakeScene(), runtime = art(), spectacle = new Spectacle(scene, runtime, new EffectPreferences(), false), state = battle();
      const source = state.entities.find(e => e.side === 0 && e.role === 'melee')!, target = state.entities.find(e => e.side === 1 && e.kind === 'unit')!, at = project(target.x, target.y);
      let lit = 0, before = false;
      for (let i = 0; i < 60; i++) {
        clock.mockReturnValue(1000 + i * 1000 / 60);
        spectacle.draw(frame(state, { now: state.time + i * 8 / 60 }));
        const shown = vi.mocked(runtime.react).mock.calls.length > 0;
        if (shown && !before) lit++;
        before = shown;
        vi.mocked(runtime.react).mockClear();
        spectacle.attack(source, target, at, at, state.time + i * 8 / 60);
      }
      expect(lit).toBeGreaterThan(1);
      expect(lit).toBeLessThanOrEqual(3);
    } finally { clock.mockRestore(); }
  });
  it('draws nothing for events outside the picture', () => {
    const { scene } = fakeScene(), spectacle = new Spectacle(scene, art(), new EffectPreferences(), false), state = battle(), [unit] = state.entities;
    spectacle.draw(frame(state, { view: { left: 0, right: 10, top: 0, bottom: 10 } }));
    spectacle.event({ type: 'death', side: 0, x: unit.x, y: unit.y, source: unit.id }, unit, project(unit.x, unit.y), state);
    expect(spectacle.status.particles).toBe(0);
  });
});
