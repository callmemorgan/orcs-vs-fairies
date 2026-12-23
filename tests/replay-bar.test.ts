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
