import { visibilityRevision } from '../core/step-cache';
import { terrainAt } from '../core/maps';
import { canObserveTacticalEntity, isCrewless } from '../core/tactics';
import type { GameState, Side } from '../core/types';
import { fogKey, levelOf, terrainRevision } from '../core/world-map';
import { MARKER_SHAPES, ownershipStyle, type AppearanceSettings } from '../game/Appearance';
import type { MinimapAlert } from './MinimapAlerts';
import { drawStandFronts } from './stand-marks';

type Rgb = readonly [number, number, number];
type Terrain = GameState['terrain'][number];

/** Order gives each terrain its index in the remembered tile map. */
const TERRAIN: ReadonlyArray<readonly [Terrain, Rgb]> = [
  ['grass', [93, 122, 72]], ['road', [156, 135, 92]], ['mud', [116, 95, 64]], ['water', [38, 86, 112]],
  ['shallows', [83, 145, 149]], ['rock', [126, 131, 133]], ['bridge', [186, 156, 104]], ['sand', [196, 169, 109]],
  ['snow', [208, 220, 223]], ['forest', [62, 96, 56]], ['ice', [158, 207, 220]],
];
const TERRAIN_INDEX = new Map(TERRAIN.map(([id], index) => [id, index]));
const UNSEEN = 255;
const FOG_UNEXPLORED = '#070d0f', FOG_REMEMBERED = '#0a14169c';
const RESOURCE_COLORS: Record<string, string> = { wood: '#243f25', ore: '#eab06c', crystal: '#d3b3ff' };
/** Resource amounts change slowly, so a full repaint of the lower layers waits this long unless the fog moves. */
const RESOURCE_REFRESH_SECONDS = 2;

export interface MinimapResource { x: number; y: number; kind: string; amount: number; level?: number }
export interface MinimapView {
  side: Side;
  level: number;
  appearance: AppearanceSettings;
  forEachResource: (visit: (resource: MinimapResource) => void) => void;
  alerts: readonly MinimapAlert[];
  /** The battlefield view in tile coordinates. */
  corners: ReadonlyArray<{ x: number; y: number }>;
}

/** Quadratic spline weights for the tile under a sample and its two neighbours along one axis. */
function splineWeights(count: number, size: number) {
  const center = new Uint16Array(count), weights = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const at = (i + .5) / count * size, tile = Math.min(size - 1, Math.floor(at)), offset = at - tile - .5;
    center[i] = tile;
    weights[i * 3] = .5 * (.5 - offset) ** 2; weights[i * 3 + 1] = .75 - offset ** 2; weights[i * 3 + 2] = .5 * (.5 + offset) ** 2;
  }
  return { center, weights };
}

/** A rectangle that includes its first column and row and stops before `right` and `bottom`. */
interface Area { left: number; top: number; right: number; bottom: number }

/**
 * Terrain with curved borders instead of square tiles. Each pixel takes the terrain that weighs most among
 * the nine nearest tiles, and a narrow blend between the two strongest keeps the border smooth.
 * `pixels` holds only `area` of the `columns` by `rows` picture.
 */
export function paintTerrain(tiles: Uint8Array, width: number, height: number, pixels: Uint8ClampedArray, columns: number, rows: number,
  area: Area = { left: 0, top: 0, right: columns, bottom: rows }): void {
  const across = splineWeights(columns, width), down = splineWeights(rows, height), totals = new Float32Array(TERRAIN.length);
  const clampX = (x: number) => Math.max(0, Math.min(width - 1, x)), clampY = (y: number) => Math.max(0, Math.min(height - 1, y));
  // Most tiles sit inside one kind of ground and need no weighing.
  const uniform = new Uint8Array(tiles.length);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    let same = 1;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (tiles[clampY(y + dy) * width + clampX(x + dx)] !== tiles[y * width + x]) same = 0;
    uniform[y * width + x] = same;
  }
  for (let py = area.top; py < area.bottom; py++) for (let px = area.left; px < area.right; px++) {
    const x = across.center[px], y = down.center[py], at = ((py - area.top) * (area.right - area.left) + px - area.left) * 4;
    let first = tiles[y * width + x], second = first, blend = 1;
    if (!uniform[y * width + x]) {
      totals.fill(0);
      for (let dy = 0; dy < 3; dy++) for (let dx = 0; dx < 3; dx++)
        totals[tiles[clampY(y + dy - 1) * width + clampX(x + dx - 1)]] += down.weights[py * 3 + dy] * across.weights[px * 3 + dx];
      for (let id = 0; id < totals.length; id++) if (totals[id] > totals[first]) first = id;
      second = first === 0 ? 1 : 0;
      for (let id = 0; id < totals.length; id++) if (id !== first && totals[id] > totals[second]) second = id;
      blend = Math.min(1, .5 + (totals[first] - totals[second]) * 3);
    }
    const near = TERRAIN[first][1], far = TERRAIN[second][1];
    pixels[at] = near[0] * blend + far[0] * (1 - blend);
    pixels[at + 1] = near[1] * blend + far[1] * (1 - blend);
    pixels[at + 2] = near[2] * blend + far[2] * (1 - blend);
    pixels[at + 3] = 255;
  }
}

/**
 * Draws the tactical map at the display's own resolution. Terrain, fog and resources are cached in one
 * layer; each frame copies it and adds the units, alerts and camera outline.
 */
export class Minimap {
  private readonly context: CanvasRenderingContext2D;
  private readonly base = document.createElement('canvas');
  private readonly baseContext: CanvasRenderingContext2D;
  private readonly ground = document.createElement('canvas');
  private readonly groundContext: CanvasRenderingContext2D;
  private readonly fog = document.createElement('canvas');
  private readonly fogContext: CanvasRenderingContext2D;
  /** The fog at three times tile size. Scaling twice rounds off its corners. */
  private readonly softFog = document.createElement('canvas');
  private readonly softFogContext: CanvasRenderingContext2D;
  private readonly observer: ResizeObserver | null;
  /** Canvas pixels per CSS pixel. */
  private scale = 1;
  private cssSize = 0;
  private state: GameState | undefined;
  private level = -1;
  private side = -1;
  private terrain = new Uint8Array(0);
  /** The terrain last seen on each level, so a look at another level forgets nothing. */
  private readonly terrainByLevel = new Map<number, Uint8Array<ArrayBuffer>>();
  /** 0 unexplored, 1 remembered, 2 in sight. */
  private sight = new Uint8Array(0);
  private fogStamp = '';
  private resourcesAt = -Infinity;
  private readonly raidCells = new Set<number>();

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.context = canvas.getContext('2d')!;
    this.baseContext = this.base.getContext('2d')!;
    this.groundContext = this.ground.getContext('2d')!;
    this.fogContext = this.fog.getContext('2d')!;
    this.softFogContext = this.softFog.getContext('2d')!;
    this.observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(entries => { this.cssSize = entries[0].contentRect.width; });
    this.observer?.observe(canvas);
  }

  dispose() { this.observer?.disconnect(); }

  draw(s: GameState, view: MinimapView) {
    const resized = this.resize();
    const reset = this.state !== s || this.level !== view.level || this.side !== view.side;
    if (reset) this.reset(s, view);
    const fogChanged = this.updateFog(s, view, reset);
    if (resized || reset || fogChanged || s.time - this.resourcesAt >= RESOURCE_REFRESH_SECONDS || s.time < this.resourcesAt) this.paintBase(s, view);
    this.context.drawImage(this.base, 0, 0);
    this.drawEntities(s, view);
    if (s.objectives?.stand && !view.level) drawStandFronts(this.context, s, this.scale);
    this.drawAlerts(s, view);
    this.drawCamera(s, view.corners);
  }

  /** The canvas keeps its authored size until layout reports the displayed one. */
  private resize(): boolean {
    const size = this.cssSize || this.canvas.clientWidth, density = Math.min(3, Math.max(1, window.devicePixelRatio || 1));
    this.scale = size ? density : 1;
    const pixels = Math.round(size * density) || this.canvas.width;
    if (this.canvas.width === pixels && this.base.width === pixels) return false;
    this.canvas.width = this.canvas.height = this.base.width = this.base.height = pixels;
    this.ground.width = this.ground.height = pixels;
    this.paintGround();
    return true;
  }

  private reset(s: GameState, view: MinimapView) {
    if (this.state !== s || this.side !== view.side) this.terrainByLevel.clear();
    // Only explored ground is worth remembering. The rest is read again on return.
    else for (let tile = 0; tile < this.sight.length; tile++) if (!this.sight[tile]) this.terrain[tile] = UNSEEN;
    this.state = s; this.level = view.level; this.side = view.side;
    this.terrain = this.terrainByLevel.get(view.level) ?? new Uint8Array(s.width * s.height).fill(UNSEEN);
    this.terrainByLevel.set(view.level, this.terrain);
    this.sight = new Uint8Array(s.width * s.height);
    this.fog.width = s.width; this.fog.height = s.height;
    this.fogContext.fillStyle = FOG_UNEXPLORED; this.fogContext.fillRect(0, 0, s.width, s.height);
    this.fogStamp = '';
  }

  /** Remembered tiles keep the terrain last seen there, so a bridge lost in the fog stays on the map. */
  private updateFog(s: GameState, view: MinimapView, reset: boolean): boolean {
    const visible = s.visible[view.side], explored = s.explored[view.side];
    const stamp = `${visibilityRevision(s)}:${terrainRevision(s)}:${s.world?.revision ?? 0}:${visible.size}:${explored.size}:${s.tick}`;
    if (stamp === this.fogStamp) return false;
    this.fogStamp = stamp;
    const area = s.width * s.height, first = view.level * area;
    let fogChanged = false;
    const changed: Area = { left: s.width, top: s.height, right: 0, bottom: 0 };
    for (let tile = 0; tile < area; tile++) {
      const key = first + tile, next = visible.has(key) ? 2 : explored.has(key) ? 1 : 0;
      const x = tile % s.width, y = Math.floor(tile / s.width);
      // An online match sends placeholder terrain for a tile until the player has explored it.
      if (next === 2 || next === 1 && this.sight[tile] === 0 && !reset || this.terrain[tile] === UNSEEN) {
        const terrain = TERRAIN_INDEX.get(terrainAt(s, x + .5, y + .5, view.level)) ?? 0;
        if (this.terrain[tile] !== terrain) {
          this.terrain[tile] = terrain;
          changed.left = Math.min(changed.left, x); changed.right = Math.max(changed.right, x + 1);
          changed.top = Math.min(changed.top, y); changed.bottom = Math.max(changed.bottom, y + 1);
        }
      }
      if (this.sight[tile] === next) continue;
      this.sight[tile] = next; fogChanged = true;
      this.fogContext.clearRect(x, y, 1, 1);
      if (next < 2) { this.fogContext.fillStyle = next ? FOG_REMEMBERED : FOG_UNEXPLORED; this.fogContext.fillRect(x, y, 1, 1); }
    }
    const terrainChanged = changed.right > 0;
    if (reset) this.paintGround(); else if (terrainChanged) this.paintGround(changed);
    return fogChanged || terrainChanged;
  }

  /** Paints everything, or only the given tiles and the borders they share with their neighbours. */
  private paintGround(tiles?: Area) {
    const { width, height } = this.ground, s = this.state;
    if (!s || !this.terrain.length) return;
    const cw = width / s.width, ch = height / s.height, area = tiles ? {
      left: Math.max(0, Math.floor((tiles.left - 1) * cw)), right: Math.min(width, Math.ceil((tiles.right + 1) * cw)),
      top: Math.max(0, Math.floor((tiles.top - 1) * ch)), bottom: Math.min(height, Math.ceil((tiles.bottom + 1) * ch)),
    } : { left: 0, top: 0, right: width, bottom: height };
    const image = this.groundContext.createImageData(area.right - area.left, area.bottom - area.top);
    paintTerrain(this.terrain, s.width, s.height, image.data, width, height, area);
    this.groundContext.putImageData(image, area.left, area.top);
  }

  private paintBase(s: GameState, view: MinimapView) {
    this.resourcesAt = s.time;
    const ctx = this.baseContext, size = this.base.width, k = this.scale;
    ctx.drawImage(this.ground, 0, 0);
    const explored = s.explored[view.side], cw = size / s.width, ch = size / s.height;
    view.forEachResource(resource => {
      if (levelOf(resource) !== view.level || resource.amount <= 0 || !explored.has(fogKey(s, resource))) return;
      const radius = (resource.kind === 'wood' ? 1.3 : 1.7) * k, x = resource.x * cw, y = resource.y * ch;
      if (resource.kind !== 'wood') { ctx.fillStyle = '#10181bcc'; ctx.beginPath(); ctx.arc(x, y, radius + .8 * k, 0, Math.PI * 2); ctx.fill(); }
      ctx.fillStyle = RESOURCE_COLORS[resource.kind] ?? RESOURCE_COLORS.ore;
      ctx.beginPath(); ctx.arc(x, y, radius, 0, Math.PI * 2); ctx.fill();
    });
    this.softFog.width = s.width * 3; this.softFog.height = s.height * 3; // Also clears it.
    this.softFogContext.drawImage(this.fog, 0, 0, this.softFog.width, this.softFog.height);
    ctx.drawImage(this.softFog, 0, 0, size, size);
  }

  /** Buildings are framed squares, larger for a headquarters. Troops are small marks drawn above them. */
  private drawEntities(s: GameState, view: MinimapView) {
    const ctx = this.context, k = this.scale, cw = this.canvas.width / s.width, ch = this.canvas.height / s.height;
    const { appearance, level, side } = view, teams = (s as GameState & { teams?: number[] }).teams;
    const shapeOf = (owner: number) => MARKER_SHAPES[appearance.patterns ? ((Math.trunc(owner) % 8) + 8) % 8 : 1];
    const trace = (shape: (typeof MARKER_SHAPES)[number], x: number, y: number, size: number) => {
      ctx.beginPath();
      for (let i = 0; i < shape.length; i++) {
        const px = x + shape[i][0] * size, py = y + shape[i][1] * size;
        if (i) ctx.lineTo(px, py); else ctx.moveTo(px, py);
      }
      ctx.closePath();
    };
    for (const kind of ['building', 'unit'] as const) {
      for (const entity of s.entities) {
        if (entity.kind !== kind || levelOf(entity) !== level || entity.hp <= 0 || !canObserveTacticalEntity(s, side, entity)) continue;
        const style = ownershipStyle(entity.side, side, appearance, teams), color = isCrewless(entity) ? '#aab4bd' : style.css;
        const x = entity.x * cw, y = entity.y * ch, shape = shapeOf(entity.side);
        if (kind === 'unit') {
          trace(shape, x, y, 2.3 * k);
          ctx.strokeStyle = '#0a1110'; ctx.lineWidth = 1.6 * k; ctx.stroke();
          ctx.fillStyle = color; ctx.fill();
          continue;
        }
        const wall = entity.role === 'wall' || entity.role === 'gate', half = (entity.role === 'hq' ? 5 : wall ? 2 : 3.6) * k;
        trace(MARKER_SHAPES[1], x, y, half);
        ctx.strokeStyle = '#0a1110'; ctx.lineWidth = 3.4 * k; ctx.stroke();
        ctx.strokeStyle = appearance.outlines ? style.outlineCss : color; ctx.lineWidth = 1.5 * k; ctx.stroke();
        ctx.fillStyle = color; ctx.fill();
        if (appearance.patterns && !wall) { trace(shape, x, y, half * .52); ctx.fillStyle = '#0a1110'; ctx.fill(); }
      }
    }
  }

  private drawAlerts(s: GameState, view: MinimapView) {
    const ctx = this.context, k = this.scale, cw = this.canvas.width / s.width, ch = this.canvas.height / s.height;
    const pulse = .7 + .3 * Math.sin(s.time * 5);
    this.raidCells.clear();
    for (const alert of view.alerts) {
      if (levelOf(alert) !== view.level) continue;
      const x = alert.x * cw, y = alert.y * ch;
      if (alert.kind === 'raid') {
        // Several fighters in one place share a single marker.
        const cell = ((Math.round(x / k * .25) & 1023) << 10) | (Math.round(y / k * .25) & 1023);
        if (this.raidCells.has(cell)) continue;
        this.raidCells.add(cell);
      }
      ctx.strokeStyle = alert.kind === 'idle' ? '#f5de8c' : alert.kind === 'expansion' ? '#78dfff' : '#ffffff';
      ctx.lineWidth = 2 * k; ctx.globalAlpha = alert.kind === 'idle' ? 1 : pulse; ctx.beginPath();
      if (alert.kind === 'idle') {
        ctx.rect(x - 7 * k, y - 7 * k, 14 * k, 14 * k);
      } else if (alert.kind === 'expansion') {
        ctx.moveTo(x, y - 10 * k); ctx.lineTo(x + 10 * k, y); ctx.lineTo(x, y + 10 * k); ctx.lineTo(x - 10 * k, y); ctx.closePath();
      } else {
        ctx.arc(x, y, 9 * k, 0, Math.PI * 2);
      }
      ctx.stroke(); ctx.globalAlpha = 1;
    }
  }

  private drawCamera(s: GameState, corners: MinimapView['corners']) {
    if (!corners.length) return;
    const ctx = this.context, k = this.scale, cw = this.canvas.width / s.width, ch = this.canvas.height / s.height;
    ctx.beginPath();
    corners.forEach((corner, index) => { if (index) ctx.lineTo(corner.x * cw, corner.y * ch); else ctx.moveTo(corner.x * cw, corner.y * ch); });
    ctx.closePath();
    ctx.strokeStyle = '#05090acc'; ctx.lineWidth = 3.4 * k; ctx.stroke();
    ctx.strokeStyle = '#fff3c9'; ctx.lineWidth = 1.4 * k; ctx.stroke();
  }
}
