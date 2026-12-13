import Phaser from 'phaser';
import { MARKER_SHAPES } from './Appearance';
import type { GameState, Side } from '../core/types';

const UI_ATLAS_KEY = '__ovf_ui_sprites';
const FOG_TEX_KEY = '__ovf_fog_grid';
const SUPERSAMPLE = 2;
const INV_SS = 1 / SUPERSAMPLE;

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
 * Pre-bakes procedural shadows, selection rings, ownership outlines, and faction badges into
 * a single CanvasTexture so Phaser batches all decals/markers in BatchHandlerQuad instead of
 * re-running Earcut / StrokePath on Graphics every frame, and renders fog as one rotated WxH quad.
 */
export class SceneSprites {
  private readonly supported: boolean;
  private atlasReady = false;
  private readonly pools: Record<'shadow' | 'selOuter' | 'selInner' | 'outOuter' | 'outInner' | 'badgeFill' | 'badgeStroke' | 'barBg' | 'barFg' | 'fxSq' | 'fxRing', SpritePool>;
  private fogTexture: Phaser.Textures.CanvasTexture | null = null;
  private fogImageData: ImageData | null = null;
  private fogContainer: Phaser.GameObjects.Container | null = null;
  private fogImage: Phaser.GameObjects.Image | null = null;
  private fogW = 0;
  private fogH = 0;

  constructor(private readonly scene: Phaser.Scene, private readonly ox: number, private readonly oy: number) {
    this.supported =
      typeof scene.textures?.createCanvas === 'function' &&
      typeof scene.add?.image === 'function' &&
      typeof scene.add?.container === 'function';
    this.pools = {
      shadow: { depth: 0, items: [], used: 0 },
      selOuter: { depth: 0.1, items: [], used: 0 },
      selInner: { depth: 0.2, items: [], used: 0 },
      outOuter: { depth: 100000.2, items: [], used: 0 },
      outInner: { depth: 100000.3, items: [], used: 0 },
      badgeFill: { depth: 100000.4, items: [], used: 0 },
      badgeStroke: { depth: 100000.5, items: [], used: 0 },
      barBg: { depth: 100000.6, items: [], used: 0 },
      barFg: { depth: 100000.7, items: [], used: 0 },
      fxSq: { depth: 100000.8, items: [], used: 0 },
      fxRing: { depth: 100000.85, items: [], used: 0 },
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
    const W = 512, H = 512;
    const canvasTex = this.scene.textures.createCanvas(UI_ATLAS_KEY, W, H);
    if (!canvasTex) return;
    const ctx = canvasTex.getContext();
    ctx.clearRect(0, 0, W, H);

    const addFrame = (name: string, x: number, y: number, w: number, h: number) => {
      canvasTex.add(name, 0, x, y, w, h);
    };

    const drawFilledEllipse = (name: string, x: number, y: number, ew: number, eh: number, color: string) => {
      const pad = 4;
      const fw = Math.ceil((ew + pad * 2) * SUPERSAMPLE);
      const fh = Math.ceil((eh + pad * 2) * SUPERSAMPLE);
      ctx.save();
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.ellipse(x + fw / 2, y + fh / 2, (ew / 2) * SUPERSAMPLE, (eh / 2) * SUPERSAMPLE, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      addFrame(name, x, y, fw, fh);
    };

    const drawStrokedEllipse = (name: string, x: number, y: number, ew: number, eh: number, lw: number, color: string) => {
      const pad = Math.ceil(lw) + 4;
      const fw = Math.ceil((ew + pad * 2) * SUPERSAMPLE);
      const fh = Math.ceil((eh + pad * 2) * SUPERSAMPLE);
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = lw * SUPERSAMPLE;
      ctx.beginPath();
      ctx.ellipse(x + fw / 2, y + fh / 2, (ew / 2) * SUPERSAMPLE, (eh / 2) * SUPERSAMPLE, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
      addFrame(name, x, y, fw, fh);
    };

    // Row 1: Shadows
    drawFilledEllipse('shadow-unit', 0, 0, 27, 12, '#14201c');
    drawFilledEllipse('shadow-building', 80, 0, 70, 30, '#14201c');

    // Row 2: Selection rings
    drawStrokedEllipse('sel-outer-unit', 0, 84, 39, 21, 5, '#111a20');
    drawStrokedEllipse('sel-inner-unit', 120, 84, 39, 21, 2.5, '#ffffff');
    drawStrokedEllipse('sel-outer-building', 240, 84, 86, 43, 5, '#111a20');
    drawStrokedEllipse('sel-inner-building', 0, 198, 86, 43, 2.5, '#ffffff');

    // Row 3: Ownership outlines
    drawStrokedEllipse('outline-outer-unit', 220, 198, 32, 15, 4, '#111a20');
    drawStrokedEllipse('outline-inner-unit', 320, 198, 32, 15, 1.5, '#ffffff');
    drawStrokedEllipse('outline-outer-building', 0, 312, 78, 36, 4, '#111a20');
    drawStrokedEllipse('outline-inner-building', 200, 312, 78, 36, 1.5, '#ffffff');

    // Row 4 & 5: 8 Faction badge shapes (radius 6 at 2x supersample => 32x32 cells)
    const badgeCell = 36;
    const badgeRadius = 6 * SUPERSAMPLE;
    for (let s = 0; s < MARKER_SHAPES.length; s++) {
      const pts = MARKER_SHAPES[s];
      const bx = s * badgeCell;
      const byFill = 420;
      const byStroke = 460;
      const trace = (cx: number, cy: number) => {
        ctx.beginPath();
        for (let i = 0; i < pts.length; i++) {
          const px = cx + pts[i][0] * badgeRadius;
          const py = cy + pts[i][1] * badgeRadius;
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
      };
      ctx.save();
      ctx.fillStyle = '#ffffff';
      trace(bx + badgeCell / 2, byFill + badgeCell / 2);
      ctx.fill();
      ctx.restore();
      addFrame(`badge-fill-${s}`, bx, byFill, badgeCell, badgeCell);

      ctx.save();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.5 * SUPERSAMPLE;
      ctx.lineJoin = 'round';
      trace(bx + badgeCell / 2, byStroke + badgeCell / 2);
      ctx.stroke();
      ctx.restore();
      addFrame(`badge-stroke-${s}`, bx, byStroke, badgeCell, badgeCell);
    }

    // Solid white 4x4 texel for batched health/progress bars and projectile squares
    ctx.save();
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(440, 0, 4, 4);
    ctx.restore();
    addFrame('px', 440, 0, 4, 4);

    // Impact ring for combat effects (16x12 ellipse, lineWidth 2)
    drawStrokedEllipse('impact-ring', 360, 420, 16, 12, 2, '#ffffff');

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
    this.pools.shadow.used = 0;
    this.pools.selOuter.used = 0;
    this.pools.selInner.used = 0;
  }

  endActors(): void {
    this.hideUnused(this.pools.shadow);
    this.hideUnused(this.pools.selOuter);
    this.hideUnused(this.pools.selInner);
  }

  beginOverlay(): void {
    this.pools.outOuter.used = 0;
    this.pools.outInner.used = 0;
    this.pools.badgeFill.used = 0;
    this.pools.badgeStroke.used = 0;
    this.pools.barBg.used = 0;
    this.pools.barFg.used = 0;
    this.pools.fxSq.used = 0;
    this.pools.fxRing.used = 0;
  }

  endOverlay(): void {
    this.hideUnused(this.pools.outOuter);
    this.hideUnused(this.pools.outInner);
    this.hideUnused(this.pools.badgeFill);
    this.hideUnused(this.pools.badgeStroke);
    this.hideUnused(this.pools.barBg);
    this.hideUnused(this.pools.barFg);
    this.hideUnused(this.pools.fxSq);
    this.hideUnused(this.pools.fxRing);
  }

  private hideUnused(pool: SpritePool): void {
    const items = pool.items;
    for (let i = pool.used; i < items.length; i++) {
      if (items[i].visible) { items[i].sprite.setVisible(false); items[i].visible = false; }
    }
  }

  addShadow(x: number, y: number, building: boolean): void {
    this.acquire(this.pools.shadow, building ? 'shadow-building' : 'shadow-unit', x + 4, y + 4, INV_SS, 0xffffff, 0.38);
  }

  addSelection(x: number, y: number, building: boolean, outlineColor: number): void {
    this.acquire(this.pools.selOuter, building ? 'sel-outer-building' : 'sel-outer-unit', x, y + 2, INV_SS, 0xffffff, 1);
    this.acquire(this.pools.selInner, building ? 'sel-inner-building' : 'sel-inner-unit', x, y + 2, INV_SS, outlineColor, 1);
  }

  addOutline(x: number, y: number, building: boolean, outlineColor: number): void {
    this.acquire(this.pools.outOuter, building ? 'outline-outer-building' : 'outline-outer-unit', x, y + 2, INV_SS, 0xffffff, 0.95);
    this.acquire(this.pools.outInner, building ? 'outline-inner-building' : 'outline-inner-unit', x, y + 2, INV_SS, outlineColor, 0.95);
  }

  addBadge(x: number, y: number, building: boolean, shape: number, fillColor: number, strokeColor: number): void {
    const s = ((Math.trunc(shape) % 8) + 8) % 8;
    const scale = building ? INV_SS : INV_SS * (4 / 6);
    const by = y + (building ? 22 : 12);
    this.acquire(this.pools.badgeFill, `badge-fill-${s}`, x, by, scale, fillColor, 1);
    this.acquire(this.pools.badgeStroke, `badge-stroke-${s}`, x, by, scale, strokeColor, 1);
  }

  addHealthBar(cx: number, y: number, w: number, ratio: number, fillColor: number): void {
    this.acquireRect(this.pools.barBg, cx - w * 0.5 - 1, y - 1, w + 2, 5, 0x182426, 0.9);
    const fw = w * Math.max(0, ratio);
    if (fw > 0) this.acquireRect(this.pools.barFg, cx - w * 0.5, y, fw, 3, fillColor, 1);
  }

  addProgressBar(x: number, y: number, w: number, h: number, ratio: number, bgColor: number, bgAlpha: number, fillColor: number): void {
    this.acquireRect(this.pools.barBg, x, y, w, h, bgColor, bgAlpha);
    const fw = w * Math.max(0, Math.min(1, ratio));
    if (fw > 0) this.acquireRect(this.pools.barFg, x, y, fw, h, fillColor, 1);
  }

  addEffectSquare(x: number, y: number, size: number, color: number, alpha: number): void {
    this.acquireRect(this.pools.fxSq, x - size, y - size, size * 2, size * 2, color, alpha);
  }

  addImpactRing(x: number, y: number, color: number, alpha: number): void {
    this.acquire(this.pools.fxRing, 'impact-ring', x, y, INV_SS, color, alpha);
  }

  /** Renders isometric fog as a single WxH CanvasTexture rotated 45 deg and squashed 0.5x on Y. */
  updateFog(state: GameState, viewSide: Side, viewLevel: number): boolean {
    if (!this.supported) return false;
    const w = state.width, h = state.height;
    if (!this.fogTexture || this.fogW !== w || this.fogH !== h || !this.scene.textures.exists(FOG_TEX_KEY)) {
      this.destroyFog();
      if (this.scene.textures.exists(FOG_TEX_KEY)) this.scene.textures.remove(FOG_TEX_KEY);
      const tex = this.scene.textures.createCanvas(FOG_TEX_KEY, w, h);
      if (!tex) return false;
      tex.setFilter(Phaser.Textures?.FilterMode?.NEAREST ?? 1);
      const ctx = tex.getContext();
      this.fogTexture = tex;
      this.fogImageData = ctx.createImageData(w, h);
      this.fogW = w;
      this.fogH = h;
      const img = this.scene.add.image(0, 0, FOG_TEX_KEY).setOrigin(0, 0).setRotation(Math.PI / 4).setScale(32 * Math.SQRT2);
      const container = this.scene.add.container(this.ox, this.oy, [img]).setScale(1, 0.5).setDepth(100000);
      this.fogImage = img;
      this.fogContainer = container;
    }

    const imageData = this.fogImageData!;
    const data = imageData.data;
    const vis = state.visible[viewSide];
    const exp = state.explored[viewSide];
    const levelOff = viewLevel * w * h;
    const total = w * h;
    for (let i = 0; i < total; i++) {
      const key = levelOff + i;
      const p = i << 2;
      if (vis.has(key)) {
        data[p] = 0;
        data[p + 1] = 0;
        data[p + 2] = 0;
        data[p + 3] = 0;
      } else {
        data[p] = 16;
        data[p + 1] = 32;
        data[p + 2] = 34;
        data[p + 3] = exp.has(key) ? 122 : 250;
      }
    }
    this.fogTexture.getContext().putImageData(imageData, 0, 0);
    this.fogTexture.refresh();
    return true;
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
    this.fogW = 0;
    this.fogH = 0;
    this.updateFog(state, viewSide, viewLevel);
  }

  private destroyFog(): void {
    this.fogImage?.destroy();
    this.fogImage = null;
    this.fogContainer?.destroy();
    this.fogContainer = null;
    this.fogTexture = null;
    this.fogImageData = null;
    this.fogW = 0;
    this.fogH = 0;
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
