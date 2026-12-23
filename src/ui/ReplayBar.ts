import type { ReplaySpeed, SessionReplayStatus } from './SessionTools';
import { matchDuration } from './MatchResult';
import './replay-bar.css';

export interface ReplayBarOptions {
  /** Null hides the bar. */
  status: () => SessionReplayStatus | null;
  setPlaying: (playing: boolean) => void;
  setSpeed: (speed: ReplaySpeed) => void;
  seek: (tick: number) => Promise<void>;
  exit: () => void;
  onError: (message: string) => void;
}

const TICKS_PER_SECOND = 20;
const SPEEDS: ReadonlyArray<readonly [ReplaySpeed, string]> = [[.25, '¼×'], [.5, '½×'], [1, '1×'], [2, '2×'], [4, '4×']];
const clock = (tick: number) => matchDuration(tick / TICKS_PER_SECOND);

/** Playback controls over the battlefield. The Replay page has the same ones with more detail. */
export function mountReplayBar(root: HTMLElement, options: ReplayBarOptions) {
  const bar = document.createElement('section');
  bar.className = 'replay-bar';
  bar.setAttribute('role', 'group');
  bar.setAttribute('aria-label', 'Playback');
  bar.hidden = true;
  bar.innerHTML = `
    <button type="button" class="replay-bar-play"></button>
    <output class="replay-bar-time"></output>
    <input class="replay-bar-position" type="range" step="1" aria-label="Playback position" />
    <span class="replay-bar-total"></span>
    <div class="replay-bar-speeds" role="group" aria-label="Playback speed">${SPEEDS.map(([speed, label]) => `<button type="button" data-speed="${speed}" aria-label="Playback at ${speed} times speed">${label}</button>`).join('')}</div>
    <button type="button" class="replay-bar-exit" aria-label="Exit playback">Exit</button>`;
  root.append(bar);
  const el = <T extends HTMLElement>(selector: string) => bar.querySelector<T>(selector)!;
  const play = el<HTMLButtonElement>('.replay-bar-play'), time = el('.replay-bar-time'), total = el('.replay-bar-total');
  const position = el<HTMLInputElement>('.replay-bar-position'), speeds = Array.from(bar.querySelectorAll<HTMLButtonElement>('[data-speed]'));
  let dragging = false, seeking = false;

  /** Jumps to a tick and carries on playing if it was, or if asked to. */
  async function seek(tick: number, playAfter: boolean) {
    seeking = true;
    bar.setAttribute('aria-busy', 'true');
    try {
      await options.seek(tick);
      const status = options.status();
      if (playAfter && status && status.tick < status.totalTicks) options.setPlaying(true);
    } catch (error) {
      if (options.status()) options.onError(error instanceof Error ? error.message : 'The replay could not jump there.');
    } finally {
      seeking = false;
      bar.removeAttribute('aria-busy');
      update();
    }
  }

  play.addEventListener('click', () => {
    const status = options.status();
    if (!status || seeking) return;
    if (status.tick >= status.totalTicks) { void seek(status.initialTick, true); return; }
    options.setPlaying(!status.playing);
    update();
  });
  position.addEventListener('input', () => { dragging = true; time.textContent = clock(Number(position.value)); });
  position.addEventListener('change', () => {
    dragging = false;
    const status = options.status();
    if (status) void seek(Number(position.value), status.playing);
  });
  for (const button of speeds) button.addEventListener('click', () => { options.setSpeed(Number(button.dataset.speed) as ReplaySpeed); update(); });
  el('.replay-bar-exit').addEventListener('click', options.exit);
  // Keys pressed on the bar, such as arrows on the slider, must not also move the battlefield.
  bar.addEventListener('keydown', event => event.stopPropagation());

  function update() {
    const status = options.status();
    if (bar.hidden !== !status) { bar.hidden = !status; root.toggleAttribute('data-replay', !!status); }
    if (!status) return;
    const ended = status.tick >= status.totalTicks, action = ended ? 'again' : status.playing ? 'pause' : 'play';
    if (play.dataset.action !== action) {
      play.dataset.action = action;
      play.setAttribute('aria-label', { again: 'Playback from the start', pause: 'Halt playback', play: 'Continue playback' }[action]);
    }
    total.textContent = clock(status.totalTicks);
    for (const button of speeds) button.setAttribute('aria-pressed', String(Number(button.dataset.speed) === status.speed));
    if (dragging || seeking) return;
    position.min = String(status.initialTick);
    position.max = String(status.totalTicks);
    position.value = String(status.tick);
    position.setAttribute('aria-valuetext', `${clock(status.tick)} of ${clock(status.totalTicks)}`);
    const played = (status.tick - status.initialTick) / Math.max(1, status.totalTicks - status.initialTick);
    position.style.setProperty('--played', `${played * 100}%`);
    time.textContent = clock(status.tick);
  }
  return { update };
}
