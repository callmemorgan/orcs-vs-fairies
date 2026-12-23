import { contentFactions } from '../core/content-registry';
import type { ContentBundle } from '../core/content-registry';
import type { FactionId } from '../core/types';

interface ArtSource { pages?: string[]; image?: string }
interface AtlasSource { key: string; image: string; data: string }

export function factionArtIds(faction: FactionId, content?: ContentBundle): string[] {
  const definition = contentFactions(content)[faction];
  return [
    ...(definition.unitDefinitions ?? Object.values(definition.units)),
    ...(definition.buildingDefinitions ?? Object.values(definition.buildings)),
  ].map(asset => asset.artId ?? asset.id);
}

/** The player asked for less traffic, or the link is too slow for speculative downloads. */
export function savesData(): boolean {
  const connection = (globalThis.navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } } | undefined)?.connection;
  return !!connection?.saveData || !!connection?.effectiveType?.endsWith('2g');
}

/** Files a new match needs, in download order: terrain and props together, then one group for each faction's main atlas. */
export function battleArtUrls(manifest: unknown, factions: FactionId[]): string[][] {
  const { assets, atlases } = manifest as { assets?: Record<string, ArtSource>; atlases?: AtlasSource[] };
  if (!assets || !Array.isArray(atlases)) return [];
  const scenery = Object.values(assets).map(asset => asset.image).filter(image => typeof image === 'string');
  const factionAtlases = [...new Set(factions)].map(faction => {
    const pages = new Set(factionArtIds(faction).flatMap(id => assets[id]?.pages ?? []));
    return atlases
      .filter(atlas => pages.has(atlas.key) && !atlas.key.startsWith('retinue-'))
      .flatMap(atlas => [atlas.data, atlas.image]);
  });
  return [scenery, ...factionAtlases];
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
