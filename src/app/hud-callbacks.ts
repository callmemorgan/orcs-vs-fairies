import { productionQueueKey, upgradeFor } from '../core/content-registry';
import type { Entity } from '../core/types';
import { displayBinding } from '../game/Controls';
import type { ControlAction } from '../game/Controls';
import type { HudCallbacks } from '../ui/Hud';
import { touchInput } from '../ui/touch-mode';
import { summarizeMatch } from '../ui/MatchResult';
import type { App } from './app';
import { loadedEngine } from './engine';
import { recordedAnalysis } from './session-tools-host';

/** What the HUD can read from the match and ask of it. */
export function createHudCallbacks(app: App): HudCallbacks {
  const { match, online, replay, root, shell } = app;
  const running = () => match.scene && !match.scene.paused ? match.scene : undefined;
  const ownBuilding = (matches: (entity: Entity) => boolean) => match.selected.find(id =>
    match.scene!.state.entities.some(entity => entity.id === id && entity.side === match.side && entity.kind === 'building' && matches(entity)));

  return {
    side: () => match.side,
    level: () => match.scene?.viewLevel ?? 0,
    isPaused: () => match.scene?.paused ?? false,
    isMuted: () => match.scene?.muted ?? false,
    isReplay: () => !!replay.player,
    showsAlerts: () => !replay.player || !replay.everyone,
    isInspection: () => !!replay.player || !!match.scene?.readOnly,
    canCommand: () => !!match.scene && !match.scene.readOnly && !match.scene.photoMode && !match.isEliminated && !match.isOver,
    canPause: () => !online.connection,
    showsSeed: () => !online.connection,
    missionNote: () => app.campaign?.message,
    resourceMemory: () => online.render?.resourceMemory,
    economyReserved: () => online.render?.economy?.recruits.length ?? match.scene?.state.economy?.recruits.filter(recruit => recruit.side === match.side).length ?? 0,
    cosmetics: () => match.scene?.getCosmetics(match.side) ?? {},
    groups: () => match.scene?.controlGroups() ?? {},
    bindingLabel: action => app.controls.bindingsFor(action as ControlAction).map(displayBinding).join(' / '),
    cameraCorners: () => {
      const camera = match.scene?.cameras?.main, engine = loadedEngine();
      if (!camera || !engine) return [];
      const { top, bottom } = shell.battlefieldBounds();
      return [[0, top], [innerWidth, top], [innerWidth, bottom], [0, bottom]].map(([x, y]) => {
        const point = camera.getWorldPoint(x * match.density, y * match.density);
        return engine.runtime.unproject(point.x, point.y);
      });
    },

    build: (role, definitionId) => {
      match.scene?.setBuildRole(role, definitionId);
      // By touch, the bar with the Build here button says it.
      if (!touchInput.active) shell.notice(role === 'wall' ? 'Drag to draw a wall, or click for one segment. Hold Shift to add more lines.' : 'Choose a clear location on explored ground. Right-click to cancel.');
    },
    train: (role, definitionId) => {
      if (!match.scene) return;
      const id = ownBuilding(entity => entity.role === (role === 'worker' ? 'hq' : 'barracks'));
      if (id === undefined || !match.command({ type: 'train', id, role, definitionId })) shell.notice('Cannot recruit: check resources, population, and production building.');
      else match.refreshHud();
    },
    cancelTrain: (id, index, expectedQueue) => {
      const producer = running()?.state.entities.find(entity => entity.id === id);
      if (!producer || productionQueueKey(producer) !== expectedQueue || !match.command({ type: 'cancelTrain', id, index })) return;
      match.refreshHud();
      shell.notice('Recruitment canceled. Resources refunded.');
    },
    research: (upgrade, building) => {
      const scene = running();
      if (!scene) return;
      const id = building ?? ownBuilding(entity => entity.role === upgradeFor(scene.state, match.side, upgrade).building);
      if (id === undefined || !match.command({ type: 'research', id, upgrade })) shell.notice('Cannot research: check resources and the production building.');
    },
    toggleGate: () => {
      const scene = running();
      if (!scene) return;
      const gates = scene.state.entities.filter(entity => scene.selected.includes(entity.id) && entity.side === match.side && entity.role === 'gate' && entity.hp > 0 && entity.progress === 1);
      const barring = gates.some(gate => !gate.gateBarred), ids = gates.filter(gate => !gate.gateBarred === barring).map(gate => gate.id);
      if (!match.command({ type: 'toggleGate', ids })) shell.notice('Clear the doorway before you bar the gate.');
      match.refreshHud();
    },
    clearRally: () => { if (running() && match.command({ type: 'clearRally', ids: match.selected })) match.refreshHud(); },
    command: command => match.command(command),
    engineerBuild: kind => { match.scene?.beginEngineerBuild(kind); },
    fieldRepair: () => { match.scene?.beginFieldRepair(); },
    ability: () => { if (match.scene && !match.scene.useAbility()) shell.notice('No selected ability is ready or has an eligible target.'); },
    hold: () => { match.scene?.holdPosition(); },
    attackMove: () => match.scene?.beginAttackMove(),
    stop: () => { match.command({ type: 'stop', ids: match.selected }); },
    select: ids => match.scene?.selectEntities(ids),
    recallGroup: group => match.scene?.recallGroup(group),
    center: (x, y, level) => {
      if (level !== undefined) match.scene?.setViewLevel(level);
      match.scene?.centerOn(x, y);
    },
    orderOnMap: (x, y, secondary, queued) => match.scene?.orderOnMap(x, y, secondary, queued) ?? false,

    pause: () => { match.scene?.togglePause(); },
    toggleMuted: () => match.scene?.toggleMuted(),
    restart: () => { app.campaign.clear(); app.launcher.returnToMenu(); },
    outcome: () => app.stand.outcome(),
    rematch: () => match.scene && (app.skirmish.rematch(match.scene.state) ?? app.stand.again(match.scene.state)),
    watchReplay: () => match.scene && match.recorder && !match.recorder.failure ? () => replay.watchRecording() : undefined,
    matchResult: () => match.scene && match.recorder ? summarizeMatch(recordedAnalysis(app), match.side) : [],
    showReport: host => { void app.reports.show(host); },
    // The result of this match, even if a recording from other rules is still open.
    openAnalysis: () => { replay.recorded = undefined; root.querySelector<HTMLButtonElement>('[data-session-tool="analysis"]')?.click(); },
  };
}
