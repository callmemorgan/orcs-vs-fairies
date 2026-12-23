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
/** Seconds that a key moves the slider. One tick, the step of a drag, would be too little to notice. */
const KEY_SECONDS: Record<string, number> = { ArrowLeft: -5, ArrowDown: -5, ArrowRight: 5, ArrowUp: 5, PageDown: -30, PageUp: 30, Home: -Infinity, End: Infinity };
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
  let dragging = false, seeking = false, playAfterSeek = false, latestSeek = 0;

  /** Jumps to a tick and carries on playing if asked to. A newer jump replaces one still under way. */
  async function seek(tick: number, playAfter: boolean) {
    const request = ++latestSeek;
    playAfterSeek = playAfter || seeking && playAfterSeek;
    seeking = true;
    bar.setAttribute('aria-busy', 'true');
    try {
      await options.seek(tick);
      if (request !== latestSeek) return;
      const status = options.status();
      if (playAfterSeek && status && status.tick < status.totalTicks) options.setPlaying(true);
    } catch (error) {
      if (request === latestSeek && options.status()) options.onError(error instanceof Error ? error.message : 'The replay could not jump there.');
    } finally {
      if (request === latestSeek) {
        seeking = false;
        bar.removeAttribute('aria-busy');
        update();
      }
    }
  }

  function showPosition(tick: number, { initialTick, totalTicks }: SessionReplayStatus) {
    position.value = String(tick);
    position.setAttribute('aria-valuetext', `${clock(tick)} of ${clock(totalTicks)}`);
    position.style.setProperty('--played', `${(tick - initialTick) / Math.max(1, totalTicks - initialTick) * 100}%`);
    time.textContent = clock(tick);
  }

  play.addEventListener('click', () => {
    const status = options.status();
    if (!status || seeking) return;
    if (status.tick >= status.totalTicks) { void seek(status.initialTick, true); return; }
    options.setPlaying(!status.playing);
    update();
  });
  position.addEventListener('input', () => {
    const status = options.status();
    dragging = true;
    if (status) showPosition(Number(position.value), status);
  });
  position.addEventListener('change', () => {
    const status = options.status();
    dragging = false;
    // The slider gives the focus back, so the battlefield keys work after a jump with the pointer.
    position.blur();
    if (status) void seek(Number(position.value), status.playing);
  });
  // A drag that ends where it began sends no change event.
  const release = () => { dragging = false; };
  window.addEventListener('pointerup', release);
  window.addEventListener('pointercancel', release);
  position.addEventListener('keydown', event => {
    const status = options.status(), seconds = KEY_SECONDS[event.key];
    if (!status || seconds === undefined) return;
    event.preventDefault();
    const tick = Math.max(status.initialTick, Math.min(status.totalTicks, Number(position.value) + seconds * TICKS_PER_SECOND));
    showPosition(tick, status);
    void seek(tick, status.playing);
  });
  for (const button of speeds) button.addEventListener('click', () => { options.setSpeed(Number(button.dataset.speed) as ReplaySpeed); update(); });
  el('.replay-bar-exit').addEventListener('click', options.exit);
  // Keys that work the bar must not also reach the battlefield. The others still do after a click on a button.
  bar.addEventListener('keydown', event => {
    if (event.target === position || event.key === 'Enter' || event.key === ' ') event.stopPropagation();
  });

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
    showPosition(status.tick, status);
  }
  return { update };
}
