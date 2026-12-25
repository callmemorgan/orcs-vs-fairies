import type { Vec } from '../core/types';
import type { MovableCamera } from './CameraMotion';

/** Where the camera should end up: a point in world pixels in the middle of the free part of the screen. */
export interface CameraGoal { key: string; x: number; y: number; zoom: number }
export interface CameraFrame { /** Screen pixels between the interface at the top and at the bottom. */ top: number; bottom: number; clampX?: (x: number) => number; clampY?: (y: number) => number }

/** Seconds that a glide takes to cover most of its way. */
const GLIDE = .85, ZOOM_GLIDE = 1.3;
/** A new shot further away than this many screens is a cut. */
const CUT_SCREENS = 1.6;
/** Ignores a subject that wanders less than this part of the screen, so the camera rests. Each reduced step is a cut, so they are rarer, but the screen is low and the subject must stay on it. */
const REST = .07, REST_REDUCED = .2;
const ZOOM_REST = .14;
/** Differences below this come from rounding, not from the viewer. */
const TOUCH = .75, ZOOM_TOUCH = .002;
/** Movement that was already under way when the director took over is not the viewer's answer to it. */
const GRACE = .35;

interface Spring { value: number; speed: number }

/** Critically damped, so it starts and stops softly and never swings past its goal. */
function ease(spring: Spring, goal: number, seconds: number, delta: number) {
  const omega = 2 / seconds, x = omega * delta, decay = 1 / (1 + x + .48 * x * x + .235 * x * x * x);
  const gap = spring.value - goal, step = (spring.speed + omega * gap) * delta;
  spring.speed = (spring.speed - omega * step) * decay;
  spring.value = goal + (gap + step) * decay;
}

/** Moves the camera between the director's shots, and notices when the viewer moves it instead. */
export class DirectorCamera {
  private x: Spring = { value: 0, speed: 0 };
  private y: Spring = { value: 0, speed: 0 };
  private zoom: Spring = { value: 1, speed: 0 };
  private rest?: CameraGoal;
  private written?: { scrollX: number; scrollY: number; zoom: number; width: number; height: number };
  private grace = GRACE;
  private fresh = false;

  constructor(private readonly reduced = false) {}

  /** Takes over from where the camera is now, gliding if the first shot is near. */
  release() { this.rest = undefined; this.written = undefined; this.grace = GRACE; this.fresh = false; }
  /** The next goal is shown at once. Used after a jump in time. */
  cut() { this.release(); this.fresh = true; }

  /** Returns false when somebody else has moved the camera since the last frame. */
  update(camera: MovableCamera, goal: CameraGoal, frame: CameraFrame, milliseconds: number): boolean {
    const delta = Math.min(.1, milliseconds / 1000), { written } = this;
    this.grace -= delta;
    if (written) {
      const resized = written.width !== camera.width || written.height !== camera.height;
      const moved = Math.abs(camera.scrollX - written.scrollX) > TOUCH || Math.abs(camera.scrollY - written.scrollY) > TOUCH || Math.abs(camera.zoom - written.zoom) > ZOOM_TOUCH;
      if (moved && !resized && this.grace <= 0) return false;
      if (moved) this.adopt(camera, frame);
    } else this.adopt(camera, frame);

    const { rest } = this, screen = camera.width / goal.zoom;
    const next = rest?.key !== goal.key, away = this.fresh ? Infinity : Math.hypot(goal.x - this.x.value, goal.y - this.y.value);
    if (!rest || next || Math.hypot(goal.x - rest.x, (goal.y - rest.y) * (this.reduced ? 2 : 1)) > screen * (this.reduced ? REST_REDUCED : REST)) this.rest = { ...goal, zoom: rest && !next && Math.abs(goal.zoom / rest.zoom - 1) < ZOOM_REST ? rest.zoom : goal.zoom };
    else if (Math.abs(goal.zoom / rest.zoom - 1) >= ZOOM_REST) this.rest = { ...rest, zoom: goal.zoom };
    const target = this.rest!;
    this.fresh = false;
    if (this.reduced || next && away > screen * CUT_SCREENS) {
      this.x = { value: target.x, speed: 0 };
      this.y = { value: target.y, speed: 0 };
      this.zoom = { value: target.zoom, speed: 0 };
    } else {
      ease(this.x, target.x, GLIDE, delta);
      ease(this.y, target.y, GLIDE, delta);
      ease(this.zoom, target.zoom, ZOOM_GLIDE, delta);
    }
    this.write(camera, frame);
    return true;
  }

  /** Zooming keeps the point at the camera's origin in place, which is the middle of the screen. */
  private adopt(camera: MovableCamera, frame: CameraFrame) {
    const middle = this.offset(camera, frame, camera.zoom);
    this.x = { value: camera.scrollX + camera.width / 2, speed: 0 };
    this.y = { value: camera.scrollY + camera.height / 2 + middle, speed: 0 };
    this.zoom = { value: camera.zoom, speed: 0 };
  }

  private write(camera: MovableCamera, frame: CameraFrame) {
    camera.setZoom(this.zoom.value);
    const scrollX = this.x.value - camera.width / 2, scrollY = this.y.value - camera.height / 2 - this.offset(camera, frame, camera.zoom);
    camera.scrollX = frame.clampX?.(scrollX) ?? scrollX;
    camera.scrollY = frame.clampY?.(scrollY) ?? scrollY;
    this.written = { scrollX: camera.scrollX, scrollY: camera.scrollY, zoom: camera.zoom, width: camera.width, height: camera.height };
  }

  /** How far the middle of the free screen lies below the middle of the camera, in world pixels. */
  private offset(camera: MovableCamera, { top, bottom }: CameraFrame, zoom: number) { return ((top + bottom) / 2 - camera.height / 2) / zoom; }
}

/** The zoom that fits a circle of this many tiles between the interface, within what the player could choose. */
export function shotZoom(reach: number, view: { width: number; height: number }, density: number, tile: Vec): number {
  // A circle on the ground is twice as wide as it is high on the screen.
  const fit = Math.min(view.width / (reach * tile.x * 2.2), view.height / (reach * tile.y * 2.6));
  return Math.max(.62 * density, Math.min(1.25 * density, fit));
}
