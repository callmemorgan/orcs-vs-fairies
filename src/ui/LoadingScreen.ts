import { FACTIONS } from '../core/content';
import type { BuiltinFactionId, FactionId } from '../core/types';
import { touchInput } from './touch-mode';
import './loading-screen.css';

export interface LoadingScene {
  opponents?: readonly FactionId[];
  /** Map size and seed, or the mission title. */
  place?: string;
  /** Current key names, so tips stay right after rebinding. */
  keyFor?: (action: string) => string | undefined;
}

/** Placeholders name control actions. The fallback is the default key. */
export const LOADING_TIPS: readonly string[] = [
  'Press {selectIdleWorker|Period} to find a worker with nothing to do.',
  'Press {selectArmy|F2} to select every soldier you command.',
  'Press {lastAlert|E} to jump to the last place that came under attack.',
  'Select your barracks, then right-click the ground to choose where recruits gather.',
  'Attack-move with {attackMove|A}. Your army fights whatever it meets instead of marching past it.',
  'Build a depot before supply runs out, or recruitment stops.',
  'Depots near trees and deposits shorten every trip your workers make.',
  'Drag a box over a crowd to take only the soldiers. Hold Ctrl to include workers.',
  'Hold {queueModifier|Shift} while giving orders to line them up one after another.',
  'Right-click the tactical map to send your selection across the battlefield.',
  'Town Age opens advanced troops and new strongholds. Research it at your headquarters.',
  'Hold position with {hold|H} to keep a line of defenders at a bridge or gate.',
];

/** For players without a keyboard. */
export const TOUCH_TIPS: readonly string[] = [
  'Tap Idle to find a worker with nothing to do.',
  'Tap Army to select every soldier you command.',
  'Hold a finger still, then drag it to select everyone in a box.',
  'Tap a unit twice to select every unit of its kind on screen.',
  'Select your barracks, then tap the ground to choose where recruits gather.',
  'Attack-move with Attack. Your army fights whatever it meets instead of marching past it.',
  'Turn Add on to line orders up one after another, or to add units to your selection.',
  'Hold a finger on any button to read what it does and what it costs.',
  'Hold a place on the small map to send your selection there.',
  'Build a depot before supply runs out, or recruitment stops.',
  'Depots near trees and deposits shorten every trip your workers make.',
  'Town Age opens advanced troops and new strongholds. Research it at your headquarters.',
];

export function loadingTip(index: number, keyFor?: LoadingScene['keyFor']): string {
  const tips = touchInput.active ? TOUCH_TIPS : LOADING_TIPS, tip = tips[((index % tips.length) + tips.length) % tips.length];
  return tip.replace(/\{(\w+)\|([^}]+)\}/g, (_, action: string, fallback: string) => keyFor?.(action) || fallback);
}

export const loadingMarkup = `
  <div class="loading-battle" role="status" hidden>
    <div class="loading-scene" aria-hidden="true">
      <figure class="loading-banner own"><img alt="" /><figcaption></figcaption></figure>
      <span class="loading-versus">vs</span>
      <figure class="loading-banner foe"><img alt="" /><figcaption></figcaption></figure>
    </div>
    <div class="loading-card"><p class="loading-place"></p><span id="loading-label">Preparing the battlefield…</span><div class="loading-track" hidden><i id="loading-fill"></i></div><p class="loading-tip"></p></div>
  </div>`;

const builtin = (id: FactionId | undefined) => id && Object.hasOwn(FACTIONS, id) ? FACTIONS[id as BuiltinFactionId] : undefined;

/** Portraits are already in the browser cache from the start screen, so they appear at once. */
export function showLoadingScene(host: HTMLElement, own: FactionId, scene: LoadingScene = {}, tip = Math.floor(Math.random() * LOADING_TIPS.length)): void {
  const opponents = scene.opponents ?? [], single = opponents.length === 1 ? opponents[0] : undefined;
  const fill = (selector: string, id: FactionId | undefined) => {
    const figure = host.querySelector<HTMLElement>(selector)!, known = builtin(id);
    figure.hidden = !known;
    if (!known) return;
    figure.querySelector('img')!.src = `/assets/portrait-${known.id}.webp`;
    figure.querySelector('figcaption')!.textContent = known.name;
  };
  fill('.loading-banner.own', own); fill('.loading-banner.foe', single);
  host.querySelector<HTMLElement>('.loading-versus')!.hidden = !builtin(own) || !builtin(single);
  host.querySelector('.loading-place')!.textContent = [scene.place, opponents.length > 1 ? `${opponents.length} other players` : ''].filter(Boolean).join(' · ');
  host.querySelector('.loading-tip')!.textContent = loadingTip(tip, scene.keyFor);
}
