import { FACTIONS } from '../core/content';
import { BATTLEFIELD_IDS, BATTLEFIELDS, generateStandMap, standFronts, type BattlefieldId } from '../core/last-stand-map';
import type { StandSetup } from '../core/last-stand-match';
import type { BuiltinFactionId, TerrainKind } from '../core/types';
import type { StandBest, StandResult } from '../app/last-stand-records';
import { matchDuration } from './MatchResult';
import { waves } from './stand-text';
import './last-stand.css';

export interface StandMenuCallbacks {
  today: () => StandSetup & { daily: string };
  best: (faction: string, battlefield: BattlefieldId, allied: boolean) => StandBest | undefined;
  bestToday: (day: string) => StandResult | undefined;
  start: (setup: Omit<StandSetup, 'seed'> & { seed?: number }) => boolean;
  onVisibility: (open: boolean) => void;
}
const factions = Object.values(FACTIONS), nameOf = (id: string) => FACTIONS[id as BuiltinFactionId].name;
const GROUND: Partial<Record<TerrainKind, string>> = { grass: '#5d7a48', snow: '#c3d0d2', road: '#a18b5f', forest: '#2f4d2f', rock: '#6b7274', water: '#2b6483', shallows: '#64a0a4', mud: '#6b5a3f' };
/** The seed behind the little pictures. The land of a stand has the same shape, turned another way. */
const PICTURE_SEED = 8;
const picked: { battlefield: BattlefieldId; ally: string } = { battlefield: 'crossroads', ally: '' };

function paintLand(canvas: HTMLCanvasElement, battlefield: BattlefieldId) {
  const map = generateStandMap(battlefield, PICTURE_SEED, 1), context = canvas.getContext('2d');
  if (!context) return;
  canvas.width = map.width; canvas.height = map.height;
  map.levels[0].terrain.forEach((terrain, tile) => { context.fillStyle = GROUND[terrain] ?? '#5d7a48'; context.fillRect(tile % map.width, Math.floor(tile / map.width), 1, 1); });
  const [home] = map.starts;
  context.fillStyle = '#10181b'; context.fillRect(home.x - 3, home.y - 3, 6, 6);
  context.fillStyle = '#ffe2a3'; context.fillRect(home.x - 2, home.y - 2, 4, 4);
  context.fillStyle = '#ff8266';
  for (const front of standFronts(battlefield, PICTURE_SEED)) { context.beginPath(); context.arc(front.x, front.y, 2.6, 0, Math.PI * 2); context.fill(); }
}

/** The page between the start screen and a stand. Everything has a choice already, so Begin works at once. */
export function mountLastStandMenu(root: HTMLElement, callbacks: StandMenuCallbacks) {
  let dialog: HTMLDialogElement | undefined;
  function create() {
    const node = document.createElement('dialog');
    node.className = 'stand-dialog';
    node.setAttribute('aria-labelledby', 'stand-dialog-title');
    const options = factions.map(({ id, name }) => `<option value="${id}">${name}</option>`).join('');
    node.innerHTML = `<header><div><h2 id="stand-dialog-title">Last Stand</h2><p>One stronghold, and waves of raiders without an end. Build, choose your boons, and hold for as long as you can.</p></div><button type="button" class="stand-close" aria-label="Close">×</button></header>
      <div class="stand-lands" role="radiogroup" aria-label="Battlefield">${BATTLEFIELD_IDS.map(id => `<button type="button" role="radio" data-land="${id}"><canvas aria-hidden="true"></canvas><strong>${BATTLEFIELDS[id].name}</strong><span>${BATTLEFIELDS[id].text}</span><em></em></button>`).join('')}</div>
      <div class="stand-choices"><label>Your banner<select data-stand="faction">${options}</select></label><label>Raiders<select data-stand="raiders">${options}</select></label><label>Computer ally<select data-stand="ally"><option value="">None, stand alone</option>${options}</select></label></div>
      <footer><button type="button" class="stand-daily"><b>Today's stand</b><span></span></button><button type="button" class="primary stand-begin">Begin the stand</button></footer>`;
    const get = <T extends HTMLElement>(selector: string) => node.querySelector<T>(selector)!;
    const faction = get<HTMLSelectElement>('[data-stand=faction]'), raiders = get<HTMLSelectElement>('[data-stand=raiders]'), ally = get<HTMLSelectElement>('[data-stand=ally]');
    const lands = Array.from(node.querySelectorAll<HTMLButtonElement>('[data-land]'));
    const refresh = () => {
      picked.ally = ally.value;
      for (const land of lands) {
        const id = land.dataset.land as BattlefieldId, chosen = id === picked.battlefield, best = callbacks.best(faction.value, id, !!ally.value);
        land.setAttribute('aria-checked', String(chosen)); land.tabIndex = chosen ? 0 : -1;
        land.querySelector('em')!.textContent = best ? `Best: ${waves(best.waves)} in ${matchDuration(best.seconds)}` : 'No stand yet';
      }
      const today = callbacks.today(), result = callbacks.bestToday(today.daily);
      get('.stand-daily span').textContent = `${nameOf(today.faction)} at ${BATTLEFIELDS[today.battlefield].name} against ${nameOf(today.raiders)}. ${result ? `Best today: ${waves(result.waves)}.` : 'The same battle for everyone.'}`;
    };
    const choose = (land: HTMLButtonElement) => { picked.battlefield = land.dataset.land as BattlefieldId; refresh(); land.focus(); };
    for (const land of lands) {
      paintLand(land.querySelector('canvas')!, land.dataset.land as BattlefieldId);
      land.addEventListener('click', () => choose(land));
      land.addEventListener('keydown', event => {
        const step = ({ ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 } as Record<string, number>)[event.key];
        if (!step) return;
        event.preventDefault(); choose(lands[(lands.indexOf(land) + step + lands.length) % lands.length]);
      });
    }
    for (const select of [faction, raiders, ally]) select.addEventListener('change', refresh);
    const begin = (setup: Parameters<StandMenuCallbacks['start']>[0]) => { node.close(); callbacks.start(setup); };
    get('.stand-begin').addEventListener('click', () => begin({ faction: faction.value as BuiltinFactionId, raiders: raiders.value as BuiltinFactionId, battlefield: picked.battlefield, ...(ally.value ? { ally: ally.value as BuiltinFactionId } : {}) }));
    get('.stand-daily').addEventListener('click', () => begin(callbacks.today()));
    get('.stand-close').addEventListener('click', () => node.close());
    node.addEventListener('click', event => { if (event.target === node) node.close(); });
    node.addEventListener('close', () => callbacks.onVisibility(false));
    root.append(node);
    return { node, faction, raiders, ally, refresh };
  }
  let parts: ReturnType<typeof create> | undefined;
  return {
    /** Starts from the banner and the opponent already chosen on the start screen. */
    open(banner: string, opponent: string) {
      parts ??= create(); dialog = parts.node;
      if (dialog.open) return;
      if (Object.hasOwn(FACTIONS, banner)) parts.faction.value = banner;
      if (Object.hasOwn(FACTIONS, opponent)) parts.raiders.value = opponent;
      parts.ally.value = picked.ally;
      parts.refresh();
      callbacks.onVisibility(true);
      dialog.showModal();
      dialog.querySelector<HTMLButtonElement>('.stand-begin')!.focus();
    },
    close() { dialog?.close(); },
  };
}
