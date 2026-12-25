import { CREATURE_ART, TERRAIN_SHEET, factionArtIds } from './ArtDemand';
import type { FactionId } from '../core/types';
import type { SceneryBiome } from './Scenery';
import { SNOWED_GROUND, snowedSheet } from './SnowedScenery';
import { savesData } from './data-saver';

interface ArtSource { pages?: string[]; image?: string; biome?: SceneryBiome }
interface AtlasSource { key: string; image: string; data: string }

/**
 * Files for the first age of a match, in download order: terrain and props together,
 * then one group for each sheet, the player's own before the opponent's. Later
 * sheets load when a player reaches them.
 */
export function battleArtUrls(manifest: unknown, factions: FactionId[], biome: SceneryBiome = 'temperate', festive = false): string[][] {
  const { assets, atlases } = manifest as { assets?: Record<string, ArtSource>; atlases?: AtlasSource[] };
  if (!assets || !Array.isArray(atlases)) return [];
  const scenery = [...new Set(Object.values(assets).filter(asset => !asset.biome || asset.biome === biome).flatMap(asset => asset.image ?? []))];
  const pagesOf = (ids: readonly string[]) => [...new Set(ids.flatMap(id => assets[id]?.pages ?? []))].sort();
  const pages = new Set([...factions.flatMap(faction => pagesOf(factionArtIds(faction, undefined, 1))), ...pagesOf(CREATURE_ART)]);
  const sheets = [...pages].flatMap(key => atlases.find(atlas => atlas.key === key) ?? []);
  if (festive && biome !== 'cavern') scenery.push(snowedSheet(biome), SNOWED_GROUND.url);
  return [[TERRAIN_SHEET.url, ...scenery], ...sheets.map(sheet => [sheet.data, sheet.image])];
}

/**
 * Downloads match artwork into the HTTP cache while the player is in the menu.
 * The loader later requests the same URLs, which production builds serve as immutable.
 */
export class ArtPrefetcher {
  private waiting: string[][] = [];
  private readonly started = new Set<string>();
  private running = false;

  /** Replaces what is still waiting. A group in progress continues, since most of its bytes may be paid for. */
  request(groups: string[][]) {
    this.waiting = savesData() ? [] : groups;
    if (!this.running) void this.run();
  }

  /** Leaves the connection to the match loader. */
  stop() { this.waiting = []; }

  /** One group at a time, so the opponent's atlas never slows down the player's own. */
  private async run() {
    this.running = true;
    for (let group = this.waiting.shift(); group; group = this.waiting.shift()) {
      await Promise.all(group.filter(url => !this.started.has(url)).map(url => this.download(url)));
    }
    this.running = false;
  }

  private async download(url: string) {
    this.started.add(url);
    try {
      const response = await fetch(url, { priority: 'low' } as RequestInit);
      await response.blob();
    } catch {
      this.started.delete(url);
    }
  }
}
