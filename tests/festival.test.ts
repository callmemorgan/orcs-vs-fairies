import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { FACTIONS } from '../src/core/content';
import { BIOMES } from '../src/core/world-map';
import type { FactionId } from '../src/core/types';
import { FESTIVAL_STORAGE_KEY, Festival, festival, forcedFestival, inSeason } from '../src/festival/season';
import type Phaser from 'phaser';
import type ArtRuntime from '../src/game/ArtRuntime';
import { FestivalScenery } from '../src/game/FestivalScenery';
import { battleArtUrls } from '../src/game/ArtPrefetch';
import { PROPS, festivalPictures, roofSnow, type FestivalPicture } from '../src/game/FestivalArt';
import { Settling, clusterCount, snowOnLevel, wrap } from '../src/game/FestivalSnow';
import { SNOWED_GROUND, snowedBiome, snowedDetail, snowedSheet } from '../src/game/SnowedScenery';
import { SHEET, SHEET_DENSITY, SNOWED_CELLS } from '../src/game/TerrainShader';
import { onBack, treeCovers, treeSpot, type Obstacle } from '../src/game/FestivalTree';

vi.mock('phaser', () => ({ default: { BlendModes: {} } }));

const christmas = () => new Date(2026, 11, 24), summer = () => new Date(2026, 6, 1);
const memory = (value: string | null = null) => {
  const saved = new Map(value === null ? [] : [[FESTIVAL_STORAGE_KEY, value]]);
  return { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, next: string) => { saved.set(key, next); } };
};

/** Width and height from the image properties of an AVIF file. */
const avifSize = (path: string) => {
  const bytes = readFileSync(path), at = bytes.indexOf('ispe');
  return [bytes.readUInt32BE(at + 8), bytes.readUInt32BE(at + 12)];
};

describe('festival season', () => {
  it('runs from 18 December to 6 January by the local calendar, every year', () => {
    for (const year of [2025, 2026, 2031]) {
      expect(inSeason(new Date(year, 11, 17, 23, 59))).toBe(false);
      expect(inSeason(new Date(year, 11, 18, 0, 0))).toBe(true);
      expect(inSeason(new Date(year, 11, 31, 23, 59))).toBe(true);
      expect(inSeason(new Date(year, 0, 6, 23, 59))).toBe(true);
      expect(inSeason(new Date(year, 0, 7, 0, 0))).toBe(false);
      expect(inSeason(new Date(year, 6, 1))).toBe(false);
    }
  });

  it('is on by default, remembers the setting and reports changes', () => {
    const storage = memory(), festival = new Festival({ storage, now: christmas }), heard = vi.fn();
    expect(festival.active).toBe(true);
    const stop = festival.subscribe(heard);
    festival.set(false);
    festival.set(false);
    expect(heard.mock.calls).toEqual([[false]]);
    expect(new Festival({ storage, now: christmas })).toMatchObject({ enabled: false, active: false });
    stop();
    festival.set(true);
    expect(heard).toHaveBeenCalledTimes(1);
    expect(new Festival({ storage, now: summer })).toMatchObject({ enabled: true, active: false });
  });

  it('leaves measurements alone unless the page asks for it', () => {
    expect(new Festival({ measured: true, now: christmas }).active).toBe(false);
    expect(new Festival({ measured: true, forced: true, now: summer }).active).toBe(true);
    expect(new Festival({ forced: false, now: christmas }).active).toBe(false);
    expect([forcedFestival('?festival=on'), forcedFestival('?a=1&festival=off'), forcedFestival('?festival=x'), forcedFestival('')]).toEqual([true, false, undefined, undefined]);
  });

  it('works without storage', () => {
    const broken = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } };
    const festival = new Festival({ storage: broken, now: christmas });
    festival.set(false);
    expect(festival.active).toBe(false);
  });
});

describe('festival tree', () => {
  const home = { x: 20, y: 20 }, open = () => true;
  const thing = (x: number, y: number, radius = 1): Obstacle => ({ x, y, radius, halfWidth: 12, height: 0 });

  it('stands beside the headquarters, outside its footprint', () => {
    const spot = treeSpot(home, [], open)!;
    expect(Math.max(Math.abs(spot.x - home.x), Math.abs(spot.y - home.y))).toBeGreaterThan(1.5);
  });

  it('moves for a building, keeps a place that still fits, and stays away when nothing is free', () => {
    const first = treeSpot(home, [], open)!, second = treeSpot(home, [thing(first.x, first.y)], open)!;
    expect(second).not.toEqual(first);
    expect(treeSpot(home, [], open, second)).toBe(second);
    expect(treeSpot(home, [], () => false)).toBeNull();
  });

  it('never stands in front of a deposit', () => {
    const first = treeSpot(home, [], open)!, behind = thing(first.x - 1.5, first.y - 1.5);
    expect(treeCovers(first, behind, behind.halfWidth, 0)).toBe(true);
    expect(treeSpot(home, [behind], open)).not.toEqual(first);
    expect(treeCovers(first, { x: first.x + 1, y: first.y + 1 }, 12, 0)).toBe(false);
  });
});

describe('festival art', () => {
  const index = JSON.parse(readFileSync('public/assets/festival/index.json', 'utf8')) as Record<string, FestivalPicture>;
  const manifestFile = JSON.parse(readFileSync('public/assets/manifest.json', 'utf8')), manifest = manifestFile.assets;

  it('has both densities of every picture', () => {
    for (const id of festivalPictures(Object.keys(FACTIONS) as FactionId[])) {
      expect(index[id], id).toBeDefined();
      expect(existsSync(`public/assets/festival/${id}.avif`), id).toBe(true);
      expect(existsSync(`public/assets/detail/festival-${id}.avif`), id).toBe(true);
    }
  });

  it('keeps the canvas of every snowed picture, so clicks still match', () => {
    for (const id of PROPS) {
      const { width, height, anchor } = manifest[id];
      expect(index[id], id).toEqual({ width, height, anchor });
      expect(avifSize(`public/assets/festival/${id}.avif`), id).toEqual([width, height]);
    }
    for (const biome of BIOMES) {
      // One layout serves both sheets.
      expect(avifSize('public' + snowedSheet(biome)), biome).toEqual(avifSize(`public/assets/scenery-${biome}.avif`));
      const models = Object.keys(manifest).filter(id => manifest[id].biome === biome);
      expect(models.length).toBeGreaterThan(10);
      for (const id of models) expect(avifSize('public' + snowedDetail(id)), id).toEqual([manifest[id].detail[0].w, manifest[id].detail[0].h]);
    }
    expect(snowedBiome('cavern')).toBeNull();
    expect(avifSize('public' + SNOWED_GROUND.url)).toEqual([SNOWED_CELLS * SHEET.cell * SHEET_DENSITY, SHEET.cell * SHEET_DENSITY]);
  });

  it('covers every building with snow, and a gate in both poses', () => {
    for (const id of Object.keys(manifest).filter(id => manifest[id].kind === 'building')) {
      const { anchor, width, height } = manifest[id];
      for (const name of manifest[id].animations.open ? [roofSnow(id), roofSnow(id, true)] : [roofSnow(id)]) {
        const snow = index[name];
        expect(snow, name).toBeDefined();
        // Cropped, but still inside the canvas of the building.
        expect(snow.anchor[0] <= anchor[0] && snow.anchor[1] <= anchor[1], name).toBe(true);
        expect(snow.width - snow.anchor[0] <= width - anchor[0] && snow.height - snow.anchor[1] <= height - anchor[1], name).toBe(true);
      }
    }
  });

  it('keeps no picture without a use', () => {
    const used = new Set([...festivalPictures(Object.keys(FACTIONS) as FactionId[]), ...PROPS, 'gift-wood', 'gift-ore', 'gift-crystal',
      ...Object.keys(manifest).filter(id => manifest[id].kind === 'building').flatMap(id => manifest[id].animations.open ? [roofSnow(id), roofSnow(id, true)] : [roofSnow(id)])]);
    expect(Object.keys(index).sort()).toEqual([...used].sort());
    expect(readdirSync('public/assets/festival').sort()).toEqual([...[...used, 'ground'].map(id => `${id}.avif`), 'index.json'].sort());
    const models = Object.keys(manifest).filter(id => BIOMES.includes(manifest[id].biome));
    expect(readdirSync('public/assets/detail').filter(name => name.startsWith('festival-')).sort()).toEqual([...used, ...models].map(id => `festival-${id}.avif`).sort());
  });

  it('is fetched ahead for the biome of the match only, and only during the festival', () => {
    const plain = battleArtUrls(manifestFile, ['orcs'], 'marsh').flat(), festive = battleArtUrls(manifestFile, ['orcs'], 'marsh', true).flat();
    expect(plain.filter(url => /festival|snowed/.test(url))).toEqual([]);
    expect(festive.filter(url => !plain.includes(url))).toEqual(['/assets/scenery-marsh-snowed.avif', '/assets/festival/ground.avif']);
  });

  it('stays out of the manifest and small', () => {
    expect(Object.keys(manifest).filter(id => id.includes('festival'))).toEqual([]);
    const bytes = festivalPictures(['orcs', 'fairies']).reduce((sum, id) => sum + statSync(`public/assets/festival/${id}.avif`).size, 0);
    expect(bytes).toBeLessThan(150_000);
  });

  it('gives every headquarters and tree lights', () => {
    for (const [id, { lights }] of Object.entries(index)) {
      if (!/^snow-.*-hq$/.test(id) && !/^tree-(orcs|fairies|dwarves|undead|tideborn|automata)$/.test(id)) continue;
      expect(lights!.length, id).toBeGreaterThan(8);
    }
  });
});

it('dresses models once their picture is there, and nothing in a cavern', () => {
  const ready = new Set(['snowed-forest-spruce', 'festival-village']);
  const art = { enabled: true, hasEnvironment: (id: string) => ready.has(id) } as unknown as ArtRuntime;
  const scenery = new FestivalScenery({} as Phaser.Scene, art, false, 1, () => {});
  expect(scenery.dress('forest-spruce')).toBe('forest-spruce');
  (festival as unknown as { shown: boolean }).shown = true;
  expect(scenery.dress('forest-spruce')).toBe('snowed-forest-spruce');
  expect(scenery.dress('forest-cedar')).toBe('forest-cedar');
  expect(scenery.dress('village', 1)).toBe('village');
  scenery.dispose();
  (festival as unknown as { shown: boolean }).shown = false;
});

describe('snow', () => {
  it('stays out of caverns and thins out in a desert', () => {
    expect(snowOnLevel(1, ['grass', 'grass', 'sand'], 0)).toBe(1);
    expect(snowOnLevel(1, ['grass', 'sand', 'sand'], 0)).toBe(0.5);
    // Real snow slows units down, so it must not look like the festival's.
    expect(snowOnLevel(1, ['grass', 'grass', 'snow'], 0)).toBe(0.5);
    expect([snowOnLevel(1, ['grass'], 0, 'snow'), snowOnLevel(1, ['grass'], 0, 'desert'), snowOnLevel(1, ['grass'], 0, 'forest')]).toEqual([0.5, 0.5, 1]);
    expect(snowOnLevel(1, ['grass'], 1)).toBe(0);
    expect(snowOnLevel(0, ['grass'], 0)).toBe(0);
  });

  it('settles on a building the player has seen without it, and lies already on one that comes into sight', () => {
    const roofs = new Settling(false), frame = (id: number, ready: boolean, seconds = 0.35) => { roofs.begin(); return roofs.cover(id, ready, seconds); };
    expect(frame(1, true)).toBe(1);
    expect(frame(2, false)).toBe(0);
    const covers = [1, 2, 3, 4, 5].map(() => frame(2, true));
    expect(covers[0]).toBeCloseTo(0.25);
    expect(covers.slice(3)).toEqual([1, 1]);
    // Out of sight for a frame, so it starts over.
    expect(frame(1, true)).toBe(1);
    expect(frame(2, true)).toBe(1);
    const still = new Settling(true);
    still.begin(); still.cover(3, false, 1); still.begin();
    expect(still.cover(3, true, 0)).toBe(1);
  });

  it('puts the gift of a worker on its back', () => {
    // Facing 1 looks at the viewer, 5 away from it.
    expect(onBack(1)).toMatchObject({ depth: -0.01 });
    expect(onBack(5)).toMatchObject({ depth: 0.01 });
    expect(onBack(1).y).toBeLessThan(0);
    expect(onBack(7).x).toBeCloseTo(-onBack(3).x);
  });

  it('keeps a bounded number of flakes inside the window', () => {
    expect([clusterCount(640, 360), clusterCount(3840, 2160)]).toEqual([30, 87]);
    for (const value of [-5000, -65, 0, 863, 865, 99999]) {
      expect(wrap(value, 800)).toBeGreaterThanOrEqual(-64);
      expect(wrap(value, 800)).toBeLessThan(864);
    }
  });
});
