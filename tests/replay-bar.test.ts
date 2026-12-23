// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { mountReplayBar, type ReplayBarOptions } from '../src/ui/ReplayBar';
import type { SessionReplayStatus } from '../src/ui/SessionTools';

afterEach(() => document.body.replaceChildren());

function mount() {
  let status: SessionReplayStatus | null = { initialTick: 0, tick: 200, totalTicks: 1200, playing: true, speed: 1, perspective: 0 };
  const change = (next: Partial<SessionReplayStatus>) => { status = { ...status!, ...next }; };
  const options = {
    status: () => status,
    setPlaying: vi.fn((playing: boolean) => change({ playing })),
    setSpeed: vi.fn((speed: SessionReplayStatus['speed']) => change({ speed })),
    seek: vi.fn(async (tick: number) => change({ tick, playing: false })),
    exit: vi.fn(() => { status = null; }),
    onError: vi.fn(),
  } satisfies ReplayBarOptions;
  const bar = mountReplayBar(document.body, options), el = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
  bar.update();
  return { bar, options, change, el, play: el<HTMLButtonElement>('.replay-bar-play'), position: el<HTMLInputElement>('.replay-bar-position') };
}

it('shows the time and drives playback and speed', () => {
  const { bar, options, el, play } = mount();
  expect(el('.replay-bar').hidden).toBe(false);
  expect([el('.replay-bar-time').textContent, el('.replay-bar-total').textContent]).toEqual(['0:10', '1:00']);
  play.click();
  expect(options.setPlaying).toHaveBeenLastCalledWith(false);
  expect(play.getAttribute('aria-label')).toBe('Continue playback');
  el('[data-speed="4"]').click();
  expect(options.setSpeed).toHaveBeenLastCalledWith(4);
  expect(el('[data-speed="4"]').getAttribute('aria-pressed')).toBe('true');
  el('.replay-bar-exit').click();
  bar.update();
  expect(el('.replay-bar').hidden).toBe(true);
});

it('carries on playing after a jump, and starts over once the recording has ended', async () => {
  const { bar, options, change, play, position } = mount();
  position.value = '600';
  position.dispatchEvent(new Event('input'));
  bar.update();
  expect(position.value).toBe('600');
  position.dispatchEvent(new Event('change'));
  await vi.waitFor(() => expect(options.setPlaying).toHaveBeenLastCalledWith(true));
  expect(options.seek).toHaveBeenLastCalledWith(600);
  change({ tick: 1200, playing: false });
  bar.update();
  expect(play.getAttribute('aria-label')).toBe('Playback from the start');
  play.click();
  await vi.waitFor(() => expect(options.seek).toHaveBeenLastCalledWith(0));
});

it('lets the newest of several quick jumps win and still resumes playback', async () => {
  const { bar, options, change, play, position } = mount(), finish: Array<(error?: Error) => void> = [];
  options.seek.mockImplementation(tick => {
    finish.at(-1)?.(new Error('Replay seek was replaced by another request.'));
    change({ playing: false });
    return new Promise<void>((resolve, reject) => finish.push(error => { if (error) reject(error); else { change({ tick }); resolve(); } }));
  });
  const press = (key: string) => position.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  press('ArrowRight');
  press('ArrowRight');
  await Promise.resolve();
  bar.update();
  expect(options.seek.mock.calls).toEqual([[300], [400]]);
  finish[1]();
  await vi.waitFor(() => expect(options.setPlaying).toHaveBeenLastCalledWith(true));
  expect(options.setPlaying).toHaveBeenCalledTimes(1);
  expect(options.onError).not.toHaveBeenCalled();
  expect([play.getAttribute('aria-label'), position.value]).toEqual(['Halt playback', '400']);
});

it('follows playback again after a drag that ends where it began', () => {
  const { bar, change, position } = mount();
  position.dispatchEvent(new Event('input'));
  window.dispatchEvent(new Event('pointerup'));
  change({ tick: 260 });
  bar.update();
  expect(position.value).toBe('260');
});

it('keeps battlefield keys working while a button on the bar has the focus', () => {
  const { play, position } = mount(), heard: string[] = [];
  document.addEventListener('keydown', event => heard.push(event.key));
  for (const key of ['p', ' ', 'ArrowLeft']) play.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
  position.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
  expect(heard).toEqual(['p', 'ArrowLeft']);
});
