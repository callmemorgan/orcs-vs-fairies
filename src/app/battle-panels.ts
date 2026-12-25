import { observeEconomy } from '../core/economy';
import { PlayerView } from '../core/observation';
import { isGameOver, isVisible, issueCommand } from '../core/simulation';
import type { GameState, Side } from '../core/types';
import type { App } from './app';
import type { Engine } from './engine';

type PanelModule = Engine['panels'];
export type BattlePanels = ReturnType<typeof mountBattlePanels>;

/** Mounts the panels that only make sense during a match. They arrive with the engine. */
export function mountBattlePanels(app: App, module: PanelModule) {
  const { root, match, modals } = app, toolbar = app.sessionTools.toolbar;
  const orders = {
    toolbar,
    state: () => match.state,
    selected: () => match.selected,
    side: () => match.side,
    enabled: () => match.scene?.canIssueCommands ?? false,
  };
  const tactics = module.mountTacticsTools(root, { ...orders, command: command => match.command(command) });
  const faction = module.mountFactionTools(root, { ...orders, command: command => match.command(command), coreCommand: command => match.command(command) });
  root.querySelector('[data-tactics-launch]')!.addEventListener('click', () => faction.close());
  root.querySelector('[data-faction-launch]')!.addEventListener('click', () => tactics.close());
  const planning = mountPlanning(app, module), coach = mountCoach(app, module), economy = mountEconomy(app, module);
  return {
    tactics, faction, planning, coach, economy,
    update() {
      planning.update({ blocked: modals.blocks('planning') });
      tactics.update();
      faction.update();
      coach.update();
      economy.update({ side: match.side, readOnly: !!app.replay.player || !!match.scene?.readOnly, blocked: modals.blocks('economy') });
    },
  };
}

function mountPlanning(app: App, module: PanelModule) {
  const { root, match, modals, online, replay } = app;
  return module.mountPlanningSession(root, {
    toolbar: app.sessionTools.toolbar,
    getState: () => match.state,
    getSide: () => match.side,
    canEdit: (side, context) => {
      const { scene } = match;
      if (!scene || scene.readOnly || replay.player || online.connection) return false;
      if (match.isOver || scene.state.eliminated[side] || side !== match.side || modals.blocks('planning')) return false;
      return context === 'dialog' || !scene.paused && !modals.active;
    },
    dispatch: (side, command) => !!match.scene && !online.connection && !replay.player && issueCommand(match.scene.state, side, command),
    selectedWorkerIds: () => match.selected,
    onVisibility: open => modals.set('planning', open),
    beginPlacement: (role, point, cancel) => {
      if (!match.scene) throw new Error('Start a match before planning construction.');
      return match.scene.beginBlueprintPlacement(role, point, cancel);
    },
    setBlueprints: (items, side) => match.scene?.setBlueprints(items, side),
  });
}

/** The coach looks at the match once each game second, and only through the player's own view. */
function mountCoach(app: App, module: PanelModule) {
  const { match, modals, online, replay } = app;
  let state: GameState | undefined, side: Side = 0, view = new PlayerView(0), observedAt = -Infinity;
  const panel = module.mountPracticeCoach(app.root, {
    firstMatchGuide: () => !match.scene?.state.scenario && !match.scene?.state.rules?.stand,
    focus: (ids, point) => {
      const { scene } = match;
      if (!scene || online.connection || replay.player || modals.active || scene.photoMode) return;
      scene.selectEntities(ids.filter(id => scene.state.entities.some(entity => entity.id === id && entity.side === match.side && entity.hp > 0)));
      if (point && scene.cameras?.main) scene.centerOn(point.x, point.y);
    },
  });
  function reset() {
    panel.update(null);
    state = undefined;
    observedAt = -Infinity;
  }
  function update() {
    const { scene } = match;
    if (!scene || app.benchmark || online.connection || replay.player || scene.readOnly || scene.state.controllers[match.side] !== 'human' || isGameOver(scene.state)) {
      if (state) reset();
      return;
    }
    if (state !== scene.state || side !== match.side) {
      reset();
      state = scene.state;
      side = match.side;
      view = new PlayerView(side);
    }
    if (state.time - observedAt < 1) return;
    observedAt = state.time;
    panel.update(view.observe(state));
  }
  return { reset, update };
}

function mountEconomy(app: App, module: PanelModule) {
  const { match, modals, online } = app;
  let resources = new PlayerView(0);
  return module.mountEconomyTools(app.root, {
    toolbar: app.sessionTools.toolbar,
    getGame: () => match.state,
    getView: () => {
      if (!match.scene) return null;
      return online.render?.economy ?? observeEconomy(match.scene.state, match.side, { visible: (state, side, point) => isVisible(state, side, point.x, point.y, point.level ?? 0) });
    },
    knownResources: () => {
      if (!match.scene) return [];
      if (online.render) return online.render.resourceMemory;
      if (resources.side !== match.side) resources = new PlayerView(match.side);
      return resources.resourcesFor(match.scene.state);
    },
    selectedIds: () => match.selected,
    submit: command => !modals.blocks('economy') && match.dispatch(match.side, command),
    onModal: open => modals.set('economy', open),
  });
}
