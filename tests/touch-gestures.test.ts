import { describe, expect, it, vi } from 'vitest';
import { CameraMotion } from '../src/game/CameraMotion';
import { HOLD_MS, PALM_SIZE, TouchGestures } from '../src/game/TouchGestures';

function setup({ grabs = false, boxing = false } = {}) {
  const target = { grab: vi.fn(() => grabs), carry: vi.fn(), boxing: () => boxing, pan: vi.fn(), glide: vi.fn(), pinch: vi.fn(), tap: vi.fn(), hold: vi.fn(), holdTap: vi.fn(), box: vi.fn(), boxEnd: vi.fn(), cancel: vi.fn() };
  const gestures = new TouchGestures(target);
  const at = (id: number, x: number, y: number, time: number, size = 20) => ({ id, x, y, time, size });
  return { target, gestures, at };
}

describe('one finger', () => {
  it('taps where it came down, even when the fingertip rolls a little', () => {
    const { target, gestures, at } = setup();
    gestures.down(at(1, 100, 100, 0)); gestures.move(at(1, 106, 104, 40)); gestures.up(at(1, 106, 104, 80));
    expect(target.tap).toHaveBeenCalledWith({ x: 100, y: 100 }, 80); expect(target.pan).not.toHaveBeenCalled();
  });
  it('pans by the whole distance and coasts only when it leaves while moving', () => {
    const { target, gestures, at } = setup();
    gestures.down(at(1, 100, 100, 0));
    for (let step = 1; step <= 5; step++) gestures.move(at(1, 100 + step * 20, 100, step * 16));
    gestures.up(at(1, 200, 100, 82));
    expect(target.pan.mock.calls.reduce((sum, [dx]) => sum + dx, 0)).toBe(100);
    expect(target.glide).toHaveBeenCalledOnce(); expect(target.glide.mock.calls[0][0]).toBeGreaterThan(1);
    expect(target.tap).not.toHaveBeenCalled(); target.glide.mockClear();
    gestures.down(at(2, 100, 100, 1000)); gestures.move(at(2, 160, 100, 1016)); gestures.up(at(2, 160, 100, 1400));
    expect(target.glide).not.toHaveBeenCalled();
  });
  it('draws a box after a hold, and only looks at a unit when it never moved', () => {
    const { target, gestures, at } = setup();
    gestures.down(at(1, 50, 50, 0)); gestures.update(HOLD_MS - 1); expect(target.hold).not.toHaveBeenCalled();
    gestures.update(HOLD_MS); expect(target.hold).toHaveBeenCalledWith({ x: 50, y: 50 });
    gestures.move(at(1, 120, 90, HOLD_MS + 50)); gestures.up(at(1, 120, 90, HOLD_MS + 80));
    expect(target.boxEnd).toHaveBeenCalledWith({ x: 50, y: 50 }, { x: 120, y: 90 }); expect(target.pan).not.toHaveBeenCalled();
    gestures.down(at(1, 50, 50, 2000)); gestures.up(at(1, 52, 50, 2000 + HOLD_MS + 10));
    expect(target.holdTap).toHaveBeenCalledWith({ x: 50, y: 50 }); expect(target.tap).not.toHaveBeenCalled();
  });
  it('draws a box at once in box mode', () => {
    const { target, gestures, at } = setup({ boxing: true });
    gestures.down(at(1, 50, 50, 0)); gestures.move(at(1, 90, 90, 16)); gestures.up(at(1, 90, 90, 30));
    expect(target.boxEnd).toHaveBeenCalledOnce(); expect(target.pan).not.toHaveBeenCalled();
  });
  it('carries the building outline it took hold of', () => {
    const { target, gestures, at } = setup({ grabs: true });
    gestures.down(at(1, 50, 50, 0)); gestures.move(at(1, 53, 50, 10)); gestures.move(at(1, 80, 60, 500)); gestures.up(at(1, 80, 60, 510));
    expect(target.carry.mock.calls.reduce(([x, y], [dx, dy]) => [x + dx, y + dy], [0, 0])).toEqual([30, 10]);
    expect(target.tap).not.toHaveBeenCalled(); expect(target.hold).not.toHaveBeenCalled();
  });
});

describe('several contacts', () => {
  it('pinches about the middle of two fingers, then pans with the one that stays', () => {
    const { target, gestures, at } = setup();
    gestures.down(at(1, 100, 100, 0)); gestures.down(at(2, 200, 100, 10));
    gestures.move(at(2, 300, 100, 30));
    expect(target.pinch).toHaveBeenLastCalledWith(2, { x: 150, y: 100 }, { x: 200, y: 100 });
    gestures.up(at(1, 100, 100, 40)); gestures.move(at(2, 310, 120, 60)); gestures.up(at(2, 310, 120, 400));
    expect(target.pan).toHaveBeenLastCalledWith(10, 20); expect(target.tap).not.toHaveBeenCalled();
  });
  it('gives up a box when a second finger arrives', () => {
    const { target, gestures, at } = setup();
    gestures.down(at(1, 100, 100, 0)); gestures.update(HOLD_MS); gestures.down(at(2, 200, 100, HOLD_MS + 10));
    expect(target.cancel).toHaveBeenCalledOnce(); gestures.up(at(1, 100, 100, 600)); gestures.up(at(2, 200, 100, 610));
    expect(target.boxEnd).not.toHaveBeenCalled(); expect(target.holdTap).not.toHaveBeenCalled();
  });
  it('ignores a palm and a third finger', () => {
    const { target, gestures, at } = setup();
    gestures.down(at(9, 10, 10, 0, PALM_SIZE)); expect(gestures.count).toBe(0);
    gestures.down(at(1, 100, 100, 5)); gestures.up(at(1, 100, 100, 40)); expect(target.tap).toHaveBeenCalledOnce();
    gestures.up(at(9, 10, 10, 50)); expect(target.tap).toHaveBeenCalledOnce();
    gestures.down(at(1, 100, 100, 100)); gestures.down(at(2, 200, 100, 110)); gestures.down(at(3, 300, 300, 120)); gestures.move(at(3, 400, 300, 130));
    expect(target.pinch).not.toHaveBeenCalled(); expect(gestures.count).toBe(2);
  });
  it('drops a contact that spreads into a palm before it rests', () => {
    const { target, gestures, at } = setup();
    gestures.down(at(1, 100, 100, 0)); gestures.move(at(1, 101, 100, 20, PALM_SIZE + 10)); gestures.up(at(1, 101, 100, 60));
    expect(target.tap).not.toHaveBeenCalled(); expect(gestures.count).toBe(0);
    gestures.down(at(1, 100, 100, 100)); gestures.up(at(1, 100, 100, 140)); expect(target.tap).toHaveBeenCalledOnce();
  });
  it('does nothing with a finger the system takes away', () => {
    const { target, gestures, at } = setup();
    gestures.down(at(1, 100, 100, 0)); gestures.lost(1); gestures.up(at(1, 100, 100, 50));
    expect(target.tap).not.toHaveBeenCalled();
    gestures.down(at(1, 100, 100, 100)); gestures.down(at(2, 200, 100, 110)); gestures.lost(1); gestures.move(at(2, 260, 100, 130)); gestures.up(at(2, 260, 100, 140));
    expect(target.pan).not.toHaveBeenCalled(); expect(gestures.count).toBe(0);
  });
});

describe('camera', () => {
  const camera = () => ({ width: 800, height: 400, zoom: 1, scrollX: 100, scrollY: 50, setZoom(zoom: number) { this.zoom = zoom; } });
  const ground = (view: ReturnType<typeof camera>, x: number, y: number) => [view.scrollX + 400 + (x - 400) / view.zoom, view.scrollY + 200 + (y - 200) / view.zoom];
  it('keeps the ground under two fingers, also at the end of the zoom range', () => {
    for (const factor of [1.5, 9]) {
      const view = camera(), before = ground(view, 300, 120);
      new CameraMotion().grip(view, factor, .5, 1.8, { x: 300, y: 120 }, { x: 340, y: 150 });
      expect(view.zoom).toBe(Math.min(1.8, factor));
      ground(view, 340, 150).forEach((value, axis) => expect(value).toBeCloseTo(before[axis]));
    }
  });
  it('coasts to a stop, and not at all with reduced motion', () => {
    const view = camera(), motion = new CameraMotion(); motion.glide(1, 0);
    motion.update(view, 16); const first = view.scrollX - 100; expect(first).toBeGreaterThan(14); expect(first).toBeLessThan(16);
    for (let frame = 0; frame < 200; frame++) motion.update(view, 16);
    const rest = view.scrollX; motion.update(view, 16); expect(view.scrollX).toBe(rest); expect(rest).toBeLessThan(340);
    const still = camera(), instant = new CameraMotion(true); instant.glide(1, 0); instant.update(still, 16); expect(still.scrollX).toBe(100);
  });
});
