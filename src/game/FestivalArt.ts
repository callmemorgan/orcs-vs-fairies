import type { FactionId } from '../core/types';
import type ArtRuntime from './ArtRuntime';

/** One entry of public/assets/festival/index.json, written by scripts/pack_festival.py. */
export interface FestivalPicture {
  width: number;
  height: number;
  anchor: [number, number];
  /** Light places in pixels from the anchor, each with its color. */
  lights?: [number, number, string][];
}

/** Scenery that has a snowed version with the same outline. */
const SNOWED = ['tree-oak', 'tree-pine', 'stump', 'sapling'] as const;
const HOUSES: Record<FactionId, string> = { orcs: 'orc', fairies: 'fairy', dwarves: 'dwarf', undead: 'undead', tideborn: 'tideborn', automata: 'automata' };
const ROLES = ['hq', 'barracks', 'depot', 'tower'] as const;

/** Every picture a match between these factions uses. */
export function festivalPictures(factions: Iterable<FactionId>): string[] {
  return [...SNOWED, ...[...new Set(factions)].flatMap(faction => [`tree-${faction}`, ...ROLES.map(role => `snow-${HOUSES[faction]}-${role}`)])];
}

/** Downloads the festival art of one match and adds it to the scenery. A picture that fails is simply left out. */
export class FestivalArt {
  private readonly pictures = new Map<string, FestivalPicture>();
  private readonly names = new Map<string, string>();
  private stopped = false;
  private requested = false;

  constructor(private readonly art: ArtRuntime) {}

  load(factions: Iterable<FactionId>): void {
    if (this.requested || !this.art.enabled || typeof Image === 'undefined') return;
    this.requested = true;
    void this.download(festivalPictures(factions)).catch(() => {});
  }

  get(id: string): FestivalPicture | undefined { return this.pictures.get(id); }

  /** The snowed version of a piece of scenery, once it has arrived. */
  snowed(id: string): string { return this.names.get(id) ?? id; }

  stop(): void { this.stopped = true; }

  private async download(ids: string[]): Promise<void> {
    const response = await fetch('/assets/festival/index.json');
    if (!response.ok) return;
    const index = await response.json() as Record<string, FestivalPicture>;
    await Promise.allSettled(ids.map(async id => {
      const picture = index[id], image = new Image();
      if (!picture) return;
      image.src = `/assets/festival/${id}.avif`;
      await image.decode();
      if (this.stopped) return;
      const outline = SNOWED.find(name => name === id);
      if (!this.art.addScenery(`festival-${id}`, image, { ...picture, outline }, `/assets/detail/festival-${id}.avif`)) return;
      this.pictures.set(id, picture);
      if (outline) this.names.set(outline, `festival-${id}`);
    }));
  }
}
