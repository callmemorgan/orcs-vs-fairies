import { expect, it } from 'vitest';
import { StepPacer } from '../src/game/StepPacer';

const run = (pacer: StepPacer, frames: number, seconds: number) => Array.from({ length: frames }, () => {
  const steps = pacer.frame(seconds);
  for (let index = 0; index < steps; index++) pacer.stepped();
  return steps;
});
const total = (steps: number[]) => steps.reduce((sum, count) => sum + count, 0);

it.each([[144, 1], [60, 1], [30, 1], [20, 1], [12, 2], [8, 3]])('keeps the pace of the match at %i frames a second with at most %i steps in one', (rate, most) => {
  const pacer = new StepPacer();
  run(pacer, rate * 2, 1 / rate);
  const steps = run(pacer, rate * 10, 1 / rate);
  expect(Math.abs(total(steps) - 200)).toBeLessThanOrEqual(3);
  expect(Math.max(...steps)).toBe(most);
});

it.each([19.5, 19.1, 13.1, 9.7])('neither slows the match nor stays behind at %f frames a second', rate => {
  const pacer = new StepPacer(), steps = run(pacer, Math.round(rate * 30), 1 / rate);
  expect(Math.abs(total(steps) - 600)).toBeLessThanOrEqual(3);
  expect(pacer.owed).toBeLessThan(.1);
});

it('loses no time when the frames suddenly become long', () => {
  const pacer = new StepPacer();
  run(pacer, 120, 1 / 60);
  const before = pacer.owed, steps = run(pacer, 40, .14);
  expect(total(steps) * .05 + pacer.owed).toBeCloseTo(before + 5.6, 6);
});

it('spreads the steps owed after a slow frame over the next ones, without losing any', () => {
  const pacer = new StepPacer();
  run(pacer, 60, 1 / 60);
  const before = pacer.owed, steps = [...run(pacer, 1, .14), ...run(pacer, 11, 1 / 60)];
  expect(Math.max(...steps)).toBe(1);
  expect(steps.slice(0, 3)).toEqual([1, 1, 1]);
  expect(total(steps) * .05 + pacer.owed).toBeCloseTo(before + .14 + 11 / 60, 6);
});

it('does not catch up a long pause', () => {
  const pacer = new StepPacer();
  expect(total(run(pacer, 1, 30)) * .05 + pacer.owed).toBeCloseTo(.15, 6);
  expect(pacer.progress).toBeLessThanOrEqual(1);
});
