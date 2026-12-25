import { decodeSessionFile, createSessionFile, SaveRepository } from '../core/session-storage';
import type { SessionFile, SessionSnapshot } from '../core/session-storage';
import { snapshotGame } from '../core/saves';
import { replayRulesCompatible } from '../core/replays';
import type { MatchRecorder, ReplayArchive } from '../core/replays';
import type { GameState } from '../core/types';
import { errorText, type App } from './app';
import { BackgroundSave } from './background-save';
import { verifyArchive } from './replay-control';

/** Save files, imports and autosaves of local matches. */
export class SaveControl {
  readonly repository = new SaveRepository(localStorage);
  private readonly background = new BackgroundSave(this.repository);
  private lastAutosave = 0;
  /** Autosaves stop after one failure, so a full disk does not report itself every minute. */
  private autosaveFailed = false;

  constructor(private readonly app: App) {}

  matchStarted(state: GameState) {
    this.lastAutosave = state.time;
    this.autosaveFailed = false;
  }

  /** The recording of the current match or replay. */
  archive(): ReplayArchive {
    const { match, online, replay } = this.app;
    if (online.connection) throw new Error('Online replay exports are not available in this client yet.');
    if (replay.player) return replay.player.exportCurrent();
    if (!match.recorder || !match.scene) throw new Error('Start or load a match first.');
    return match.recorder.export();
  }

  /** The simulated state. A replay may have a view without fog on screen, which no recording matches. */
  get state(): GameState {
    const { match, replay } = this.app;
    if (!match.scene) throw new Error('Start or load a match first.');
    return replay.player?.state ?? match.scene.state;
  }

  file(): SessionFile {
    const { match, online, replay, battlePanels, campaign } = this.app;
    if (!match.scene) throw new Error('Start or load a match first.');
    if (online.connection) throw new Error('Online matches are saved by the server. Local save exports are available for local matches.');
    const archive = match.scene.readOnly && !replay.player ? undefined : this.archive();
    return createSessionFile(this.state, archive, battlePanels?.planning.snapshot() ?? undefined, campaign.snapshot());
  }

  setAutosave(settings: ReturnType<SaveRepository['getAutosave']>) {
    this.repository.setAutosave(settings);
    this.autosaveFailed = false;
    this.lastAutosave = this.app.match.scene?.state.time ?? 0;
  }

  /** Called after each step. `force` saves at once, because the page may be about to close. */
  autosave(force = false) {
    const { match, replay, benchmark } = this.app;
    if (!match.scene || !match.recorder || replay.player || benchmark || this.autosaveFailed) return;
    const { state } = match.scene;
    try {
      const settings = this.repository.getAutosave();
      if (!settings.enabled || !force && state.time - this.lastAutosave < settings.intervalSeconds) return;
      this.lastAutosave = state.time;
      if (force || !this.background.available) this.saveAtOnce();
      // The step that called this is over soon. Copying the match can wait for the picture.
      else if (!this.background.busy) setTimeout(() => this.saveInBackground(state));
    } catch (error) {
      this.stopAutosave(error);
    }
  }

  private saveAtOnce() {
    this.background.cancel();
    const file = this.file();
    this.app.replay.keepSave({ tick: file.game.state.tick, text: JSON.stringify({ save: file.game, archive: file.replay }) });
    this.repository.save('Autosave', file, true);
  }

  private saveInBackground(state: GameState) {
    const { match, replay } = this.app, current = () => match.scene?.state === state && !!match.recorder && !replay.player;
    // The match may have ended or closed since the step.
    if (!current()) return;
    try {
      const { tick } = state;
      this.background.save('Autosave', this.snapshot(state, match.recorder!), {
        done: text => { if (current()) replay.keepSave({ tick, text }); },
        failed: error => this.stopAutosave(error),
        unavailable: () => { if (current()) this.autosave(true); },
      });
    } catch (error) {
      this.stopAutosave(error);
    }
  }

  private snapshot(state: GameState, recorder: MatchRecorder): SessionSnapshot {
    const { battlePanels, campaign } = this.app;
    return { game: snapshotGame(state), recording: recorder.snapshot(), planning: battlePanels?.planning.snapshot() ?? undefined, scenarioProfile: campaign.snapshot() };
  }

  private stopAutosave(error: unknown) {
    this.autosaveFailed = true;
    this.app.shell.notice(`Autosave stopped: ${errorText(error, 'storage is unavailable')}`);
  }

  /** Opens a save. Its recording must replay without errors before the match changes. */
  async install(input: unknown) {
    const { match, campaign, launcher, shell } = this.app;
    const { file, state } = decodeSessionFile(input), token = match.supersede();
    // The campaign takes over with a message of its own, and its panel cannot open over this dialog.
    if (file.scenarioProfile && campaign.resume(file.scenarioProfile, () => this.app.sessionTools.close())) return;
    const oldHistory = file.replay && !replayRulesCompatible(file.replay);
    const verified = file.replay && !oldHistory ? await verifyArchive(file.replay) : undefined;
    if (!match.isCurrent(token)) throw new Error('Another match load replaced this request.');
    const inspectionReason = campaign.install(file.scenarioProfile, state) ?? undefined;
    launcher.launch({ state, history: verified?.archive, chronicle: verified?.chronicle, token, planning: file.planning, inspectionReason });
    if (oldHistory) shell.notice('Saved match loaded. Its replay uses older simulation rules; new replay history starts from this save.');
  }
}
