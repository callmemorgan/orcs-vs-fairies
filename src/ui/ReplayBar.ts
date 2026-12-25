import type { ReplaySpeed, SessionReplayStatus } from './SessionTools';
import type { Side } from '../core/types';
import type { ChronicleData } from '../report/chronicle';
import { matchDuration } from './MatchResult';
import './replay-bar.css';

export type SpectatorView = Side | 'everyone';
export interface SpectatorStatus {
  /** The director moves the camera. */
  director: boolean;
  /** The player it follows, or null for the whole battle. */
  follow: Side | null;
  players: ReadonlyArray<{ id: Side; name: string }>;
  view: SpectatorView; canViewEveryone: boolean;
  nextBattle: boolean; report: boolean;
  /** Set for a match that is still on the server. It has no playback controls. */
  delaySeconds?: number;
}

export interface ReplayBarOptions {
  /** Null hides the bar. */
  status: () => SessionReplayStatus | null;
  setPlaying: (playing: boolean) => void;
  setSpeed: (speed: ReplaySpeed) => void;
  seek: (tick: number) => Promise<void>;
  /** What can be chosen about watching. Null hides that row. */
  spectator?: () => SpectatorStatus | null;
  /** The record of the whole recording, for the marks on the slider. */
  moments?: () => ChronicleData | undefined;
  direct?: (on: boolean, follow: Side | null) => void;
  nextBattle?: () => void;
  setView?: (view: SpectatorView) => void;
  openReport?: () => void;
  exit: () => void;
  onError: (message: string) => void;
}

const TICKS_PER_SECOND = 20;
/** Seconds that a key moves the slider. One tick, the step of a drag, would be too little to notice. */
const KEY_SECONDS: Record<string, number> = { ArrowLeft: -5, ArrowDown: -5, ArrowRight: 5, ArrowUp: 5, PageDown: -30, PageUp: 30, Home: -Infinity, End: Infinity };
const SPEEDS: ReadonlyArray<readonly [ReplaySpeed, string]> = [[.25, '¼×'], [.5, '½×'], [1, '1×'], [2, '2×'], [4, '4×'], [8, '8×']];
const clock = (tick: number) => matchDuration(tick / TICKS_PER_SECOND);

function option(text: string, value: string): HTMLOptionElement {
  const node = document.createElement('option');
  node.textContent = text;
  node.value = value;
  return node;
}

/** Playback controls over the battlefield. The Replay page has the same ones with more detail. */
export function mountReplayBar(root: HTMLElement, options: ReplayBarOptions) {
  const bar = document.createElement('section');
  bar.className = 'replay-bar';
  bar.setAttribute('role', 'group');
  bar.setAttribute('aria-label', 'Playback');
  bar.hidden = true;
  bar.innerHTML = `
    <div class="replay-bar-row replay-bar-playback"><button type="button" class="replay-bar-play"></button>
    <output class="replay-bar-time"></output>
    <span class="replay-bar-track"><input class="replay-bar-position" type="range" step="1" aria-label="Playback position" /><span class="replay-bar-marks" aria-hidden="true"></span></span>
    <span class="replay-bar-total"></span>
    <div class="replay-bar-speeds" role="group" aria-label="Playback speed">${SPEEDS.map(([speed, label]) => `<button type="button" data-speed="${speed}" aria-label="Playback at ${speed} times speed">${label}</button>`).join('')}</div>
    <button type="button" class="replay-bar-exit" aria-label="Exit playback">Exit</button></div>
    <div class="replay-bar-row replay-bar-watch">
      <span class="replay-bar-live"></span>
      <button type="button" class="replay-bar-director" aria-pressed="false" title="The camera follows the action. Move it yourself to take over.">Director</button>
      <label>Follow <select class="replay-bar-follow" aria-label="Follow a player"></select></label>
      <label>View <select class="replay-bar-view" aria-label="View as"></select></label>
      <button type="button" class="replay-bar-next">Next battle</button>
      <button type="button" class="replay-bar-report">Report</button>
    </div>`;
  root.append(bar);
  const el = <T extends HTMLElement>(selector: string) => bar.querySelector<T>(selector)!;
  const play = el<HTMLButtonElement>('.replay-bar-play'), time = el('.replay-bar-time'), total = el('.replay-bar-total');
  const position = el<HTMLInputElement>('.replay-bar-position'), speeds = Array.from(bar.querySelectorAll<HTMLButtonElement>('[data-speed]'));
  const playback = el('.replay-bar-playback'), watch = el('.replay-bar-watch'), live = el('.replay-bar-live'), marks = el('.replay-bar-marks');
  const director = el<HTMLButtonElement>('.replay-bar-director'), follow = el<HTMLSelectElement>('.replay-bar-follow'), view = el<HTMLSelectElement>('.replay-bar-view');
  const next = el<HTMLButtonElement>('.replay-bar-next'), report = el<HTMLButtonElement>('.replay-bar-report');
  let choices = '', marked: ChronicleData | undefined;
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
    if (event.target === position || event.target instanceof HTMLSelectElement || event.key === 'Enter' || event.key === ' ') event.stopPropagation();
  });

  const following = () => follow.value === '' ? null : Number(follow.value) as Side;
  director.addEventListener('click', () => { options.direct?.(director.getAttribute('aria-pressed') !== 'true', following()); update(); });
  follow.addEventListener('change', () => { options.direct?.(true, following()); follow.blur(); update(); });
  view.addEventListener('change', () => { options.setView?.(view.value === 'everyone' ? 'everyone' : Number(view.value) as Side); view.blur(); update(); });
  next.addEventListener('click', () => options.nextBattle?.());
  report.addEventListener('click', () => options.openReport?.());

  const set = <T extends HTMLElement, K extends keyof T>(node: T, key: K, value: T[K]) => { if (node[key] !== value) node[key] = value; };
  function updateWatching(status: SpectatorStatus | null | undefined) {
    set(watch, 'hidden', !status);
    if (!status) return;
    const key = JSON.stringify([status.players, status.canViewEveryone]);
    if (key !== choices) {
      choices = key;
      const list = status.players.map(({ id, name }) => option(name, String(id)));
      follow.replaceChildren(option('Everyone', ''), ...list.map(item => item.cloneNode(true)));
      view.replaceChildren(...(status.canViewEveryone ? [option('Everyone', 'everyone')] : []), ...list);
    }
    const pressed = String(status.director);
    if (director.getAttribute('aria-pressed') !== pressed) director.setAttribute('aria-pressed', pressed);
    // The list keeps the last choice while the viewer has the camera, so the director can go on with it.
    if (status.director && document.activeElement !== follow) set(follow, 'value', status.follow === null ? '' : String(status.follow));
    if (document.activeElement !== view) set(view, 'value', String(status.view));
    set(next, 'hidden', status.delaySeconds !== undefined);
    set(next, 'disabled', !status.nextBattle);
    set(report, 'hidden', !status.report);
    set(live, 'hidden', status.delaySeconds === undefined);
    if (status.delaySeconds !== undefined) set(live, 'textContent', status.delaySeconds ? `Live, ${Math.round(status.delaySeconds)} s delay` : 'Live');
  }
  /** Small marks under the slider for the battles of the recording. */
  function updateMarks({ initialTick, totalTicks }: SessionReplayStatus) {
    const record = options.moments?.();
    if (record === marked) return;
    marked = record;
    const span = Math.max(1, totalTicks - initialTick), worth = (losses: readonly number[]) => losses.reduce((sum, value) => sum + value, 0);
    const most = Math.max(1, ...(record?.battles ?? []).map(battle => worth(battle.lostValue)));
    marks.replaceChildren(...(record?.battles ?? []).map(battle => {
      const mark = document.createElement('i'), left = Math.max(0, (battle.start - initialTick) / span * 100);
      mark.style.left = `${left}%`;
      mark.style.width = `${Math.min(100 - left, (battle.end - battle.start) / span * 100)}%`;
      mark.style.opacity = String(.35 + .65 * worth(battle.lostValue) / most);
      return mark;
    }));
  }

  function update() {
    const status = options.status(), watching = options.spectator?.();
    if (bar.hidden !== !(status || watching)) { bar.hidden = !(status || watching); root.toggleAttribute('data-replay', !bar.hidden); }
    if (bar.hidden) return;
    updateWatching(watching);
    set(playback, 'hidden', !status);
    if (!status) return;
    updateMarks(status);
    bar.toggleAttribute('data-jumping', status.jump !== undefined);
    if (status.jump !== undefined) { time.textContent = `${Math.floor(status.jump * 100)}%`; return; }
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
