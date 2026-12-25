// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGame, refreshVisibility, spawnEntity } from '../src/core/simulation';
import type { Command, Entity } from '../src/core/types';

vi.mock('phaser', () => {
  const emitter = () => {
    const handlers = new Map<string, Array<(...args: any[]) => void>>();
    return { handlers, on(name: string, handler: (...args: any[]) => void) { handlers.set(name, [...handlers.get(name) ?? [], handler]); },
      once(name: string, handler: (...args: any[]) => void) { this.on(name, handler); }, off() {},
      emit(name: string, ...args: any[]) { for (const handler of handlers.get(name) ?? []) handler(...args); } };
  };
  class Scene {
    game = { renderer: emitter(), canvas: document.createElement('canvas') }; events = emitter();
    time = { now: 0 }; graphics: any[] = [];
    input = { ...emitter(), mouse: { disableContextMenu() {} }, activePointer: { x: 0, y: 0, event: new MouseEvent('click') } };
    cameras = { main: { width: 1920, height: 1080, zoom: 1, scrollX: 0, scrollY: 0, setBackgroundColor() {},
      setBounds() { return this; }, setZoom(zoom: number) { this.zoom = zoom; return this; }, centerOn() {},
      getWorldPoint(x: number, y: number) { return { x, y }; } } };
    add = { text: () => { const label: any = { text: '', width: 90 }; for (const name of ['setDepth', 'setText', 'setColor', 'setScale', 'setOrigin', 'setPosition', 'setVisible']) label[name] = () => label; return label; }, graphics: () => {
      const g: any = { setDepth() { return this; } };
      for (const name of ['clear', 'fillStyle', 'beginPath', 'moveTo', 'lineTo', 'closePath', 'fillPath', 'lineStyle', 'lineBetween', 'fillEllipse', 'fillTriangle', 'fillRect', 'fillCircle', 'strokeEllipse', 'strokeRect', 'strokeCircle', 'strokePath']) g[name] = vi.fn(() => g);
      this.graphics.push(g); return g;
    } };
  }
  return { default: { Scene, Math: { Clamp: (n: number, min: number, max: number) => Math.max(min, Math.min(max, n)) },
    Renderer:{Events:{RESTORE_WEBGL:'restorewebgl'}}, Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } } } };
});
vi.mock('../src/game/ArtRuntime', () => ({ default: class {
  enabled = false; loaded = true; dispose() {} ground = vi.fn(); preload() {} ready() {} reset() {} begin() {} end() {}
  top() { return null; } contains() { return null; } entity() { return true; } environment() { return true; } lean() {} veilTrees() {}
} }));
vi.mock('../src/game/GameAudio', () => ({ default: class { play() {} event() {} follow() {} dispose() {} reset() {} } }));
import GameScene, { project } from '../src/game/GameScene';
import { setInput, touchInput } from '../src/ui/touch-mode';

const scenes: GameScene[] = [];
afterEach(() => { for (const scene of scenes.splice(0)) scene.events.emit('shutdown'); vi.restoreAllMocks(); document.body.replaceChildren(); });

function setup() {
  const state = createGame('orcs', 4127, 'fairies', { controllers: ['external', 'external'], mapSize: 'small', biome: 'forest' });
  state.terrain.fill('grass'); state.world!.levels[0].terrain.fill('grass'); state.world!.levels[0].elevation.fill(0);
  state.entities = state.entities.filter(e => e.role === 'hq'); state.resources = [];
  const unit = (role: 'worker' | 'melee' | 'ranged', x: number, y: number) => spawnEntity(state, 0, 'unit', role, x, y);
  const units = { worker: unit('worker', 10, 10), other: unit('worker', 13, 9), soldier: unit('melee', 11, 11), far: unit('melee', 16, 16), archer: unit('ranged', 12, 9) };
  refreshVisibility(state);
  const accepts = vi.fn((_command: Command) => true), notice = vi.fn();
  const scene = new GameScene({ state, onSelection() {}, onNotice: notice, onCommand: (_side, command) => accepts(command), simulationEnabled: false });
  scenes.push(scene); scene.preload(); scene.create();
  const center = vi.spyOn(scene, 'centerOn');
  const pointer = (point: { x: number; y: number }, button = 0, init: MouseEventInit = {}) => {
    const value = { ...point, button, event: new MouseEvent('click', init), rightButtonDown: () => button === 2, middleButtonDown: () => false };
    (scene.input as unknown as { activePointer: unknown }).activePointer = value; return value;
  };
  const click = (at: { x: number; y: number }, button = 0, init?: MouseEventInit) => {
    const p = pointer(project(at.x, at.y), button, init); scene.input.emit('pointerdown', p); scene.input.emit('pointerup', p);
  };
  const box = (from: Entity, to: Entity, init?: MouseEventInit, end = 'pointerup') => {
    const a = project(from.x, from.y), b = project(to.x, to.y);
    const left = Math.min(a.x, b.x) - 20, top = Math.min(a.y, b.y) - 20;
    scene.input.emit('pointerdown', pointer({ x: left, y: top }));
    scene.input.emit(end, pointer({ x: Math.max(a.x, b.x) + 20, y: Math.max(a.y, b.y) + 20 }, 0, init));
  };
  const key = (code: string, init: KeyboardEventInit = {}) => window.dispatchEvent(new KeyboardEvent('keydown', { code, ...init }));
  const wait = (ms: number) => { (scene as unknown as { time: { now: number } }).time.now += ms; };
  wait(5000);
  return { state, scene, accepts, notice, center, click, box, key, wait, ...units };
}

describe('selection', () => {
  it('takes soldiers out of a mixed box, workers from a worker box, and everyone with Ctrl', () => {
    const { scene, box, worker, soldier, archer, other } = setup();
    box(worker, soldier); expect(scene.selected).toEqual([soldier.id]);
    box(worker, soldier, { ctrlKey: true }); expect(scene.selected).toEqual([worker.id, soldier.id]);
    soldier.hp = archer.hp = 0;
    box(worker, other); expect([...scene.selected].sort()).toEqual([worker.id, other.id].sort());
  });
  it('finishes a selection box released over the interface', () => {
    const { scene, box, worker, soldier } = setup();
    box(worker, soldier, {}, 'pointerupoutside'); expect(scene.selected).toEqual([soldier.id]);
  });
  it('selects every unit of a type with a quick second click, but not with two slow clicks', () => {
    const { scene, click, wait, soldier, far } = setup();
    click(soldier); expect(scene.selected).toEqual([soldier.id]);
    wait(900); click(soldier); expect(scene.selected).toEqual([soldier.id]);
    wait(100); click(soldier); expect(scene.selected).toEqual([soldier.id, far.id]);
  });
  it('adds with Shift and removes a unit that was already chosen', () => {
    const { scene, click, wait, soldier, archer } = setup();
    click(soldier); wait(900); click(archer, 0, { shiftKey: true }); expect(scene.selected).toEqual([soldier.id, archer.id]);
    wait(900); click(soldier, 0, { shiftKey: true }); expect(scene.selected).toEqual([archer.id]);
  });
  it('cycles idle workers and says when there are none', () => {
    const { scene, key, center, notice, worker, other } = setup();
    key('Period'); expect(scene.selected).toEqual([worker.id]);
    key('Period'); expect(scene.selected).toEqual([other.id]); expect(center).toHaveBeenLastCalledWith(other.x, other.y);
    worker.order = other.order = { type: 'hold' };
    key('Period'); expect(notice).toHaveBeenLastCalledWith('Every worker is busy.');
  });
  it('centers a control group on the second press', () => {
    const { scene, key, center, wait, soldier } = setup();
    scene.selectEntities([soldier.id]); key('Digit1', { ctrlKey: true }); scene.selectEntities([]);
    key('Digit1'); expect(scene.selected).toEqual([soldier.id]); expect(center).not.toHaveBeenCalled();
    wait(150); key('Digit1'); expect(center).toHaveBeenLastCalledWith(soldier.x, soldier.y);
  });
});

describe('orders', () => {
  it('lets soldiers move when the click lands on a deposit or damaged building they cannot use', () => {
    const { state, scene, accepts, click, soldier, worker } = setup();
    state.resources = [{ id: 900, kind: 'wood', x: 12.5, y: 12.5, amount: 100, maxAmount: 100 }]; refreshVisibility(state);
    // Online matches accept every order at first, so the scene must not rely on a refusal.
    scene.selectEntities([soldier.id]); click({ x: 12.5, y: 12.5 }, 2);
    expect(accepts.mock.calls.map(([command]) => command.type)).toEqual(['move']);
    accepts.mockClear(); scene.selectEntities([soldier.id, worker.id]); click({ x: 12.5, y: 12.5 }, 2);
    expect(accepts.mock.calls.map(([command]) => command.type)).toEqual(['gather']);
    // A worker that may not use the deposit still walks there.
    accepts.mockClear(); accepts.mockImplementation(command => command.type !== 'gather'); click({ x: 12.5, y: 12.5 }, 2);
    expect(accepts.mock.calls.map(([command]) => command.type)).toEqual(['gather', 'move']);
  });
  it('rallies onto a clicked deposit and announces that workers will gather', () => {
    const { state, scene, accepts, notice, click } = setup(), hq = state.entities.find(e => e.side === 0 && e.role === 'hq')!;
    state.resources = [{ id: 900, kind: 'wood', x: 12.5, y: 12.5, amount: 100, maxAmount: 100 }]; refreshVisibility(state);
    scene.selectEntities([hq.id]); click({ x: 12.6, y: 12.4 }, 2);
    expect(accepts).toHaveBeenLastCalledWith({ type: 'setRally', ids: [hq.id], x: 12.5, y: 12.5, level: 0 });
    expect(notice).toHaveBeenLastCalledWith('Rally point set. New workers will gather here.');
  });
  it('sends the selection from the minimap and leaves plain clicks to the camera', () => {
    const { scene, accepts, soldier } = setup();
    expect(scene.orderOnMap(20, 21, true)).toBe(false);
    scene.selectEntities([soldier.id]);
    expect(scene.orderOnMap(20, 21, false)).toBe(false); expect(accepts).not.toHaveBeenCalled();
    expect(scene.orderOnMap(20, 21, true)).toBe(true); expect(accepts.mock.calls.at(-1)![0]).toMatchObject({ type: 'move', x: 20, y: 21 });
    scene.beginAttackMove(); expect(scene.orderOnMap(22, 23, false)).toBe(true);
    expect(accepts.mock.calls.at(-1)![0]).toMatchObject({ type: 'attackMove', x: 22, y: 23 });
    expect(scene.orderOnMap(20, 21, false)).toBe(false);
  });
});

describe('camera', () => {
  it('eases a key tap to the full distance and scrolls at the edge only when enabled', () => {
    const { scene, key } = setup(), camera = scene.cameras.main, settle = (frames: number) => { for (let i = 0; i < frames; i++) scene.update(0, 16); };
    const start = camera.scrollX;
    key('ArrowRight'); window.dispatchEvent(new KeyboardEvent('keyup', { code: 'ArrowRight' }));
    settle(1); expect(camera.scrollX).toBeGreaterThan(start); expect(camera.scrollX).toBeLessThan(start + 48);
    settle(60); expect(camera.scrollX).toBeCloseTo(start + 48, 5);
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 0, clientY: 300 }));
    settle(5); expect(camera.scrollX).toBeCloseTo(start + 48, 5);
    key('F8'); settle(10); expect(camera.scrollX).toBeLessThan(start + 48);
  });
});

describe('touch', () => {
  afterEach(() => setInput('mouse'));
  function touching() {
    const parts = setup(), { scene } = parts, canvas = scene.game.canvas; let clock = 1000;
    const send = (type: string, x: number, y: number, id = 1) => {
      const event = new PointerEvent(type, { pointerId: id, pointerType: 'touch', clientX: x, clientY: y, cancelable: true });
      Object.defineProperty(event, 'timeStamp', { value: clock }); canvas.dispatchEvent(event); return event;
    };
    const tap = (at: { x: number; y: number }) => { const p = project(at.x, at.y); clock += 900; send('pointerdown', p.x, p.y); clock += 40; send('pointerup', p.x, p.y); };
    return { ...parts, send, tap, pass: (ms: number) => { clock += ms; } };
  }
  it('selects with a tap, orders with the next one, and never passes the finger on as a mouse', () => {
    const { scene, accepts, tap, send, soldier } = touching();
    tap(soldier); expect(scene.selected).toEqual([soldier.id]); expect(accepts).not.toHaveBeenCalled();
    tap({ x: 14, y: 14 }); expect(accepts).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'move', ids: [soldier.id], queued: false }));
    touchInput.adding = true; tap({ x: 15, y: 13 }); expect(accepts).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'move', queued: true }));
    expect(send('pointerdown', 0, 0).defaultPrevented).toBe(true); expect(document.documentElement.dataset.input).toBe('touch');
  });
  it('attack-moves once, then goes back to plain orders', () => {
    const { scene, accepts, tap, soldier } = touching();
    tap(soldier); scene.beginAttackMove(); expect(scene.touchTask).toBe('attack');
    tap({ x: 14, y: 14 }); expect(accepts.mock.calls.at(-1)![0].type).toBe('attackMove'); expect(scene.touchTask).toBeNull();
    tap({ x: 14, y: 14 }); expect(accepts.mock.calls.at(-1)![0].type).toBe('move');
  });
  it('selects all of a kind with two quick taps and a box after a hold', () => {
    const { scene, send, pass, soldier, far, archer, worker, other } = touching(), p = project(soldier.x, soldier.y);
    for (let i = 0; i < 2; i++) { send('pointerdown', p.x, p.y); pass(40); send('pointerup', p.x, p.y); pass(100); }
    expect(scene.selected).toEqual([soldier.id, far.id]);
    const a = project(worker.x, worker.y), b = project(other.x, other.y); pass(1000); scene.clearSelection();
    send('pointerdown', Math.min(a.x, b.x) - 15, Math.min(a.y, b.y) - 20); pass(400);
    send('pointermove', Math.max(a.x, b.x) + 15, Math.max(a.y, b.y) + 8); pass(20); send('pointerup', Math.max(a.x, b.x) + 15, Math.max(a.y, b.y) + 8);
    expect(scene.selected).toEqual([soldier.id, archer.id]); // A mixed box takes the soldiers, as with the mouse.
  });
  it('places a building only after the outline is confirmed', () => {
    const { scene, accepts, tap, worker } = touching();
    tap(worker); scene.setBuildRole('depot'); scene.update(0, 16);
    expect(scene.touchTask).toBe('place'); expect(scene.touch!.outline).not.toBeNull();
    tap({ x: 13.2, y: 13.4 }); expect(accepts).not.toHaveBeenCalled(); expect(scene.touch!.outline!.valid).toBe(true);
    scene.touch!.confirm(); expect(accepts).toHaveBeenCalledWith(expect.objectContaining({ type: 'build', role: 'depot', x: 13.5, y: 13.5 }));
    expect(scene.touchTask).toBeNull(); expect(scene.touch!.outline).toBeNull();
  });
  it('draws a wall with one finger, corrects an end, and goes on from the corner', () => {
    const { state, scene, accepts, tap, send, worker, pass } = touching(), wall = (index = -1) => accepts.mock.calls.at(index)![0];
    Object.assign(state.players[0], { wood: 5000, ore: 5000 }); state.players[0].upgrades.push('town-age');
    const drag = (from: { x: number; y: number }, to: { x: number; y: number }) => {
      const a = project(from.x, from.y), b = project(to.x, to.y); pass(900);
      send('pointerdown', a.x, a.y); pass(20); send('pointermove', (a.x + b.x) / 2, (a.y + b.y) / 2); pass(20); send('pointermove', b.x, b.y); pass(20); send('pointerup', b.x, b.y);
    };
    tap(worker); scene.setBuildRole('wall'); scene.update(0, 16); expect(scene.touch!.outline!.line).toMatch(/^1 segment/);
    drag({ x: 12.5, y: 13.5 }, { x: 16.5, y: 13.5 }); expect(accepts).not.toHaveBeenCalled(); expect(scene.touch!.outline).toMatchObject({ valid: true, line: expect.stringMatching(/^5 segments/) });
    drag({ x: 16.5, y: 13.5 }, { x: 18.5, y: 13.5 }); expect(scene.touch!.outline!.line).toMatch(/^7 segments/);
    // A second finger moves the view. The line stays as it was.
    const p = project(10.5, 15.5); send('pointerdown', p.x, p.y); send('pointermove', p.x + 60, p.y); send('pointerdown', p.x + 200, p.y, 2); send('pointerup', p.x + 60, p.y); send('pointerup', p.x + 200, p.y, 2);
    expect(scene.touch!.outline!.line).toMatch(/^7 segments/);
    scene.touch!.confirm(true); expect(wall()).toMatchObject({ type: 'buildWall', queued: true }); expect([wall()].map(c => 'toX' in c && [Math.floor(c.x!), Math.floor(c.y!), Math.floor(c.toX), Math.floor(c.toY)])).toEqual([[12, 13, 18, 13]]);
    expect(scene.touchTask).toBe('place'); tap({ x: 18.5, y: 16.5 }); expect(scene.touch!.outline!.line).toMatch(/^4 segments/);
    tap({ x: 13.5, y: 15.5 }); tap({ x: 14.5, y: 15.5 }); expect(scene.touch!.outline!.line).toMatch(/^2 segments/);
    scene.touch!.confirm(); expect(wall()).not.toHaveProperty('queued'); expect(scene.touchTask).toBeNull();
  });
});

describe('gamepad walls', () => {
  it('takes one press for each end', () => {
    const { state, scene, accepts, notice, worker } = setup(), buttons = Array.from({ length: 17 }, () => 0), pad = { index: 0, id: 'pad', connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons };
    Object.assign(state.players[0], { wood: 5000, ore: 5000 }); state.players[0].upgrades.push('town-age');
    Object.assign(scene.cameras.main, { worldView: { x: 0, y: 0, width: 4000, height: 3000, left: 0, right: 4000, top: 0, bottom: 3000 } });
    vi.stubGlobal('navigator', { getGamepads: () => [pad] });
    const press = (index: number, at?: { x: number; y: number }) => { if (at) (scene as unknown as { controllerCursor: unknown }).controllerCursor = project(at.x, at.y); buttons[index] = 1; scene.update(0, 16); buttons[index] = 0; scene.update(0, 16); };
    scene.update(0, 16); scene.selectEntities([worker.id]); scene.setBuildRole('wall');
    press(0, { x: 12.5, y: 13.5 }); expect(accepts).not.toHaveBeenCalled(); expect(notice).toHaveBeenLastCalledWith(expect.stringMatching(/starts here/));
    press(1); expect(scene.buildRole).toBeNull(); scene.setBuildRole('wall');
    press(0, { x: 12.5, y: 13.5 }); press(0, { x: 15.5, y: 13.5 });
    expect(accepts).toHaveBeenCalledTimes(1); expect(accepts.mock.calls[0][0]).toMatchObject({ type: 'buildWall', x: 12.5, y: 13.5, toX: 15.5, toY: 13.5 }); expect(scene.buildRole).toBeNull();
    vi.unstubAllGlobals();
  });
});
