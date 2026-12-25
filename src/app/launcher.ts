import type Phaser from 'phaser';
import type { GameState, Side } from '../core/types';
import type { ReplayArchive, ReplayPlayer } from '../core/replays';
import { MatchRecorder } from '../core/replays';
import { createScenario, scenarioSessionForState } from '../core/scenarios';
import type { SessionPlanning } from '../core/session-storage';
import { ArtPrefetcher, battleArtUrls } from '../game/ArtPrefetch';
import { festive } from '../game/SnowedScenery';
import { keepBufferOrder } from '../game/buffer-order';
import type { OnlineMatchConnection } from '../online/client';
import type { OnlineRenderState } from '../online/render-state';
import { standTitle } from '../ui/stand-text';
import type { ChronicleData } from '../report/chronicle';
import { awaitsBriefing } from './active-match';
import type { App } from './app';
import { mountBattlePanels } from './battle-panels';
import { loadEngine, loadManifest, loadedEngine, loadedManifest, type Engine } from './engine';

export interface LaunchRequest {
  state: GameState;
  /** The recording so far, when a save continues it. */
  history?: ReplayArchive;
  /** The record behind the battle report, up to this state. For a replay, of the whole recording. */
  chronicle?: ChronicleData;
  /** Opens the state as a replay. */
  playback?: ReplayPlayer;
  /** Opens the state as a view of a match on the server. */
  remote?: { connection: OnlineMatchConnection; render: OnlineRenderState };
  planning?: SessionPlanning;
  /** Why this state can be looked at but not played. */
  inspectionReason?: string;
  /** Shown once the battlefield is on screen. A mission briefing shows the campaign's own message instead. */
  message?: string;
  /** From `ActiveMatch.supersede`. A newer token cancels this launch. */
  token?: number;
}

const MAX_DENSITY = 2;

/** Moves between the start screen and a battle, one battle at a time. */
export class Launcher {
  private readonly art = new ArtPrefetcher();
  /** The previous battle, while Phaser still takes it down. */
  private retiring?: Phaser.Game;

  constructor(private readonly app: App) {}

  get busy() { return !!(this.app.match.game || this.retiring) || this.app.menu.loading; }

  launch(request: LaunchRequest): void {
    const { app } = this, { match } = app, token = request.token ?? match.token;
    if (!match.isCurrent(token)) { this.discard(request); return; }
    if (match.game || this.retiring) { this.retire(() => this.launch({ ...request, token })); return; }
    this.art.stop();
    const engine = loadedEngine(), side = this.viewSide(request);
    this.showLoading(request.state, side, !!request.remote);
    if (engine) { app.shell.setLoadingProgress(0); this.open(request, side, engine); return; }
    app.shell.setLoadingProgress(0, 'Loading game engine…');
    Promise.all([loadEngine(), loadManifest()]).then(() => this.launch({ ...request, token }), () => {
      this.discard(request);
      if (!match.isCurrent(token)) return;
      app.shell.showMenu();
      app.shell.notice('Could not load the game engine. Check your connection and try again.');
    });
  }

  /** Launches a mission from the editor or a community package. */
  launchScenario(definition: unknown, label?: string): GameState {
    const { app } = this, session = createScenario(definition);
    app.campaign.clear();
    app.match.supersede();
    this.launch({ state: session.state });
    app.shell.notice(label ?? session.definition.title);
    return session.state;
  }

  returnToMenu() {
    const { match, online, replay, shell, seedField, sessionTools } = this.app;
    match.supersede();
    online.close();
    match.recorder?.dispose();
    match.recorder = undefined;
    replay.close();
    this.app.reports.close();
    this.retire();
    shell.showMenu();
    seedField.offer();
    sessionTools.update(null);
  }

  /** Prepares the next battle while the player is still in the menu. */
  async warm() {
    await loadEngine();
    this.panels();
    await this.warmArt();
  }

  async warmArt() {
    const { menu } = this.app, manifest = await loadManifest();
    if (manifest && !this.busy) this.art.request(battleArtUrls(manifest, [menu.faction, menu.opponent], this.app.skirmish.land, festive()));
  }

  private panels() { return this.app.battlePanels ??= mountBattlePanels(this.app, loadedEngine()!.panels); }

  private discard({ remote, playback }: LaunchRequest) {
    remote?.connection.dispose();
    playback?.dispose();
  }

  private viewSide({ state, remote, playback }: LaunchRequest): Side {
    if (remote) return remote.render.localSide;
    if (playback) return this.app.replay.perspective;
    const human = state.controllers.indexOf('human');
    return Math.max(0, human >= 0 ? human : state.controllers.indexOf('external')) as Side;
  }

  private showLoading(state: GameState, side: Side, online: boolean) {
    const size = `${state.mapSize[0].toUpperCase()}${state.mapSize.slice(1)} map`;
    this.app.shell.showGame(state.players[side]?.faction ?? state.players[0].faction, {
      opponents: state.players.map(player => player.faction).filter((_, index) => index !== side),
      // An online match does not disclose its seed.
      place: state.scenario?.definition.title ?? standTitle(state.rules) ?? (online ? size : `${size} · seed ${state.seed}`),
      keyFor: action => this.app.hud.bindingLabel?.(action).replace('Period', '. (period)').replace('Left Shift / Right Shift', 'Shift'),
    });
  }

  private open(request: LaunchRequest, side: Side, { runtime }: Engine) {
    const { app } = this, { match, modals, replay, online, saves, campaign, shell } = app;
    const { state, playback, remote, inspectionReason, message } = request;
    const panels = this.panels(), briefing = !remote && awaitsBriefing(state);
    online.adopt(remote);
    panels.tactics.close();
    panels.faction.close();
    match.recorder?.dispose();
    replay.begin(playback);
    match.recorder = playback || remote || inspectionReason ? undefined : new MatchRecorder(state, request.history);
    saves.matchStarted(state);
    app.benchmark?.restart();
    // Phaser scales the canvas in CSS; use a physical-pixel game size and
    // matching camera zoom so high-DPI displays do not stretch a low-res buffer.
    const density = match.density = Math.min(MAX_DENSITY, Math.max(1, window.devicePixelRatio || 1));
    const scene = match.scene = new runtime.GameScene({
      state, controls: app.controls, viewSide: side, pixelDensity: density, prefetchedManifest: loadedManifest(),
      readOnly: !!playback || !!inspectionReason || remote?.render.role === 'spectator',
      simulationEnabled: !playback && !remote && !inspectionReason,
      remoteFrame: remote?.render,
      onCommand: (from, command) => !modals.active && match.dispatch(from, command),
      onSelection: ids => { if (match.scene) shell.update(match.scene.state, ids, app.hud); },
      onNotice: text => shell.notice(text),
      onLoadProgress: progress => shell.setLoadingProgress(progress),
      onReady: () => {
        shell.ready();
        if (briefing) match.refreshHud();
        replay.ready();
        app.camera.ready();
        if (match.scene && scenarioSessionForState(match.scene.state)) match.overlay = new runtime.ScenarioOverlay(match.scene, runtime.project);
        if (inspectionReason) shell.notice(inspectionReason);
        else if (message && !briefing) shell.notice(message);
      },
      onStep: () => { campaign.step(); this.updatePlanning(); saves.autosave(); },
      onPhotoMode: enabled => { app.photo.show(enabled); campaign.update({ photo: enabled }); this.updatePlanning(); },
      onPause: () => { if (match.scene) { replay.followScene(); match.refreshHud(); } },
      onActionSlot: slot => { shell.activateActionSlot(slot); },
      viewBounds: () => { const { top, bottom } = shell.battlefieldBounds(); return { top: top * density, bottom: bottom * density }; },
    });
    app.reports.begin({ previous: request.chronicle, replay: !!playback, remote: remote?.render });
    scene.inputBlocked = modals.blocksInput;
    scene.paused = !!playback || !!inspectionReason || modals.active || briefing;
    app.packages.update();
    app.loadouts.matchStarted();
    panels.planning.reset(state);
    if (request.planning && !panels.planning.restore(request.planning, state)) throw new Error('Saved construction planning could not be restored.');
    this.updatePlanning();
    this.createGame(runtime, density);
    match.refreshHud();
  }

  private updatePlanning() { this.app.battlePanels?.planning.update({ blocked: this.app.modals.blocks('planning') }); }

  private createGame({ Phaser }: Engine['runtime'], density: number) {
    const { match, benchmark } = this.app;
    const game = match.game = new Phaser.Game({
      type: Phaser.AUTO, parent: 'game-canvas', backgroundColor: '#14201e', roundPixels: false, transparent: false,
      scale: { mode: Phaser.Scale.FIT, width: Math.round(innerWidth * density), height: Math.round(innerHeight * density) },
      scene: [match.scene!],
      // src/game/TouchControl.ts reads fingers itself. Phaser would also treat them as a left mouse button.
      input: { touch: false },
      render: { antialias: true, antialiasGL: density === 1, pixelArt: false, smoothPixelArt: false, powerPreference: 'high-performance' },
      fps: { target: 144, smoothStep: false },
    });
    game.events.once(Phaser.Core.Events.READY, () => { if ('gl' in game.renderer) keepBufferOrder(game.renderer.gl); });
    let kept: { x: number; y: number; scrollX: number; scrollY: number } | undefined;
    const resize = () => {
      const camera = match.game === game ? match.scene?.cameras?.main : undefined;
      // The edge of the map can push the view aside in the new shape. A tablet that is turned back finds its old place.
      const place = camera && (kept && kept.scrollX === camera.scrollX && kept.scrollY === camera.scrollY ? kept : { x: camera.scrollX + camera.width / 2, y: camera.scrollY + camera.height / 2 });
      game.scale.setGameSize(Math.round(innerWidth * density), Math.round(innerHeight * density));
      if (!camera || !place) return;
      // Keep the same ground in the middle of the window.
      camera.setScroll(place.x - camera.width / 2, place.y - camera.height / 2);
      kept = { x: place.x, y: place.y, scrollX: camera.clampX(camera.scrollX), scrollY: camera.clampY(camera.scrollY) };
    };
    window.addEventListener('resize', resize);
    game.events.once(Phaser.Core.Events.DESTROY, () => window.removeEventListener('resize', resize));
    benchmark?.observe(game, Phaser);
  }

  /** Takes the current battle down. Phaser finishes that on its next frame, then calls `onDestroyed`. */
  private retire(onDestroyed?: () => void) {
    const { match, objectives, packages, replay, battlePanels } = this.app;
    battlePanels?.coach.reset();
    match.overlay?.destroy();
    match.overlay = undefined;
    objectives.close();
    if (this.retiring) { this.retiring.events.once('destroy', () => onDestroyed?.()); return; }
    const { game, scene } = match;
    if (scene && game) { scene.paused = true; scene.input.keyboard?.removeAllListeners('keydown'); }
    if (game) { match.game = undefined; match.scene = undefined; }
    packages.update();
    replay.sync();
    if (!game) { onDestroyed?.(); return; }
    this.retiring = game;
    game.events.once('destroy', () => { if (this.retiring === game) this.retiring = undefined; onDestroyed?.(); });
    game.destroy(true);
  }
}
