import type Phaser from 'phaser';
import type { DecodedStrip, DecodeRequest, DecodeResult } from './texture-decoder.worker';

type GLTexture = Phaser.Renderer.WebGL.Wrappers.WebGLTextureWrapper;
type Renderer = Phaser.Renderer.WebGL.WebGLRenderer;

/** Which pixels of a sheet are solid, at one bit per pixel. */
export class HitMask {
  constructor(private readonly width: number, private readonly bits: Uint8Array) {}
  solid(x: number, y: number): boolean {
    const bit = y * this.width + x;
    return (this.bits[bit >> 3] >> (bit & 7) & 1) === 1;
  }
}

export interface StreamedTexture { texture: GLTexture; mask?: HitMask }
interface Job {
  request: DecodeRequest;
  /** An existing texture to fill again after its context was lost. */
  texture?: GLTexture;
  created?: boolean;
  done: (result: StreamedTexture | null) => void;
  masked?: (mask: HitMask | null) => void;
  strips?: DecodedStrip[];
  /** Some strips are already on the GPU. */
  started?: boolean;
  hits?: HitMask;
}

/** Milliseconds of upload work allowed per frame, after the first strip: during a match, and behind the loading screen. */
const FRAME_BUDGET = 2, LOADING_BUDGET = 9;

/**
 * Loads large sheets without stalling a frame: a worker decodes them, and pump() copies
 * them to the GPU in strips. A texture is handed over once it is complete.
 */
export class TextureStream {
  private worker: Worker | null = null;
  private readonly jobs = new Map<number, Job>();
  private nextId = 1;
  private failed = false;

  constructor(private readonly renderer: Renderer) {}

  /** Returns a stream, or null where the browser or renderer needs the ordinary loader. */
  static create(scene: Phaser.Scene): TextureStream | null {
    const renderer = scene.game?.renderer as Renderer | undefined;
    if (!renderer?.gl || typeof renderer.createTexture2D !== 'function') return null;
    if (typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined' || typeof createImageBitmap === 'undefined') return null;
    return new TextureStream(renderer);
  }

  load(url: string, mask: boolean, done: Job['done'], texture?: GLTexture): void {
    this.request(url, { mask, pixels: true }, { done, texture });
  }

  /** Works out the solid pixels of a sheet that is already on the GPU. */
  loadMask(url: string, done: (mask: HitMask | null) => void): void {
    this.request(url, { mask: true, pixels: false }, { done: () => done(null), masked: done });
  }

  private request(url: string, want: { mask: boolean; pixels: boolean }, job: Omit<Job, 'request'>): void {
    const worker = this.start();
    if (!worker) { job.done(null); return; }
    const id = this.nextId++;
    // The worker's own address differs from the page's, so give it a complete URL.
    const request: DecodeRequest = { id, url: new URL(url, location.href).href, ...want };
    this.jobs.set(id, { ...job, request });
    worker.postMessage(request);
  }

  private start(): Worker | null {
    if (this.worker || this.failed) return this.worker;
    try {
      this.worker = new Worker(new URL('./texture-decoder.worker.ts', import.meta.url), { type: 'module' });
    } catch {
      this.failed = true;
      return null;
    }
    this.worker.onmessage = (event: MessageEvent<DecodeResult>) => this.receive(event.data);
    this.worker.onerror = () => {
      // The script itself is unavailable: let every caller fall back.
      this.failed = true;
      const jobs = [...this.jobs.values()];
      this.dispose();
      for (const job of jobs) job.done(null);
    };
    return this.worker;
  }

  private receive(result: DecodeResult): void {
    const job = this.jobs.get(result.id);
    if (!result.ok) {
      this.jobs.delete(result.id);
      job?.done(null);
      return;
    }
    if (!job) { for (const { bitmap } of result.strips) bitmap.close(); return; }
    const { gl } = this.renderer, hits = result.mask && new HitMask(result.width, result.mask);
    if (job.masked) {
      this.jobs.delete(result.id);
      job.masked(hits ?? null);
      return;
    }
    job.strips = result.strips;
    job.hits = hits;
    job.created ||= !job.texture;
    job.texture ??= this.renderer.createTexture2D(0, gl.LINEAR, gl.LINEAR, gl.CLAMP_TO_EDGE, gl.CLAMP_TO_EDGE, gl.RGBA,
      null as unknown as object, result.width, result.height, true, false, true);
  }

  /** Call once per frame. Uploads the next strips of the oldest decoded sheet. */
  pump(loading = false): void {
    if (!this.jobs.size || this.renderer.gl.isContextLost()) return;
    const started = performance.now();
    for (const [id, job] of this.jobs) {
      if (!job.strips || !job.texture) continue;
      while (job.strips.length) {
        this.upload(job.texture, job.strips.shift()!);
        job.started = true;
        if (performance.now() - started >= (loading ? LOADING_BUDGET : FRAME_BUDGET)) return;
      }
      this.jobs.delete(id);
      job.done({ texture: job.texture, mask: job.hits });
      return;
    }
  }

  private upload(texture: GLTexture, { bitmap, y }: DecodedStrip): void {
    const { gl, glTextureUnits, glWrapper } = this.renderer;
    glTextureUnits.bind(texture, 0);
    glWrapper.updateTexturing({ texturing: { flipY: false, premultiplyAlpha: false } } as Parameters<typeof glWrapper.updateTexturing>[0]);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, y, gl.RGBA, gl.UNSIGNED_BYTE, bitmap);
    bitmap.close();
  }

  /** Call after a lost context came back. Sheets that were half uploaded lost their first strips, so they start over. */
  restart(): void {
    for (const job of this.jobs.values()) {
      if (!job.started) continue;
      for (const { bitmap } of job.strips ?? []) bitmap.close();
      job.strips = undefined;
      job.started = false;
      this.worker?.postMessage(job.request);
    }
  }

  /** Frees a finished texture that nobody wants any more. */
  release(texture: GLTexture): void { this.renderer.deleteTexture(texture); }

  /** Drops unfinished sheets without reporting them. */
  dispose(): void {
    this.worker?.terminate();
    this.worker = null;
    for (const job of this.jobs.values()) {
      for (const { bitmap } of job.strips ?? []) bitmap.close();
      if (job.created && job.texture) this.renderer.deleteTexture(job.texture);
    }
    this.jobs.clear();
  }
}
