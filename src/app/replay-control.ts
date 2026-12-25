import { factionFor } from '../core/content-registry';
import { readRecordedBattle, recordedOpening, type RecordedBattle } from '../core/recorded-battle';
import { ReplayPlayer, decodeReplay, replayRulesCompatible } from '../core/replays';
import type { ReplayArchive } from '../core/replays';
import type { SaveEnvelope } from '../core/saves';
import { isGameOver } from '../core/simulation';
import type { GameState, Side } from '../core/types';
import { fogKey, levelOf } from '../core/world-map';
import { EveryoneView } from '../game/EveryoneView';
import type GameScene from '../game/GameScene';
import { Chronicle, type ChronicleData } from '../report/chronicle';
import type { ReplaySpeed, SessionReplayStatus } from '../ui/SessionTools';
import type { ReplayMoment } from './battle-reports';
import { errorText, type App } from './app';

export const REPLAY_SPEEDS: readonly ReplaySpeed[] = [.25, .5, 1, 2, 4, 8];
const TICKS_PER_SECOND = 20;
/** Ticks simulated between two chances for the page to respond. */
const BATCH = 100;
/** Playback gives the page its turn after this many milliseconds, and catches up in the next. */
const STEP_BUDGET = 12;
/** Saves kept from the running match, so its replay can jump without playing everything before. */
const KEPT_SAVES = 10;
/** A jump to a moment starts this many ticks earlier, to see it coming. */
const LEAD_IN = 3 * TICKS_PER_SECOND;
const pause = () => new Promise<void>(resolve => setTimeout(resolve, 0));

/** An autosave as text, `{ save, archive }`, which is only read when the match is watched again. */
export interface KeptSave { tick: number; text: string }
export interface VerifiedArchive { archive: ReplayArchive; player: ReplayPlayer; complete: boolean; chronicle: ChronicleData }

/** Simulates a whole recording and fails if it does not match its checksums. This also rebuilds its battle report. */
export async function verifyArchive(archive: ReplayArchive): Promise<VerifiedArchive> {
  const player = new ReplayPlayer(archive), chronicle = new Chronicle(player.state);
  try {
    while (!player.finished) { player.advance(BATCH); await pause(); }
    player.archive.analysis = player.analysis;
    player.archive.technologies = player.technologyTimings;
    return { archive: player.archive, player, complete: isGameOver(player.state), chronicle: chronicle.export() };
  } finally {
    chronicle.dispose();
    player.dispose();
  }
}

/** Plays a recorded match in the battle scene. */
export class ReplayControl {
  player?: ReplayPlayer;
  playing = false;
  speed: ReplaySpeed = 1;
  perspective: Side = 0;
  /** Shows the whole map instead of one player's view. */
  everyone = true;
  /** The recording reaches the end of its match. */
  complete = false;
  private playWhenReady: ReplayMoment | true | false = false;
  /** The battlefield has loaded and can be redrawn. */
  private shown = false;
  private everyoneView = new EveryoneView();
  private saves: KeptSave[] = [];
  /** A recording from other rules. It is described, not played, so the battle on screen goes on. */
  recorded?: { battle: RecordedBattle; archive: ReplayArchive };
  private pendingTicks = 0;
  /** How much of a jump is done, from 0 to 1. */
  private jump?: number;
  private clock = performance.now();
  private timer?: ReturnType<typeof setInterval>;

  constructor(private readonly app: App) {}

  /** Takes over the recording that the launcher opens, or none for any other match. */
  begin(player: ReplayPlayer | undefined) {
    this.player?.dispose();
    this.recorded = undefined;
    this.player = player;
    this.shown = false;
    this.playing = false;
    this.pendingTicks = 0;
    if (!player) this.saves = [];
    this.sync();
  }

  /** The state to draw: the replayed one, or the same without fog. */
  view(state: GameState): GameState { return this.everyone ? this.everyoneView.of(state) : state; }

  /** Remembers an autosave of the running match. Keeps them spread over the whole match. */
  keepSave(save: KeptSave) {
    const { saves } = this;
    saves.push(save);
    if (saves.length <= KEPT_SAVES) return;
    const gap = (index: number) => saves[index + 1].tick - (saves[index - 1]?.tick ?? 0);
    let closest = 0;
    for (let index = 1; index < saves.length - 1; index++) if (gap(index) < gap(closest)) closest = index;
    saves.splice(closest, 1);
  }

  close() { this.begin(undefined); }

  /** Called when the battlefield is on screen. */
  ready() {
    const { scene } = this.app.match, start = this.playWhenReady;
    this.shown = true;
    if (scene && this.player) scene.playback = () => this.progress();
    this.playWhenReady = false;
    if (!start || !this.player || !scene) return;
    if (start !== true) { void this.watchMoment(start); return; }
    this.playing = true;
    scene.paused = this.app.modals.active;
    this.sync();
    this.app.shell.notice('Playing your battle from the start. The bar at the top changes speed or jumps ahead.');
  }

  status(): SessionReplayStatus | null {
    const { player } = this, { scene } = this.app.match;
    if (!player || !scene) return null;
    return {
      initialTick: player.archive.initial.state.tick, tick: player.state.tick, totalTicks: player.archive.finalTick,
      playing: this.playing && !player.finished, speed: this.speed, perspective: this.perspective, everyone: this.everyone, jump: this.jump,
      roster: scene.state.players.map((_, side) => ({ id: side as Side, name: factionFor(scene.state, side as Side).name })),
    };
  }

  /** This page recorded the match, so it needs no second verification before playback. */
  watchRecording(from?: ReplayMoment) {
    const { match, campaign, launcher, reports, shell } = this.app;
    if (!match.recorder || !match.scene) return;
    try {
      const perspective = match.side, player = new ReplayPlayer(match.recorder.export()), chronicle = reports.export();
      for (const kept of this.saves) {
        const { save, archive } = JSON.parse(kept.text) as { save: SaveEnvelope; archive: ReplayArchive };
        player.addCheckpoint(save, archive);
      }
      match.supersede();
      campaign.clear();
      this.perspective = perspective;
      this.complete = true;
      launcher.launch({ state: this.view(player.state), playback: player, chronicle });
      this.playWhenReady = from ?? true;
    } catch (error) {
      shell.notice(errorText(error, 'The replay could not be opened.'));
    }
  }

  async import(input: unknown) {
    const { match, campaign, launcher } = this.app;
    const source = decodeReplay(input), token = match.supersede();
    this.recorded = undefined;
    if (!replayRulesCompatible(source)) { this.recorded = { battle: readRecordedBattle(source), archive: source }; return; }
    const verified = await verifyArchive(source);
    if (!match.isCurrent(token)) throw new Error('Another replay load replaced this request.');
    const player = verified.player.forkForSeek(source.initial.state.tick);
    campaign.clear();
    this.perspective = 0;
    this.complete = verified.complete;
    launcher.launch({ state: this.view(player.state), playback: player, chronicle: verified.chronicle });
  }

  /** Plays from shortly before a moment, with the camera on it. Opens the replay first if the match has just ended. */
  async watchMoment(moment: ReplayMoment) {
    const { match, shell, camera } = this.app, { player } = this;
    if (!player) { this.watchRecording(moment); return; }
    try {
      await this.seek(Math.max(player.archive.initial.state.tick, moment.tick - LEAD_IN));
      if (!match.scene) return;
      if (moment.x !== undefined && moment.y !== undefined) {
        match.scene.setViewLevel(moment.level ?? 0);
        match.scene.centerOn(moment.x, moment.y);
        camera.hold(moment.x, moment.y, moment.level ?? 0);
      }
      if (!this.player!.finished) this.setPlaying(true);
    } catch (error) {
      if (this.player && !this.player.finished) shell.notice(errorText(error, 'The replay could not jump there.'));
    }
  }

  /** Starts a new match from the opening of a recording that cannot be played back. */
  playOpening() {
    const { match, campaign, launcher } = this.app;
    if (!this.recorded?.battle.playable) throw new Error('This recording has no opening to play from.');
    const state = recordedOpening(this.recorded.archive);
    campaign.clear();
    match.supersede();
    launcher.launch({ state, message: 'A new match from the start of the recorded battle.' });
  }

  async seek(tick: number) {
    const { match, modals } = this.app, target = this.player;
    if (!target || !match.scene) throw new Error('Import a replay first.');
    if (!Number.isSafeInteger(tick) || tick < target.archive.initial.state.tick || tick > target.archive.finalTick) throw new Error('Seek tick is outside this replay.');
    const token = match.supersede();
    this.playing = false;
    match.scene.paused = true;
    const candidate = target.forkForSeek(tick), from = candidate.state.tick;
    try {
      while (candidate.state.tick < tick) {
        candidate.advance(Math.min(BATCH, tick - candidate.state.tick));
        this.jump = (candidate.state.tick - from) / (tick - from);
        await pause();
        if (!match.isCurrent(token)) throw new Error('Replay seek was replaced by another request.');
      }
    } catch (error) {
      candidate.dispose();
      throw error;
    } finally {
      if (match.isCurrent(token)) this.jump = undefined;
    }
    if (!match.scene || this.player !== target) { candidate.dispose(); throw new Error('Replay is no longer active.'); }
    target.dispose();
    this.player = candidate;
    this.show(match.scene, this.view(candidate.state));
    this.app.camera.jumped();
    match.scene.paused = true;
    match.scene.inputBlocked = modals.blocksInput;
    this.pendingTicks = 0;
    this.sync();
  }

  /** Puts another time on screen. The viewer keeps looking at the same place. */
  private show(scene: GameScene, state: GameState) {
    // While the artwork loads there is nothing to redraw. The scene starts with whatever state it has then.
    if (!this.shown) { scene.state = state; return; }
    const { viewLevel } = scene, { scrollX, scrollY } = scene.cameras.main;
    scene.restart(state);
    scene.setViewLevel(viewLevel);
    scene.cameras.main.setScroll(scrollX, scrollY);
  }

  setPlaying(playing: boolean) {
    const { match, modals } = this.app;
    if (!this.player || !match.scene) throw new Error('Import a replay first.');
    if (playing && this.player.finished) throw new Error('Seek to an earlier tick before playing.');
    this.playing = playing;
    match.scene.paused = modals.active || !playing;
    this.clock = performance.now();
    this.sync();
  }

  setSpeed(speed: ReplaySpeed) {
    if (!REPLAY_SPEEDS.includes(speed)) throw new Error('Unsupported playback speed.');
    this.speed = speed;
  }

  setPerspective(side: Side) {
    const { scene } = this.app.match;
    if (!this.player || !scene) throw new Error('Import a replay first.');
    this.perspective = side;
    this.everyone = false;
    scene.state = this.view(this.player.state);
    scene.viewSide = side;
    if (this.shown && !this.app.camera.active) this.leaveDarkness();
    this.app.camera.jumped();
  }

  /** A player's view starts at their base when the present place is still unexplored for them. */
  private leaveDarkness() {
    const { scene } = this.app.match, corners = this.app.hud.cameraCorners();
    if (!scene || !corners.length) return;
    const { state, viewLevel, viewSide } = scene, { x, y } = state.starts[viewSide], level = levelOf(state.starts[viewSide]);
    const middle = { level: viewLevel, x: corners.reduce((sum, corner) => sum + corner.x, 0) / corners.length, y: corners.reduce((sum, corner) => sum + corner.y, 0) / corners.length };
    const onMap = middle.x >= 0 && middle.y >= 0 && middle.x < state.width && middle.y < state.height;
    if (onMap && state.explored[viewSide].has(fogKey(state, middle))) return;
    scene.setViewLevel(level);
    scene.centerOn(x, y);
  }

  /** The resource bar shows the player that the camera follows, unless the view belongs to another. */
  showBanner(side: Side | null) {
    const { scene } = this.app.match;
    if (!this.player || !scene || !this.everyone || side === null) return;
    this.perspective = side;
    scene.viewSide = side;
  }

  setEveryone() {
    const { scene } = this.app.match;
    if (!this.player || !scene) throw new Error('Import a replay first.');
    this.everyone = true;
    scene.state = this.view(this.player.state);
    this.app.camera.jumped();
  }

  /** How far play has come from the last step towards the next. */
  private progress(): number {
    const running = this.playing && !this.app.match.scene?.paused ? (performance.now() - this.clock) / 1000 * TICKS_PER_SECOND * this.speed : 0;
    return Math.max(0, Math.min(1, this.pendingTicks + running));
  }

  /** The pause key and button change the scene, and the recording follows it. */
  followScene() {
    if (!this.player) return;
    this.playing = !this.app.match.scene?.paused;
    this.sync();
  }

  /** The timer runs only while there is something to play. */
  sync() {
    const wanted = !!(this.player && this.playing && this.app.match.scene && !this.player.finished);
    if (wanted && this.timer === undefined) {
      this.clock = performance.now();
      this.timer = setInterval(() => this.advance(), 16);
    } else if (!wanted && this.timer !== undefined) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
  }

  private advance() {
    const { scene } = this.app.match, { player } = this;
    const now = performance.now(), elapsed = Math.min(.25, (now - this.clock) / 1000);
    this.clock = now;
    if (!player || player.finished) { this.sync(); return; }
    if (!scene || scene.paused || scene.photoMode) return;
    this.pendingTicks = Math.min(2 * TICKS_PER_SECOND, this.pendingTicks + elapsed * TICKS_PER_SECOND * this.speed);
    if (this.pendingTicks < 1) return;
    try {
      while (this.pendingTicks >= 1 && !player.finished) {
        scene.beforePlaybackStep();
        this.pendingTicks -= player.advance(1);
        scene.afterPlaybackStep(this.view(player.state));
        this.app.camera.observe(scene.state);
        if (performance.now() - now > STEP_BUDGET) break;
      }
      if (player.finished) this.stop('The replay has ended. Press play to watch it again, or choose Exit for a new skirmish.');
    } catch (error) {
      this.stop(`Replay stopped: ${errorText(error, 'playback failed')}`);
    }
  }

  private stop(message: string) {
    if (this.app.match.scene) this.app.match.scene.paused = true;
    this.playing = false;
    this.sync();
    this.app.shell.notice(message);
  }
}
