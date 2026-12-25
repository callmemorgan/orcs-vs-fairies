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

/** Small props that have a snowed version with the same outline. */
export const PROPS: readonly string[] = ['sapling', 'market', 'village', 'ruin-pillar'];
const HOUSES: Record<FactionId, string> = { orcs: 'orc', fairies: 'fairy', dwarves: 'dwarf', undead: 'undead', tideborn: 'tideborn', automata: 'automata' };
const ROLES = ['hq', 'barracks', 'depot', 'tower'] as const;

/** The snow on a building, by its art. A raised gate has another shape than a closed one. */
export const roofSnow = (artId: string, open = false): string => `snow-${artId.replace(':', '-')}${open ? '-open' : ''}`;

/** What a match between these factions shows from early on. Everything else arrives when it is first needed. */
export function festivalPictures(factions: Iterable<FactionId>): string[] {
  return [...new Set(factions)].flatMap(faction => [`tree-${faction}`, ...ROLES.map(role => roofSnow(`${HOUSES[faction]}-${role}`))]);
}

/** Downloads the festival art of one match and adds it to the scenery. A picture that fails is simply left out. */
export class FestivalArt {
  private readonly pictures = new Map<string, FestivalPicture>();
  private readonly requested = new Set<string>();
  private index?: Promise<Record<string, FestivalPicture>>;
  private stopped = false;

  constructor(private readonly art: ArtRuntime) {}

  load(factions: Iterable<FactionId>): void {
    for (const id of festivalPictures(factions)) this.want(id);
  }

  /** The picture, or undefined until it has arrived. The first call asks for it. */
  want(id: string): FestivalPicture | undefined {
    if (!this.requested.has(id) && this.art.enabled && typeof Image !== 'undefined') {
      this.requested.add(id);
      void this.download(id).catch(() => {});
    }
    return this.pictures.get(id);
  }

  get(id: string): FestivalPicture | undefined { return this.pictures.get(id); }

  stop(): void { this.stopped = true; }

  private async download(id: string): Promise<void> {
    this.index ??= fetch('/assets/festival/index.json').then(response => response.ok ? response.json() : {});
    const picture = (await this.index)[id];
    // Modded buildings have other artwork, so there is no snow for them.
    if (!picture || this.stopped) return;
    const image = new Image();
    image.src = `/assets/festival/${id}.avif`;
    await image.decode();
    if (this.stopped) return;
    const outline = PROPS.includes(id) ? id : undefined;
    if (this.art.addScenery(`festival-${id}`, image, { ...picture, outline }, `/assets/detail/festival-${id}.avif`)) this.pictures.set(id, picture);
  }
}
