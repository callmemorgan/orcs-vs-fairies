import type { Vec } from '../core/types';

/** What one or two fingers on the battlefield mean. Positions are CSS pixels, speeds CSS pixels per millisecond. */
export interface GestureTarget {
  /** A finger came down. True when it took hold of the building outline, which then follows it. */
  grab(at: Vec): boolean;
  /** Moves the held outline by this much. */
  carry(dx: number, dy: number): void;
  /** True while one finger draws a selection box at once, without a hold first. */
  boxing(): boolean;
  pan(dx: number, dy: number): void;
  /** The finger left the glass while still moving. */
  glide(vx: number, vy: number): void;
  /** The ground under `from` moves to `to`, scaled by `factor`. */
  pinch(factor: number, from: Vec, to: Vec): void;
  tap(at: Vec, time: number): void;
  /** A still finger has been held long enough to start a box. */
  hold(at: Vec): void;
  /** The held finger left without drawing a box. */
  holdTap(at: Vec): void;
  box(from: Vec, to: Vec): void;
  boxEnd(from: Vec, to: Vec): void;
  /** The box in progress, or the hold, came to nothing. */
  cancel(): void;
}
export interface Contact extends Vec { id: number; time: number; /** Larger side of the contact patch. */ size?: number }

/** Movement that still counts as a tap. A fingertip rolls further than a mouse slips. */
export const TAP_SLOP = 10;
export const HOLD_MS = 350;
/** A resting palm covers far more glass than a fingertip. */
export const PALM_SIZE = 70;
const VELOCITY_WINDOW_MS = 90, GLIDE_MIN_SPEED = .25;

type Mode = 'idle' | 'waiting' | 'pan' | 'carry' | 'held' | 'box' | 'pinch' | 'spent';
interface Finger extends Vec { startX: number; startY: number }

/** Turns raw contacts into gestures. It keeps no clock: times come with the contacts and with `update`. */
export class TouchGestures {
  private readonly fingers = new Map<number, Finger>();
  private readonly ignored = new Set<number>();
  private mode: Mode = 'idle';
  private startedAt = 0;
  private trail: Array<Vec & { time: number }> = [];

  constructor(private readonly target: GestureTarget) {}

  /** Fingers that count at the moment. */
  get count(): number { return this.fingers.size; }

  down({ id, x, y, time, size = 0 }: Contact): void {
    // More than two fingers, or a palm at the edge, never disturb the gesture under way.
    if (size >= PALM_SIZE || this.fingers.size >= 2) { this.ignored.add(id); return; }
    this.fingers.set(id, { x, y, startX: x, startY: y });
    if (this.fingers.size === 2) {
      if (this.mode === 'held' || this.mode === 'box') this.target.cancel();
      this.mode = 'pinch';
      return;
    }
    this.startedAt = time; this.trail = [{ x, y, time }];
    this.mode = this.target.grab({ x, y }) ? 'carry' : 'waiting';
  }

  move({ id, x, y, time, size = 0 }: Contact): void {
    const finger = this.fingers.get(id);
    if (!finger) return;
    // A palm often lands on its edge and spreads out before it rests.
    if (size >= PALM_SIZE && (this.mode === 'waiting' || this.mode === 'held')) { this.lost(id); this.ignored.add(id); return; }
    this.update(time);
    const before = { x: finger.x, y: finger.y }, start = { x: finger.startX, y: finger.startY };
    if (this.mode === 'pinch') {
      const other = [...this.fingers.entries()].find(([key]) => key !== id)?.[1];
      finger.x = x; finger.y = y;
      if (other) {
        const middle = (a: Vec): Vec => ({ x: (a.x + other.x) / 2, y: (a.y + other.y) / 2 });
        // Two fingertips cannot be closer than this, and the ratio would explode.
        const spread = (a: Vec) => Math.max(24, Math.hypot(a.x - other.x, a.y - other.y));
        this.target.pinch(spread(finger) / spread(before), middle(before), middle(finger));
      }
      return;
    }
    if (this.mode === 'waiting' || this.mode === 'held') {
      if (Math.hypot(x - start.x, y - start.y) <= TAP_SLOP) { finger.x = x; finger.y = y; return; }
      this.mode = this.mode === 'held' || this.target.boxing() ? 'box' : 'pan';
    }
    finger.x = x; finger.y = y;
    if (x === before.x && y === before.y) return;
    if (this.mode === 'pan') { this.track(x, y, time); this.target.pan(x - before.x, y - before.y); }
    else if (this.mode === 'carry') this.target.carry(x - before.x, y - before.y);
    else if (this.mode === 'box') this.target.box(start, { x, y });
  }

  up({ id, x, y, time }: Contact): void {
    if (this.ignored.delete(id)) return;
    const finger = this.fingers.get(id);
    if (!finger) return;
    this.move({ id, x, y, time });
    this.fingers.delete(id);
    const start = { x: finger.startX, y: finger.startY }, mode = this.mode;
    if (this.fingers.size) { this.resumeWithOne(time); return; }
    this.mode = 'idle';
    if (mode === 'waiting') this.target.tap(start, time);
    else if (mode === 'held') { this.target.cancel(); this.target.holdTap(start); }
    else if (mode === 'box') this.target.boxEnd(start, { x, y });
    else if (mode === 'pan') this.release(time);
  }

  /** The system took the finger away, for a notification or an edge swipe. Nothing may come of it. */
  lost(id: number): void {
    if (this.ignored.delete(id) || !this.fingers.delete(id)) return;
    if (this.mode === 'held' || this.mode === 'box') this.target.cancel();
    this.mode = this.fingers.size ? 'spent' : 'idle';
  }

  /** Drops every finger, for example when a dialog opens or the window loses focus. */
  reset(): void {
    if (this.mode === 'held' || this.mode === 'box') this.target.cancel();
    this.fingers.clear(); this.ignored.clear(); this.mode = 'idle';
  }

  /** A finger at rest sends no events, so the hold needs a look at the clock. */
  update(time: number): void {
    if (this.mode !== 'waiting' || time - this.startedAt < HOLD_MS || this.target.boxing()) return;
    this.mode = 'held';
    const [finger] = this.fingers.values();
    this.target.hold({ x: finger.startX, y: finger.startY });
  }

  /** After a pinch the finger that stays goes on moving the map, and lifting it is not a tap. */
  private resumeWithOne(time: number): void {
    const [finger] = this.fingers.values();
    finger.startX = finger.x; finger.startY = finger.y;
    this.trail = [{ x: finger.x, y: finger.y, time }];
    this.mode = this.mode === 'spent' ? 'spent' : 'pan';
  }

  private track(x: number, y: number, time: number): void {
    this.trail.push({ x, y, time });
    while (this.trail.length > 2 && time - this.trail[0].time > VELOCITY_WINDOW_MS) this.trail.shift();
  }

  private release(time: number): void {
    const first = this.trail[0], last = this.trail[this.trail.length - 1], span = last.time - first.time;
    // A finger that stopped before lifting leaves the map where it is.
    if (this.trail.length < 2 || span <= 0 || time - last.time > 50) return;
    const vx = (last.x - first.x) / span, vy = (last.y - first.y) / span;
    if (Math.hypot(vx, vy) >= GLIDE_MIN_SPEED) this.target.glide(vx, vy);
  }
}
