import Phaser from 'phaser';
import { entityDefinition } from '../core/content-registry';
import { elevationAt } from '../core/world-map';
import { TERRAIN, terrainAt } from '../core/maps';
import type { EconomyState } from '../core/economy-types';
import type { Entity, GameState, Side } from '../core/types';
import { festival } from '../festival/season';
import type ArtRuntime from './ArtRuntime';
import { FestivalArt, PROPS, roofSnow } from './FestivalArt';
import { CLUSTER, FLAKES_PER_CLUSTER, Settling, clusterCount, wrap } from './FestivalSnow';
import { onBack, treeCovers, treeSpot, type Obstacle, type Spot } from './FestivalTree';
import { surfaceBiome } from './Scenery';
import { festive, snowedId } from './SnowedScenery';

const FLAKES = '__ovf_festival_flakes';
/** Under the fog and every bar, above the battlefield. */
const FLAKE_DEPTH = 99998.6;
const TREE_SCALE = 0.92;
/** Seconds between checks whether the trees still have room. */
const ROOM_CHECK = 0.5;
/** A tree in front of a unit, or while a building is being placed. */
const FADED = 0.28;
/** Where a worker carries its load, from the feet to the top of its head. */
const PACK_HEIGHT = 0.68;
/** Snow lies thinly on the roofs of a desert, as it does on its ground. */
const DUSTED = 0.7;
const GROUND_GLOW: Record<GameState['players'][number]['faction'], number> = { orcs: 0xff8a3c, fairies: 0xffc4ec, dwarves: 0xffc66a, undead: 0x7ce9e0, tideborn: 0xffd9a0, automata: 0xc9a0ff };

/** Far, middle and near flakes. Near ones fall faster, look larger and move more with the camera. */
const LAYERS = [
  { share: 0.5, size: 4.2, fall: 26, wind: 0.55, follow: 0.75, alpha: 0.62 },
  { share: 0.36, size: 6.6, fall: 42, wind: 0.85, follow: 1, alpha: 0.72 },
  { share: 0.14, size: 11, fall: 68, wind: 1.35, follow: 1.3, alpha: 0.5 },
] as const;

/** Variants of each layer, and texels for each CSS pixel. */
const VARIANTS = 2, FINE = 2;

interface Flake { image: Phaser.GameObjects.Image; x: number; y: number; sway: number; layer: typeof LAYERS[number] }
interface Tree { spot: Spot | null; alpha: number; checked: number }
interface Glow { image: Phaser.GameObjects.Image; used: boolean }

export interface FestivalView {
  state: GameState;
  level: number;
  /** The side whose view this is. */
  own: Side;
  /** Everything the player can see. */
  shown: readonly Entity[];
  at: ReadonlyMap<number, { x: number; y: number; wx: number; wy: number }>;
  inView: (x: number, y: number) => boolean;
  resources: (each: (resource: { x: number; y: number; amount: number; kind: string; level?: number }) => void) => void;
  economy?: Pick<EconomyState, 'groves' | 'markets' | 'salvage'>;
  /** Whether this side sees a place on the shown level now. */
  sees: (place: { x: number; y: number; level?: number }) => boolean;
  /** Whether the player is choosing a place for a building. */
  placing: boolean;
}

/**
 * Decorates the battlefield during the winter festival: falling snow, snowed trees and roofs, strings of
 * lights and a festival tree beside every visible headquarters. It only draws. It never changes the match,
 * is never hit by the pointer, and everything it shows follows from what the player can see already.
 */
export class FestivalScenery {
  private readonly pictures: FestivalArt;
  private readonly flakes: Flake[] = [];
  private readonly trees = new Map<number, Tree>();
  private readonly glows = new Map<string, Glow>();
  private readonly roofs: Settling;
  /** Names of snowed models whose picture has arrived. */
  private readonly snowed = new Map<string, string>();
  private asked = false;
  private readonly unsubscribe: () => void;
  private clock = 0;
  private step = 0;
  private camera?: { left: number; top: number; zoom: number };

  constructor(private readonly scene: Phaser.Scene, private readonly art: ArtRuntime, private readonly still: boolean, private readonly density: number, private readonly changed: () => void) {
    this.pictures = new FestivalArt(art);
    this.roofs = new Settling(still);
    this.unsubscribe = festival.subscribe(changed);
  }

  get active(): boolean { return festival.active; }
  /** For TerrainPainter. */
  get snow(): number { return festival.active ? 1 : 0; }

  /** The art ID to draw for a piece of scenery. Props look the same in a cavern, where no snow falls. */
  dress(id: string, level = 0): string {
    if (!festival.active || level !== 0) return id;
    const known = this.snowed.get(id);
    if (known) return known;
    const prop = PROPS.includes(id), name = prop ? `festival-${id}` : snowedId(id);
    if (prop && (!festive() || !this.pictures.want(id)) || !this.art.hasEnvironment(name)) return id;
    this.snowed.set(id, name);
    return name;
  }

  /** Call once per frame. A paused match stands still. */
  advance(seconds: number): void { this.step = seconds; this.clock += seconds; }

  /** Call between begin() and end() of the art runtime. */
  draw(view: FestivalView): void {
    for (const glow of this.glows.values()) glow.used = false;
    if (festival.active) {
      if (!this.asked && festive()) {
        this.asked = true;
        this.pictures.load(view.state.players.map(player => player.faction));
        // Already there, unless the player has switched the festival on during the match.
        this.art.requestSnowed(surfaceBiome(view.state), this.changed);
      }
      // A cavern has no sky.
      this.roofs.begin();
      if (view.level === 0) for (const entity of view.shown) if (entity.kind === 'building' && entity.hp > 0) this.building(entity, view);
      for (const entity of view.shown) if (entity.carried > 0 && entity.side === view.own && entity.hp > 0) this.gift(entity, view);
      for (const id of this.trees.keys()) if (!view.shown.some(entity => entity.id === id)) this.trees.delete(id);
    }
    for (const [key, { image, used }] of this.glows) {
      if (used) continue;
      image.destroy();
      this.glows.delete(key);
    }
    this.fall(festival.active && !this.still && view.level === 0);
    this.step = 0;
  }

  dispose(): void {
    this.unsubscribe();
    this.pictures.stop();
    for (const { image } of this.flakes) image.destroy();
    for (const { image } of this.glows.values()) image.destroy();
    this.flakes.length = 0;
    this.glows.clear();
    this.trees.clear();
    this.snowed.clear();
  }

  private building(entity: Entity, view: FestivalView): void {
    const at = view.at.get(entity.id), house = view.state.players[entity.side]?.faction;
    if (!at || !house) return;
    const seen = view.inView(at.wx, at.wy), definition = entityDefinition(view.state, entity), art = definition.artId ?? definition.id;
    const gate = entity.role === 'gate', id = roofSnow(art, gate && entity.gateOpen);
    // Both poses of a gate, so that its snow never blinks.
    const ready = festive() && !!this.pictures.want(roofSnow(art)) && (!gate || !!this.pictures.want(roofSnow(art, true)));
    // Snow settles slowly on a building that the player has seen without it.
    const cover = this.roofs.cover(entity.id, entity.progress >= 1 && ready, this.scene.game.loop.delta / 1000);
    if (entity.progress < 1) return;
    if (cover > 0) {
      this.art.environment(`festival:snow:${entity.id}`, `festival-${id}`, at.wx, at.wy, seen, { depth: at.wy + 0.01, alpha: cover * (surfaceBiome(view.state) === 'desert' ? DUSTED : 1) });
      if (seen) this.lights(`${entity.id}`, id, at.wx, at.wy, 1, cover, entity.id);
    }
    if (entity.role === 'hq') this.tree(entity, house, view);
  }

  /** Your own workers carry home what they gather in wrapping paper. What others carry is not yours to know. */
  private gift(worker: Entity, view: FestivalView): void {
    const at = view.at.get(worker.id), id = `gift-${worker.carriedKind}`;
    if (!at || !festive() || !this.pictures.want(id)) return;
    const { x, y, depth } = onBack(worker.facing), top = this.art.top(`entity:${worker.id}`) ?? at.wy - 60;
    this.art.environment(`festival:gift:${worker.id}`, `festival-${id}`, at.wx + x, at.wy + y + (top - at.wy) * PACK_HEIGHT, view.inView(at.wx, at.wy),
      { depth: at.wy + depth, scale: Math.min(1, 0.5 + worker.carried / 8) });
  }

  private tree(home: Entity, house: keyof typeof GROUND_GLOW, view: FestivalView): void {
    const id = `tree-${house}`;
    if (!this.pictures.get(id)) return;
    let tree = this.trees.get(home.id);
    if (!tree) this.trees.set(home.id, tree = { spot: null, alpha: 1, checked: -Infinity });
    if (performance.now() / 1000 - tree.checked >= ROOM_CHECK) {
      tree.checked = performance.now() / 1000;
      const spot = this.room(home, tree.spot, view);
      if (spot !== tree.spot) tree.alpha = 0;
      tree.spot = spot;
    }
    const { spot } = tree;
    if (!spot) return;
    const base = view.at.get(home.id)!, x = base.wx + (spot.x - home.x - spot.y + home.y) * 32, y = base.wy + (spot.x - home.x + spot.y - home.y) * 16;
    const hides = view.placing || view.shown.some(unit => {
      const at = unit.kind === 'unit' && unit.hp > 0 && view.at.get(unit.id);
      return at && treeCovers(spot, at, 14, 0);
    }) || !!view.state.world?.creatures.some(creature => creature.hp > 0 && treeCovers(spot, creature, 20, 0) && view.sees(creature)) ||
      !!view.economy?.salvage.some(pile => treeCovers(spot, pile, 14, 0) && view.sees(pile));
    const goal = hides ? FADED : 1;
    tree.alpha = this.still ? goal : tree.alpha + Math.max(-1, Math.min(1, (goal - tree.alpha) / 0.05)) * Math.min(Math.abs(goal - tree.alpha), this.scene.game.loop.delta / 180);
    const seen = view.inView(x, y);
    this.art.environment(`festival:tree:${home.id}`, `festival-${id}`, x, y, seen, { scale: TREE_SCALE, alpha: Math.round(tree.alpha * 50) / 50 });
    if (!seen) return;
    this.glow(`${home.id}:ground`, FLAKES, 'pool', x, y, 0.05, 1.5, 0.3 * tree.alpha).setTint(GROUND_GLOW[house]).setScale(1.5, 0.75);
    this.lights(`${home.id}:tree`, id, x, y, TREE_SCALE, tree.alpha, home.id + 3);
  }

  /** Looks for room among the things this player knows about. */
  private room(home: Entity, current: Spot | null, { state, level, shown, resources, economy, sees }: FestivalView): Spot | null {
    const obstacles: Obstacle[] = [];
    for (const other of shown) {
      if (other.kind === 'building' && other.id !== home.id && other.hp > 0) obstacles.push({ x: other.x, y: other.y, radius: 1.3, halfWidth: 26, height: 0 });
    }
    resources(resource => {
      if (resource.amount > 0 && (resource.level ?? 0) === level) obstacles.push({ x: resource.x, y: resource.y, radius: 0.9, halfWidth: 12, height: 0 });
    });
    const { world } = state, passages = world?.transitions.flatMap(({ from, to }) => [from, to]) ?? [];
    for (const place of [...world?.sites ?? [], ...passages, ...economy?.markets ?? []]) {
      if (sees(place)) obstacles.push({ x: place.x, y: place.y, radius: 1.2, halfWidth: 30, height: 0 });
    }
    for (const grove of economy?.groves ?? []) {
      if (!grove.burned && !grove.resourceId && sees(grove)) obstacles.push({ x: grove.x, y: grove.y, radius: 0.7, halfWidth: 10, height: 0 });
    }
    const height = elevationAt(state, { x: home.x, y: home.y, level });
    const open = (x: number, y: number) => x > 0.5 && y > 0.5 && x < state.width - 0.5 && y < state.height - 0.5 &&
      TERRAIN[terrainAt(state, x, y, level)].buildable && elevationAt(state, { x, y, level }) === height;
    return treeSpot(home, obstacles, open, current);
  }

  /** Halos around the lights of one picture. The three colors breathe in turn. */
  private lights(key: string, id: string, x: number, y: number, scale: number, alpha: number, phase: number): void {
    const picture = this.pictures.get(id), texture = `__ovf_festival_${id}`;
    if (!picture?.lights?.length || !this.bake(texture, picture)) return;
    for (let color = 0; color < 3; color++) {
      const breath = this.still ? 0.75 : 0.66 + 0.34 * Math.sin(this.clock * 1.25 + color * 2.09 + phase);
      const image = this.glow(`${key}:${color}`, texture, String(color), x, y, y + 0.02, scale, breath * alpha);
      image.setBlendMode(Phaser.BlendModes.ADD);
    }
  }

  private glow(key: string, texture: string, frame: string, x: number, y: number, depth: number, scale: number, alpha: number): Phaser.GameObjects.Image {
    this.flakeSheet();
    let glow = this.glows.get(key);
    if (!glow) {
      const image = this.scene.add.image(x, y, texture, frame).setDepth(depth).setScale(scale);
      const picture = this.pictures.get(texture.slice('__ovf_festival_'.length));
      if (picture) image.setOrigin(picture.anchor[0] / picture.width, picture.anchor[1] / picture.height);
      this.glows.set(key, glow = { image, used: true });
    }
    glow.used = true;
    const { image } = glow;
    if (image.x !== x || image.y !== y) image.setPosition(x, y);
    // Setting an equal depth would still sort the whole scene.
    if (image.depth !== depth) image.setDepth(depth);
    return image.setAlpha(alpha);
  }

  /** Paints the halos of a picture once, one frame for each of its three colors. */
  private bake(key: string, { width, height, anchor, lights }: { width: number; height: number; anchor: [number, number]; lights?: [number, number, string][] }): boolean {
    const { textures } = this.scene;
    if (textures.exists(key)) return true;
    const texture = textures.createCanvas(key, width * 3, height);
    if (!texture) return false;
    const pen = texture.getContext(), colors = [...new Set(lights!.map(light => light[2]))];
    for (const [x, y, color] of lights!) {
      const frame = colors.indexOf(color) % 3, large = lights!.at(-1)![1] === y && height > width;
      const cx = frame * width + anchor[0] + x, cy = anchor[1] + y, radius = large ? 17 : 8.5;
      const halo = pen.createRadialGradient(cx, cy, 0, cx, cy, radius);
      halo.addColorStop(0, `#${color}82`);
      halo.addColorStop(0.35, `#${color}40`);
      halo.addColorStop(1, `#${color}00`);
      pen.fillStyle = halo;
      pen.save();
      pen.beginPath();
      pen.rect(frame * width, 0, width, height);
      pen.clip();
      pen.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);
      pen.restore();
    }
    for (let frame = 0; frame < 3; frame++) texture.add(String(frame), 0, frame * width, 0, width, height);
    texture.refresh();
    return true;
  }

  private flakeSheet(): boolean {
    const { textures } = this.scene;
    if (textures.exists(FLAKES)) return true;
    const cell = CLUSTER * FINE, texture = textures.createCanvas(FLAKES, cell * LAYERS.length + 96, cell * VARIANTS);
    if (!texture) return false;
    const pen = texture.getContext();
    const blob = (x: number, y: number, radius: number, stops: readonly (readonly [number, string])[]) => {
      const soft = pen.createRadialGradient(x, y, 0, x, y, radius);
      for (const [at, alpha] of stops) soft.addColorStop(at, `#ffffff${alpha}`);
      pen.fillStyle = soft;
      pen.fillRect(x - radius, y - radius, radius * 2, radius * 2);
    };
    LAYERS.forEach(({ size }, layer) => {
      for (let variant = 0; variant < VARIANTS; variant++) {
        for (let i = 0; i < FLAKES_PER_CLUSTER; i++) {
          const seed = layer * 7 + variant * 3 + i + 1, radius = size * FINE / 2 * (0.8 + 0.4 * (seed * 0.37 % 1));
          const x = layer * cell + radius + (cell - radius * 2) * (seed * 0.7548777 % 1), y = variant * cell + radius + (cell - radius * 2) * (seed * 0.5698403 % 1);
          // The near layer is out of focus.
          blob(x, y, radius, layer === 2 ? [[0, 'c0'], [0.4, '90'], [1, '00']] : [[0, 'ff'], [0.45, 'f0'], [0.8, '60'], [1, '00']]);
        }
        texture.add(`${layer}-${variant}`, 0, layer * cell, variant * cell, cell, cell);
      }
    });
    // A wide pool of light for the ground.
    blob(cell * LAYERS.length + 48, 48, 47, [[0, 'c0'], [0.5, '50'], [1, '00']]);
    texture.add('pool', 0, cell * LAYERS.length, 0, 96, 96);
    texture.refresh();
    return true;
  }

  /** Flakes live in window coordinates, so their number and size do not depend on the zoom. */
  private fall(shown: boolean): void {
    const camera = this.scene.cameras?.main, view = camera?.worldView;
    if (!shown || !view?.width || !this.flakeSheet()) {
      if (this.flakes.length) for (const { image } of this.flakes.splice(0)) image.destroy();
      this.camera = undefined;
      return;
    }
    const zoom = camera.zoom / this.density, width = camera.width / this.density, height = camera.height / this.density;
    const last = this.camera, moved = last && last.zoom === zoom;
    const dx = moved ? (view.left - last.left) * zoom : 0, dy = moved ? (view.top - last.top) * zoom : 0;
    this.camera = { left: view.left, top: view.top, zoom };
    const count = clusterCount(width, height), scale = 1 / FINE / zoom;
    while (this.flakes.length > count) this.flakes.pop()!.image.destroy();
    while (this.flakes.length < count) {
      const i = this.flakes.length, place = (i * 0.7548777) % 1, pick = (i * 0.618034) % 1;
      const kind = pick < LAYERS[0].share ? 0 : pick < LAYERS[0].share + LAYERS[1].share ? 1 : 2, layer = LAYERS[kind];
      const image = this.scene.add.image(0, 0, FLAKES, `${kind}-${i % VARIANTS}`).setDepth(FLAKE_DEPTH).setAlpha(layer.alpha);
      this.flakes.push({ image, layer, x: place * width, y: ((i * 0.5698403) % 1) * height, sway: place * 40 });
    }
    const gust = 15 + 9 * Math.sin(this.clock * 0.17) + 5 * Math.sin(this.clock * 0.41);
    for (const flake of this.flakes) {
      const { image, layer } = flake;
      flake.x = wrap(flake.x + (gust * layer.wind + Math.sin(this.clock * 1.1 + flake.sway) * 9) * this.step - dx * layer.follow, width);
      flake.y = wrap(flake.y + layer.fall * (0.85 + (flake.sway % 1) * 0.3) * this.step - dy * layer.follow, height);
      image.setPosition(view.left + flake.x / zoom, view.top + flake.y / zoom);
      if (image.scaleX !== scale) image.setScale(scale);
    }
  }
}
