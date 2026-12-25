import { alliedAiStatus } from '../core/simulation';
import { factionFor } from '../core/content-registry';
import type { GameState, Side } from '../core/types';
import { mountCosmeticTools } from '../ui/CosmeticTools';
import { mountLazyPanel } from '../ui/LazyPanel';
import { mountObjectivePanel } from '../ui/ObjectivePanel';
import { ScenarioCampaignHost } from '../ui/ScenarioCampaignHost';
import { mountTeamAITools } from '../ui/TeamAITools';
import type { App } from './app';

export function mountSettingsLaunchers(app: App) {
  for (const [name, open] of [['Display settings', () => app.shell.openDisplaySettings()], ['Sound settings', () => app.shell.openSoundSettings()]] as const) {
    const launcher = document.createElement('button');
    launcher.type = 'button';
    launcher.textContent = name;
    launcher.onclick = open;
    app.sessionTools.toolbar.append(launcher);
  }
}

export function mountCampaign(app: App) {
  const { root, match, launcher, modals, loadouts, replay, shell } = app;
  return new ScenarioCampaignHost(root, app.sessionTools.toolbar, {
    state: () => match.state,
    launch: (session, inspectionReason, message) => { match.supersede(); launcher.launch({ state: session.state, inspectionReason, message }); },
    menu: () => launcher.returnToMenu(),
    select: ids => match.scene?.selectEntities(ids),
    center: (x, y) => match.scene?.centerOn(x, y),
    notice: shell.notice,
    visibility: open => modals.set('campaign', open),
    inspection: () => replay.player ? 'Replay inspection is read-only.' : null,
    claimCampaignVictory: (missionId, profile) => loadouts.claimCampaignVictory(missionId, profile),
  });
}

export function mountObjectives(app: App) {
  const { root, match, modals } = app;
  const canSubmit = () => {
    const { scene } = match;
    return !!scene && !scene.paused && !scene.readOnly && !scene.photoMode && !modals.active && !match.isOver && !match.isEliminated;
  };
  return mountObjectivePanel(root, {
    toolbar: app.sessionTools.toolbar,
    getState: () => match.scene?.state,
    getObservation: () => match.scene?.objectiveObservation,
    getClosedSummary: () => {
      const { scene } = match;
      if (!scene) return null;
      return scene.remote ? scene.objectiveObservation : { rules: scene.state.rules, draft: scene.state.draft };
    },
    getContent: () => match.scene?.state.content,
    side: () => match.side,
    blocked: () => !!match.scene?.photoMode || modals.active,
    onVisibility: open => modals.setObjectives(open),
    canSubmit,
    submit: command => canSubmit() && match.dispatch(match.side, command),
  });
}

export function mountCosmetics(app: App) {
  const { root, match, menu, modals, loadouts } = app;
  return mountCosmeticTools(root, {
    api: loadouts.api,
    toolbar: app.sessionTools.toolbar,
    isBlocked: () => modals.blocks('cosmetics'),
    getFaction: () => match.scene?.state.players[match.side].faction ?? menu.faction,
    onVisibility: open => modals.set('cosmetics', open),
    onEquipment: (faction, loadout, accountId) => loadouts.setOwn(faction, loadout, accountId),
    onProfile: (_profile, account) => loadouts.profileChanged(account),
  });
}

const SURFACE_LEVELS = Object.freeze([{ id: 0, name: 'Surface' }]);
const EMPTY = Object.freeze([]);

/** Requests to computer allies. Returns the function that keeps the panel current. */
export function mountAllyRequests(app: App): () => void {
  const { root, match, modals, online, replay, shell } = app, source = 'team-ai';
  const blocked = () => {
    const { scene } = match;
    if (!scene || replay.player || scene.readOnly || scene.photoMode || match.isEliminated || match.isOver || modals.hasOther(source)) return true;
    return scene.paused && (!modals.isOpen(source) || modals.pausedBefore);
  };
  const tools = mountTeamAITools(root, {
    toolbar: app.sessionTools.toolbar,
    command: command => !blocked() && match.dispatch(match.side, command),
    notice: shell.notice,
    onVisibility: open => modals.set(source, open),
  });
  const hasAlly = (state: GameState, side: Side) => state.teams.some((team, other) => other !== side && team === state.teams[side]);

  return () => {
    const { state, side } = match, isBlocked = blocked();
    if (!state || !online.render && !hasAlly(state, side)) {
      tools.update({ side, allies: EMPTY, directives: EMPTY, width: state?.width ?? 1, height: state?.height ?? 1, levels: SURFACE_LEVELS, enabled: false }, { blocked: isBlocked });
      return;
    }
    const view = online.render ? online.render.alliedAi : alliedAiStatus(state, side);
    const own = state.entities.filter(entity => entity.side === side && entity.hp > 0);
    const target = own.find(entity => match.selected.includes(entity.id)) ?? own.find(entity => entity.role === 'hq');
    tools.update({
      side,
      allies: (view?.allies ?? []).map(ally => ({ side: ally.side, name: `Player ${ally.side + 1} · ${factionFor(state, ally.side).name}` })),
      directives: view?.directives ?? [],
      width: state.width, height: state.height,
      levels: state.world?.levels.map(level => ({ id: level.id, name: level.title })) ?? SURFACE_LEVELS,
      enabled: !isBlocked,
      ...(target ? { destination: { x: target.x, y: target.y, ...(target.level === undefined ? {} : { level: target.level }) } } : {}),
    }, { blocked: isBlocked });
  };
}

/** Destinations that download when they are first opened. */
export function mountDestinations(app: App) {
  const { root, launcher, match, modals, online, packages, replay, skirmish } = app;
  const shared = { toolbar: app.sessionTools.toolbar, onError: (message: string) => app.shell.notice(message) };
  const competitions = mountLazyPanel({
    ...shared,
    launchers: [{ label: 'Competitions', className: 'competition-open small-button', attributes: { 'aria-expanded': 'false' } }],
    mount: async toolbar => (await import('../ui/CompetitionTools')).mountCompetitionTools(root, {
      toolbar,
      isBlocked: () => modals.blocks('competition'),
      onJoinMatch: request => online.join(request),
      onVisibility: open => modals.set('competition', open),
    }),
  });
  mountLazyPanel({
    ...shared,
    launchers: [{ label: 'Online', className: 'online-open small-button' }],
    mount: async toolbar => (await import('../ui/OnlineLobby')).mountOnlineLobby(root, {
      api: online.api, toolbar,
      onJoinMatch: request => online.join(request),
      onVisibility: open => modals.set('online', open),
      onAccount: account => app.loadouts.accountChanged(account),
      surrender: () => online.surrender,
    }),
  });
  const tournaments = mountLazyPanel({
    ...shared,
    launchers: [{ label: 'Tournaments', attributes: { 'data-tournament-tool': 'dashboard', 'aria-haspopup': 'dialog', 'aria-expanded': 'false' } }],
    mount: async toolbar => {
      const [{ mountTournamentDashboard }, { createTournamentDashboardSource }] = await Promise.all([import('../ui/TournamentDashboard'), import('../tournament/client')]);
      return mountTournamentDashboard(root, {
        source: createTournamentDashboardSource(), toolbar,
        onReplay: input => replay.import(input),
        onVisibility: open => modals.set('tournament', open),
      });
    },
  });
  const creators = mountLazyPanel({
    ...shared,
    launchers: [{ label: 'Map and scenario editor', className: 'editor-entry' }, { label: 'Community packages', className: 'community-entry' }],
    mount: async toolbar => (await import('../ui/CreatorPanels')).mountCreatorPanels(root, {
      toolbar,
      blocked: source => modals.blocks(source),
      onOpen: (panel, open) => modals.set(panel, open),
      localMods: () => skirmish.installedContent(),
      opponentAi: () => skirmish.opponentAi,
      launchMatch: (state, identity) => {
        app.campaign.clear();
        packages.remember(state, identity);
        match.supersede();
        launcher.launch({ state });
      },
      launchScenario: (definition, identity) => packages.remember(launcher.launchScenario(definition, identity.label), identity),
    }),
  });
  return {
    openEditor: () => creators.open(),
    update() {
      tournaments.update({ blocked: modals.blocks('tournament') });
      competitions.update({ blocked: modals.blocks('competition') });
    },
  };
}
