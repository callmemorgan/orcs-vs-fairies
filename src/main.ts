import './styles';
import { loadEngine, loadManifest } from './app/engine';
import { pageOptions } from './app/page-options';
import type { Application } from './app/application';
import { normalizeAiConfig } from './core/ai-policy';
import type { FactionId, MapSize } from './core/types';
import { festival } from './festival/season';
import { ControlProfiles } from './game/Controls';
import { savesData } from './game/data-saver';
import { mountMenuSidebar } from './ui/MenuSidebar';
import { mountSeedField } from './ui/SeedField';
import { SkirmishOptions } from './ui/SkirmishOptions';
import { mountStartMenu } from './ui/StartMenu';
import { watchInput } from './ui/touch-mode';
import { mountWorldBiome } from './ui/WorldBiome';

// This file and what it imports are the first download, so none of it may reach the
// simulation, the match interface or Phaser. Those arrive with `loadApplication`.

const root = document.querySelector<HTMLElement>('#app')!;
const browserStorage = () => { try { return window.localStorage; } catch { return null; } };

watchInput();
const menu = mountStartMenu(root, (...setup) => void begin(...setup));
const seedField = mountSeedField(menu.seedInput, menu.randomSeedButton, location.search, browserStorage());
const biome = mountWorldBiome(menu.mapSettings);
const setupHost = document.createElement('section');
menu.advancedBody.append(setupHost);
const aiOptions = new SkirmishOptions(setupHost, normalizeAiConfig(), () => application?.setupChanged());
const controls = new ControlProfiles();
const sidebar = mountMenuSidebar(root, controls, loadApplication);

menu.standButton.addEventListener('click', () => {
  menu.standButton.setAttribute('aria-busy', 'true');
  loadApplication().then(app => app.openStand()).catch(() => {}).finally(() => menu.standButton.removeAttribute('aria-busy'));
});

// Teams and mods in the advanced options come with the application.
menu.onAdvancedOpen(() => void loadApplication().catch(() => {}));

let application: Application | undefined;
let applicationPromise: Promise<Application> | undefined;

/** Downloads the rest of the interface and puts it into the page. A failed download can be tried again. */
function loadApplication(): Promise<Application> {
  return applicationPromise ??= import('./app/application').then(({ mountApplication }) => {
    application = mountApplication({ root, menu, controls, seedField, setupHost, aiOptions, biome });
    sidebar.replace();
    return application;
  }).catch(error => {
    applicationPromise = undefined;
    console.error('Could not load the game', error);
    menu.show();
    menu.notice('Could not load the game. Check your connection and try again.');
    throw error;
  });
}

async function begin(faction: FactionId, opponent: FactionId, mapSize: MapSize, seed: number) {
  if (application) { application.start(faction, opponent, mapSize, seed); return; }
  menu.setTheme(faction);
  menu.showLoading(faction, { opponents: [opponent] });
  menu.setLoadingProgress(0, 'Loading game engine…');
  void loadManifest();
  // The launch waits for the engine too, and reports it if it fails.
  loadEngine().catch(() => {});
  try {
    if (!(await loadApplication()).start(faction, opponent, mapSize, seed)) menu.show();
  } catch { /* Reported by loadApplication. */ }
}

/** Snow and lights on the page, downloaded only when the festival is on. */
let dressed = false;
function dressPage() {
  if (dressed || !festival.active) return;
  dressed = true;
  import('./festival/look').then(({ mountFestivalLook }) => mountFestivalLook(menu.menu)).catch(() => { dressed = false; });
}
festival.subscribe(dressPage);
dressPage();

/** The first frame callback runs before the start screen is drawn, and the timer after it. */
function afterFirstPaint(run: () => void) { requestAnimationFrame(() => setTimeout(run)); }

/** Downloads everything a battle needs at once, so that a player who starts straight away waits less. */
function warmUp() {
  loadEngine().catch(() => {});
  loadApplication().then(app => app.warm()).catch(() => {});
}

if (pageOptions.benchmark) void loadApplication().then(app => app.startBenchmark());
else if (pageOptions.lab) void loadApplication().then(app => app.startDevelopmentMatch());
else if (pageOptions.editor) void loadApplication().then(app => { void app.openEditor(); return app.warm(); });
else if (!savesData()) afterFirstPaint(warmUp);
