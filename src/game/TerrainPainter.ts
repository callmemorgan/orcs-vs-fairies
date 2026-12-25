import Phaser from 'phaser';
import type { GameState, Side } from '../core/types';
import { changedArea, packTerrain, type PixelRect } from './TerrainCells';
import { NOISE_SIZE, terrainNoise } from './TerrainNoise';
import { TERRAIN_FRAGMENT } from './TerrainShader';
import { TERRAIN_SHEET } from './ArtDemand';
import { snowOnLevel } from './FestivalSnow';
import { SNOWED_GROUND } from './SnowedScenery';
import { packDressing, type DressingInput } from './TerrainDressing';

const MAP_KEY = '__ovf_terrain_map', DRESSING_KEY = '__ovf_terrain_dressing', NOISE_KEY = '__ovf_terrain_noise';
/** What LivingWater reads: one texel per tile, and the noise that shapes the shore. */
export const SHORE_TEXTURES = [MAP_KEY, NOISE_KEY] as const;
/** Space around the map diamond, equal to the camera bounds set by GameScene. */
const SIDE = 64, ABOVE = 160, BELOW = 160;
const MAX_CHUNK = 4096;
/**
 * Close-up patches cover this many world pixels each way at this many texels per world pixel, which is 3.8 MiB.
 * The texture side is not a power of two: Phaser would repeat it, and the opposite edge would show in the seam.
 */
const PATCH = 500, PATCH_DENSITY = 2;
/** The most patches kept: 92 MiB, or 46 MiB on a device with little memory. A screen that shows more at once may keep up to 153 MiB. */
const PATCHES = 24, FEW_PATCHES = 12, MANY_PATCHES = 40;

/** The rock of a desert is as red as its deposits. */
const RED_ROCK = [1.36, 0.90, 0.68], ROCK = [1, 1, 1];

interface Chunk extends PixelRect { surface: Phaser.GameObjects.RenderTexture }
interface Patch extends Chunk { /** Order of last use, to replace the oldest. */ used: number }

/**
 * Paints the ground once into a cached texture with a fragment shader: blended terrain borders,
 * shorelines, terraces and the misty map edge. A terrain change repaints only the area around it.
 * While the camera is close, visible parts are painted a second time at twice the resolution.
 * Without WebGL or the tile artwork it reports false and GameScene draws plain tiles instead.
 */
export class TerrainPainter {
  private chunks: Chunk[] = [];
  private shader: Phaser.GameObjects.Shader | null = null;
  private packed: Uint8ClampedArray | null = null;
  private dressing: Uint8ClampedArray | null = null;
  private patches = new Map<string, Patch>();
  /** Surfaces of discarded patches, for the next ones. */
  private spare: Phaser.GameObjects.RenderTexture[] = [];
  private homes = new Map<Side, NonNullable<DressingInput['homes']>[number]>();
  private homesOf: GameState | null = null;
  private sharp = false;
  private frame = 0;
  private width = 0;
  private height = 0;
  private level = -1;
  private failed = false;
  /** Share of snow on open ground, from 0 to 1. Set it before the ground is painted. */
  snow = 0;
  /** The same for the painted level. */
  private lying = 0;
  private stone = ROCK;

  constructor(private readonly scene: Phaser.Scene, private readonly ox: number, private readonly oy: number) {}

  /** Whether the shader currently supplies the visible ground. */
  get active(): boolean { return this.chunks.length > 0; }

  /** `hidden` lists sides whose starting place the player has not been told. */
  paint(state: GameState, level: number, hidden?: ReadonlySet<Side>): boolean {
    const layers = this.prepare() ? this.pack(state, level, hidden) : null;
    if (!layers) return false;
    try {
      this.upload(MAP_KEY, layers.packed, state.width, state.height);
      this.upload(DRESSING_KEY, layers.dressing, state.width, state.height);
      this.width = state.width;
      this.height = state.height;
      this.lying = snowOnLevel(this.snow, state.terrain, level, state.world?.biome);
      this.stone = level === 0 && state.world?.biome === 'desert' ? RED_ROCK : ROCK;
      this.createSurfaces(state.width, state.height);
      this.draw(this.bounds);
    } catch (error) {
      console.warn('Blended terrain is unavailable; using plain tiles.', error);
      this.failed = true;
      this.clear();
      return false;
    }
    this.packed = layers.packed;
    this.dressing = layers.dressing;
    this.level = level;
    return true;
  }

  /** Repaints what a terrain change affects. Returns false if a full paint is needed. */
  patch(state: GameState, level: number, hidden?: ReadonlySet<Side>): boolean {
    if (!this.active || !this.packed || !this.dressing || level !== this.level || state.width !== this.width || state.height !== this.height) return false;
    if (snowOnLevel(this.snow, state.terrain, level, state.world?.biome) !== this.lying) return false;
    const layers = this.pack(state, level, hidden);
    if (!layers) return false;
    const areas = [changedArea(this.packed, layers.packed, state.width), changedArea(this.dressing, layers.dressing, state.width)];
    this.packed = layers.packed;
    this.dressing = layers.dressing;
    if (areas[0]) this.upload(MAP_KEY, layers.packed, state.width, state.height);
    if (areas[1]) this.upload(DRESSING_KEY, layers.dressing, state.width, state.height);
    for (const area of areas) if (area) this.draw(area);
    return true;
  }

  /**
   * Call once per frame. While the camera shows more than one screen pixel per world pixel, the
   * visible ground is repainted at twice the resolution, a patch or two per frame.
   */
  focus(view: { left: number; right: number; top: number; bottom: number }, zoom: number): void {
    if (!this.active) return;
    // The same thresholds as SpriteDetail, so that ground and sprites sharpen together.
    // The most patches this view can touch, wherever it moves, so that panning never switches between sharp and soft.
    const across = (length: number) => Math.ceil(length / PATCH) + 1, needed = across(view.right - view.left) * across(view.bottom - view.top);
    const little = ((globalThis.navigator as Navigator & { deviceMemory?: number } | undefined)?.deviceMemory ?? 8) <= 4;
    const limit = little ? FEW_PATCHES : Math.max(PATCHES, needed);
    const sharp = zoom >= (this.sharp ? 1.1 : 1.25) && needed <= (little ? FEW_PATCHES : MANY_PATCHES);
    if (!sharp) {
      if (this.sharp) for (const patch of this.patches.values()) patch.surface.setVisible(false);
      this.sharp = false;
      return;
    }
    if (!this.sharp) for (const patch of this.patches.values()) patch.surface.setVisible(true);
    this.sharp = true;
    this.frame++;
    const left = view.left - this.ox, right = view.right - this.ox, top = view.top - this.oy, bottom = view.bottom - this.oy;
    const missing: PixelRect[] = [];
    for (let y = Math.floor(top / PATCH) * PATCH; y < bottom; y += PATCH) for (let x = Math.floor(left / PATCH) * PATCH; x < right; x += PATCH) {
      if (!this.crossesMap(x, y)) continue;
      const patch = this.patches.get(`${x},${y}`);
      if (patch) patch.used = this.frame;
      else missing.push({ x, y, width: PATCH, height: PATCH });
    }
    if (!missing.length) return;
    const middle = (rect: PixelRect) => Math.hypot(rect.x + PATCH / 2 - (left + right) / 2, rect.y + PATCH / 2 - (top + bottom) / 2);
    missing.sort((a, b) => middle(a) - middle(b));
    for (const rect of missing.slice(0, missing.length > 4 ? 2 : 1)) {
      const surface = this.patchSurface(limit).setPosition(this.ox + rect.x, this.oy + rect.y);
      const patch = { ...rect, surface, used: this.frame };
      this.patches.set(`${rect.x},${rect.y}`, patch);
      this.drawInto(patch, rect, PATCH_DENSITY);
    }
  }

  /** A new surface, or the one that has been out of view the longest. */
  private patchSurface(limit: number): Phaser.GameObjects.RenderTexture {
    const spare = this.spare.pop();
    if (spare) return spare.setVisible(true);
    if (this.patches.size < limit) {
      return this.scene.add.renderTexture(0, 0, PATCH * PATCH_DENSITY, PATCH * PATCH_DENSITY).setOrigin(0, 0).setScale(1 / PATCH_DENSITY).setDepth(-99.5);
    }
    const [key, oldest] = [...this.patches].reduce((a, b) => b[1].used < a[1].used ? b : a);
    this.patches.delete(key);
    return oldest.surface;
  }

  /** Whether a patch shows any of the map. The mist around it has no detail to add. */
  private crossesMap(x: number, y: number): boolean {
    const right = x + PATCH, bottom = y + PATCH;
    return right / 64 + bottom / 32 > 0 && x / 64 + y / 32 < this.width && bottom / 32 - x / 64 > 0 && y / 32 - right / 64 < this.height;
  }

  /** Starting places the player knows of. One stays known, even after a rival's base is out of sight again. */
  private knownHomes(state: GameState, hidden?: ReadonlySet<Side>): DressingInput['homes'] {
    if (state !== this.homesOf) this.homes.clear();
    this.homesOf = state;
    state.starts.forEach(({ x, y }, index) => {
      const side = index as Side, faction = state.players[side]?.faction;
      if (faction && !hidden?.has(side)) this.homes.set(side, { x, y, faction });
    });
    return [...this.homes].sort(([a], [b]) => a - b).map(([, home]) => home);
  }

  private pack(state: GameState, level: number, hidden?: ReadonlySet<Side>): { packed: Uint8ClampedArray; dressing: Uint8ClampedArray } | null {
    const { width, height, seed } = state, terrain = level === 0 ? state.terrain : state.world?.levels[level]?.terrain;
    if (!terrain) return null;
    const homes = level === 0 ? this.knownHomes(state, hidden) : [];
    return {
      packed: packTerrain({ width, height, terrain, elevation: state.world?.levels[level]?.elevation }, seed || 7),
      // Level 1 is a cavern.
      dressing: packDressing({ width, height, terrain, seed: seed || 7, cavern: level === 1, homes }),
    };
  }

  /** Canvas contents survive a lost WebGL context, but the painted surfaces must be redrawn. */
  restore(): void {
    this.clear();
    if (this.scene.textures.exists(NOISE_KEY)) (this.scene.textures.get(NOISE_KEY) as Phaser.Textures.CanvasTexture).refresh();
  }

  dispose(): void {
    this.clear();
    if (typeof this.scene.textures?.exists !== 'function') return;
    for (const key of [MAP_KEY, DRESSING_KEY, NOISE_KEY]) if (this.scene.textures.exists(key)) this.scene.textures.remove(key);
  }

  private get bounds(): PixelRect {
    const span = this.width + this.height;
    return { x: -this.height * 32 - SIDE, y: -ABOVE, width: span * 32 + SIDE * 2, height: span * 16 + ABOVE + BELOW };
  }

  private clear(): void {
    for (const chunk of this.chunks) chunk.surface.destroy();
    this.chunks = [];
    for (const patch of this.patches.values()) patch.surface.destroy();
    this.patches.clear();
    for (const surface of this.spare) surface.destroy();
    this.spare = [];
    this.sharp = false;
    this.shader?.destroy();
    this.shader = null;
    this.packed = this.dressing = null;
  }

  private prepare(): boolean {
    const { textures } = this.scene, renderer = this.scene.game?.renderer;
    if (this.failed || !renderer || renderer.type !== Phaser.WEBGL || typeof this.scene.make?.shader !== 'function') return false;
    return textures.exists(TERRAIN_SHEET.key) && (textures.exists(NOISE_KEY) || this.buildNoise());
  }

  private buildNoise(): boolean {
    const texture = this.scene.textures.createCanvas(NOISE_KEY, NOISE_SIZE, NOISE_SIZE);
    if (!texture) return false;
    const image = texture.getContext().createImageData(NOISE_SIZE, NOISE_SIZE);
    image.data.set(terrainNoise());
    texture.getContext().putImageData(image, 0, 0);
    texture.refresh();
    return true;
  }

  /** Stores one texel per tile. */
  private upload(key: string, texels: Uint8ClampedArray, width: number, height: number): void {
    const { textures } = this.scene;
    if (textures.exists(key) && (this.width !== width || this.height !== height)) textures.remove(key);
    const texture = (textures.exists(key) ? textures.get(key) : textures.createCanvas(key, width, height)) as Phaser.Textures.CanvasTexture;
    const image = texture.getContext().createImageData(width, height);
    image.data.set(texels);
    texture.getContext().putImageData(image, 0, 0);
    texture.refresh();
    texture.setFilter(Phaser.Textures.FilterMode.NEAREST);
  }

  private createSurfaces(width: number, height: number): void {
    this.clear();
    const { bounds } = this, renderer = this.scene.game.renderer as Phaser.Renderer.WebGL.WebGLRenderer;
    const limit = Math.min(MAX_CHUNK, renderer.getMaxTextureSize());
    for (let y = 0; y < bounds.height; y += limit) for (let x = 0; x < bounds.width; x += limit) {
      const rect = { x: bounds.x + x, y: bounds.y + y, width: Math.min(limit, bounds.width - x), height: Math.min(limit, bounds.height - y) };
      const surface = this.scene.add.renderTexture(this.ox + rect.x, this.oy + rect.y, rect.width, rect.height).setOrigin(0, 0).setDepth(-100);
      this.chunks.push({ ...rect, surface });
    }
    const frosted = this.lying > 0 && this.scene.textures.exists(SNOWED_GROUND.key);
    this.shader = this.scene.make.shader({
      key: 'ovf-terrain', x: 0, y: 0, width: 1, height: 1,
      config: {
        name: 'OvfTerrain', fragmentSource: TERRAIN_FRAGMENT,
        initialUniforms: {
          uMap: 0, uSheet: 1, uNoise: 2, uDressing: 3, uGrid: [width, height],
          uBounds: [bounds.x, bounds.y, bounds.width, bounds.height], uRect: [0, 0, 1, 1], uSoft: 1, uSnow: this.lying,
          uWinter: 4, uWinterReady: frosted ? 1 : 0, uStone: this.stone,
        },
      },
    } as Phaser.Types.GameObjects.Shader.ShaderConfig, false).setOrigin(0, 0);
    this.shader.setTextures([MAP_KEY, TERRAIN_SHEET.key, NOISE_KEY, DRESSING_KEY, frosted ? SNOWED_GROUND.key : TERRAIN_SHEET.key]);
  }

  private draw(area: PixelRect): void {
    for (const chunk of this.chunks) this.drawInto(chunk, area, 1);
    for (const [key, patch] of this.patches) {
      if (patch.x >= area.x + area.width || patch.x + PATCH <= area.x || patch.y >= area.y + area.height || patch.y + PATCH <= area.y) continue;
      // Repaint what is on screen. The rest is only painted again when the camera returns to it.
      if (this.sharp && patch.used === this.frame) { this.drawInto(patch, area, PATCH_DENSITY); continue; }
      this.spare.push(patch.surface.setVisible(false));
      this.patches.delete(key);
    }
  }

  private drawInto(target: Chunk, area: PixelRect, density: number): void {
    const x = Math.max(area.x, target.x), y = Math.max(area.y, target.y), shader = this.shader!;
    const width = Math.min(area.x + area.width, target.x + target.width) - x, height = Math.min(area.y + area.height, target.y + target.height) - y;
    if (width <= 0 || height <= 0) return;
    shader.setPosition((x - target.x) * density, (y - target.y) * density).setSize(width * density, height * density);
    shader.setUniform('uRect', [x, y, width, height]);
    shader.setUniform('uSoft', 0.045 / density);
    target.surface.draw(shader);
    target.surface.render();
  }
}
