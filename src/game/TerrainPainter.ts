import Phaser from 'phaser';
import type { GameState } from '../core/types';
import { changedArea, packTerrain, type PixelRect } from './TerrainCells';
import { NOISE_SIZE, terrainNoise } from './TerrainNoise';
import { SHEET, SHEET_SLOTS, TERRAIN_FRAGMENT } from './TerrainShader';

const MAP_KEY = '__ovf_terrain_map', SHEET_KEY = '__ovf_terrain_sheet', NOISE_KEY = '__ovf_terrain_noise';
/** Space around the map diamond, equal to the camera bounds set by GameScene. */
const SIDE = 64, ABOVE = 160, BELOW = 160;
const MAX_CHUNK = 4096;
const SHEET_IMAGES: Record<keyof typeof SHEET_SLOTS, string> = {
  water: 'tile-water', shallows: 'tile-shallows', ice: 'tile-ice', mud: 'tile-mud', road: 'tile-dirt-0', sand: 'tile-sand',
  rock: 'tile-rock', snow: 'tile-snow', grass: 'tile-grass-0', forest: 'tile-forest', grass1: 'tile-grass-1', grass2: 'tile-grass-2',
  grass3: 'tile-grass-3', road1: 'tile-dirt-1', road2: 'tile-dirt-2', stones: 'tile-rock', bridge: 'tile-bridge', thicket: 'tree-pine',
};
/** The visible part of tree-pine.png, down to the foot of its trunk. */
const PINE = { x: 38, y: 53, width: 109, height: 155 };
/** Small conifers, back to front as [x, foot y, height] around the tile center. They mark forest as impassable. */
const THICKET = [[-3, -5, 25], [12, -1, 23], [-15, 1, 24], [1, 5, 26], [16, 6, 19], [-9, 10, 21], [7, 12, 20]] as const;

interface Chunk extends PixelRect { surface: Phaser.GameObjects.RenderTexture }

/** Average color of the slab under the rock artwork. */
const SLAB = [139, 155, 160];
/**
 * Outline of the boulders in tile-rock.png on its 64-pixel canvas. Boulders and slab share one
 * material, so color cannot separate them. Without the slab they stand on blended ground.
 */
const BOULDERS = [
  [9, 46], [8, 41], [11, 36.5], [16, 35], [22, 35], [23.5, 32.5], [25, 29], [28, 26], [33, 26], [37, 28], [39.5, 32], [42, 35], [41.5, 37.5],
  [46, 36.5], [51, 38], [55, 42], [54, 46.5], [47, 48.5], [43, 51], [39, 53], [31, 55], [25, 53.5], [22, 48], [19, 49], [12, 48],
] as const;

/**
 * Paints the ground once into a cached texture with a fragment shader: blended terrain borders,
 * shorelines, terraces and the misty map edge. A terrain change repaints only the area around it.
 * Without WebGL or the tile artwork it reports false and GameScene draws plain tiles instead.
 */
export class TerrainPainter {
  private chunks: Chunk[] = [];
  private shader: Phaser.GameObjects.Shader | null = null;
  private packed: Uint8ClampedArray | null = null;
  private width = 0;
  private height = 0;
  private level = -1;
  private failed = false;

  constructor(private readonly scene: Phaser.Scene, private readonly ox: number, private readonly oy: number) {}

  /** Whether the shader currently supplies the visible ground. */
  get active(): boolean { return this.chunks.length > 0; }

  paint(state: GameState, level: number): boolean {
    const terrain = level === 0 ? state.terrain : state.world?.levels[level]?.terrain;
    if (!terrain || !this.prepare()) return false;
    const packed = packTerrain({ width: state.width, height: state.height, terrain, elevation: state.world?.levels[level]?.elevation }, state.seed || 7);
    try {
      this.uploadMap(packed, state.width, state.height);
      this.createSurfaces(state.width, state.height);
      this.draw(this.bounds);
    } catch (error) {
      console.warn('Blended terrain is unavailable; using plain tiles.', error);
      this.failed = true;
      this.clear();
      return false;
    }
    this.packed = packed;
    this.level = level;
    return true;
  }

  /** Repaints what a terrain change affects. Returns false if a full paint is needed. */
  patch(state: GameState, level: number): boolean {
    const terrain = level === 0 ? state.terrain : state.world?.levels[level]?.terrain;
    if (!this.active || !this.packed || !terrain || level !== this.level || state.width !== this.width || state.height !== this.height) return false;
    const packed = packTerrain({ width: state.width, height: state.height, terrain, elevation: state.world?.levels[level]?.elevation }, state.seed || 7);
    const area = changedArea(this.packed, packed, state.width);
    this.packed = packed;
    if (!area) return true;
    this.uploadMap(packed, state.width, state.height);
    this.draw(area);
    return true;
  }

  /** Canvas contents survive a lost WebGL context, but the painted surfaces must be redrawn. */
  restore(): void {
    this.clear();
    for (const key of [SHEET_KEY, NOISE_KEY]) if (this.scene.textures.exists(key)) (this.scene.textures.get(key) as Phaser.Textures.CanvasTexture).refresh();
  }

  dispose(): void {
    this.clear();
    if (typeof this.scene.textures?.exists !== 'function') return;
    for (const key of [MAP_KEY, SHEET_KEY, NOISE_KEY]) if (this.scene.textures.exists(key)) this.scene.textures.remove(key);
  }

  private get bounds(): PixelRect {
    const span = this.width + this.height;
    return { x: -this.height * 32 - SIDE, y: -ABOVE, width: span * 32 + SIDE * 2, height: span * 16 + ABOVE + BELOW };
  }

  private clear(): void {
    for (const chunk of this.chunks) chunk.surface.destroy();
    this.chunks = [];
    this.shader?.destroy();
    this.shader = null;
    this.packed = null;
  }

  private prepare(): boolean {
    const { textures } = this.scene, renderer = this.scene.game?.renderer;
    if (this.failed || !renderer || renderer.type !== Phaser.WEBGL || typeof this.scene.make?.shader !== 'function') return false;
    if (Object.values(SHEET_IMAGES).some(id => !textures.exists(`env:${id}`))) return false;
    return (textures.exists(NOISE_KEY) || this.buildNoise()) && (textures.exists(SHEET_KEY) || this.buildSheet());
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

  private buildSheet(): boolean {
    const scratch = document.createElement('canvas');
    scratch.width = scratch.height = SHEET.cell;
    const pen = scratch.getContext('2d', { willReadFrequently: true });
    const texture = this.scene.textures.createCanvas(SHEET_KEY, SHEET.width, SHEET.height);
    if (!pen || !texture) return false;
    const sheet = texture.getContext();
    for (const [name, slot] of Object.entries(SHEET_SLOTS) as [keyof typeof SHEET_SLOTS, number][]) {
      const sheetX = slot % SHEET.columns * SHEET.cell, sheetY = Math.floor(slot / SHEET.columns) * SHEET.cell;
      const source = this.scene.textures.get(`env:${SHEET_IMAGES[name]}`).getSourceImage() as HTMLImageElement;
      if (name === 'thicket') {
        sheet.imageSmoothingQuality = 'high';
        for (const [x, foot, height] of THICKET) {
          const width = height * PINE.width / PINE.height;
          sheet.drawImage(source, PINE.x, PINE.y, PINE.width, PINE.height, sheetX + SHEET.centerX + x - width / 2, sheetY + SHEET.centerY + foot - height, width, height);
        }
        continue;
      }
      const objects = name === 'stones' || name === 'bridge';
      // Flat tiles are 64×32 around their center; the older 64×64 images leave room above.
      const left = SHEET.centerX - 32, top = SHEET.centerY - (source.height > source.width / 2 ? 44 : 16), height = source.height * 64 / source.width;
      pen.clearRect(0, 0, SHEET.cell, SHEET.cell);
      // Extend flat tiles past their antialiased outline, so no seam shows between tiles.
      if (!objects) for (const [dx, dy] of [[-2, 0], [2, 0], [0, -2], [0, 2], [-1, 0], [1, 0], [0, -1], [0, 1]]) pen.drawImage(source, left + dx, top + dy, 64, height);
      pen.drawImage(source, left, top, 64, height);
      if (name === 'stones') {
        pen.globalCompositeOperation = 'destination-in';
        pen.beginPath();
        for (const [x, y] of BOULDERS) pen.lineTo(left + x, top + y);
        pen.fill();
        pen.globalCompositeOperation = 'source-over';
      }
      sheet.drawImage(scratch, sheetX, sheetY);
      if (slot > 9) continue;
      const core = pen.getImageData(SHEET.centerX - 14, SHEET.centerY - 7, 28, 14).data, sum = [0, 0, 0];
      for (let i = 0; i < core.length; i += 4) for (let c = 0; c < 3; c++) sum[c] += core[i + c];
      const mean = name === 'rock' ? SLAB : sum.map(value => Math.round(value / (core.length / 4)));
      sheet.fillStyle = `rgb(${mean.join(',')})`;
      sheet.fillRect(slot * SHEET.meanSize, SHEET.meanY, SHEET.meanSize, SHEET.meanSize);
    }
    texture.refresh();
    return true;
  }

  private uploadMap(packed: Uint8ClampedArray, width: number, height: number): void {
    const { textures } = this.scene;
    if (textures.exists(MAP_KEY) && (this.width !== width || this.height !== height)) textures.remove(MAP_KEY);
    const texture = (textures.exists(MAP_KEY) ? textures.get(MAP_KEY) : textures.createCanvas(MAP_KEY, width, height)) as Phaser.Textures.CanvasTexture;
    const image = texture.getContext().createImageData(width, height);
    image.data.set(packed);
    texture.getContext().putImageData(image, 0, 0);
    texture.refresh();
    texture.setFilter(Phaser.Textures.FilterMode.NEAREST);
    this.width = width;
    this.height = height;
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
    this.shader = this.scene.make.shader({
      key: 'ovf-terrain', x: 0, y: 0, width: 1, height: 1,
      config: {
        name: 'OvfTerrain', fragmentSource: TERRAIN_FRAGMENT,
        initialUniforms: {
          uMap: 0, uSheet: 1, uNoise: 2, uGrid: [width, height],
          uBounds: [bounds.x, bounds.y, bounds.width, bounds.height], uRect: [0, 0, 1, 1],
        },
      },
    } as Phaser.Types.GameObjects.Shader.ShaderConfig, false).setOrigin(0, 0);
    this.shader.setTextures([MAP_KEY, SHEET_KEY, NOISE_KEY]);
  }

  private draw(area: PixelRect): void {
    const shader = this.shader!;
    for (const chunk of this.chunks) {
      const x = Math.max(area.x, chunk.x), y = Math.max(area.y, chunk.y);
      const width = Math.min(area.x + area.width, chunk.x + chunk.width) - x, height = Math.min(area.y + area.height, chunk.y + chunk.height) - y;
      if (width <= 0 || height <= 0) continue;
      shader.setPosition(x - chunk.x, y - chunk.y).setSize(width, height);
      shader.setUniform('uRect', [x, y, width, height]);
      chunk.surface.draw(shader);
      chunk.surface.render();
    }
  }
}
