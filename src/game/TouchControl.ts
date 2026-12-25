import type { Entity, Vec } from '../core/types';
import { setInput, touchInput } from '../ui/touch-mode';
import type { CameraMotion, MovableCamera } from './CameraMotion';
import { DoubleTap } from './Selection';
import { PALM_SIZE, TouchGestures } from './TouchGestures';

/** Something that goes on the ground after the player has chosen where. */
export interface Placement {
  /** Changes when another building is chosen, which starts a new outline. */
  key: string;
  /** Tiles along one side. */
  size: number;
  /** The nearest place the outline can stand on, in world pixels. */
  snap(world: Vec): Vec;
  valid(world: Vec): boolean;
}

/** What the battlefield lets a finger do. Points are canvas pixels unless they are named world. */
export interface TouchHost {
  canvas: HTMLCanvasElement;
  density: number;
  camera: MovableCamera & { getWorldPoint(x: number, y: number): Vec };
  motion: CameraMotion;
  zoomLimits: readonly [min: number, max: number];
  reducedMotion: boolean;
  /** A dialog is open, or a text field has the focus. */
  blocked(): boolean;
  /** Units can be looked at, though perhaps not ordered. */
  playable(): boolean;
  canCommand(): boolean;
  /** The part of the canvas that no panel covers. */
  bounds(): { top: number; bottom: number };
  /** A finger takes over from the mouse or the gamepad. */
  begin(): void;
  placement(): Placement | null;
  /** Attack move or an ability waits for its target. */
  aiming(): boolean;
  /** Puts the building, or gives the waiting order, at this world point. Returns false when nothing waits. */
  place(world: Vec): boolean;
  aim(at: Vec, queued: boolean): void;
  hit(at: Vec): Entity | undefined;
  /** Something a worker can gather from. */
  deposit(at: Vec): boolean;
  own(entity: Entity): boolean;
  selected(): Entity[];
  select(ids: number[]): void;
  sameType(entity: Entity): number[];
  recover(at: Vec): boolean;
  order(at: Vec, queued: boolean): void;
  /** Shows the selection box while it is drawn. */
  box(from: Vec | null): void;
  boxEnd(from: Vec, to: Vec, adding: boolean): void;
  notice(text: string): void;
}

/** How far around a tap to look, in CSS pixels. Fingertips are blunt and units are small. */
const NEAR = [9, 18, 26], DEPOSIT_REACH = 9;
const RING = Array.from({ length: 8 }, (_, i) => ({ x: Math.cos(i * Math.PI / 4), y: Math.sin(i * Math.PI / 4) }));
/** Half the least width of the outline that a finger can take hold of. */
const GRAB_REACH = 34;

/** Plays the battlefield by touch. Mouse and pen hover keep going through Phaser. */
export class TouchControl {
  private readonly gestures: TouchGestures;
  private readonly repeat = new DoubleTap();
  private readonly listeners = new AbortController();
  /** The outline of a building before it is confirmed, in world pixels. */
  private ghost: { key: string; at: Vec } | null = null;
  private finger: Vec | null = null;
  private drawing = false;
  private boxMode = false;

  constructor(private readonly host: TouchHost) {
    const { canvas, density } = host;
    const scaled = (at: Vec): Vec => ({ x: at.x * density, y: at.y * density });
    this.gestures = new TouchGestures({
      grab: at => this.holdsGhost(scaled(at)),
      carry: (dx, dy) => { if (this.ghost) { const k = density / host.camera.zoom; this.ghost.at = { x: this.ghost.at.x + dx * k, y: this.ghost.at.y + dy * k }; } },
      boxing: () => this.boxMode && !this.waiting && host.playable(),
      pan: (dx, dy) => { const { camera } = host, k = density / camera.zoom; host.motion.stop(); camera.scrollX -= dx * k; camera.scrollY -= dy * k; },
      glide: (vx, vy) => { const k = density / host.camera.zoom; host.motion.glide(-vx * k, -vy * k); },
      pinch: (factor, from, to) => { host.motion.grip(host.camera, factor, ...host.zoomLimits, scaled(from), scaled(to)); },
      tap: (at, time) => this.tap(scaled(at), time),
      hold: at => this.startBox(scaled(at)),
      holdTap: at => this.holdTap(scaled(at)),
      box: (from, to) => { if (this.waiting || !host.playable()) return; if (!this.drawing) this.startBox(scaled(from)); this.finger = scaled(to); },
      boxEnd: (from, to) => { const wasDrawing = this.drawing; this.endBox(); this.boxMode = false; if (wasDrawing) host.boxEnd(scaled(from), scaled(to), touchInput.adding); },
      cancel: () => this.endBox(),
    });
    // Pointer events carry the contact size and cancellation. The launcher turns Phaser's own touch input off.
    canvas.style.touchAction = 'none';
    const signal = this.listeners.signal, touches = (event: PointerEvent) => event.pointerType === 'touch' || event.pointerType === 'pen';
    const contact = (event: PointerEvent) => {
      const box = canvas.getBoundingClientRect();
      return { id: event.pointerId, x: event.clientX - box.left, y: event.clientY - box.top, time: event.timeStamp, size: Math.max(event.width || 0, event.height || 0) };
    };
    canvas.addEventListener('pointerdown', event => {
      if (!touches(event)) return;
      // Without this the browser follows every tap with an imitation mouse click.
      event.preventDefault();
      setInput('touch');
      if (host.blocked()) return;
      const focused = document.activeElement as HTMLElement | null;
      if (focused && focused !== document.body) focused.blur?.();
      canvas.setPointerCapture?.(event.pointerId);
      const at = contact(event);
      if (at.size < PALM_SIZE) { host.begin(); host.motion.stop(); }
      this.gestures.down(at);
    }, { signal });
    canvas.addEventListener('pointermove', event => { if (touches(event)) this.gestures.move(contact(event)); }, { signal });
    canvas.addEventListener('pointerup', event => { if (touches(event)) this.gestures.up(contact(event)); }, { signal });
    canvas.addEventListener('pointercancel', event => { if (touches(event)) this.gestures.lost(event.pointerId); }, { signal });
    window.addEventListener('blur', () => this.gestures.reset(), { signal });
    window.addEventListener('orientationchange', () => this.gestures.reset(), { signal });
  }

  /** While true, the next finger draws a selection box without a hold. */
  get selecting() { return this.boxMode; }
  set selecting(on: boolean) { this.boxMode = on; }

  /** The outline waiting for confirmation, or null. */
  get outline(): { valid: boolean } | null { const placement = this.ghost && this.host.placement(); return placement ? { valid: placement.valid(this.ghost!.at) } : null; }

  /** Where the overlay should draw the pointer: the outline, or the open corner of a selection box. */
  get aim(): { screen: Vec; world: Vec } | null {
    if (this.drawing && this.finger) return { screen: this.finger, world: this.host.camera.getWorldPoint(this.finger.x, this.finger.y) };
    return this.ghost && touchInput.active ? { screen: { x: 0, y: 0 }, world: this.ghost.at } : null;
  }

  confirm(): void {
    if (!this.ghost) return;
    const at = this.ghost.at;
    this.host.place(at);
    this.syncGhost();
  }

  /** Called each frame, before the camera moves. */
  update(): void {
    if (this.gestures.count && this.host.blocked()) this.gestures.reset();
    this.gestures.update(performance.now());
    this.syncGhost();
  }

  dispose(): void { this.gestures.reset(); this.listeners.abort(); this.ghost = null; }

  private get waiting() { return !!this.ghost || this.host.aiming(); }

  private syncGhost() {
    const placement = touchInput.active ? this.host.placement() : null;
    if (!placement) { this.ghost = null; return; }
    if (this.ghost?.key !== placement.key) { this.boxMode = false; this.ghost = { key: placement.key, at: this.freeSpot(placement) }; }
  }

  /**
   * The outline starts on open ground near the middle of the view, so it often needs no drag at all.
   * Ground in front of the middle comes first, because buildings hide what stands behind them.
   */
  private freeSpot(placement: Placement): Vec {
    const { camera } = this.host, { top, bottom } = this.host.bounds(), middle = placement.snap(camera.getWorldPoint(camera.width / 2, (top + bottom) / 2));
    const least = camera.getWorldPoint(0, top), most = camera.getWorldPoint(camera.width, bottom), spots: Array<{ at: Vec; cost: number }> = [];
    for (let x = -12; x <= 12; x++) for (let y = -12; y <= 12; y++) {
      const at = placement.snap({ x: middle.x + (x - y) * 32, y: middle.y + (x + y) * 16 }), dx = at.x - middle.x, dy = at.y - middle.y;
      if (at.x - placement.size * 32 < least.x || at.x + placement.size * 32 > most.x || at.y - placement.size * 16 < least.y || at.y + placement.size * 16 > most.y) continue;
      spots.push({ at, cost: Math.hypot(dx, dy * 2) + (dy < 0 ? 96 : 0) });
    }
    return spots.sort((a, b) => a.cost - b.cost).find(({ at }) => placement.valid(at))?.at ?? middle;
  }

  private holdsGhost(at: Vec): boolean {
    this.syncGhost();
    const placement = this.host.placement();
    if (!this.ghost || !placement) return false;
    const { camera, density } = this.host, world = camera.getWorldPoint(at.x, at.y), least = GRAB_REACH * density / camera.zoom;
    const center = placement.snap(this.ghost.at), dx = Math.abs(world.x - center.x), dy = world.y - center.y;
    // The picture of the building stands above its ground, and players take hold of the picture.
    return dx <= Math.max(least, placement.size * 32) && dy <= Math.max(least, placement.size * 16) && dy >= -Math.max(least, placement.size * 42);
  }

  private startBox(at: Vec) {
    if (this.waiting || !this.host.playable()) return;
    this.drawing = true; this.finger = at; this.host.box(at);
    // A short buzz says the hold took. Phones without the feature stay quiet.
    if (!this.host.reducedMotion) navigator.vibrate?.(12);
  }
  private endBox() { this.drawing = false; this.finger = null; this.host.box(null); }

  /** Hold a unit to add it to the selection, or to take it out again. */
  private holdTap(at: Vec) {
    const { host } = this;
    if (this.waiting || !host.playable()) return;
    const unit = this.near(at, entity => host.own(entity));
    if (!unit) { host.notice('Keep holding and drag to select an area.'); return; }
    this.toggle([unit.id]);
  }

  private toggle(ids: number[]) {
    const selected = this.host.selected().map(entity => entity.id);
    this.host.select(ids.every(id => selected.includes(id)) ? selected.filter(id => !ids.includes(id)) : [...new Set([...selected, ...ids])]);
  }

  private tap(at: Vec, time: number) {
    const { host } = this;
    if (!host.playable()) return;
    const placement = this.ghost && host.placement();
    if (this.ghost && placement) { this.ghost.at = placement.snap(host.camera.getWorldPoint(at.x, at.y)); return; }
    if (host.aiming()) { host.aim(host.hit(at) ? at : this.target(at) ?? at, touchInput.adding); return; }
    const selected = host.selected(), commands = host.canCommand() && selected.length > 0;
    const units = selected.some(entity => entity.kind === 'unit'), workers = units && selected.some(entity => entity.kind === 'unit' && entity.role === 'worker');
    if (commands && units && host.recover(at)) return;
    const exact = host.hit(at), own = exact && host.own(exact) ? exact : undefined;
    if (own) {
      // The first of two quick taps may already have sent workers to repair. The second still selects.
      const twice = this.repeat.press(own.id, time);
      if (!twice && commands && workers && !touchInput.adding && own.kind === 'building' && own.hp < own.maxHp) { host.order(at, false); return; }
      const ids = twice ? host.sameType(own) : [own.id];
      if (touchInput.adding && twice) host.select([...new Set([...selected.map(entity => entity.id), ...ids])]);
      else if (touchInput.adding) this.toggle(ids);
      else host.select(ids);
      return;
    }
    this.repeat.reset();
    if (commands && (units || selected.some(entity => entity.role === 'hq' || entity.role === 'barracks'))) {
      const enemy = units && !exact ? this.target(at) : undefined;
      host.order(enemy ?? (workers && !exact ? this.around(at, [DEPOSIT_REACH], point => host.deposit(point)) : undefined) ?? at, touchInput.adding);
      return;
    }
    const near = exact ? undefined : this.near(at, entity => host.own(entity));
    if (near) { this.repeat.press(near.id, time); host.select([near.id]); }
    else if (!touchInput.adding) host.select([]);
  }

  /** The first of the points around a tap that suits, beginning with the tap itself. */
  private around(at: Vec, reaches: readonly number[], suits: (point: Vec) => boolean): Vec | undefined {
    if (suits(at)) return at;
    for (const reach of reaches) for (const side of RING) {
      const point = { x: at.x + side.x * reach * this.host.density, y: at.y + side.y * reach * this.host.density };
      if (suits(point)) return point;
    }
    return undefined;
  }
  private near(at: Vec, suits: (entity: Entity) => boolean): Entity | undefined {
    let found: Entity | undefined;
    this.around(at, NEAR, point => { const entity = this.host.hit(point); if (entity && suits(entity)) found = entity; return !!found; });
    return found;
  }
  /** A point on someone else's unit or building close to the tap. */
  private target(at: Vec): Vec | undefined {
    return this.around(at, NEAR.slice(0, 2), point => { const entity = this.host.hit(point); return !!entity && !this.host.own(entity); });
  }
}
