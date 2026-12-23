import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ArtPrefetcher, battleArtUrls } from '../src/game/ArtPrefetch';

const manifest = JSON.parse(readFileSync('public/assets/manifest.json', 'utf8'));
let finish: (() => void)[] = [];
const requested = () => vi.mocked(fetch).mock.calls.map(call => call[0]);
const settle = async () => { finish.splice(0).forEach(resolve => resolve()); await new Promise(resolve => setTimeout(resolve)); };

beforeEach(() => {
  finish = [];
  vi.stubGlobal('navigator', {});
  vi.stubGlobal('fetch', vi.fn(() => new Promise(resolve => finish.push(() => resolve({ blob: async () => null })))));
});
afterEach(() => vi.unstubAllGlobals());

it('lists scenery, then the main atlas of each faction', () => {
  const [scenery, own, rival, ...rest] = battleArtUrls(manifest, ['dwarves', 'undead']);
  expect(scenery).toContain('/assets/tile-grass-0.webp');
  expect(own).toEqual(['/assets/dwarf-0.json', '/assets/dwarf-0.avif']);
  expect(rival).toEqual(['/assets/undead-0.json', '/assets/undead-0.avif']);
  expect(rest).toEqual([]);
  expect(battleArtUrls(manifest, ['orcs', 'orcs'])).toHaveLength(2);
  expect(battleArtUrls({}, ['orcs'])).toEqual([]);
});

it('downloads one group at a time, once per file, and stops for a match', async () => {
  const art = new ArtPrefetcher();
  art.request([['a'], ['b'], ['c']]);
  expect(requested()).toEqual(['a']);
  await settle();
  expect(requested()).toEqual(['a', 'b']);
  art.request([['a'], ['d'], ['e']]);
  await settle();
  expect(requested()).toEqual(['a', 'b', 'd']);
  art.stop();
  await settle();
  expect(requested()).toEqual(['a', 'b', 'd']);
});

it('respects data saver and very slow connections', () => {
  for (const connection of [{ saveData: true }, { effectiveType: '2g' }]) {
    vi.stubGlobal('navigator', { connection });
    new ArtPrefetcher().request([['a']]);
  }
  expect(fetch).not.toHaveBeenCalled();
});
