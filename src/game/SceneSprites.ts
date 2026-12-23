import Phaser from 'phaser';
import { MARKER_SHAPES, type OwnershipRelation } from './Appearance';
import { BAR, type Activity } from './StatusBars';
import { FOG_DETAIL, FOG_MARGIN, FogField } from './FogField';
import type { GameState, Side } from '../core/types';

const UI_ATLAS_KEY = '__ovf_ui_sprites';
const FOG_TEX_KEY = '__ovf_fog_grid';
const ATLAS_WIDTH = 1024, ATLAS_HEIGHT = 768;
const SUPERSAMPLE = 2;
const INV_SS = 1 / SUPERSAMPLE;
/** World width of an ownership mark at scale 1. */
const UNIT_MARK = 40, BUILDING_MARK = 128;
const BADGE_RADIUS = 6;
const DIAMOND = [[1, 0], [0, 1], [-1, 0], [0, -1]] as const;

export interface GroundMark {
  building: boolean;
  /** Width of the mark in world pixels. */
  width: number;
  relation: OwnershipRelation;
  teamColor: number;
  outlineColor: number;
  /** Whether the preference for relation outlines is on. */
  outlined: boolean;
  selected: boolean;
  hovered: boolean;
}

interface PoolEntry {
  sprite: Phaser.GameObjects.Image;
  frame: string;
  x: number;
  y: number;
  sx: number;
  sy: number;
  tint: number;
  alpha: number;
  visible: boolean;
}

interface SpritePool {
  depth: number;
  items: PoolEntry[];
  used: number;
}

/**
 * Pre-bakes procedural shadows, ownership marks, selection rings, and faction badges into
 * a single CanvasTexture so Phaser batches all decals/markers in BatchHandlerQuad instead of
 * re-running Earcut / StrokePath on Graphics every frame, and renders fog as one rotated WxH quad.
 */
export class SceneSprites {
  private readonly supported: boolean;
  private atlasReady = false;
  private readonly pools: Record<'shadow' | 'markFill' | 'markRing' | 'ownBadgeFill' | 'ownBadgeStroke' | 'badgeFill' | 'badgeStroke' | 'barBg' | 'barFg' | 'glint' | 'puff' | 'cloud', SpritePool>;
  private fogTexture: Phaser.Textures.CanvasTexture | null = null;
  private fogImageData: ImageData | null = null;
  private fogContainer: Phaser.GameObjects.Container | null = null;
  private fogImage: Phaser.GameObjects.Image | null = null;
  private fogField: FogField | null = null;

  constructor(private readonly scene: Phaser.Scene, private readonly ox: number, private readonly oy: number) {
    this.supported =
      typeof scene.textures?.createCanvas === 'function' &&
      typeof scene.add?.image === 'function' &&
      typeof scene.add?.container === 'function';
    this.pools = {
      glint: { depth: -50, items: [], used: 0 },
      shadow: { depth: 0, items: [], used: 0 },
      markFill: { depth: 0.1, items: [], used: 0 },
      markRing: { depth: 0.2, items: [], used: 0 },
      ownBadgeFill: { depth: 0.3, items: [], used: 0 },
      ownBadgeStroke: { depth: 0.4, items: [], used: 0 },
      puff: { depth: 99997, items: [], used: 0 },
      cloud: { depth: 99998, items: [], used: 0 },
      badgeFill: { depth: 100000.4, items: [], used: 0 },
      badgeStroke: { depth: 100000.5, items: [], used: 0 },
      barBg: { depth: 100000.6, items: [], used: 0 },
      barFg: { depth: 100000.7, items: [], used: 0 },
    };
    if (this.supported) this.ensureAtlas();
  }

  get enabled(): boolean {
    return this.supported && this.atlasReady;
  }

  ensureAtlas(): void {
    if (!this.supported) return;
    if (this.scene.textures.exists(UI_ATLAS_KEY)) {
      this.atlasReady = true;
      return;
    }
    const canvasTex = this.scene.textures.createCanvas(UI_ATLAS_KEY, ATLAS_WIDTH, ATLAS_HEIGHT);
    if (!canvasTex) return;
    const ctx = canvasTex.getContext();
    ctx.clearRect(0, 0, ATLAS_WIDTH, ATLAS_HEIGHT);

    // Pack frames onto shelves, left to right. Each callback draws around its own origin at 2x size.
    let shelfX = 0, shelfY = 0, shelfHeight = 0;
    const frame = (name: string, width: number, height: number, draw: () => void) => {
      const w = Math.ceil(width * SUPERSAMPLE), h = Math.ceil(height * SUPERSAMPLE);
      if (shelfX + w > ATLAS_WIDTH) { shelfX = 0; shelfY += shelfHeight + 2; shelfHeight = 0; }
      if (shelfY + h > ATLAS_HEIGHT) throw new Error(`The marker sheet has no room for ${name}.`);
      ctx.save();
      ctx.translate(shelfX + w / 2, shelfY + h / 2);
      ctx.scale(SUPERSAMPLE, SUPERSAMPLE);
      draw();
      ctx.restore();
      canvasTex.add(name, 0, shelfX, shelfY, w, h);
      shelfX += w + 2;
      shelfHeight = Math.max(shelfHeight, h);
    };
    const strokeCased = (path: () => void, width: number) => {
      // The dark casing is part of the frame: tinting leaves it dark and colors the white line.
      ctx.lineJoin = 'round';
      for (const [color, extra] of [['#0c1412b0', 2], ['#ffffff', 0]] as const) {
        ctx.strokeStyle = color;
        ctx.lineWidth = width + extra;
        path();
      }
    };

    // Feathered contact shadow, scaled to each footprint.
    frame('contact', 80, 40, () => {
      ctx.scale(38, 18);
      const shadow = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
      shadow.addColorStop(0, '#101b17');
      shadow.addColorStop(.42, '#101b17e0');
      shadow.addColorStop(.76, '#101b1750');
      shadow.addColorStop(1, '#101b1700');
      ctx.fillStyle = shadow;
      ctx.fillRect(-1, -1, 2, 2);
    });

    // Marks under units are ellipses, marks under buildings follow the diamond footprint.
    // Each relation has its own outline form as well as its own color: a plain line for
    // your own, a broken line for allies, and outward spikes for enemies.
    for (const shape of ['unit', 'building'] as const) {
      const rx = shape === 'unit' ? UNIT_MARK / 2 : BUILDING_MARK / 2, ry = rx / 2, pad = shape === 'unit' ? 6 : 9;
      const outline = (from: number, to: number) => {
        ctx.beginPath();
        if (shape === 'unit') ctx.ellipse(0, 0, rx, ry, 0, from * Math.PI * 2, to * Math.PI * 2);
        else for (let i = 0; i <= 12; i++) {
          // Walk the diamond's perimeter, starting at its right corner.
          const t = (from + (to - from) * i / 12) * 4, side = Math.floor(t) % 4, f = t - Math.floor(t);
          const [ax, ay] = DIAMOND[side], [bx, by] = DIAMOND[(side + 1) % 4];
          ctx.lineTo((ax + (bx - ax) * f) * rx, (ay + (by - ay) * f) * ry);
        }
      };
      const add = (name: string, draw: () => void) => frame(`${name}-${shape}`, rx * 2 + pad * 2, ry * 2 + pad * 2, draw);
      add('fill', () => {
        ctx.scale(rx, ry);
        const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
        glow.addColorStop(0, '#ffffff70');
        glow.addColorStop(.7, '#ffffffb0');
        glow.addColorStop(1, shape === 'unit' ? '#ffffffff' : '#ffffff90');
        ctx.fillStyle = glow;
        ctx.beginPath();
        if (shape === 'unit') ctx.arc(0, 0, 1, 0, Math.PI * 2);
        else for (const [x, y] of DIAMOND) ctx.lineTo(x, y);
        ctx.fill();
      });
      const line = shape === 'unit' ? 1.5 : 2;
      const whole = () => { outline(0, 1); ctx.closePath(); ctx.stroke(); };
      add('own', () => strokeCased(whole, line));
      add('ally', () => strokeCased(() => { for (let i = 0; i < 4; i++) { outline(i / 4 + .045, i / 4 + .205); ctx.stroke(); } }, line + 1));
      add('enemy', () => {
        strokeCased(whole, line);
        const size = shape === 'unit' ? 5 : 7;
        for (let i = 0; i < 4; i++) {
          // Units carry spikes on the diagonals, buildings halfway along each wall.
          const angle = (i + .5) * Math.PI / 2, reach = shape === 'unit' ? 1 : Math.SQRT1_2;
          const x = Math.cos(angle) * rx * reach, y = Math.sin(angle) * ry * reach, dx = Math.sign(x) * .89, dy = Math.sign(y) * .45;
          ctx.fillStyle = '#ffffff';
          ctx.beginPath();
          ctx.moveTo(x - dy * size, y + dx * size * .5);
          ctx.lineTo(x + dx * size, y + dy * size);
          ctx.lineTo(x + dy * size, y - dx * size * .5);
          ctx.fill();
        }
      });
      add('selected', () => {
        ctx.strokeStyle = '#ffffff48';
        ctx.lineWidth = pad * 1.7;
        whole();
        strokeCased(whole, shape === 'unit' ? 3 : 4);
      });
    }

    MARKER_SHAPES.forEach((points, shape) => {
      const trace = () => {
        ctx.beginPath();
        for (const [x, y] of points) ctx.lineTo(x * BADGE_RADIUS, y * BADGE_RADIUS);
        ctx.closePath();
      };
      frame(`badge-fill-${shape}`, 18, 18, () => { ctx.fillStyle = '#ffffff'; trace(); ctx.fill(); });
      frame(`badge-stroke-${shape}`, 18, 18, () => { ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 1.5; ctx.lineJoin = 'round'; trace(); ctx.stroke(); });
    });

    // Solid white texels for batched health/progress bars and projectile squares.
    frame('px', 2, 2, () => { ctx.fillStyle = '#ffffff'; ctx.fillRect(-1, -1, 2, 2); });

    // Veteran ranks: one to three stacked chevrons, small enough to sit beside a health bar.
    for (const rank of [1, 2, 3]) frame(`rank-${rank}`, 11, 12, () => {
      ctx.lineCap = 'round';
      strokeCased(() => {
        for (let i = 0; i < rank; i++) {
          const y = (rank - 1) * 1.5 - i * 3;
          ctx.beginPath(); ctx.moveTo(-3, y + 1.4); ctx.lineTo(0, y - 1.2); ctx.lineTo(3, y + 1.4); ctx.stroke();
        }
      }, 1.4);
    });
    frame('promotion', 11, 11, () => strokeCased(() => { ctx.beginPath(); ctx.moveTo(-3, 0); ctx.lineTo(3, 0); ctx.moveTo(0, -3); ctx.lineTo(0, 3); ctx.stroke(); }, 1.8));
    frame('crewless', 16, 16, () => strokeCased(() => { ctx.beginPath(); ctx.arc(0, 0, 5, 0, Math.PI * 2); ctx.moveTo(-3.5, 3.5); ctx.lineTo(3.5, -3.5); ctx.stroke(); }, 1.6));

    // Ambience. Clouds are drawn enlarged many times, so a small soft blob is enough.
    const blob = (radius: number, color: string, strength: string) => {
      const soft = ctx.createRadialGradient(0, 0, 0, 0, 0, radius);
      soft.addColorStop(0, color + strength);
      soft.addColorStop(.5, color + '66');
      soft.addColorStop(1, color + '00');
      ctx.fillStyle = soft;
      ctx.beginPath(); ctx.arc(0, 0, radius, 0, Math.PI * 2); ctx.fill();
    };
    frame('cloud', 96, 48, () => {
      ctx.scale(1, .5);
      for (const [x, y, radius] of [[-20, 4, 26], [2, -10, 32], [22, 8, 25], [0, 16, 24]] as const) { ctx.save(); ctx.translate(x, y); blob(radius, '#0b1a22', '99'); ctx.restore(); }
    });
    frame('puff', 26, 26, () => blob(12, '#ffffff', 'cc'));
    frame('bubble', 14, 14, () => {
      ctx.fillStyle = '#ffffff40';
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.1;
      ctx.beginPath(); ctx.arc(0, 0, 5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath(); ctx.arc(-1.7, -1.8, 1.2, 0, Math.PI * 2); ctx.fill();
    });
    frame('glint', 22, 8, () => {
      // Two thin lenses of light, like sun on a small swell.
      for (const [x, y, half] of [[-2, -1, 8], [4, 1.6, 5]] as const) {
        ctx.save(); ctx.translate(x, y); ctx.scale(half, 1);
        const light = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
        light.addColorStop(0, '#ffffff');
        light.addColorStop(.55, '#ffffffa0');
        light.addColorStop(1, '#ffffff00');
        ctx.fillStyle = light;
        ctx.beginPath(); ctx.arc(0, 0, 1, 0, Math.PI * 2); ctx.fill(); ctx.restore();
      }
    });

    canvasTex.refresh();
    this.atlasReady = true;
  }

  private acquire(pool: SpritePool, frame: string, x: number, y: number, scale: number, tint: number, alpha: number): void {
    let entry = pool.items[pool.used];
    if (!entry) {
      const sprite = this.scene.add.image(x, y, UI_ATLAS_KEY, frame).setDepth(pool.depth);
      if (scale !== 1) sprite.setScale(scale);
      if (tint !== 0xffffff) sprite.setTint(tint);
      if (alpha !== 1) sprite.setAlpha(alpha);
      pool.items.push({ sprite, frame, x, y, sx: scale, sy: scale, tint, alpha, visible: true });
      pool.used++;
      return;
    }
    const sprite = entry.sprite;
    if (entry.frame !== frame) { sprite.setFrame(frame); entry.frame = frame; }
    if (entry.x !== x || entry.y !== y) { sprite.setPosition(x, y); entry.x = x; entry.y = y; }
    if (!entry.visible) { sprite.setVisible(true); entry.visible = true; }
    if (entry.sx !== scale || entry.sy !== scale) { sprite.setScale(scale); entry.sx = scale; entry.sy = scale; }
    if (entry.tint !== tint) {
      if (tint === 0xffffff) sprite.clearTint();
      else sprite.setTint(tint);
      entry.tint = tint;
    }
    if (entry.alpha !== alpha) { sprite.setAlpha(alpha); entry.alpha = alpha; }
    pool.used++;
  }

  private acquireRect(pool: SpritePool, x: number, y: number, w: number, h: number, tint: number, alpha: number): void {
    const sx = w * 0.25, sy = h * 0.25;
    let entry = pool.items[pool.used];
    if (!entry) {
      const sprite = this.scene.add.image(x, y, UI_ATLAS_KEY, 'px').setOrigin(0, 0).setDepth(pool.depth);
      sprite.setScale(sx, sy);
      if (tint !== 0xffffff) sprite.setTint(tint);
      if (alpha !== 1) sprite.setAlpha(alpha);
      pool.items.push({ sprite, frame: 'px', x, y, sx, sy, tint, alpha, visible: true });
      pool.used++;
      return;
    }
    const sprite = entry.sprite;
    if (entry.x !== x || entry.y !== y) { sprite.setPosition(x, y); entry.x = x; entry.y = y; }
    if (!entry.visible) { sprite.setVisible(true); entry.visible = true; }
    if (entry.sx !== sx || entry.sy !== sy) { sprite.setScale(sx, sy); entry.sx = sx; entry.sy = sy; }
    if (entry.tint !== tint) {
      if (tint === 0xffffff) sprite.clearTint();
      else sprite.setTint(tint);
      entry.tint = tint;
    }
    if (entry.alpha !== alpha) { sprite.setAlpha(alpha); entry.alpha = alpha; }
    pool.used++;
  }

  beginActors(): void {
    this.pools.glint.used = 0;
    this.pools.puff.used = 0;
    this.pools.cloud.used = 0;
    this.pools.shadow.used = 0;
    this.pools.markFill.used = 0;
    this.pools.markRing.used = 0;
    this.pools.ownBadgeFill.used = 0;
    this.pools.ownBadgeStroke.used = 0;
  }

  endActors(): void {
    this.hideUnused(this.pools.glint);
    this.hideUnused(this.pools.puff);
    this.hideUnused(this.pools.cloud);
    this.hideUnused(this.pools.shadow);
    this.hideUnused(this.pools.markFill);
    this.hideUnused(this.pools.markRing);
    this.hideUnused(this.pools.ownBadgeFill);
    this.hideUnused(this.pools.ownBadgeStroke);
  }

  beginOverlay(): void {
    this.pools.badgeFill.used = 0;
    this.pools.badgeStroke.used = 0;
    this.pools.barBg.used = 0;
    this.pools.barFg.used = 0;
  }

  endOverlay(): void {
    this.hideUnused(this.pools.badgeFill);
    this.hideUnused(this.pools.badgeStroke);
    this.hideUnused(this.pools.barBg);
    this.hideUnused(this.pools.barFg);
  }

  private hideUnused(pool: SpritePool): void {
    const items = pool.items;
    for (let i = pool.used; i < items.length; i++) {
      if (items[i].visible) { items[i].sprite.setVisible(false); items[i].visible = false; }
    }
  }

  addShadow(x: number, y: number, width: number): void {
    this.acquire(this.pools.shadow, 'contact', x + width * .045, y + width * .034, width / 152, 0xffffff, .56);
  }

  /** Marks ownership on the ground, beneath every sprite. Selection is the only mark at full strength. */
  addMark(x: number, y: number, mark: GroundMark): void {
    const shape = mark.building ? 'building' : 'unit', scale = mark.width / (mark.building ? BUILDING_MARK : UNIT_MARK) * INV_SS;
    const active = mark.selected || mark.hovered, own = mark.relation === 'own';
    this.acquire(this.pools.markFill, `fill-${shape}`, x, y, scale, mark.teamColor, active ? .5 : own ? .3 : .45);
    if (mark.selected) this.acquire(this.pools.markRing, `selected-${shape}`, x, y, scale, mark.outlineColor, 1);
    else if (mark.outlined || mark.hovered) this.acquire(this.pools.markRing, `${mark.relation}-${shape}`, x, y, scale, mark.outlineColor, mark.hovered ? 1 : own ? .4 : .95);
  }

  /** Status ring at a unit's feet, outside its ownership mark. */
  addGroundRing(x: number, y: number, width: number, color: number, alpha: number): void {
    this.acquire(this.pools.markRing, 'own-unit', x, y, width / UNIT_MARK * INV_SS, color, alpha);
  }

  /** Your own badges lie on the ground. Those of other players stay visible above the sprites. */
  addBadge(x: number, y: number, building: boolean, shape: number, fillColor: number, strokeColor: number, onGround = false): void {
    const s = ((Math.trunc(shape) % 8) + 8) % 8;
    const scale = building ? INV_SS : INV_SS * (4 / 6);
    this.acquire(onGround ? this.pools.ownBadgeFill : this.pools.badgeFill, `badge-fill-${s}`, x, y, scale, fillColor, 1);
    this.acquire(onGround ? this.pools.ownBadgeStroke : this.pools.badgeStroke, `badge-stroke-${s}`, x, y, scale, strokeColor, 1);
  }

  addGlint(x: number, y: number, size: number, alpha: number): void { this.acquire(this.pools.glint, 'glint', x, y, size * INV_SS, 0xe9fbff, alpha); }
  addPuff(x: number, y: number, size: number, alpha: number, tint = 0xc9c6bf): void { this.acquire(this.pools.puff, 'puff', x, y, size * INV_SS, tint, alpha); }
  addBubble(x: number, y: number, size: number, alpha: number): void { this.acquire(this.pools.puff, 'bubble', x, y, size * INV_SS, 0xc4f3f0, alpha); }
  /** A broad, faint shadow over the land and everything on it. */
  addCloud(x: number, y: number, size: number): void { this.acquire(this.pools.cloud, 'cloud', x, y, size * 8 * INV_SS, 0xffffff, .3); }
  addCrewless(x: number, y: number): void { this.acquire(this.pools.badgeStroke, 'crewless', x, y, INV_SS, 0xc8d0d6, 1); }

  /**
   * The one status bar used for everything: owner-colored health, an optional activity line
   * attached below it, and the veteran rank on its left.
   */
  addStatus(cx: number, y: number, kind: 'building' | 'unit' | 'compact', health: number, color: number, activity?: Activity, rank = 0, rankColor = 0xffffff, promotion = false): void {
    const w = BAR[kind], h = kind === 'compact' ? BAR.compactHeight : BAR.height, left = cx - w / 2, line = activity && kind !== 'compact' ? 2.5 : 0;
    this.acquireRect(this.pools.barBg, left - 1, y - 1, w + 2, h + 2 + line, 0x101a1c, .88);
    const filled = w * Math.max(0, Math.min(1, health));
    if (filled > 0) {
      this.acquireRect(this.pools.barFg, left, y, filled, h, color, 1);
      if (kind !== 'compact') this.acquireRect(this.pools.barFg, left, y, filled, 1, 0xffffff, .35);
    }
    if (activity && line) this.acquireRect(this.pools.barFg, left, y + h + 1, w * Math.max(0, Math.min(1, activity.value)), 1.5, activity.color, 1);
    if (rank > 0) this.acquire(this.pools.badgeStroke, `rank-${Math.min(3, rank)}`, left - 7, y + 1.5, INV_SS, rankColor, 1);
    if (promotion) this.acquire(this.pools.badgeStroke, 'promotion', left + w + 7, y + 1.5, INV_SS, 0xf4d77f, 1);
  }

  /** Draws fog as one image, rotated 45 degrees and squashed to half height to match the map. */
  updateFog(state: GameState, viewSide: Side, viewLevel: number, ease = false): boolean {
    if (!this.supported) return false;
    const w = state.width, h = state.height;
    if (!this.fogTexture || !this.fogField || this.fogField.mapWidth !== w || this.fogField.mapHeight !== h || !this.scene.textures.exists(FOG_TEX_KEY)) {
      this.destroyFog();
      if (this.scene.textures.exists(FOG_TEX_KEY)) this.scene.textures.remove(FOG_TEX_KEY);
      const tw = (w + FOG_MARGIN * 2) * FOG_DETAIL, th = (h + FOG_MARGIN * 2) * FOG_DETAIL;
      const tex = this.scene.textures.createCanvas(FOG_TEX_KEY, tw, th);
      if (!tex) return false;
      this.fogTexture = tex;
      this.fogImageData = tex.getContext().createImageData(tw, th);
      this.fogField = new FogField(w, h, this.fogImageData.data);
      const img = this.scene.add.image(0, -FOG_MARGIN * 64, FOG_TEX_KEY).setOrigin(0, 0).setRotation(Math.PI / 4).setScale(32 * Math.SQRT2 / FOG_DETAIL);
      this.fogImage = img;
      this.fogContainer = this.scene.add.container(this.ox, this.oy, [img]).setScale(1, 0.5).setDepth(100000);
    }
    if (this.fogField.update(state.visible[viewSide], state.explored[viewSide], viewLevel * w * h, ease)) this.uploadFog();
    return true;
  }

  /** Moves a fog change along. Costs nothing once the fog has settled. */
  easeFog(milliseconds: number): void {
    if (this.fogField?.ease(milliseconds)) this.uploadFog();
  }

  private uploadFog(): void {
    this.fogTexture!.getContext().putImageData(this.fogImageData!, 0, 0);
    this.fogTexture!.refresh();
  }

  onRestoreWebGL(state: GameState, viewSide: Side, viewLevel: number): void {
    if (!this.supported) return;
    if (this.scene.textures.exists(UI_ATLAS_KEY)) {
      const tex = this.scene.textures.get(UI_ATLAS_KEY) as Phaser.Textures.CanvasTexture;
      if (typeof tex.refresh === 'function') tex.refresh();
    } else {
      this.atlasReady = false;
      this.ensureAtlas();
    }
    this.destroyFog();
    this.updateFog(state, viewSide, viewLevel);
  }

  private destroyFog(): void {
    this.fogImage?.destroy();
    this.fogImage = null;
    this.fogContainer?.destroy();
    this.fogContainer = null;
    this.fogTexture = null;
    this.fogImageData = null;
    this.fogField = null;
    if (this.supported && this.scene.textures.exists(FOG_TEX_KEY)) {
      this.scene.textures.remove(FOG_TEX_KEY);
    }
  }

  reset(): void {
    for (const pool of Object.values(this.pools)) {
      pool.used = 0;
      this.hideUnused(pool);
    }
  }

  dispose(): void {
    for (const pool of Object.values(this.pools)) {
      for (const entry of pool.items) entry.sprite.destroy();
      pool.items.length = 0;
      pool.used = 0;
    }
    this.destroyFog();
    if (this.supported && this.scene.textures.exists(UI_ATLAS_KEY)) {
      this.scene.textures.remove(UI_ATLAS_KEY);
    }
    this.atlasReady = false;
  }
}
