import type { Biome } from '../core/world-types';
import { festival } from '../festival/season';
import { savesData } from './data-saver';
import type { SceneryBiome } from './Scenery';

/** The sheet of a biome under festival snow. It has the layout and the outlines of the ordinary one. */
export type SnowedBiome = `${Biome}-snowed`;
export type SheetBiome = SceneryBiome | SnowedBiome;

/** Boulders and thickets of the ground under snow, for TerrainPainter. */
export const SNOWED_GROUND = { key: 'terrain-snowed', url: '/assets/festival/ground.avif' } as const;

/** Whether to download festival pictures. The snow on the ground and in the air costs nothing. */
export const festive = (): boolean => festival.active && !savesData();
/** No snow falls into caverns. */
export const snowedBiome = (biome: SceneryBiome): SnowedBiome | null => biome === 'cavern' ? null : `${biome}-snowed`;
export const snowedSheet = (biome: Biome): string => `/assets/scenery-${biome}-snowed.avif`;
export const snowedDetail = (id: string): string => `/assets/detail/festival-${id}.avif`;
export const snowedId = (id: string): string => `snowed-${id}`;
