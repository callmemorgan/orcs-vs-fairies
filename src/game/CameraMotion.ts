import type { Vec } from '../core/types';

/** The parts of a Phaser camera that movement needs. */
export interface MovableCamera { width: number; height: number; zoom: number; scrollX: number; scrollY: number; setZoom(zoom: number): unknown }

const PAN_SETTLE_MS = 55, ZOOM_SETTLE_MS = 70, GLIDE_SETTLE_MS = 230;
/** Close enough that finishing the movement cannot be seen. */
const PAN_EPSILON = .05, ZOOM_EPSILON = .0015;

/**
 * Eases camera movement without changing how far a key press or wheel notch travels.
 * Zoom keeps the world point under the anchor in place, so players zoom to the cursor.
 */
export class CameraMotion {
  private panX = 0;
  private panY = 0;
  private glideX = 0;
  private glideY = 0;
  private zoomGoal: number | null = null;
  private anchor: Vec | null = null;

  constructor(private readonly instant = false) {}

  /** Queue movement in world units. */
  pan(x: number, y: number): void { this.panX += x; this.panY += y; }

  /** Multiply the zoom target. The anchor is a screen point; without one, zoom about the center. */
  zoom(camera: MovableCamera, factor: number, min: number, max: number, anchor: Vec | null = null): void {
    this.zoomGoal = Math.max(min, Math.min(max, (this.zoomGoal ?? camera.zoom) * factor));
    this.anchor = anchor && { x: anchor.x, y: anchor.y };
  }

  /** Coast to a stop from this speed, in world units per millisecond. */
  glide(vx: number, vy: number): void { if (!this.instant) { this.glideX = vx; this.glideY = vy; } }

  /** Follow two fingers at once: the ground under `from` moves to `to`, scaled by `factor`. */
  grip(camera: MovableCamera, factor: number, min: number, max: number, from: Vec, to: Vec): void {
    this.stop(); this.zoomGoal = null;
    const before = camera.zoom, after = Math.max(min, Math.min(max, before * factor));
    camera.setZoom(after);
    camera.scrollX += (from.x - camera.width / 2) / before - (to.x - camera.width / 2) / after;
    camera.scrollY += (from.y - camera.height / 2) / before - (to.y - camera.height / 2) / after;
  }

  /** Drop queued movement, for example when the camera jumps somewhere else. */
  stop(): void {
    this.panX = this.panY = this.glideX = this.glideY = 0;
    this.anchor = null;
  }

  update(camera: MovableCamera, delta: number): void {
    if (this.glideX || this.glideY) {
      const left = Math.exp(-delta / GLIDE_SETTLE_MS), distance = GLIDE_SETTLE_MS * (1 - left);
      camera.scrollX += this.glideX * distance; camera.scrollY += this.glideY * distance;
      this.glideX *= left; this.glideY *= left;
      if (Math.hypot(this.glideX, this.glideY) < .01) this.glideX = this.glideY = 0;
    }
    if (this.panX || this.panY) {
      const settled = this.instant || Math.hypot(this.panX, this.panY) < PAN_EPSILON;
      const share = settled ? 1 : 1 - Math.exp(-delta / PAN_SETTLE_MS);
      const x = this.panX * share, y = this.panY * share;
      camera.scrollX += x; camera.scrollY += y;
      this.panX -= x; this.panY -= y;
    }
    if (this.zoomGoal !== null) {
      const before = camera.zoom, gap = this.zoomGoal - before;
      const settled = this.instant || Math.abs(gap) < ZOOM_EPSILON;
      const after = settled ? this.zoomGoal : before + gap * (1 - Math.exp(-delta / ZOOM_SETTLE_MS));
      if (this.anchor) {
        const shift = 1 / before - 1 / after;
        camera.scrollX += (this.anchor.x - camera.width / 2) * shift;
        camera.scrollY += (this.anchor.y - camera.height / 2) * shift;
      }
      camera.setZoom(after);
      if (settled) { this.zoomGoal = null; this.anchor = null; }
    }
  }
}

/** Direction to scroll when the pointer rests in the outer margin of the window. */
export function edgeDirection(pointer: Vec | null, width: number, height: number, margin = 8): Vec {
  if (!pointer) return { x: 0, y: 0 };
  return {
    x: pointer.x < margin ? -1 : pointer.x >= width - margin ? 1 : 0,
    y: pointer.y < margin ? -1 : pointer.y >= height - margin ? 1 : 0,
  };
}
