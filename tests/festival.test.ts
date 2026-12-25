import { existsSync, readFileSync, statSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { FACTIONS } from '../src/core/content';
import type { FactionId } from '../src/core/types';
import { FESTIVAL_STORAGE_KEY, Festival, forcedFestival, inSeason } from '../src/festival/season';
import { festivalPictures, type FestivalPicture } from '../src/game/FestivalArt';
import { clusterCount, snowOnLevel, wrap } from '../src/game/FestivalSnow';
import { treeCovers, treeSpot, type Obstacle } from '../src/game/FestivalTree';

const christmas = () => new Date(2026, 11, 24), summer = () => new Date(2026, 6, 1);
const memory = (value: string | null = null) => {
  const saved = new Map(value === null ? [] : [[FESTIVAL_STORAGE_KEY, value]]);
  return { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, next: string) => { saved.set(key, next); } };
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
  const manifest = JSON.parse(readFileSync('public/assets/manifest.json', 'utf8')).assets;

  it('has both densities of every picture', () => {
    for (const id of festivalPictures(Object.keys(FACTIONS) as FactionId[])) {
      expect(index[id], id).toBeDefined();
      expect(existsSync(`public/assets/festival/${id}.avif`), id).toBe(true);
      expect(existsSync(`public/assets/detail/festival-${id}.avif`), id).toBe(true);
    }
  });

  it('keeps the canvas of snowed scenery, so clicks still match', () => {
    for (const id of ['tree-oak', 'tree-pine', 'stump', 'sapling']) {
      const { width, height, anchor } = manifest[id];
      expect(index[id]).toEqual({ width, height, anchor });
    }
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

  it('keeps a bounded number of flakes inside the window', () => {
    expect([clusterCount(640, 360), clusterCount(3840, 2160)]).toEqual([30, 87]);
    for (const value of [-5000, -65, 0, 863, 865, 99999]) {
      expect(wrap(value, 800)).toBeGreaterThanOrEqual(-64);
      expect(wrap(value, 800)).toBeLessThan(864);
    }
  });
});
