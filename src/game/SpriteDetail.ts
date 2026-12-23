import type Phaser from 'phaser';
import type { TextureStream } from './TextureStream';

/** A 2× grid for one facing, with the same trim for every pose. */
export interface DetailGrid {
  image: string;
  x: number;
  y: number;
  w: number;
  h: number;
  cols: number;
}

interface Sheet extends DetailGrid {
  key: string;
  width: number;
  height: number;
  frames: string[];
  bytes: number;
}

/** Optional presentation layer. The regular atlases stay authoritative for hits and timing. */
export default class SpriteDetail {
  private readonly sheets = new Map<string, Sheet>();
  private readonly wanted = new Map<string, Sheet>();
  private readonly resident = new Map<string, number>();
  private readonly pending = new Map<string, HTMLImageElement | null>();
  private readonly failed = new Set<string>();
  private reserved = 0;
  /** Changes with every clear(), so that a late sheet is recognized and dropped. */
  private round = 0;
  private view?: Phaser.Geom.Rectangle;
  active = false;
  /** Decodes and uploads sheets in the background where the browser allows it. */
  stream: TextureStream | null = null;

  constructor(private readonly textures: Phaser.Textures.TextureManager, private readonly budget = 96 * 1024 * 1024) {}

  get decodedMiB() { return this.reserved / 1048576; }
  get loaded() { return this.resident.size; }

  register(grid: DetailGrid, width: number, height: number, frames: string[], environment?: string) {
    if (!grid || typeof grid.image !== 'string' || !/^\/assets\/detail\/[a-z0-9-]+(\.[0-9a-f]{8})?\.(avif|webp)$/.test(grid.image)) return;
    const { x, y, w, h, cols } = grid;
    if (![x, y, w, h, cols].every(Number.isInteger) || !frames.length ||
        x < 0 || y < 0 || w <= 0 || h <= 0 || cols <= 0 || cols > frames.length ||
        x + w > 2 * width || y + h > 2 * height) return;
    const rows = Math.ceil(frames.length / cols);
    if (Math.max(w * cols, h * rows) > 2048) return;
    const sheet = { ...grid, key: 'detail:' + grid.image, width, height, frames, bytes: w * h * cols * rows * 4 };
    if (environment) this.sheets.set(environment, sheet);
    else for (const frame of frames) this.sheets.set(frame, sheet);
  }

  begin(zoom: number, view?: Phaser.Geom.Rectangle) {
    // Camera zoom already includes the display's render density. Hysteresis
    // prevents the two resolutions alternating around the switching point.
    this.active = zoom >= (this.active ? 1.1 : 1.25) && this.sheets.size > 0;
    this.view = view && view.width > 0 && view.height > 0 ? view : undefined;
    this.wanted.clear();
  }

  resolve(name: string, left = 0, top = 0, scale = 1, flip = false) {
    if (!this.active) return;
    const sheet = this.sheets.get(name);
    if (!sheet || this.failed.has(sheet.key)) return;
    // The regular sprite pool also keeps actors just outside the camera.
    // Only spend bandwidth when some part of this facing can be on screen.
    const view = this.view, factor = scale / 2, crop = flip ? sheet.width * 2 - sheet.x - sheet.w : sheet.x;
    if (view && (left + crop * factor > view.right || top + sheet.y * factor > view.bottom ||
        left + (crop + sheet.w) * factor < view.left || top + (sheet.y + sheet.h) * factor < view.top)) return;
    this.wanted.set(sheet.key, sheet);
    if (this.resident.has(sheet.key)) return sheet.key;
  }

  end() {
    if (!this.wanted.size || typeof Image === 'undefined') return;
    if ((globalThis.navigator as Navigator & { connection?: { saveData?: boolean } })?.connection?.saveData) return;
    // Pin every visible sheet before evicting anything. Over-budget crowds
    // keep the base sprites, avoiding repeated eviction and download cycles.
    for (const sheet of this.wanted.values()) {
      if (this.pending.size >= 2) break;
      if (this.resident.has(sheet.key) || this.pending.has(sheet.key) || sheet.bytes > this.budget) continue;
      if (this.reserved + sheet.bytes > this.budget) {
        for (const [key, bytes] of this.resident) {
          if (this.wanted.has(key)) continue;
          this.textures.remove(key);
          this.resident.delete(key);
          this.reserved -= bytes;
          if (this.reserved + sheet.bytes <= this.budget) break;
        }
      }
      if (this.reserved + sheet.bytes <= this.budget) this.request(sheet);
    }
  }

  private request(sheet: Sheet) {
    this.reserved += sheet.bytes;
    if (this.stream) this.requestStreamed(this.stream, sheet);
    else this.requestImage(sheet);
  }

  private requestStreamed(stream: TextureStream, sheet: Sheet) {
    const { key, bytes, w, h, cols, frames } = sheet, round = this.round;
    this.pending.set(key, null);
    stream.load(sheet.image, false, result => {
      if (round !== this.round) { if (result) stream.release(result.texture); return; }
      this.pending.delete(key);
      const texture = result?.texture.width === cols * w && result.texture.height === Math.ceil(frames.length / cols) * h
        ? this.textures.addGLTexture(key, result.texture) : null;
      if (texture) {
        this.addFrames(texture, sheet);
        this.resident.set(key, bytes);
        return;
      }
      if (!result) { this.requestImage(sheet); return; }
      stream.release(result.texture);
      this.reserved -= bytes;
      this.failed.add(key);
    });
  }

  private addFrames(texture: Phaser.Textures.Texture, { frames, cols, w, h, width, height, x, y }: Sheet) {
    frames.forEach((name, i) => {
      const frame = texture.add(name, 0, i % cols * w, Math.floor(i / cols) * h, w, h);
      if (!frame) throw new Error('Duplicate sprite frame');
      frame.setTrim(width * 2, height * 2, x, y, w, h);
    });
  }

  private requestImage(sheet: Sheet) {
    const image = new Image();
    const { key, bytes, w, h, cols, frames } = sheet;
    this.pending.set(key, image);
    const fail = () => {
      image.onload = image.onerror = null;
      this.pending.delete(key);
      this.reserved -= bytes;
      this.failed.add(key);
    };
    image.decoding = 'async';
    image.onerror = fail;
    image.onload = () => {
      if (image.naturalWidth !== cols * w || image.naturalHeight !== Math.ceil(frames.length / cols) * h) {
        fail();
        return;
      }
      try {
        const texture = this.textures.addImage(key, image);
        if (!texture) return fail();
        this.addFrames(texture, sheet);
        image.onload = image.onerror = null;
        this.pending.delete(key);
        this.resident.set(key, bytes);
      } catch {
        if (this.textures.exists(key)) this.textures.remove(key);
        fail();
      }
    };
    image.src = sheet.image;
  }

  clear() {
    this.round++;
    for (const image of this.pending.values()) {
      if (!image) continue;
      image.onload = image.onerror = null;
      image.removeAttribute('src');
    }
    for (const key of this.resident.keys()) this.textures.remove(key);
    this.pending.clear();
    this.wanted.clear();
    this.resident.clear();
    this.failed.clear();
    this.reserved = 0;
    this.active = false;
  }
}
