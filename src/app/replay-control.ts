import { factionFor } from '../core/content-registry';
import { readRecordedBattle, type RecordedBattle } from '../core/recorded-battle';
import { ReplayPlayer, decodeReplay, replayRulesCompatible } from '../core/replays';
import type { ReplayArchive } from '../core/replays';
import { loadGame } from '../core/saves';
import { isGameOver } from '../core/simulation';
import type { Side } from '../core/types';
import type { ReplaySpeed, SessionReplayStatus } from '../ui/SessionTools';
import { errorText, type App } from './app';

export const REPLAY_SPEEDS: readonly ReplaySpeed[] = [.25, .5, 1, 2, 4];
const TICKS_PER_SECOND = 20;
/** Ticks simulated between two chances for the page to respond. */
const BATCH = 100;
const pause = () => new Promise<void>(resolve => setTimeout(resolve, 0));

/** Simulates a whole recording and fails if it does not match its checksums. */
export async function verifyArchive(archive: ReplayArchive): Promise<{ archive: ReplayArchive; player: ReplayPlayer; complete: boolean }> {
  const player = new ReplayPlayer(archive);
  try {
    while (!player.finished) { player.advance(BATCH); await pause(); }
    player.archive.analysis = player.analysis;
    player.archive.technologies = player.technologyTimings;
    return { archive: player.archive, player, complete: isGameOver(player.state) };
  } finally {
    player.dispose();
  }
}

/** Plays a recorded match in the battle scene. */
export class ReplayControl {
  player?: ReplayPlayer;
  playing = false;
  speed: ReplaySpeed = 1;
  perspective: Side = 0;
  /** The recording reaches the end of its match. */
  complete = false;
  /** A recording from other rules. It is described, not played, so the battle on screen goes on. */
  recorded?: { battle: RecordedBattle; archive: ReplayArchive };
  private playWhenReady = false;
  private pendingTicks = 0;
  private clock = performance.now();
  private timer?: ReturnType<typeof setInterval>;

  constructor(private readonly app: App) {}

  /** Takes over the recording that the launcher opens, or none for any other match. */
  begin(player: ReplayPlayer | undefined) {
    this.player?.dispose();
    this.recorded = undefined;
    this.player = player;
    this.playing = false;
    this.pendingTicks = 0;
    this.sync();
  }

  close() { this.begin(undefined); }

  /** Called when the battlefield is on screen. */
  ready() {
    if (!this.playWhenReady) return;
    this.playWhenReady = false;
    const { scene } = this.app.match;
    if (!this.player || !scene) return;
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
      playing: this.playing && !player.finished, speed: this.speed, perspective: this.perspective,
      roster: scene.state.players.map((_, side) => ({ id: side as Side, name: factionFor(scene.state, side as Side).name })),
    };
  }

  /** This page recorded the match, so it needs no second verification before playback. */
  watchRecording() {
    const { match, campaign, launcher, shell } = this.app;
    if (!match.recorder || !match.scene) return;
    try {
      const perspective = match.side, player = new ReplayPlayer(match.recorder.export());
      match.supersede();
      campaign.clear();
      this.perspective = perspective;
      this.complete = true;
      launcher.launch({ state: player.state, playback: player });
      this.playWhenReady = true;
    } catch (error) {
      shell.notice(errorText(error, 'The replay could not be opened.'));
    }
  }

  async import(input: unknown) {
    const { match, campaign, launcher } = this.app;
    const source = decodeReplay(input);
    this.recorded = undefined;
    if (!replayRulesCompatible(source)) { this.recorded = { battle: readRecordedBattle(source), archive: source }; return; }
    const token = match.supersede(), verified = await verifyArchive(source);
    if (!match.isCurrent(token)) throw new Error('Another replay load replaced this request.');
    const player = verified.player.forkForSeek(source.initial.state.tick);
    campaign.clear();
    this.perspective = 0;
    this.complete = verified.complete;
    launcher.launch({ state: player.state, playback: player });
  }

  /** Starts a new match from the opening of a recording that cannot be played back. */
  playOpening() {
    const { match, campaign, launcher } = this.app;
    if (!this.recorded?.battle.playable) throw new Error('This recording has no opening to play from.');
    const state = loadGame(this.recorded.archive.initial);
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
    const candidate = target.forkForSeek(tick);
    try {
      while (candidate.state.tick < tick) {
        candidate.advance(Math.min(BATCH, tick - candidate.state.tick));
        await pause();
        if (!match.isCurrent(token)) throw new Error('Replay seek was replaced by another request.');
      }
    } catch (error) {
      candidate.dispose();
      throw error;
    }
    if (!match.scene || this.player !== target) { candidate.dispose(); throw new Error('Replay is no longer active.'); }
    target.dispose();
    this.player = candidate;
    match.scene.restart(candidate.state);
    match.scene.paused = true;
    match.scene.inputBlocked = modals.blocksInput;
    this.pendingTicks = 0;
    this.sync();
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
    scene.viewSide = side;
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
    this.pendingTicks += elapsed * TICKS_PER_SECOND * this.speed;
    const ticks = Math.floor(this.pendingTicks);
    if (!ticks) return;
    try {
      this.pendingTicks -= player.advance(ticks);
      scene.state = player.state;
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
