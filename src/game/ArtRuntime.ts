import Phaser from 'phaser';
import type { Entity, GameState, FactionId, Side, Vec } from '../core/types';
import { contentArt, contentFactions, entityDefinition, svgDataUrl } from '../core/content-registry';
import type { ContentArt, ContentBundle } from '../core/content-registry';

interface Animation {
  frames: number;
  fps: number;
  loop: boolean;
  directions: Record<string, string[]>;
}

interface Asset {
  kind: 'unit' | 'building' | 'environment';
  width: number;
  height: number;
  anchor: [number, number];
  visualTop?: number;
  pages?: string[];
  animations?: Record<string, Animation>;
  image?: string;
}

interface Manifest {
  schemaVersion: number;
  assets: Record<string, Asset>;
  atlases: { key: string; image: string; data: string }[];
}

const MANIFEST_KEY = 'rts-manifest';
const MANIFEST_LOADED = 'filecomplete-json-rts-manifest';
const ENVIRONMENT_IDS = [
  'tile-grass-0', 'tile-grass-1', 'tile-grass-2', 'tile-grass-3', 'tile-dirt-0', 'tile-dirt-1', 'tile-dirt-2',
  'tile-stone', 'tree-pine', 'tree-oak', 'ore', 'stump', 'ruin-pillar', 'ruin-ring', 'flowers', 'crystal', 'reeds',
  'tile-water', 'tile-shallows', 'tile-mud', 'tile-rock', 'tile-bridge',
];
const NO_ART_TERRAINS: ReadonlySet<string> = new Set(['sand', 'snow', 'forest', 'ice']);
const FACING_STRINGS = ['0', '1', '2', '3', '4', '5', '6', '7'] as const;
const MAX_SPRITE_POOL = 512;
const STAMP_ORIGIN = { originX: 0, originY: 0 };
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every(item => typeof item === 'string');
function assetIds(factions: FactionId[], content?: ContentBundle) {
  const definitions = contentFactions(content);
  return new Set(factions.flatMap(id => [
    ...(definitions[id].unitDefinitions ?? Object.values(definitions[id].units)),
    ...(definitions[id].buildingDefinitions ?? Object.values(definitions[id].buildings)),
  ].filter(asset => !asset.id.startsWith('economy:')).map(asset => asset.artId ?? asset.id)));
}

function validAnimation(value: unknown): value is Animation {
  return record(value) && finite(value.frames) && Number.isInteger(value.frames) && value.frames > 0 &&
    finite(value.fps) && value.fps > 0 && typeof value.loop === 'boolean' && record(value.directions) &&
    Object.keys(value.directions).length > 0 && Object.values(value.directions).every(strings);
}

function validAsset(value: unknown): value is Asset {
  if (!record(value) || !finite(value.width) || value.width <= 0 || !finite(value.height) || value.height <= 0 ||
      !Array.isArray(value.anchor) || value.anchor.length !== 2 || !value.anchor.every(finite) ||
      (value.visualTop !== undefined && !finite(value.visualTop))) return false;
  if (value.kind === 'environment') return typeof value.image === 'string' && value.image.length > 0;
  return (value.kind === 'unit' || value.kind === 'building') && strings(value.pages) &&
    record(value.animations) && validAnimation(value.animations.idle) && Object.values(value.animations).every(validAnimation);
}

function parseManifest(value: unknown): Manifest | null {
  if (!record(value) || value.schemaVersion !== 1 || !record(value.assets) || !Array.isArray(value.atlases)) return null;
  const assets = Object.fromEntries(Object.entries(value.assets).filter((entry): entry is [string, Asset] => validAsset(entry[1])));
  const atlases = value.atlases.filter((atlas: unknown): atlas is Manifest['atlases'][number] =>
    record(atlas) && typeof atlas.key === 'string' && typeof atlas.image === 'string' && typeof atlas.data === 'string',
  );
  return { schemaVersion: 1, assets, atlases };
}

interface SpriteEntry {
  sprite: Phaser.GameObjects.Image;
  texture: string;
  frame: string | undefined;
  originX: number;
  originY: number;
  x: number;
  y: number;
  depth: number;
  alpha: number;
  visible: boolean;
  visualTop: number | undefined;
}

interface TerrainChunk {
  rt: Phaser.GameObjects.RenderTexture;
  cx: number;
  cy: number;
  cw: number;
  ch: number;
}

interface TerrainMeta {
  width: number;
  height: number;
  level: number;
  left: number;
  top: number;
  useArt: boolean;
  tiles: Map<string, Asset>;
  grass: Asset | undefined;
  chunks: TerrainChunk[];
}

/** Presentation only: simulation roles resolve through faction content IDs. */
export default class ArtRuntime {
  manifest: Manifest | null = null;
  private sprites = new Map<string, SpriteEntry>();
  private spritePool: SpriteEntry[] = [];
  private seen = new Set<string>();
  private frames = new Map<string, string>();
  private terrain: Phaser.GameObjects.RenderTexture | null = null;
  private terrainChunks: Phaser.GameObjects.RenderTexture[] = [];
  private terrainMeta: TerrainMeta | null = null;
  private complete = false;
  private pagesLoaded = 0;
  private atlasBytes = 0;
  private assetsInManifest = 0;
  private requiredIds = new Set<string>();
  public renderedUnits = 0;
  constructor(private scene: Phaser.Scene, public enabled = true) {}

  private factionsReady?: () => void;
  private readonly onFactionsLoaded = () => {
    this.ready();
    const callback = this.factionsReady;
    this.factionsReady = undefined;
    callback?.();
  };

  private readonly loadManifest = (_key: string, _type: string, data: unknown) => this.loadAssets(data);

  private customArt: Record<string, ContentArt> = {};
  preload(factions: FactionId[], content?: ContentBundle) {
    this.customArt = contentArt(content);
    this.requiredIds = assetIds(factions, content);
    if (!this.enabled) return;
    for (const id of this.requiredIds) {
      const art = this.customArt[id];
      if (art) this.scene.load.svg(`mod:${id}`, svgDataUrl(art.svg), { width: art.width, height: art.height });
    }
    const cached = this.scene.cache.json.get(MANIFEST_KEY);
    if (cached !== undefined) {
      this.loadAssets(cached);
      return;
    }
    this.scene.load.once(MANIFEST_LOADED, this.loadManifest);
    this.scene.load.json(MANIFEST_KEY, '/assets/manifest.json');
  }

  private loadAssets(data: unknown) {
    const manifest = this.manifest = parseManifest(data);
    this.assetsInManifest = manifest ? Object.keys(manifest.assets).length : 0;
    if (!manifest) return;
    const pages = new Set([...this.requiredIds].flatMap(id => manifest.assets[id]?.pages ?? []));
    for (const atlas of manifest.atlases) {
      if (pages.has(atlas.key) && !this.scene.textures.exists(atlas.key)) {
        this.scene.load.atlas(atlas.key, atlas.image, atlas.data);
      }
    }
    for (const [id, asset] of Object.entries(manifest.assets)) {
      if (asset.kind === 'environment' && asset.image && !this.scene.textures.exists(`env:${id}`)) {
        this.scene.load.image(`env:${id}`, asset.image);
      }
    }
  }

  ready() {
    this.scene.load.off(MANIFEST_LOADED, this.loadManifest);
    this.frames.clear();
    this.complete = false;
    this.pagesLoaded = this.atlasBytes = 0;
    const manifest = this.manifest;
    if (!manifest) return;
    let unique = true;
    for (const atlas of manifest.atlases) {
      if (!this.scene.textures.exists(atlas.key)) continue;
      const texture = this.scene.textures.get(atlas.key);
      this.pagesLoaded++;
      for (const source of texture.source) this.atlasBytes += source.width * source.height * 4;
      for (const name of texture.getFrameNames()) {
        if (this.frames.has(name)) unique = false;
        this.frames.set(name, atlas.key);
      }
    }
    this.complete = unique && ENVIRONMENT_IDS.every(id => this.hasEnvironment(id)) &&
      [...this.requiredIds].every(id => this.customArt[id] ? this.scene.textures.exists(`mod:${id}`) : this.hasAnimationFrames(manifest.assets[id])) &&
      Object.entries(manifest.assets).every(([id, asset]) => asset.kind !== 'environment' || this.hasEnvironment(id));
  }

  /** Reuse cached artwork and request any missing pages for an in-place match restart. */
  useFactions(factions: FactionId[], onReady: () => void) {
    if (!this.enabled) return;
    const ids = assetIds(factions);
    if (this.loaded && ids.size === this.requiredIds.size && [...ids].every(id => this.requiredIds.has(id))) return;
    this.requiredIds = ids;
    this.ready();
    if (this.loaded) return;
    this.factionsReady = onReady;
    this.scene.load.off(Phaser.Loader.Events.COMPLETE, this.onFactionsLoaded);
    this.scene.load.once(Phaser.Loader.Events.COMPLETE, this.onFactionsLoaded);
    this.preload(factions);
    this.scene.load.start();
  }

  private hasAnimationFrames(asset: Asset | undefined): boolean {
    if (!asset?.animations) return false;
    const requiredFacings = asset.kind === 'unit' ? FACING_STRINGS : ['0'];
    const validFrames = (names: string[] | undefined, count: number) =>
      !!names &&
      count > 0 &&
      names.length === count &&
      names.every(name => asset.pages?.includes(this.frames.get(name) ?? ''));
    return Object.values(asset.animations).every(animation =>
      requiredFacings.every(dir => validFrames(animation.directions[dir] ?? animation.directions['0'], animation.frames)) &&
      Object.values(animation.directions).every(names => validFrames(names, animation.frames)),
    );
  }

  get loaded() { return this.complete; }
  get groundUsesArt() { return (!!this.terrain || this.terrainChunks.length > 0) && !!this.hasEnvironment('tile-grass-0'); }
  get loadedAtlasPages() { return this.pagesLoaded; }
  get decodedAtlasMiB() { return this.atlasBytes / 1048576; }
  get assetCount() { return this.assetsInManifest; }
  hasEnvironment(id: string) {
    return this.manifest?.assets[id]?.kind === 'environment' && this.scene.textures.exists(`env:${id}`);
  }
  begin() {
    this.seen.clear();
    this.renderedUnits = 0;
  }
  end() {
    for (const [key, entry] of this.sprites) {
      if (this.seen.has(key)) continue;
      this.sprites.delete(key);
      if (this.spritePool.length < MAX_SPRITE_POOL) {
        if (entry.visible) { entry.sprite.setVisible(false); entry.visible = false; }
        entry.sprite.setActive(false);
        this.spritePool.push(entry);
      } else {
        entry.sprite.destroy();
      }
    }
  }
  reset() {
    for (const entry of this.sprites.values()) entry.sprite.destroy();
    this.sprites.clear();
    for (let i = 0; i < this.spritePool.length; i++) this.spritePool[i].sprite.destroy();
    this.spritePool.length = 0;
    this.begin();
  }
  private destroyTerrain() {
    this.terrain?.destroy();
    this.terrain = null;
    for (let i = 0; i < this.terrainChunks.length; i++) this.terrainChunks[i].destroy();
    this.terrainChunks.length = 0;
    this.terrainMeta = null;
  }
  dispose() {
    this.scene.load.off(MANIFEST_LOADED, this.loadManifest);
    this.scene.load.off(Phaser.Loader.Events.COMPLETE, this.onFactionsLoaded);
    this.factionsReady = undefined;
    this.reset();
    this.destroyTerrain();
  }
  top(key: string): number | null {
    const entry = this.sprites.get(key);
    if (!entry || entry.visualTop === undefined) return null;
    return entry.sprite.y - entry.sprite.displayOriginY + entry.visualTop;
  }
  /** Null means this object is still using placeholder art. Sample only on clicks. */
  contains(key: string, x: number, y: number, usePixelAlpha = true): boolean | null {
    const entry = this.sprites.get(key);
    if (!entry) return null;
    if (!entry.visible) return false;
    const sprite = entry.sprite;
    const px = Math.floor(x - sprite.x + sprite.displayOriginX);
    const py = Math.floor(y - sprite.y + sprite.displayOriginY);
    if (px < 0 || py < 0 || px >= sprite.width || py >= sprite.height) return false;
    if (!usePixelAlpha) return true;
    return (this.scene.textures.getPixelAlpha(px, py, sprite.texture.key, sprite.frame.name) ?? 0) > 32;
  }
  private place(key: string, asset: Asset, texture: string, frame: string | undefined, x: number, y: number, depth: number, alpha = 1, inView = true) {
    let entry = this.sprites.get(key);
    if (!inView) {
      if (entry) {
        if (entry.visible) { entry.sprite.setVisible(false); entry.visible = false; }
        this.seen.add(key);
      }
      return true;
    }
    const originX = asset.anchor[0] / asset.width, originY = asset.anchor[1] / asset.height;
    if (!entry) {
      const pooled = this.spritePool.pop();
      if (pooled) {
        entry = pooled;
        const sprite = entry.sprite;
        if (entry.texture !== texture || entry.frame !== frame) {
          sprite.setTexture(texture, frame);
          entry.texture = texture;
          entry.frame = frame;
        }
        sprite.setVisible(true).setActive(true);
        entry.visible = true;
      } else {
        const sprite = this.scene.add.image(x, y, texture, frame);
        entry = { sprite, texture, frame, originX: sprite.originX, originY: sprite.originY, x, y, depth: sprite.depth, alpha: sprite.alpha, visible: true, visualTop: asset.visualTop };
      }
      this.sprites.set(key, entry);
    } else {
      const sprite = entry.sprite;
      if (!entry.visible) { sprite.setVisible(true); entry.visible = true; }
      if (entry.texture !== texture || entry.frame !== frame) {
        sprite.setTexture(texture, frame);
        entry.texture = texture;
        entry.frame = frame;
      }
    }
    const sprite = entry.sprite;
    if (entry.originX !== originX || entry.originY !== originY) {
      sprite.setOrigin(originX, originY);
      entry.originX = originX;
      entry.originY = originY;
    }
    if (entry.x !== x || entry.y !== y) {
      sprite.setPosition(x, y);
      entry.x = x;
      entry.y = y;
    }
    // Phaser queues a scene-wide depth sort even when the value is unchanged.
    if (entry.depth !== depth) {
      sprite.setDepth(depth);
      entry.depth = depth;
    }
    if (entry.alpha !== alpha) {
      sprite.setAlpha(alpha);
      entry.alpha = alpha;
    }
    entry.visualTop = asset.visualTop;
    this.seen.add(key);
    return true;
  }
  environment(key: string, id: string, x: number, y: number, inView = true) {
    const asset = this.manifest?.assets[id];
    if (!asset || !this.hasEnvironment(id)) return false;
    const texture = `env:${id}`;
    const existing = this.sprites.get(key);
    if (existing && inView && existing.visible && existing.texture === texture && existing.x === x && existing.y === y) {
      this.seen.add(key);
      return true;
    }
    return this.place(key, asset, texture, undefined, x, y, y, 1, inView);
  }
  entity(e: Entity, state: GameState, x: number, y: number, viewSide: Side = 0, inView = true, animTime = e.animTime) {
    const definition = entityDefinition(state, e), id = definition.artId ?? definition.id, custom = this.customArt[id];
    if (custom) {
      if (!this.scene.textures.exists(`mod:${id}`)) return false;
      if (e.kind === 'unit' && e.hp > 0) this.renderedUnits++;
      const alpha = e.hp <= 0 ? Math.max(0, 1 - animTime / 1.2) : e.illusion && e.side === viewSide ? 0.55 : 1;
      return this.place(`entity:${e.id}`, { ...custom, kind: e.kind }, `mod:${id}`, undefined, x, y, y, alpha, inView);
    }
    const asset = this.manifest?.assets[id], animations = asset?.animations;
    if (!asset || !animations) return false;
    let name = e.hp <= 0 ? 'death' : e.kind === 'building' ? (e.progress < 1 ? 'construction' : e.gateOpen ? 'open' : 'idle') : e.animation;
    // The simulation's short attack marker must not truncate a longer rendered recovery.
    const attack = animations.attack;
    if (e.kind === 'unit' && name === 'idle' && e.cooldown > 0 && attack && animTime < attack.frames / attack.fps) name = 'attack';
    const animation = animations[name] ?? animations.idle;
    if (!animation) return false;
    const direction = e.kind === 'building' ? '0' : FACING_STRINGS[((Math.round(e.facing) % 8) + 8) % 8];
    const frames = animation.directions[direction] ?? animation.directions['0'];
    if (!frames?.length) return false;
    let index: number;
    if (name === 'construction') index = Math.min(frames.length - 1, Math.floor(e.progress * frames.length));
    else if (name === 'death') index = Math.min(frames.length - 1, Math.floor(animTime / 1.2 * frames.length));
    else {
      const tick = Math.floor(animTime * Math.max(1, animation.fps));
      const order = e.order.type;
      const working = name === 'attack' && e.role === 'worker' && (order === 'gather' || order === 'build');
      index = animation.loop || working ? tick % frames.length : Math.min(tick, frames.length - 1);
    }
    const frame = frames[index], texture = this.frames.get(frame);
    if (!texture) return false;
    if (e.kind === 'unit' && e.hp > 0) this.renderedUnits++;
    return this.place(`entity:${e.id}`, asset, texture, frame, x, y, y, e.illusion && e.side === viewSide ? 0.55 : 1, inView);
  }
  canPatchGround(state: GameState, level = 0): boolean {
    const meta = this.terrainMeta;
    return !!meta && (!!this.terrain || this.terrainChunks.length > 0) && meta.width === state.width && meta.height === state.height && meta.level === level;
  }
  ground(state: GameState, project: (x: number, y: number) => Vec, underlay?: Phaser.GameObjects.Graphics, level = 0, dirtyTiles?: readonly number[]): boolean {
    const terrainArr = level === 0 ? state.terrain : state.world?.levels[level]?.terrain;
    if (dirtyTiles && dirtyTiles.length > 0 && this.canPatchGround(state, level)) {
      const meta = this.terrainMeta!;
      const sw = state.width, seed = state.seed || 7;
      if (this.terrain) {
        try {
          if (underlay) this.terrain.draw(underlay, -meta.left, -meta.top);
          if (meta.useArt && terrainArr && meta.grass) {
            for (let i = 0; i < dirtyTiles.length; i++) {
              const idx = dirtyTiles[i];
              const x = idx % sw, y = (idx - x) / sw;
              const terrain = terrainArr[idx];
              if (!terrain || NO_ART_TERRAINS.has(terrain)) continue;
              const variant = ((x * 73856093) ^ (y * 19349663) ^ seed) >>> 0;
              const tile = terrain === 'grass' ? `tile-grass-${variant % 4}` : terrain === 'road' ? `tile-dirt-${variant % 3}` : `tile-${terrain}`;
              const id = meta.tiles.has(tile) ? tile : 'tile-grass-0';
              const asset = meta.tiles.get(id) ?? meta.grass, p = project(x + 0.5, y + 0.5);
              this.terrain.stamp(`env:${id}`, undefined, p.x - meta.left - asset.anchor[0], p.y - meta.top - asset.anchor[1], STAMP_ORIGIN);
            }
          }
          this.terrain.render();
          return true;
        } catch {
          this.destroyTerrain();
          return false;
        }
      } else if (meta.chunks.length > 0) {
        try {
          const touched = new Set<TerrainChunk>();
          for (let i = 0; i < dirtyTiles.length; i++) {
            const idx = dirtyTiles[i];
            const x = idx % sw, y = (idx - x) / sw;
            const p = project(x + 0.5, y + 0.5);
            const sx = p.x - 34, sy = p.y - 46, ex = p.x + 34, ey = p.y + 22;
            for (let c = 0; c < meta.chunks.length; c++) {
              const ch = meta.chunks[c];
              if (ex <= ch.cx || sx >= ch.cx + ch.cw || ey <= ch.cy || sy >= ch.cy + ch.ch) continue;
              touched.add(ch);
            }
          }
          if (underlay) {
            for (const ch of touched) ch.rt.draw(underlay, -ch.cx, -ch.cy);
          }
          if (meta.useArt && terrainArr && meta.grass) {
            for (let i = 0; i < dirtyTiles.length; i++) {
              const idx = dirtyTiles[i];
              const x = idx % sw, y = (idx - x) / sw;
              const terrain = terrainArr[idx];
              if (!terrain || NO_ART_TERRAINS.has(terrain)) continue;
              const variant = ((x * 73856093) ^ (y * 19349663) ^ seed) >>> 0;
              const tile = terrain === 'grass' ? `tile-grass-${variant % 4}` : terrain === 'road' ? `tile-dirt-${variant % 3}` : `tile-${terrain}`;
              const id = meta.tiles.has(tile) ? tile : 'tile-grass-0';
              const asset = meta.tiles.get(id) ?? meta.grass, p = project(x + 0.5, y + 0.5);
              const sx = p.x - asset.anchor[0], sy = p.y - asset.anchor[1];
              const ex = sx + asset.width, ey = sy + asset.height;
              for (const ch of touched) {
                if (ex <= ch.cx || sx >= ch.cx + ch.cw || ey <= ch.cy || sy >= ch.cy + ch.ch) continue;
                ch.rt.stamp(`env:${id}`, undefined, sx - ch.cx, sy - ch.cy, STAMP_ORIGIN);
              }
            }
          }
          for (const ch of touched) ch.rt.render();
          return true;
        } catch {
          this.destroyTerrain();
          return false;
        }
      }
    }

    this.destroyTerrain();
    const manifest = this.manifest;
    const grass = manifest?.assets['tile-grass-0'];
    const useArt = !!manifest && !!grass && this.hasEnvironment('tile-grass-0');
    if (!useArt && !underlay) return false;
    const width = (state.width + state.height) * 32 + 128;
    const height = (state.width + state.height) * 16 + 320;
    const renderer = this.scene.game.renderer;
    const maxTex = renderer instanceof Phaser.Renderer.WebGL.WebGLRenderer ? renderer.getMaxTextureSize() : Infinity;
    const left = project(0, state.height).x - 64, top = -80;

    // Resolve availability once per tile kind/variant rather than once per map cell.
    const tiles = new Map<string, Asset>();
    if (useArt) {
      for (const id of ENVIRONMENT_IDS) {
        if (id.startsWith('tile-') && this.hasEnvironment(id)) tiles.set(id, manifest.assets[id]);
      }
    }

    if (Math.max(width, height) <= maxTex) {
      try {
        const texture = this.scene.add.renderTexture(left, top, width, height);
        this.terrain = texture;
        texture.setOrigin(0, 0).setDepth(-100);
        if (underlay) texture.draw(underlay, -left, -top);
        if (useArt && terrainArr) {
          for (let y = 0; y < state.height; y++) {
            for (let x = 0; x < state.width; x++) {
              const variant = ((x * 73856093) ^ (y * 19349663) ^ (state.seed || 7)) >>> 0;
              const terrain = terrainArr[y * state.width + x];
              if (!terrain || NO_ART_TERRAINS.has(terrain)) continue;
              const tile = terrain === 'grass' ? `tile-grass-${variant % 4}` : terrain === 'road' ? `tile-dirt-${variant % 3}` : `tile-${terrain}`;
              const id = tiles.has(tile) ? tile : 'tile-grass-0';
              const asset = tiles.get(id) ?? grass, p = project(x + 0.5, y + 0.5);
              texture.stamp(`env:${id}`, undefined, p.x - left - asset.anchor[0], p.y - top - asset.anchor[1], STAMP_ORIGIN);
            }
          }
        }
        texture.render();
        this.terrainMeta = { width: state.width, height: state.height, level, left, top, useArt, tiles, grass, chunks: [] };
        return true;
      } catch {
        this.destroyTerrain();
        return false;
      }
    }

    // Oversized maps (e.g. huge maps on 4096 max-texture GPUs): bake into tiled RenderTexture chunks.
    const chunkSize = Math.min(2048, maxTex);
    try {
      const cols = Math.ceil(width / chunkSize), rows = Math.ceil(height / chunkSize);
      const chunks: TerrainChunk[] = [];
      for (let ry = 0; ry < rows; ry++) {
        for (let rx = 0; rx < cols; rx++) {
          const cx = left + rx * chunkSize, cy = top + ry * chunkSize;
          const cw = Math.min(chunkSize, left + width - cx), ch = Math.min(chunkSize, top + height - cy);
          const rt = this.scene.add.renderTexture(cx, cy, cw, ch);
          rt.setOrigin(0, 0).setDepth(-100);
          if (underlay) rt.draw(underlay, -cx, -cy);
          this.terrainChunks.push(rt);
          chunks.push({ rt, cx, cy, cw, ch });
        }
      }
      if (useArt && terrainArr) {
        for (let y = 0; y < state.height; y++) {
          for (let x = 0; x < state.width; x++) {
            const variant = ((x * 73856093) ^ (y * 19349663) ^ (state.seed || 7)) >>> 0;
            const terrain = terrainArr[y * state.width + x];
            if (!terrain || NO_ART_TERRAINS.has(terrain)) continue;
            const tile = terrain === 'grass' ? `tile-grass-${variant % 4}` : terrain === 'road' ? `tile-dirt-${variant % 3}` : `tile-${terrain}`;
            const id = tiles.has(tile) ? tile : 'tile-grass-0';
            const asset = tiles.get(id) ?? grass, p = project(x + 0.5, y + 0.5);
            const sx = p.x - asset.anchor[0], sy = p.y - asset.anchor[1];
            const ex = sx + asset.width, ey = sy + asset.height;
            for (let c = 0; c < chunks.length; c++) {
              const ch = chunks[c];
              if (ex <= ch.cx || sx >= ch.cx + ch.cw || ey <= ch.cy || sy >= ch.cy + ch.ch) continue;
              ch.rt.stamp(`env:${id}`, undefined, sx - ch.cx, sy - ch.cy, STAMP_ORIGIN);
            }
          }
        }
      }
      for (let c = 0; c < chunks.length; c++) chunks[c].rt.render();
      this.terrainMeta = { width: state.width, height: state.height, level, left, top, useArt, tiles, grass, chunks };
      return true;
    } catch {
      this.destroyTerrain();
      return false;
    }
  }
}
