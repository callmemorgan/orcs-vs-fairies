import { factionFor, upgradeFor } from '../core/content-registry';
import type { AnalysisSample, ArmySample, TechnologyTiming } from '../core/replays';
import { createBugReport } from '../core/session-storage';
import type { Side, UpgradeId } from '../core/types';
import { CONTROL_ACTIONS, controlGroup, displayBinding, parseDisplayedBinding } from '../game/Controls';
import type { ControlAction } from '../game/Controls';
import { GAMEPAD_HELP } from '../game/Gamepad';
import { mountSessionTools } from '../ui/SessionTools';
import type { SessionAnalysis } from '../ui/SessionTools';
import type { App } from './app';

declare const __OVF_BUILD_ID__: string;

const groupNames = [...new Set(CONTROL_ACTIONS.map(action => controlGroup(action.id)))];
const actionsByGroup = groupNames.flatMap(group => CONTROL_ACTIONS.filter(action => controlGroup(action.id) === group));

/** Connects the saves, replay, analysis, production, controls and bug report pages to the running match. */
export function mountSessionToolsHost(app: App) {
  const { root, match, modals, replay, saves, controls } = app;
  const requireStored = (result: { ok: boolean; error?: string }) => {
    if (!result.ok) throw new Error(result.error);
    if (controls.persistenceError) throw new Error(controls.persistenceError);
  };
  const keysOf = (action: ControlAction) => controls.bindingsFor(action).map(displayBinding).join(' or ');
  return mountSessionTools(root, {
    listSaves: () => saves.repository.list().map(save => ({ id: save.id, name: save.name, savedAt: save.updatedAt, autosave: save.autosave })),
    save: name => { saves.repository.save(name, saves.file()); },
    load: id => saves.install(saves.repository.load(id).file),
    deleteSave: id => saves.repository.delete(id),
    importSave: input => saves.install(input),
    exportSave: () => saves.file(),
    getAutosave: () => saves.repository.getAutosave(),
    setAutosave: settings => saves.setAutosave(settings),

    getReplay: () => replay.status(),
    importReplay: input => replay.import(input),
    exportReplay: () => replay.player?.archive ?? saves.archive(),
    seekReplay: tick => replay.seek(tick),
    setReplayPlaying: playing => replay.setPlaying(playing),
    setReplaySpeed: speed => replay.setSpeed(speed),
    setReplayPerspective: side => replay.setPerspective(side),
    getAnalysis: () => currentAnalysis(app),

    train: (id, role, definitionId) => match.dispatchProduction({ type: 'train', id, role, definitionId }),
    cancelTrain: (id, index, expected) => match.dispatchProduction({ type: 'cancelTrain', id, index }, expected),
    reorderTrain: (id, from, to, expected) => match.dispatchProduction({ type: 'reorderTrain', id, from, to }, expected),
    selectBuilding: id => {
      match.scene?.selectEntities([id]);
      const building = match.scene?.state.entities.find(entity => entity.id === id);
      if (building) match.scene?.centerOn(building.x, building.y);
    },

    getBindings: () => actionsByGroup.map(action => ({ action: action.id, label: action.label, group: controlGroup(action.id), key: keysOf(action.id) })),
    getBindingProfiles: () => controls.profiles,
    getEdgeScroll: () => controls.edgeScroll,
    setEdgeScroll: enabled => controls.setEdgeScroll(enabled),
    setBinding: (action, text) => {
      const keys = text.split(/\s+or\s+/).map(parseDisplayedBinding);
      if (keys.some(key => !key)) throw new Error('Choose a valid key combination.');
      requireStored(controls.setBinding(action as ControlAction, keys as string[]));
    },
    saveBindingProfile: name => requireStored(controls.saveProfile(name)),
    loadBindingProfile: name => controls.selectProfile(name),
    resetBindings: () => controls.resetDefaults(),
    getGamepadHelp: () => GAMEPAD_HELP,

    photoExitHint: () => `Press ${keysOf('cancel') || 'Photo mode'} or Select / View to leave photo mode.`,
    photo: () => { match.scene?.setPhotoMode(!match.scene.photoMode); },
    bugReport: description => {
      if (!match.scene) throw new Error('Start or load a match first.');
      return createBugReport(description, match.scene.state, saves.archive(), {
        renderDensity: match.density, viewport: { width: innerWidth, height: innerHeight },
        fps: match.game?.loop.actualFps, art: match.scene.artStatus, userAgent: navigator.userAgent,
      }, __OVF_BUILD_ID__, app.battlePanels?.planning.snapshot() ?? undefined);
    },
    onModal: open => modals.set('session', open),
  });
}

/** The recorded statistics, or null while they would reveal the opponent. */
function currentAnalysis(app: App): SessionAnalysis | null {
  const { match, replay } = app;
  if (replay.player) {
    const { analysis, technologies } = replay.player.archive;
    return analysisView(app, analysis, replay.complete, technologies);
  }
  if (!match.scene || !match.recorder || match.scene.state.winner === null && !match.scene.state.draw) return null;
  return recordedAnalysis(app);
}

export const recordedAnalysis = (app: App): SessionAnalysis =>
  analysisView(app, app.match.recorder!.analysis, true, app.match.recorder!.technologyTimings);

function analysisView({ match }: App, samples: AnalysisSample[], complete: boolean, timings: TechnologyTiming[]): SessionAnalysis {
  const upgradeName = (timing: TechnologyTiming) => {
    try { return upgradeFor(match.scene!.state, timing.side, timing.upgrade as UpgradeId).name; } catch { return timing.upgrade; }
  };
  const player = (sample: ArmySample) => ({
    wood: sample.wood, ore: sample.ore, crystal: sample.crystal, army: sample.units, losses: sample.losses, gathered: sample.gathered,
    buildings: sample.buildings, armyValue: sample.armyValue, buildingLosses: sample.buildingLosses, lostValue: sample.lostValue,
  });
  return {
    complete,
    samples: samples.map(sample => ({ tick: sample.tick, time: sample.time, players: sample.players.map(player) })),
    technologies: timings.map(timing => ({ side: timing.side, tick: timing.tick, time: timing.time, name: upgradeName(timing) })),
    playerNames: match.scene?.state.players.map((_, side) => factionFor(match.scene!.state, side as Side).name),
  };
}
