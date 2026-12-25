import { scenarioSessionForState } from '../core/scenarios';
import type { FactionId, MapSize } from '../core/types';
import type { Biome } from '../core/world-types';
import { soundscape } from '../audio/soundscape';
import { savesData } from '../game/data-saver';
import { mountHud } from '../ui/Hud';
import { mountReplayBar } from '../ui/ReplayBar';
import type { SkirmishOptions } from '../ui/SkirmishOptions';
import { mountTouchControls } from '../ui/TouchControls';
import { mountWorldTools } from '../ui/WorldTools';
import { ActiveMatch } from './active-match';
import type { App } from './app';
import { BattleReports } from './battle-reports';
import { Benchmark } from './benchmark';
import { CosmeticLoadouts } from './cosmetic-loadouts';
import { launchDevelopmentMatch } from './development-match';
import { installDiagnostics, reportToDevelopmentServer } from './diagnostics';
import { createHudCallbacks } from './hud-callbacks';
import { LastStand } from './last-stand';
import { Launcher } from './launcher';
import { Modals } from './modals';
import { OnlineMatch } from './online-match';
import { PackageBadge } from './package-badge';
import { pageOptions } from './page-options';
import { PhotoControls } from './photo-controls';
import { ReplayControl } from './replay-control';
import { SaveControl } from './save-control';
import { mountSessionToolsHost } from './session-tools-host';
import { SkirmishSetup } from './skirmish-setup';
import { SpectatorCamera } from './spectator-camera';
import { mountAllyRequests, mountCampaign, mountCosmetics, mountDestinations, mountObjectives, mountSettingsLaunchers } from './toolbar-panels';

export interface ApplicationOptions extends Pick<App, 'root' | 'menu' | 'controls' | 'seedField'> {
  /** Holds the computer player's options. The team list goes below them. */
  setupHost: HTMLElement;
  aiOptions: SkirmishOptions;
  biome: () => Biome | undefined;
}

const UPDATE_INTERVAL_MS = 100;
/** A pause after the last faction change, so browsing does not download every faction's artwork. */
const ART_DELAY_MS = 600;

/**
 * Adds everything beyond the start screen: the match interface, saves, replays, missions and
 * online play. `src/main.ts` downloads this module once the start screen can be used.
 */
export function mountApplication({ setupHost, aiOptions, biome, ...page }: ApplicationOptions) {
  // Each part keeps `app` and reads the others from it later. See `App` for the rule.
  const app = { ...page } as App;
  const { root, menu } = app;
  app.shell = mountHud(menu);
  soundscape.install();
  soundscape.setStyle('menu');
  app.match = new ActiveMatch(app);
  app.modals = new Modals(app);
  app.launcher = new Launcher(app);
  app.replay = new ReplayControl(app);
  app.reports = new BattleReports(app);
  app.camera = new SpectatorCamera(app);
  app.saves = new SaveControl(app);
  app.online = new OnlineMatch(app);
  app.loadouts = new CosmeticLoadouts(app);
  app.hud = createHudCallbacks(app);
  if (pageOptions.benchmark) app.benchmark = new Benchmark(app);
  app.skirmish = new SkirmishSetup(app, setupHost, aiOptions, biome);
  app.stand = new LastStand(app);
  app.sessionTools = mountSessionToolsHost(app);
  mountSettingsLaunchers(app);
  app.campaign = mountCampaign(app);
  app.objectives = mountObjectives(app);
  const updateAllyRequests = mountAllyRequests(app);
  app.cosmetics = mountCosmetics(app);
  app.packages = new PackageBadge(app);
  const destinations = mountDestinations(app);
  app.photo = new PhotoControls(app);
  const worldTools = mountMatchWorldTools(app), replayBar = mountMatchReplayBar(app), touchControls = mountMatchTouchControls(app);
  installDiagnostics(app);
  if (pageOptions.qa) reportToDevelopmentServer(app);

  const { match, modals, replay, launcher } = app;
  function update() {
    if (document.hidden) return;
    const { scene, state, side } = match;
    match.refreshHud();
    updateAllyRequests();
    app.sessionTools.update(state, { side, paused: scene?.paused, replaySpectator: !!replay.player || !!scene?.readOnly, remoteMatch: !!app.online.connection });
    app.objectives.update();
    app.stand.update();
    destinations.update();
    app.campaign.update({ blocked: modals.hasOther('campaign'), photo: scene?.photoMode, polling: true });
    match.overlay?.update(state ? scenarioSessionForState(state) : null, !!scene?.photoMode, scene?.viewLevel ?? 0);
    app.cosmetics.update({ blocked: modals.blocks('cosmetics') });
    app.battlePanels?.update();
    worldTools.update();
    replayBar.update();
    touchControls.update();
  }
  setInterval(update, UPDATE_INTERVAL_MS);

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { app.benchmark?.noteHidden(); app.saves.autosave(true); }
    else if (!app.benchmark && !match.scene) void app.loadouts.refreshAccount();
  });
  window.addEventListener('pagehide', () => app.saves.autosave(true));
  if (!app.benchmark) void app.loadouts.refreshAccount();

  let artTimer: ReturnType<typeof setTimeout> | undefined;
  return {
    start: (faction: FactionId, opponent: FactionId, mapSize: MapSize, seed: number) => app.skirmish.start(faction, opponent, mapSize, seed),
    /** The computer player's options belong to the start screen, but the team list follows them. */
    setupChanged: () => app.skirmish.updateRoster(),
    openStand: () => app.stand.openMenu(),
    startBenchmark: () => app.benchmark?.run(),
    startDevelopmentMatch: () => launchDevelopmentMatch(app),
    openEditor: destinations.openEditor,
    /** Downloads the engine and the chosen factions' artwork ahead of the first battle. */
    async warm() {
      if (savesData()) return;
      menu.onSetupChange(() => { clearTimeout(artTimer); artTimer = setTimeout(() => void launcher.warmArt(), ART_DELAY_MS); });
      await launcher.warm();
    },
  };
}
export type Application = ReturnType<typeof mountApplication>;

function mountMatchWorldTools({ root, match, online, shell }: App) {
  return mountWorldTools(root, {
    phase: () => online.render?.worldPhase,
    state: () => match.scene?.state,
    side: () => match.side,
    level: () => match.scene?.viewLevel ?? 0,
    selected: () => match.selected,
    canCommand: () => !!match.scene?.canIssueCommands,
    command: command => match.command(command),
    setLevel: level => match.scene?.setViewLevel(level),
    select: ids => match.scene?.selectEntities(ids),
    center: point => match.scene?.centerOn(point.x, point.y),
    notice: shell.notice,
  });
}

function mountMatchTouchControls({ root, match, modals, online, sessionTools, shell }: App) {
  return mountTouchControls({
    root, toolbar: sessionTools.toolbar,
    scene: () => match.scene,
    canPause: () => !online.connection,
    notice: shell.notice, explain: shell.explain, hideTooltip: shell.hideTooltip,
    onDialog: (name, open) => modals.set(name, open),
  });
}

function mountMatchReplayBar({ root, replay, reports, camera, online, launcher, campaign, match, shell }: App) {
  return mountReplayBar(root, {
    status: () => match.scene?.photoMode ? null : replay.status(),
    setPlaying: playing => replay.setPlaying(playing),
    setSpeed: speed => replay.setSpeed(speed),
    seek: tick => replay.seek(tick),
    spectator: () => camera.status(),
    moments: () => reports.replayRecord,
    direct: (on, focus) => { if (on) camera.start(focus); else camera.stop(); replay.showBanner(focus); },
    nextBattle: () => { const battle = camera.nextBattle; if (battle) void replay.watchMoment({ tick: battle.start, x: battle.x, y: battle.y, level: battle.level }); },
    setView: view => {
      if (view === 'everyone') replay.setEveryone();
      else if (replay.player) replay.setPerspective(view);
      else void online.watchAs(view);
    },
    openReport: () => reports.open(),
    exit: () => { campaign.clear(); launcher.returnToMenu(); },
    onError: message => shell.notice(message),
  });
}
