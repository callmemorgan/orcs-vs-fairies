import Phaser from 'phaser';
import type { Entity, GameState, FactionId, BuildingRole, UnitRole, Side, Vec } from '../core/types';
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

/** Presentation only: simulation roles resolve through faction content IDs. */
export default class ArtRuntime {
  manifest: Manifest | null = null;
  private sprites = new Map<string, Phaser.GameObjects.Image>();
  private seen = new Set<string>();
  private frames = new Map<string, string>();
  private terrain: Phaser.GameObjects.RenderTexture | null = null;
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
    for(const id of this.requiredIds){const art=this.customArt[id];if(art)this.scene.load.svg(`mod:${id}`,svgDataUrl(art.svg),{width:art.width,height:art.height});}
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
    const requiredFacings = asset.kind === 'unit' ? ['0', '1', '2', '3', '4', '5', '6', '7'] : ['0'];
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
  get groundUsesArt() { return !!this.terrain && !!this.hasEnvironment('tile-grass-0'); }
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
    for (const [key, sprite] of this.sprites) {
      if (this.seen.has(key)) continue;
      sprite.destroy();
      this.sprites.delete(key);
    }
  }
  reset() {
    for (const sprite of this.sprites.values()) sprite.destroy();
    this.sprites.clear();
    this.begin();
  }
  dispose() {
    this.scene.load.off(MANIFEST_LOADED, this.loadManifest);
    this.scene.load.off(Phaser.Loader.Events.COMPLETE, this.onFactionsLoaded);
    this.factionsReady = undefined;
    this.reset();
    this.terrain?.destroy();
    this.terrain = null;
  }
  top(key: string): number | null {
    const sprite = this.sprites.get(key);
    const visualTop: number | undefined = sprite?.getData('visualTop');
    return sprite && visualTop !== undefined ? sprite.y - sprite.displayOriginY + visualTop : null;
  }
  /** Null means this object is still using placeholder art. Sample only on clicks. */
  contains(key: string, x: number, y: number): boolean | null {
    const sprite = this.sprites.get(key);
    if (!sprite) return null;
    const px = Math.floor(x - sprite.x + sprite.displayOriginX);
    const py = Math.floor(y - sprite.y + sprite.displayOriginY);
    if (px < 0 || py < 0 || px >= sprite.width || py >= sprite.height) return false;
    return (this.scene.textures.getPixelAlpha(px, py, sprite.texture.key, sprite.frame.name) ?? 0) > 32;
  }
  private place(key: string, asset: Asset, texture: string, frame: string | undefined, x: number, y: number, depth: number, alpha = 1) {
    let sprite = this.sprites.get(key);
    if (!sprite) {
      sprite = this.scene.add.image(x, y, texture, frame);
      this.sprites.set(key, sprite);
    } else if (sprite.texture.key !== texture || sprite.frame.name !== (frame ?? sprite.texture.firstFrame)) {
      sprite.setTexture(texture, frame);
    }
    const originX = asset.anchor[0] / asset.width, originY = asset.anchor[1] / asset.height;
    if (sprite.originX !== originX || sprite.originY !== originY) sprite.setOrigin(originX, originY);
    if (sprite.x !== x || sprite.y !== y) sprite.setPosition(x, y);
    // Phaser queues a scene-wide depth sort even when the value is unchanged.
    if (sprite.depth !== depth) sprite.setDepth(depth);
    if (sprite.alpha !== alpha) sprite.setAlpha(alpha);
    if (sprite.getData('visualTop') !== asset.visualTop) sprite.setData('visualTop', asset.visualTop);
    this.seen.add(key);
    return true;
  }
  environment(key: string, id: string, x: number, y: number) {
    const asset = this.manifest?.assets[id];
    return !!asset && !!this.hasEnvironment(id) && this.place(key, asset, `env:${id}`, undefined, x, y, y);
  }
  entity(e: Entity, state: GameState, x: number, y: number, viewSide: Side = 0) {
    const definition=entityDefinition(state,e),id=definition.artId??definition.id,custom=this.customArt[id];
    if(custom){if(!this.scene.textures.exists(`mod:${id}`))return false;if(e.kind==='unit'&&e.hp>0)this.renderedUnits++;const alpha=e.hp<=0?Math.max(0,1-e.animTime/1.2):e.illusion&&e.side===viewSide?.55:1;return this.place(`entity:${e.id}`,{...custom,kind:e.kind},`mod:${id}`,undefined,x,y,y,alpha);}
    const asset = this.manifest?.assets[id], animations = asset?.animations;
    if (!asset || !animations) return false;
    let name = e.hp <= 0 ? 'death' : e.kind === 'building' ? (e.progress < 1 ? 'construction' : e.gateOpen ? 'open' : 'idle') : e.animation;
    // The simulation's short attack marker must not truncate a longer rendered recovery.
    const attack = animations.attack;
    if (e.kind === 'unit' && name === 'idle' && e.cooldown > 0 && attack && e.animTime < attack.frames / attack.fps) name = 'attack';
    const animation = animations[name] ?? animations.idle;
    if (!animation) return false;
    const direction = String(e.kind === 'building' ? 0 : ((Math.round(e.facing) % 8) + 8) % 8);
    const frames = animation.directions[direction] ?? animation.directions['0'];
    if (!frames?.length) return false;
    let index: number;
    if (name === 'construction') index = Math.min(frames.length - 1, Math.floor(e.progress * frames.length));
    else if (name === 'death') index = Math.min(frames.length - 1, Math.floor(e.animTime / 1.2 * frames.length));
    else {
      const tick = Math.floor(e.animTime * Math.max(1, animation.fps));
      const order = e.order.type;
      const working = name === 'attack' && e.role === 'worker' && (order === 'gather' || order === 'build');
      index = animation.loop || working ? tick % frames.length : Math.min(tick, frames.length - 1);
    }
    const frame = frames[index], texture = this.frames.get(frame);
    if (!texture) return false;
    if (e.kind === 'unit' && e.hp > 0) this.renderedUnits++;
    return this.place(`entity:${e.id}`, asset, texture, frame, x, y, y, e.illusion && e.side === viewSide ? .55 : 1);
  }
  ground(state: GameState, project: (x: number, y: number) => Vec, underlay?: Phaser.GameObjects.Graphics, level = 0): boolean {
    this.terrain?.destroy();
    this.terrain = null;
    const manifest = this.manifest;
    const grass = manifest?.assets['tile-grass-0'];
    const useArt = !!manifest && !!grass && this.hasEnvironment('tile-grass-0');
    if (!useArt && !underlay) return false;
    const width = (state.width + state.height) * 32 + 128;
    const height = (state.width + state.height) * 16 + 320;
    const renderer = this.scene.game.renderer;
    if (renderer instanceof Phaser.Renderer.WebGL.WebGLRenderer && Math.max(width, height) > renderer.getMaxTextureSize()) return false;
    const left = project(0, state.height).x - 64, top = -80;
    try {
      const texture = this.scene.add.renderTexture(left, top, width, height);
      this.terrain = texture;
      texture.setOrigin(0, 0).setDepth(-100);
      if (underlay) texture.draw(underlay, -left, -top);
      if (useArt) {
        // Resolve availability once per tile kind/variant rather than once per map cell.
        const tiles = new Map<string, Asset>();
        for (const id of ENVIRONMENT_IDS) {
          if (id.startsWith('tile-') && this.hasEnvironment(id)) tiles.set(id, manifest.assets[id]);
        }
        for (let y = 0; y < state.height; y++) {
          for (let x = 0; x < state.width; x++) {
            const variant = ((x * 73856093) ^ (y * 19349663) ^ (state.seed || 7)) >>> 0;
            const terrain = (level === 0 ? state.terrain : state.world?.levels[level]?.terrain)?.[y * state.width + x];
            if (!terrain || ['sand', 'snow', 'forest', 'ice'].includes(terrain)) continue;
            const tile = terrain === 'grass' ? `tile-grass-${variant % 4}` : terrain === 'road' ? `tile-dirt-${variant % 3}` : `tile-${terrain}`;
            const id = tiles.has(tile) ? tile : 'tile-grass-0';
            const asset = tiles.get(id) ?? grass, p = project(x + .5, y + .5);
            texture.stamp(`env:${id}`, undefined, p.x - left - asset.anchor[0], p.y - top - asset.anchor[1], STAMP_ORIGIN);
          }
        }
      }
      texture.render();
      return true;
    } catch {
      this.terrain?.destroy();
      this.terrain = null;
      return false;
    }
  }
}
