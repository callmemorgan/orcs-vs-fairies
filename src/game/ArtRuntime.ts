import Phaser from 'phaser';
import { streamAtlas, type AtlasFiles } from './AtlasStream';
import SpriteDetail, { type DetailGrid } from './SpriteDetail';
import { TextureStream, type HitMask } from './TextureStream';
import { facing8 } from '../core/geometry';
import type { Entity, GameState, FactionId, Side, Vec } from '../core/types';
import { CREATURE_ART, TERRAIN_SHEET, factionArtIds } from './ArtDemand';
import { contentArt, entityDefinition, hasBundledArt, svgDataUrl } from '../core/content-registry';
import type { ContentArt, ContentBundle } from '../core/content-registry';
import type { SceneryBiome } from './Scenery';
import { SNOWED_GROUND, snowedBiome, snowedDetail, snowedId, snowedSheet, type SheetBiome } from './SnowedScenery';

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
  detail?: DetailGrid[];
  animations?: Record<string, Animation>;
  image?: string;
  mounts?: { banner: [number, number]; seal: [number, number] };
  /** Small looping field props use a single horizontal strip. */
  frames?: number;
  fps?: number;
  /** Another environment asset with the same canvas, whose outline decides about clicks. */
  outline?: string;
  /** Models of one biome share its sheet, which loads only for maps that show it. */
  biome?: SheetBiome;
  /** Rectangle on that sheet, then its offset on the logical canvas. */
  crop?: [x: number, y: number, width: number, height: number, left: number, top: number];
}

export interface FieldStyle { time?: number; depth?: number; tint?: number; scale?: number; alpha?: number; /** Mirror the picture around its anchor. */ flip?: boolean }

export interface ArtPreloadOptions {
  /** Art IDs the player can already see at launch. Without this set, only retinue atlases are deferred. */
  immediateIds?: ReadonlySet<string>;
  /** Start without atlases for actors that are still out of sight, and stream them from create(). */
  deferSupplemental?: boolean;
  /** Art IDs the match needs by now, checked again while it runs. Without this, every deferred atlas streams at once. */
  wantedIds?: () => ReadonlySet<string>;
  /** Biomes on this map. The first loads with the match, the others in the background. */
  scenery?: readonly SceneryBiome[];
  /** Load the surface under festival snow with the match, so that nothing changes before the player's eyes. */
  festive?: boolean;
  /** Already-fetched manifest JSON to avoid an extra preload round-trip. */
  manifest?: unknown;
}

interface Manifest {
  schemaVersion: number;
  assets: Record<string, Asset>;
  atlases: AtlasFiles[];
}

const MANIFEST_KEY = 'rts-manifest';
const MANIFEST_LOADED = 'filecomplete-json-rts-manifest';
const ENVIRONMENT_IDS = [
  'tile-grass-0', 'tile-grass-1', 'tile-grass-2', 'tile-grass-3', 'tile-dirt-0', 'tile-dirt-1', 'tile-dirt-2',
  'tile-stone', 'ruin-pillar', 'ruin-ring', 'reeds',
  'tile-ice', 'tile-sand', 'tile-snow', 'tile-forest', 'sapling', 'market', 'cargo', 'salvage', 'village', 'monster-den', 'passage',
  'tile-water', 'tile-shallows', 'tile-mud', 'tile-rock', 'tile-bridge',
  'world-fire', 'remains', 'objective-relic', 'objective-banner',
  'artifact-ember-blade', 'artifact-iron-aegis', 'artifact-wind-charm',
];
const sceneryKey = (biome: SheetBiome) => `scenery:${biome}`;
/** Opacity of a tree with a unit behind it, and the seconds it takes to get there. */
const VEILED = 0.3, VEIL_SECONDS = 0.18;
/** Addresses of atlases uploaded in strips. They keep no image in memory, so a lost context loads them again. */
const streamed = new WeakMap<Phaser.Textures.Texture, string>();
/** Solid pixels of each atlas, for the pointer. Reading them from a large image could decode all of it again. */
const hitMasks = new WeakMap<Phaser.Textures.Texture, HitMask>();
/** Above sprites and cosmetics, below the fog. */
const GHOST_DEPTH = 99999.5;
const FACING_STRINGS = ['0', '1', '2', '3', '4', '5', '6', '7'] as const;
const MAX_SPRITE_POOL = 512;
const DEMAND_INTERVAL_MS = 500;
const RETRY_INTERVAL_MS = 10_000;
const STAMP_ORIGIN = { originX: 0, originY: 0 };
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every(item => typeof item === 'string');
function assetIds(factions: FactionId[], content?: ContentBundle) {
  return new Set<string>([...CREATURE_ART, ...factions.flatMap(id => factionArtIds(id, content))]);
}

/** Use the same variation for a full map, a chunk and a single repainted tile. */
function terrainImage(terrain: string, x: number, y: number, seed: number): string {
  if (terrain !== 'grass' && terrain !== 'road') return `tile-${terrain}`;
  // Sampling just the low two bits of a coordinate hash repeats every four cells.
  const key = Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ seed;
  const variant = Math.imul(key ^ (key >>> 16), 0x7feb352d) >>> 8;
  return terrain === 'grass' ? `tile-grass-${variant % 4}` : `tile-dirt-${variant % 3}`;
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
  if (value.mounts !== undefined && (!record(value.mounts) ||
      ![value.mounts.banner, value.mounts.seal].every(pair => Array.isArray(pair) && pair.length === 2 && pair.every(finite)))) return false;
  if (value.kind === 'environment') {
    if (typeof value.image !== 'string' || !value.image) return false;
    if (value.biome !== undefined && !(typeof value.biome === 'string' && Array.isArray(value.crop) && value.crop.length === 6 && value.crop.every(finite))) return false;
    if (value.frames === undefined && value.fps === undefined) return true;
    return finite(value.frames) && Number.isInteger(value.frames) && value.frames > 1 &&
      finite(value.fps) && value.fps > 0;
  }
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

/** Where an idle unit stood when its speed was last measured. */
interface Drift { x: number; y: number; time: number; walking: boolean }
/** Seconds between measurements. Shorter ones would pick up units that only jostle. */
const DRIFT_SAMPLE = 0.15;
/** Tiles a second at which an idle unit starts to walk, and below which it stands again. */
const DRIFT_START = 0.14, DRIFT_STOP = 0.07;
/** Frames a second of a walk at drifting speed. A marching unit takes 10. */
const DRIFT_FPS = 5;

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
  tint: number;
  scale: number;
  flip: boolean;
  visible: boolean;
  lean?: number;
  asset: Asset;
  detail?: string;
  movement?: { facing: number; lastMove: number; cooldown: number; lastAttack: number; fallStart?: number };
  drift?: Drift;
  /** Moved and brightened by a blow. */
  reacting?: boolean;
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
  private deferredPages = new Set<string>();
  private failedPages = new Set<string>();
  private streaming?: AbortController;
  /** Set while atlases stream in behind the loading screen. */
  private opening?: AbortController;
  private openingStreamed = false;
  private masksRequested = false;
  private nextDemandCheck = Infinity;
  public renderedUnits = 0;
  private readonly detail: SpriteDetail;
  private stream: TextureStream | null = null;
  private readonly ghosts: Phaser.GameObjects.Image[] = [];
  private ghostCount = 0;
  constructor(private scene: Phaser.Scene, public enabled = true) {
    this.detail = new SpriteDetail(scene.textures);
  }

  private deferredFailed?: () => void;

  /** Decodes one atlas in the worker and uploads it in strips. Reports false if AtlasStream should try instead. */
  private uploadInStrips(stream: TextureStream, atlas: AtlasFiles, signal: AbortSignal): Promise<boolean> {
    const frames = fetch(atlas.data, { signal }).then(response => response.ok ? response.json() as Promise<object> : null).catch(() => null);
    return new Promise(resolve => stream.load(atlas.image, true, async result => {
      const data = await frames, { textures } = this.scene;
      if (!result) { resolve(false); return; }
      if (!data || signal.aborted || textures.exists(atlas.key)) {
        // A disposed stream has already freed its unfinished textures, but this one was complete.
        stream.release(result.texture);
        resolve(false);
        return;
      }
      const texture = textures.addAtlasJSONHash(atlas.key, result.texture as unknown as HTMLImageElement, data);
      if (texture) {
        streamed.set(texture, atlas.image);
        if (result.mask) hitMasks.set(texture, result.mask);
      }
      resolve(!!texture);
    }));
  }

  /** Prepares hit masks for the deposits, and for atlases that the loading screen brought in the ordinary way. */
  private loadHitMasks() {
    if (!this.stream || this.masksRequested) return;
    this.masksRequested = true;
    const { textures } = this.scene, sheets = [...this.manifest?.atlases ?? []];
    for (const [biome, image] of this.scenerySheets) sheets.push({ key: sceneryKey(biome), image, data: '' });
    for (const { key, image } of sheets) {
      if (!textures.exists(key)) continue;
      const texture = textures.get(key);
      if (!hitMasks.has(texture)) this.stream.loadMask(image, mask => { if (mask) hitMasks.set(texture, mask); });
    }
  }

  /** The GPU copy of a streamed atlas is gone after a lost context, so fetch it from the browser cache again. */
  private readonly restoreStreamed = () => {
    const { textures } = this.scene;
    this.stream?.restart();
    this.reset();
    for (const { key } of this.manifest?.atlases ?? []) {
      if (!textures.exists(key)) continue;
      const texture = textures.get(key), image = streamed.get(texture), glTexture = texture.source[0]?.glTexture;
      if (image && glTexture) this.stream?.load(image, false, () => {}, glTexture);
    }
  };

  private preloadOptions?: ArtPreloadOptions;
  private readonly scenerySheets = new Map<SheetBiome, string>();
  private readonly sceneryRequested = new Set<SheetBiome>();
  /** Opacity of trees with someone behind them, and where it is heading. */
  private readonly veils = new Map<string, { alpha: number; hiding: boolean }>();
  private readonly loadManifest = (_key: string, _type: string, data: unknown) => this.loadAssets(data);

  private customArt: Record<string, ContentArt> = {};
  preload(factions: FactionId[], content?: ContentBundle, options?: ArtPreloadOptions) {
    this.customArt = Object.fromEntries(Object.entries(contentArt(content)).filter(([id]) => !hasBundledArt(content, id)));
    this.requiredIds = assetIds(factions, content);
    this.deferredPages.clear();
    this.preloadOptions = options;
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
    if (options?.manifest !== undefined) {
      this.loadAssets(options.manifest);
      return;
    }
    this.scene.load.once(MANIFEST_LOADED, this.loadManifest);
    this.scene.load.json(MANIFEST_KEY, '/assets/manifest.json');
  }

  private loadAssets(data: unknown) {
    const manifest = this.manifest = parseManifest(data);
    this.assetsInManifest = manifest ? Object.keys(manifest.assets).length : 0;
    if (!manifest) return;
    if (!this.scene.textures.exists(TERRAIN_SHEET.key)) this.scene.load.image(TERRAIN_SHEET.key, TERRAIN_SHEET.url);
    const options = this.preloadOptions;
    this.scenerySheets.clear();
    for (const { biome, image } of Object.values(manifest.assets)) if (biome && image) this.scenerySheets.set(biome, image);
    const surface = options?.scenery?.[0] ?? 'temperate', sheet = this.scenerySheets.get(surface);
    if (sheet && !this.scene.textures.exists(sceneryKey(surface))) this.scene.load.image(sceneryKey(surface), sheet);
    const snowed = options?.festive && this.addSnowed(surface);
    if (snowed) {
      if (!this.scene.textures.exists(sceneryKey(snowed))) this.scene.load.image(sceneryKey(snowed), this.scenerySheets.get(snowed)!);
      if (!this.scene.textures.exists(SNOWED_GROUND.key)) this.scene.load.image(SNOWED_GROUND.key, SNOWED_GROUND.url);
    }
    const immediatePages = new Set<string>();
    const pages = new Set<string>();
    for (const id of this.requiredIds) {
      if (this.customArt[id]) continue;
      const assetPages = manifest.assets[id]?.pages ?? [];
      for (const page of assetPages) {
        pages.add(page);
        const isImmediate = !options?.deferSupplemental ||
          (options.immediateIds ? options.immediateIds.has(id) : !page.startsWith('retinue-'));
        if (isImmediate) immediatePages.add(page);
      }
    }
    if (immediatePages.size) this.openStream();
    for (const atlas of manifest.atlases) {
      if (!pages.has(atlas.key) || this.scene.textures.exists(atlas.key)) continue;
      if (!immediatePages.has(atlas.key)) this.deferredPages.add(atlas.key);
      else if (this.stream) this.loadBehindScreen(atlas);
      else this.scene.load.atlas(atlas.key, atlas.image, atlas.data);
    }
    for (const [id, asset] of Object.entries(manifest.assets)) {
      if (Array.isArray(asset.detail) && asset.detail.length === (asset.kind === 'unit' ? 8 : 1)) {
        // A grid follows the same clip order as the manifest, within one facing.
        asset.detail.forEach((grid, direction) => {
          if (asset.kind === 'environment') {
            const frames = Array.from({ length: asset.frames ?? 1 }, (_, i) => String(i));
            if (asset.biome) this.detail.register(grid, asset.width, asset.height, [id]);
            else this.detail.register(grid, asset.width, asset.height, frames, `env:${id}`);
          } else if (asset.animations && !this.customArt[id]) {
            // A later match may reuse an already loaded faction page without
            // another preload. Register offsets now and fetch only visible art.
            const frames = Object.values(asset.animations).flatMap(clip => clip.directions[direction] ?? []);
            this.detail.register(grid, asset.width, asset.height, frames);
          }
        });
      }
      if (asset.kind === 'environment' && asset.image && !asset.biome && !this.scene.textures.exists(`env:${id}`)) {
        if (asset.frames) {
          this.scene.load.spritesheet(`env:${id}`, asset.image, { frameWidth: asset.width, frameHeight: asset.height });
        } else this.scene.load.image(`env:${id}`, asset.image);
      }
    }
  }

  /** Makes the loading screen wait for an atlas that streams in like the later ones, so its progress bar keeps moving. */
  private loadBehindScreen(atlas: AtlasFiles) {
    const { load, game } = this.scene;
    if (!this.opening) {
      this.opening = new AbortController();
      // The scene is not updating yet, and begin() with it.
      game.events.on(Phaser.Core.Events.STEP, this.pumpOpening);
    }
    const { signal } = this.opening, file = new Phaser.Loader.File(load, { type: 'streamed', key: `streamed:${atlas.key}`, url: atlas.image, cache: false });
    // If it fails now, the match asks for it again like for any other missing sheet.
    this.deferredPages.add(atlas.key);
    file.load = () => {
      file.state = Phaser.Loader.FILE_LOADING;
      void this.streamPage(atlas, signal).then(() => { if (!signal.aborted) load.nextFile(file, true); });
    };
    file.addToCache = () => {};
    load.addFile(file);
  }

  private readonly pumpOpening = () => this.stream?.pump(true);

  private stopOpening() {
    this.opening?.abort();
    this.opening = undefined;
    this.scene.game?.events?.off(Phaser.Core.Events.STEP, this.pumpOpening);
  }

  /** Names the models on a sheet that has arrived. */
  private cutScenery(biome: SheetBiome) {
    const { textures } = this.scene, key = sceneryKey(biome);
    if (!textures.exists(key)) return;
    const texture = textures.get(key);
    for (const [id, asset] of Object.entries(this.manifest?.assets ?? {})) {
      if (asset.biome !== biome || !asset.crop || texture.has(id)) continue;
      const [x, y, width, height, left, top] = asset.crop;
      texture.add(id, 0, x, y, width, height)?.setTrim(asset.width, asset.height, left, top, width, height);
    }
  }

  /** Brings in the scenery of another level, once. Until it arrives, its deposits keep their plain shapes. */
  private requestScenery(biome: SheetBiome) {
    const { load, textures } = this.scene, key = sceneryKey(biome), image = this.scenerySheets.get(biome);
    if (!image || textures.exists(key) || this.sceneryRequested.has(biome)) return;
    this.sceneryRequested.add(biome);
    load.once(`filecomplete-image-${key}`, () => {
      this.cutScenery(biome);
      this.stream?.loadMask(image, mask => { if (mask && textures.exists(key)) hitMasks.set(textures.get(key), mask); });
    });
    load.image(key, image);
    if (!load.isLoading()) load.start();
  }

  /** Lists the models of a biome a second time, under snow. They have the same places on their sheet. */
  private addSnowed(biome: SceneryBiome): SheetBiome | null {
    const snowed = snowedBiome(biome);
    if (!snowed || biome === 'cavern' || !this.manifest || this.scenerySheets.has(snowed)) return snowed;
    const image = snowedSheet(biome);
    this.scenerySheets.set(snowed, image);
    for (const [id, asset] of Object.entries(this.manifest.assets)) {
      if (asset.biome !== biome) continue;
      this.manifest.assets[snowedId(id)] = { ...asset, biome: snowed, image, detail: undefined };
      for (const grid of asset.detail ?? []) this.detail.register({ ...grid, image: snowedDetail(id) }, asset.width, asset.height, [snowedId(id)]);
    }
    return snowed;
  }

  /** Brings in the snow of a festival that begins during the match. `arrived` hears about the ground. */
  requestSnowed(biome: SceneryBiome, arrived: () => void) {
    const { load, textures } = this.scene, snowed = this.addSnowed(biome);
    if (!this.manifest || !snowed) return;
    if (!textures.exists(SNOWED_GROUND.key)) {
      load.once(`filecomplete-image-${SNOWED_GROUND.key}`, arrived);
      load.image(SNOWED_GROUND.key, SNOWED_GROUND.url);
    }
    this.requestScenery(snowed);
    if (!load.isLoading()) load.start();
  }

  private indexAtlas(key: string): boolean {
    if (!this.scene.textures.exists(key)) return true;
    const texture = this.scene.textures.get(key);
    let unique = true;
    this.pagesLoaded++;
    for (const source of texture.source) this.atlasBytes += source.width * source.height * 4;
    for (const name of texture.getFrameNames()) {
      const existing = this.frames.get(name);
      if (existing && existing !== key) unique = false;
      this.frames.set(name, key);
    }
    return unique;
  }

  ready() {
    if (this.opening) this.stopOpening();
    this.scene.load.off(MANIFEST_LOADED, this.loadManifest);
    this.frames.clear();
    this.complete = false;
    this.pagesLoaded = this.atlasBytes = 0;
    const manifest = this.manifest;
    if (!manifest) return;
    let unique = true;
    for (const biome of this.scenerySheets.keys()) this.cutScenery(biome);
    for (const atlas of manifest.atlases) {
      if (!this.scene.textures.exists(atlas.key)) continue;
      this.deferredPages.delete(atlas.key);
      if (!this.indexAtlas(atlas.key)) unique = false;
    }
    this.complete = unique && ENVIRONMENT_IDS.every(id => this.hasEnvironment(id)) &&
      [...this.requiredIds].every(id => {
        if (this.customArt[id]) return this.scene.textures.exists(`mod:${id}`);
        const asset = manifest.assets[id];
        if (asset?.pages?.length && asset.pages.every(page => this.deferredPages.has(page))) return true;
        return this.hasAnimationFrames(asset);
      }) &&
      Object.entries(manifest.assets).every(([id, asset]) => asset.kind !== 'environment' ||
        !!asset.biome && asset.biome !== (this.preloadOptions?.scenery?.[0] ?? 'temperate') ||
        this.hasEnvironment(id) && (!asset.frames || this.scene.textures.get(`env:${id}`).getFrameNames().length === asset.frames));
  }

  /** Prepares background uploads, once the renderer exists. */
  private openStream() {
    if (this.stream) return;
    this.stream = TextureStream.create(this.scene);
    if (!this.stream) return;
    this.detail.stream = this.stream;
    this.scene.game.renderer.on(Phaser.Renderer.Events.RESTORE_WEBGL, this.restoreStreamed);
  }

  /** Stream deferred atlases after the battlefield is playable, each when the match first needs it. */
  loadDeferred(onFailed?: () => void) {
    if (!this.enabled || !this.manifest || this.streaming) return;
    this.openStream();
    this.deferredFailed = onFailed;
    this.streamWanted();
    for (const biome of this.preloadOptions?.scenery ?? []) this.requestScenery(biome);
  }

  private streamWanted() {
    this.nextDemandCheck = performance.now() + DEMAND_INTERVAL_MS;
    const { assets, atlases } = this.manifest!;
    const ids = this.preloadOptions?.wantedIds?.();
    const wanted = ids && new Set([...ids].flatMap(id => assets[id]?.pages ?? []));
    const missing = atlases.filter(({ key }) => this.deferredPages.has(key) && (!wanted || wanted.has(key)));
    if (!missing.length) { this.loadHitMasks(); return; }
    const streaming = this.streaming = new AbortController();
    void Promise.all(missing.map(atlas => this.streamPage(atlas, streaming.signal))).then(() => {
      if (streaming.signal.aborted) return;
      this.streaming = undefined;
      this.openingStreamed = true;
      this.loadHitMasks();
    });
  }

  private async streamPage(atlas: AtlasFiles, signal: AbortSignal) {
    try {
      const { textures } = this.scene;
      if (!textures.exists(atlas.key) && !(this.stream && await this.uploadInStrips(this.stream, atlas, signal))) {
        if (!textures.exists(atlas.key)) await streamAtlas(textures, atlas, signal);
      }
    } catch {
      if (signal.aborted) return;
      // Those actors keep their placeholder shapes until a later attempt succeeds.
      const firstFailure = !this.failedPages.size;
      this.failedPages.add(atlas.key);
      this.nextDemandCheck = performance.now() + RETRY_INTERVAL_MS;
      if (firstFailure) this.deferredFailed?.();
      return;
    }
    this.deferredPages.delete(atlas.key);
    this.failedPages.delete(atlas.key);
    this.indexAtlas(atlas.key);
  }

  /** Reuse cached artwork and request any missing pages for an in-place match restart. */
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

  get loaded() { return this.complete && !this.failedPages.size; }
  get groundUsesArt() { return (!!this.terrain || this.terrainChunks.length > 0) && !!this.hasEnvironment('tile-grass-0'); }
  get loadedAtlasPages() { return this.pagesLoaded; }
  get decodedAtlasMiB() { return this.atlasBytes / 1048576; }
  get detailSheets() { return this.detail.loaded; }
  get detailMiB() { return this.detail.decodedMiB; }
  get assetCount() { return this.assetsInManifest; }
  hasEnvironment(id: string) {
    const asset = this.manifest?.assets[id];
    if (asset?.kind !== 'environment') return false;
    if (!asset.biome) return this.scene.textures.exists(`env:${id}`);
    const key = sceneryKey(asset.biome);
    return this.scene.textures.exists(key) && this.scene.textures.get(key).has(id);
  }
  /** Adds a picture that the manifest does not list, such as seasonal decoration. */
  addScenery(id: string, image: HTMLImageElement, look: Pick<Asset, 'width' | 'height' | 'anchor' | 'outline'>, detail: string): boolean {
    const key = `env:${id}`, { width, height, anchor, outline } = look;
    if (!this.manifest || image.naturalWidth !== width || image.naturalHeight !== height) return false;
    if (!this.scene.textures?.exists(key) && !this.scene.textures?.addImage(key, image)) return false;
    this.manifest.assets[id] = { kind: 'environment', width, height, anchor, outline };
    this.detail.register({ image: detail, x: 0, y: 0, w: width * 2, h: height * 2, cols: 1 }, width, height, ['0'], key);
    return true;
  }
  begin(seconds = 0) {
    this.stream?.pump();
    this.moveVeils(seconds);
    const camera = this.scene.cameras?.main;
    if (!this.streaming && this.deferredPages.size > 0 && performance.now() >= this.nextDemandCheck) this.streamWanted();
    // The 2x art waits for the first sheets only. Later ones must not blur a close-up.
    if (this.streaming && !this.openingStreamed) this.detail.begin(0, camera?.worldView);
    else this.detail.begin(camera?.zoom ?? 1, camera?.worldView);
    this.seen.clear();
    this.ghostCount = 0;
    this.renderedUnits = 0;
  }
  private hide(entry: SpriteEntry) {
    if (!entry.visible) return;
    entry.sprite.setVisible(false);
    entry.visible = false;
    // Inactive sprites must not hold a reference to an evictable texture.
    if (entry.detail) {
      entry.sprite.setTexture(entry.texture, entry.frame);
      entry.sprite.setScale(entry.scale);
      entry.detail = undefined;
    }
  }
  end() {
    for (const [key, entry] of this.sprites) {
      if (this.seen.has(key)) continue;
      this.sprites.delete(key);
      if (this.spritePool.length < MAX_SPRITE_POOL) {
        this.hide(entry);
        entry.sprite.setActive(false);
        this.spritePool.push(entry);
      } else {
        entry.sprite.destroy();
      }
    }
    for (let i = this.ghostCount; i < this.ghosts.length; i++) this.ghosts[i].setVisible(false);
    this.detail.end();
  }
  reset() {
    for (const entry of this.sprites.values()) entry.sprite.destroy();
    this.sprites.clear();
    for (let i = 0; i < this.spritePool.length; i++) this.spritePool[i].sprite.destroy();
    this.spritePool.length = 0;
    for (const ghost of this.ghosts) ghost.destroy();
    this.ghosts.length = 0;
    this.detail.clear();
    this.veils.clear();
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
    this.streaming?.abort();
    this.streaming = undefined;
    if (this.opening) this.stopOpening();
    this.openingStreamed = this.masksRequested = false;
    this.sceneryRequested.clear();
    this.deferredPages.clear();
    this.failedPages.clear();
    this.nextDemandCheck = Infinity;
    this.deferredFailed = undefined;
    if (this.stream) this.scene.game.renderer.off(Phaser.Renderer.Events.RESTORE_WEBGL, this.restoreStreamed);
    this.reset();
    this.stream?.dispose();
    this.stream = this.detail.stream = null;
    this.destroyTerrain();
  }
  top(key: string): number | null {
    const entry = this.sprites.get(key);
    if (!entry || entry.asset.visualTop === undefined) return null;
    // A building site is lower than the finished building. The sheet records where its picture starts.
    const site = entry.frame?.includes('/construction/') ? this.scene.textures.getFrame?.(entry.texture, entry.frame) : undefined;
    const top = site ? Math.max(entry.asset.visualTop, site.y) : entry.asset.visualTop;
    return entry.y + (top - entry.asset.anchor[1]) * entry.scale;
  }
  /** Which of these units a building or tree in front mostly covers. Tests pixels, so call it a few times per second. */
  covered(ids: readonly number[]): number[] {
    if (!ids.length) return [];
    const screens = [...this.sprites].filter(([key, entry]) =>
      entry.visible && entry.alpha === 1 && (entry.asset.kind === 'building' || key.startsWith('resource:')) && !this.veils.get(key)?.hiding);
    return ids.filter(id => this.screensOf(id, screens).length > 0);
  }
  /**
   * Lets trees fade while they hide one of these units, so that it can be seen and clicked. Without a hit mask every
   * test would read pixels from the image, too slow for a whole army. Those trees stay solid and silhouettes help.
   */
  veilTrees(ids: readonly number[], instantly = false) {
    const trees = [...this.sprites].filter(([key, entry]) => entry.visible && key.startsWith('resource:') && entry.lean !== undefined &&
      hitMasks.has(this.scene.textures.get(entry.texture)));
    const hiding = new Set(trees.length ? ids.flatMap(id => this.screensOf(id, trees)) : []);
    for (const key of hiding) if (!this.veils.has(key)) this.veils.set(key, { alpha: 1, hiding: true });
    for (const [key, veil] of this.veils) {
      veil.hiding = hiding.has(key);
      if (instantly) veil.alpha = veil.hiding ? VEILED : 1;
    }
  }
  private moveVeils(seconds: number) {
    const step = seconds * (1 - VEILED) / VEIL_SECONDS;
    for (const [key, veil] of this.veils) {
      veil.alpha = veil.hiding ? Math.max(VEILED, veil.alpha - step) : Math.min(1, veil.alpha + step);
      if (veil.alpha === 1 && !veil.hiding) this.veils.delete(key);
    }
  }
  /** Keys of the sprites that together hide most of a unit. */
  private screensOf(id: number, screens: readonly [string, SpriteEntry][]): string[] {
    const unit = this.sprites.get(`entity:${id}`);
    if (!unit?.visible) return [];
    const top = unit.asset.visualTop ?? unit.asset.anchor[1] - 50, height = (unit.asset.anchor[1] - top) * unit.scale;
    const near = screens.filter(([, entry]) => entry.depth > unit.depth && Math.abs(entry.x - unit.x) <= entry.asset.width / 2);
    // Head, chest and knees: two of the three must be hidden.
    const over = near.length ? [0.85, 0.5, 0.2].map(share => near.filter(([key]) => this.contains(key, unit.x, unit.y - height * share) === true)) : [];
    return over.filter(keys => keys.length > 0).length >= 2 ? [...new Set(over.flat().map(([key]) => key))] : [];
  }
  /** Repeats a covered unit as a flat silhouette above whatever hides it. */
  ghost(key: string, color: number) {
    const entry = this.sprites.get(key);
    if (!entry?.visible) return;
    let image = this.ghosts[this.ghostCount];
    if (!image) this.ghosts.push(image = this.scene.add.image(0, 0, entry.texture, entry.frame).setDepth(GHOST_DEPTH).setAlpha(0.55).setTintMode(Phaser.TintModes.FILL));
    this.ghostCount++;
    image.setTexture(entry.texture, entry.frame).setOrigin(entry.originX, entry.originY).setPosition(entry.x, entry.y).setScale(entry.scale).setTint(color).setVisible(true);
  }
  /** Moves and brightens a sprite until it is placed again, after a blow. Clicks still find it where it stands. */
  react(key: string, dx: number, dy: number, glow: number) {
    const entry = this.sprites.get(key);
    if (!entry?.visible || !this.seen.has(key)) return;
    entry.sprite.setPosition(entry.x + dx, entry.y + dy).setTint(glow).setTintMode(Phaser.TintModes.ADD);
    entry.reacting = true;
  }
  /** How a sprite was last drawn, and where the object itself is within its picture. */
  standing(key: string) {
    const entry = this.sprites.get(key), { visualTop } = entry?.asset ?? {};
    if (!entry?.visible || visualTop === undefined) return null;
    const { texture, frame, x, y, originX, originY, scale, depth, asset } = entry;
    return { texture, frame, x, y, originX, originY, scale, depth, top: visualTop, foot: asset.anchor[1], middle: asset.anchor[0], width: asset.width };
  }
  private settle(entry: SpriteEntry) {
    entry.reacting = false;
    entry.sprite.setPosition(entry.x, entry.y).setTintMode(Phaser.TintModes.MULTIPLY).setTint(entry.tint);
  }
  /** Null means this object is still using placeholder art. Sample only on clicks. */
  contains(key: string, x: number, y: number, usePixelAlpha = true): boolean | null {
    const entry = this.sprites.get(key);
    if (!entry) return null;
    if (!entry.visible) return false;
    // Use logical coordinates and the original alpha mask at either density.
    const { asset, scale } = entry;
    const px = Math.floor((entry.flip ? entry.x - x : x - entry.x) / scale + asset.anchor[0]);
    const py = Math.floor((y - entry.y) / scale + asset.anchor[1]);
    if (px < 0 || py < 0 || px >= asset.width || py >= asset.height) return false;
    if (!usePixelAlpha) return true;
    const texture = asset.outline ? `env:${asset.outline}` : entry.texture, mask = hitMasks.get(this.scene.textures.get(texture));
    if (!mask) return (this.scene.textures.getPixelAlpha(px, py, texture, entry.frame) ?? 0) > 32;
    const frame = this.scene.textures.getFrame(texture, entry.frame);
    if (!frame) return false;
    // Move from the logical canvas to the cropped rectangle on the sheet.
    const fx = px - frame.x, fy = py - frame.y;
    return fx >= 0 && fy >= 0 && fx < frame.cutWidth && fy < frame.cutHeight && mask.solid(frame.cutX + fx, frame.cutY + fy);
  }
  private place(key: string, asset: Asset, texture: string, frame: string | undefined, x: number, y: number, depth: number, alpha = 1, inView = true, tint = 0xffffff, scale = 1, flip = false) {
    let entry = this.sprites.get(key);
    if (!inView) {
      if (entry) {
        this.hide(entry);
        this.seen.add(key);
      }
      return true;
    }
    const originX = asset.anchor[0] / asset.width, originY = asset.anchor[1] / asset.height;
    const detail = this.detail.active ? this.detail.resolve(
      asset.kind === 'environment' && !asset.biome ? texture : frame ?? '', x - asset.anchor[0] * scale, y - asset.anchor[1] * scale, scale, flip,
    ) : undefined;
    if (!entry) {
      const pooled = this.spritePool.pop();
      if (pooled) {
        entry = pooled;
        entry.movement = undefined;
        entry.drift = undefined;
        if (entry.lean !== undefined) { entry.sprite.setRotation(0); entry.lean = undefined; }
        entry.sprite.setActive(true);
      } else {
        const sprite = this.scene.add.image(x, y, texture, frame);
        entry = { sprite, texture, frame, originX: sprite.originX, originY: sprite.originY, x, y, depth: sprite.depth, alpha: sprite.alpha, tint: 0xffffff, scale: 1, flip: false, visible: true, asset };
      }
      this.sprites.set(key, entry);
    }
    const sprite = entry.sprite;
    if (entry.reacting) this.settle(entry);
    if (!entry.visible) { sprite.setVisible(true); entry.visible = true; }
    const densityChanged = entry.detail !== detail;
    if (densityChanged || entry.texture !== texture || entry.frame !== frame) {
      sprite.setTexture(detail ?? texture, detail ? frame ?? '0' : frame);
      if (entry.lean !== undefined && entry.frame !== frame) { sprite.setRotation(0); entry.lean = undefined; }
      entry.texture = texture;
      entry.frame = frame;
      entry.detail = detail;
    }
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
    if (entry.tint !== tint) {
      sprite.setTint(tint);
      entry.tint = tint;
    }
    if (entry.flip !== flip) {
      sprite.setFlipX(flip);
      entry.flip = flip;
    }
    if (densityChanged || entry.scale !== scale) {
      sprite.setScale(detail ? scale / 2 : scale);
      entry.scale = scale;
    }
    entry.asset = asset;
    this.seen.add(key);
    return true;
  }
  environment(key: string, id: string, x: number, y: number, inView = true, style?: FieldStyle) {
    const asset = this.manifest?.assets[id];
    if (!asset) return false;
    if (!this.hasEnvironment(id)) {
      if (asset.biome) this.requestScenery(asset.biome);
      return false;
    }
    const texture = asset.biome ? sceneryKey(asset.biome) : `env:${id}`;
    const existing = this.sprites.get(key), alpha = (this.veils.size && this.veils.get(key)?.alpha || 1) * (style?.alpha ?? 1);
    if (!this.detail.active && (!style || style.depth === undefined) && !asset.frames && existing && !existing.detail && inView && existing.visible && existing.texture === texture &&
        (!asset.biome || existing.frame === id) && existing.alpha === alpha && existing.x === x && existing.y === y && existing.depth === y &&
        existing.scale === (style?.scale ?? 1) && existing.tint === (style?.tint ?? 0xffffff) && existing.flip === !!style?.flip) {
      this.seen.add(key);
      return true;
    }
    const frame = asset.biome ? id : asset.frames && asset.fps
      ? String(Math.floor(Math.max(0, style?.time ?? 0) * asset.fps) % asset.frames) : undefined;
    return this.place(key, asset, texture, frame, x, y, style?.depth ?? y, alpha, inView, style?.tint, style?.scale, style?.flip);
  }
  /** Marks a sprite as a tree and leans it around its foot, by an angle too small to matter for clicks. */
  lean(key: string, angle: number) {
    const entry = this.sprites.get(key);
    if (!entry?.visible || entry.lean === angle) return;
    entry.sprite.setRotation(angle);
    entry.lean = angle;
  }
  /** Infer motion from visible positions, including online snapshots without AI paths. */
  creature(id: number, monster: boolean, x: number, y: number, time: number, cooldown: number, fallen = false) {
    const asset = this.manifest?.assets[monster ? 'world-monster' : 'world-guardian'];
    if (!asset?.animations) return false;
    const key = `creature:${id}`, entry = this.sprites.get(key);
    if (fallen) {
      // Only play a fall witnessed on this level. end() releases the sprite
      // after the last frame, or immediately on losing sight of this tile.
      const clip = asset.animations.death, motion = entry?.movement;
      if (!clip || !motion) return false;
      motion.fallStart ??= time;
      const tick = Math.floor((time - motion.fallStart) * clip.fps);
      if (tick < 0 || tick >= clip.frames) return false;
      const frame = clip.directions[String(motion.facing)]?.[tick];
      const texture = this.frames.get(frame);
      return !!texture && this.place(key, asset, texture, frame, x, y, y);
    }
    const movement = entry?.movement ?? { facing: 0, lastMove: -Infinity, cooldown, lastAttack: -Infinity };
    movement.fallStart = undefined;
    if (entry && (entry.x !== x || entry.y !== y)) {
      const dx = x - entry.x, dy = (y - entry.y) * 2;
      movement.facing = facing8(dy + dx, dy - dx);
      movement.lastMove = time;
    }
    if (cooldown > movement.cooldown) movement.lastAttack = time;
    movement.cooldown = cooldown;
    const sinceHit = time - movement.lastAttack;
    const attack = asset.animations.attack;
    const attacking = attack && sinceHit >= 0 && sinceHit < attack.frames / attack.fps;
    const clip = asset.animations[attacking ? 'attack' : time - movement.lastMove < 0.18 ? 'walk' : 'idle'];
    if (!clip) return false;
    const tick = Math.floor((attacking ? sinceHit : time + id * 0.13) * clip.fps);
    const frame = clip.directions[String(movement.facing)]?.[tick % clip.frames];
    const texture = this.frames.get(frame);
    if (!texture) return false;
    this.place(key, asset, texture, frame, x, y, y);
    this.sprites.get(key)!.movement = movement;
    return true;
  }
  /** Idle units make room for each other without an order, so only their position tells that they walk. */
  private drifts(entry: SpriteEntry, x: number, y: number, time: number): boolean {
    const drift = entry.drift, elapsed = drift ? time - drift.time : -1;
    if (!drift || elapsed < 0 || elapsed > 1) { entry.drift = { x, y, time, walking: false }; return false; }
    if (elapsed < DRIFT_SAMPLE) return drift.walking;
    const across = (x - drift.x) / 32, down = (y - drift.y) / 16;
    const speed = Math.sqrt((across * across + down * down) / 2) / elapsed;
    drift.walking = speed > (drift.walking ? DRIFT_STOP : DRIFT_START);
    drift.x = x; drift.y = y; drift.time = time;
    return drift.walking;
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
    let frame = frames[index], texture = this.frames.get(frame);
    if (!texture) return false;
    if (e.kind === 'unit' && name === 'idle' && inView) {
      const entry = this.sprites.get(`entity:${e.id}`), steps = animations.walk?.directions[direction];
      if (entry && steps?.length && this.drifts(entry, x, y, animTime)) {
        const step = steps[Math.floor((animTime + e.id * 0.13) * DRIFT_FPS) % steps.length], stepTexture = this.frames.get(step);
        if (stepTexture) { frame = step; texture = stepTexture; }
      }
    }
    if (e.kind === 'unit' && e.hp > 0) this.renderedUnits++;
    return this.place(`entity:${e.id}`, asset, texture, frame, x, y, y, e.illusion && e.side === viewSide ? 0.55 : 1, inView);
  }
  canPatchGround(state: GameState, level = 0): boolean {
    const meta = this.terrainMeta;
    return !!meta && (!!this.terrain || this.terrainChunks.length > 0) && meta.width === state.width && meta.height === state.height && meta.level === level;
  }
  ground(state: GameState, project: (x: number, y: number) => Vec, underlay?: Phaser.GameObjects.Graphics, level = 0, dirtyTiles?: readonly number[]): boolean {
    const terrainArr = level === 0 ? state.terrain : state.world?.levels[level]?.terrain;
    const seed = state.seed || 7;
    if (dirtyTiles && dirtyTiles.length > 0 && this.canPatchGround(state, level)) {
      const meta = this.terrainMeta!;
      const sw = state.width;
      if (this.terrain) {
        try {
          if (underlay) this.terrain.draw(underlay, -meta.left, -meta.top);
          if (meta.useArt && terrainArr && meta.grass) {
            for (let i = 0; i < dirtyTiles.length; i++) {
              const idx = dirtyTiles[i];
              const x = idx % sw, y = (idx - x) / sw;
              const terrain = terrainArr[idx];
              if (!terrain) continue;
              const tile = terrainImage(terrain, x, y, seed);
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
              if (!terrain) continue;
              const tile = terrainImage(terrain, x, y, seed);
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
              const terrain = terrainArr[y * state.width + x];
              if (!terrain) continue;
              const tile = terrainImage(terrain, x, y, seed);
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
            const terrain = terrainArr[y * state.width + x];
            if (!terrain) continue;
            const tile = terrainImage(terrain, x, y, seed);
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
