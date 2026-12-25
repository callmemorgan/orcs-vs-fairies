import { FACTIONS } from '../core/content';
import type { BuiltinFactionId, FactionId, MapSize } from '../core/types';
import { LOADING_TIPS, loadingMarkup, showLoadingScene, type LoadingScene } from './LoadingScreen';
import { inputWords } from './touch-mode';
import './theme.css';
import './style.css';
import './start-menu.css';
import './factionChrome.css';

export type StartHandler = (faction: FactionId, opponent: FactionId, mapSize: MapSize, seed: number) => void;

const MAX_SEED = 4294967295;
const FACTION_TRAITS: Record<BuiltinFactionId, string> = {
  orcs: 'Armored troops • Battle momentum',
  fairies: 'Swift archers • Illusions &amp; healing',
  dwarves: 'Engineers • Emplaced firepower',
  undead: 'Expendable ranks • Raise the fallen',
  tideborn: 'Amphibious troops • Healing surge',
  automata: 'Recharging shields • Ward Engines',
};
const builtinFactions = Object.values(FACTIONS);
const capitalized = (text: string) => text[0].toUpperCase() + text.slice(1);

const factionCard = (faction: (typeof builtinFactions)[number]) => {
  const selected = faction.id === 'orcs';
  return `<button class="faction-card ${faction.id}-card ${selected ? 'selected' : ''}" data-faction="${faction.id}" aria-pressed="${selected}">`
    + `<img class="faction-portrait" src="/assets/portrait-${faction.id}.webp" alt="" /><span class="faction-type">${faction.id}</span>`
    + `<strong>${faction.name}</strong><span class="faction-trait">${FACTION_TRAITS[faction.id as BuiltinFactionId]}</span></button>`;
};
const opponentOption = (faction: (typeof builtinFactions)[number]) =>
  `<option value="${faction.id}" ${faction.id === 'fairies' ? 'selected' : ''}>${capitalized(faction.id)} · ${faction.name}</option>`;

const menuMarkup = `
  <section class="war-menu" aria-label="Start a skirmish">
    <div class="menu-mist"></div>
    <div class="menu-scroll"><div class="menu-content">
      <header class="menu-title"><div class="eyebrow">THE BATTLE FOR THE ELDERWOOD</div><h1>Orcs <span>vs</span> Fairies</h1></header>
      <h2 class="menu-heading">Choose your banner</h2>
      <div class="faction-grid">${builtinFactions.map(factionCard).join('')}</div>
      <div class="banner-brief"><strong id="banner-brief-name">${FACTIONS.orcs.name}</strong><span id="banner-brief-description">${FACTIONS.orcs.description}</span></div>
      <h2 class="menu-heading">Set the field</h2>
      <div class="match-settings map-settings">
        <div class="menu-field"><label class="opponent-label" for="opponent">AI opponent</label><select id="opponent">${builtinFactions.map(opponentOption).join('')}</select></div>
        <div class="menu-field"><label for="map-size">Map size</label><select id="map-size"><option value="small">Small · 36 × 36</option><option value="medium" selected>Medium · 48 × 48</option><option value="large">Large · 64 × 64</option><option value="huge">Huge · 88 × 88</option></select></div>
        <div class="menu-field"><label for="map-seed">Seed</label><div class="seed-row"><input id="map-seed" type="number" min="0" max="${MAX_SEED}" step="1" value="4127" /><button type="button" id="random-seed" aria-label="Random seed" title="Random seed"></button></div></div>
      </div>
      <details class="menu-advanced"><summary><span>Advanced options</span><span class="menu-advanced-summary">Difficulty, teams and mods</span></summary><div class="menu-advanced-body"></div></details>
    </div></div>
    <footer class="menu-launch">
      <div class="menu-launch-notes"><p class="menu-objective">Gather wood, ore and crystal, build your settlement, then destroy all enemy strongholds.</p>
      <div class="menu-guide"><span><kbd>Drag</kbd> Select army</span><span><kbd>Right click</kbd> Give orders</span><span><kbd>A</kbd> Attack-move</span><span><kbd>Arrows</kbd> Pan camera</span></div>
      <div class="menu-guide touch-guide"><span><kbd>Drag</kbd> Move the view</span><span><kbd>Pinch</kbd> Zoom</span><span><kbd>Tap</kbd> Select and give orders</span><span><kbd>Hold, then drag</kbd> Select an army</span></div></div>
      <button type="button" class="stand-open"><b>Last Stand</b><span>Hold out against endless waves</span></button>
      <button class="primary begin-match">Begin skirmish <span>→</span></button>
    </footer>
  </section>`;

const setText = (node: HTMLElement, text: string) => { if (node.textContent !== text) node.textContent = text; };

/**
 * Builds the page frame with the start screen, the loading screen and the notice line.
 * This is all a visitor needs before a battle, so it must not import the simulation or
 * the match HUD. `mountHud` adds the battlefield interface to the same frame later.
 */
export function mountStartMenu(root: HTMLElement, onStart: StartHandler) {
  delete root.dataset.uiFaction;
  root.dataset.screen = 'menu';
  root.innerHTML = `<main class="war-shell">${menuMarkup}<div class="notice" role="status" aria-live="polite" hidden></div>${loadingMarkup}</main>`;
  const el = <T extends HTMLElement = HTMLElement>(selector: string) => root.querySelector<T>(selector)!;
  const main = el('.war-shell'), menu = el('.war-menu'), notice = el('.notice'), advanced = el<HTMLDetailsElement>('.menu-advanced');
  const loading = el('.loading-battle'), loadingLabel = el('#loading-label'), loadingTrack = el('.loading-track'), loadingFill = el('#loading-fill');
  const opponentSelect = el<HTMLSelectElement>('#opponent'), mapSizeSelect = el<HTMLSelectElement>('#map-size'), seedInput = el<HTMLInputElement>('#map-seed');
  const cards = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-faction]'));
  const briefName = el('#banner-brief-name'), briefDescription = el('#banner-brief-description');
  let faction: BuiltinFactionId = 'orcs';
  let noticeTimer: ReturnType<typeof setTimeout> | undefined;
  let tip = 0;

  for (const card of cards) card.addEventListener('click', () => {
    faction = card.dataset.faction as BuiltinFactionId;
    setText(briefName, FACTIONS[faction].name);
    setText(briefDescription, FACTIONS[faction].description);
    for (const other of cards) {
      other.classList.toggle('selected', other === card);
      other.setAttribute('aria-pressed', String(other === card));
    }
  });

  // The collapsed section still says what it holds.
  const summarizeAdvanced = () => {
    const chosen = ['difficulty', 'personality', 'opening']
      .map(key => advanced.querySelector<HTMLSelectElement>(`[data-ai-option="${key}"]`)?.selectedOptions?.[0]?.textContent)
      .filter(Boolean);
    const teams = advanced.querySelector<HTMLInputElement>('.skirmish-roster-enable input,input.skirmish-roster-enable')?.checked;
    if (chosen.length) setText(el('.menu-advanced-summary'), [...chosen, teams ? 'Team match' : 'Teams, mods and handicaps'].join(' · '));
  };
  advanced.addEventListener('change', summarizeAdvanced);
  queueMicrotask(summarizeAdvanced);

  const readSeed = () => {
    const seed = Number(seedInput.value);
    return seedInput.value.trim() && Number.isSafeInteger(seed) && seed >= 0 && seed <= MAX_SEED ? seed : undefined;
  };
  seedInput.addEventListener('input', () => seedInput.setCustomValidity(''));
  el('.begin-match').addEventListener('click', () => {
    const seed = readSeed();
    seedInput.setCustomValidity(seed === undefined ? `Enter a whole-number seed from 0 to ${MAX_SEED}.` : '');
    if (seed === undefined) { seedInput.reportValidity(); return; }
    onStart(faction, opponentSelect.value as FactionId, mapSizeSelect.value as MapSize, seed);
  });

  function clearNotice() {
    clearTimeout(noticeTimer);
    notice.hidden = true;
  }
  function setLoadingProgress(progress?: number, label?: string) {
    const percent = progress === undefined ? undefined : Math.max(0, Math.min(100, Math.round(progress * 100)));
    setText(loadingLabel, label ?? `Preparing the battlefield…${percent ? ` ${percent}%` : ''}`);
    loadingTrack.hidden = percent === undefined;
    loadingFill.style.width = `${percent ?? 0}%`;
  }
  function hideLoading() {
    loading.hidden = true;
    setLoadingProgress();
  }

  return {
    root, main, menu,
    advancedBody: el('.menu-advanced-body'),
    get faction() { return faction; },
    get opponent() { return opponentSelect.value as FactionId; },
    get mapSize() { return mapSizeSelect.value as MapSize; },
    get seed() { return Number(seedInput.value); },
    get loading() { return !loading.hidden; },
    seedInput,
    randomSeedButton: el<HTMLButtonElement>('#random-seed'),
    mapSettings: el('.map-settings'),
    onSetupChange(listener: () => void) {
      for (const card of cards) card.addEventListener('click', listener);
      opponentSelect.addEventListener('change', listener);
      el('.map-settings').addEventListener('change', listener);
    },
    onAdvancedOpen(listener: () => void) {
      advanced.addEventListener('toggle', () => { if (advanced.open) listener(); });
    },
    standButton: el<HTMLButtonElement>('.stand-open'),
    openAdvanced() { advanced.open = true; },
    notice(text: string) {
      setText(notice, inputWords(text));
      notice.hidden = false;
      clearTimeout(noticeTimer);
      noticeTimer = setTimeout(clearNotice, 4500);
    },
    clearNotice,
    setLoadingProgress,
    hideLoading,
    /** Themes the page for a built-in faction. A community faction keeps the neutral colours. */
    setTheme(id?: FactionId) {
      if (id && Object.hasOwn(FACTIONS, id)) root.dataset.uiFaction = id;
      else delete root.dataset.uiFaction;
    },
    /** Covers the page until the battlefield is ready. The tip stays the same while a launch moves through its stages. */
    showLoading(id: FactionId, scene: LoadingScene = {}) {
      if (root.dataset.screen !== 'loading') tip = Math.floor(Math.random() * LOADING_TIPS.length);
      showLoadingScene(loading, id, scene, tip);
      root.dataset.screen = 'loading';
      menu.hidden = true;
      loading.hidden = false;
    },
    show() {
      delete root.dataset.uiFaction;
      root.dataset.screen = 'menu';
      hideLoading();
      menu.hidden = false;
    },
  };
}
export type StartMenu = ReturnType<typeof mountStartMenu>;
