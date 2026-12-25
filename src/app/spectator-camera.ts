import { factionFor } from '../core/content-registry';
import { isGameOver } from '../core/simulation';
import type { GameEvent, GameState, Side } from '../core/types';
import { Director } from '../game/Director';
import { DirectorCamera, shotZoom } from '../game/DirectorCamera';
import type GameScene from '../game/GameScene';
import { battleValue } from '../report/story';
import type { SpectatorStatus } from '../ui/ReplayBar';
import type { App } from './app';
import { loadedEngine } from './engine';

const TICKS_PER_SECOND = 20;
/** Seconds between two looks at where the action is. The camera itself moves every frame. */
const LOOK = .2;
/** Seconds that the camera stays on a place the viewer asked for. */
const KEEP = 6;
/** A battle this many ticks ahead of the playback already counts as the current one. */
const NEXT_MARGIN = 5 * TICKS_PER_SECOND;

/** The director behind the camera of replays and spectated matches. */
export class SpectatorCamera {
  private readonly director = new Director();
  private motion?: DirectorCamera;
  private scene?: GameScene;
  private on = false;
  /** Seconds of playback on screen. It stands still while the replay is paused. */
  private clock = 0;
  private nextLook = 0;
  /** The level that the director last put on screen. */
  private level?: number;
  private goal?: { key: string; x: number; y: number; level: number; reach: number };
  private resumeWith?: Side | null;
  private asked?: { x: number; y: number; level: number; until: number };

  constructor(private readonly app: App) {}

  /** The viewer only watches: a replay, or a match on the server as a spectator. */
  get available() { return !!this.app.replay.player || this.app.online.render?.role === 'spectator' && !!this.app.online.connection; }
  get active() { return this.on && this.available; }
  get focus() { return this.director.focus; }

  start(focus: Side | null = null) {
    const { scene } = this.app.match;
    if (!scene || !this.available) return;
    this.director.setFocus(focus);
    this.asked = undefined;
    this.goal = undefined;
    this.nextLook = 0;
    this.level = undefined;
    if (!this.motion) this.motion = new DirectorCamera(matchMedia('(prefers-reduced-motion: reduce)').matches);
    this.motion.release();
    if (this.scene !== scene) { this.scene = scene; scene.events.on('preupdate', this.frame, this); }
    this.on = true;
  }

  stop() { this.on = false; }

  /** Goes on in the next view of the same match, once that is on screen. */
  keepFor(run: () => Promise<void>) {
    const focus = this.active ? this.focus : undefined;
    return run().then(() => { this.resumeWith = focus; });
  }

  /** Called when the battlefield is on screen. */
  ready() {
    const { resumeWith } = this;
    this.resumeWith = undefined;
    if (resumeWith !== undefined) this.start(resumeWith);
  }

  /** A new match or none. */
  reset() {
    this.on = false;
    this.scene = undefined;
    this.asked = undefined;
    this.director.focus = null;
    this.director.reset();
  }

  /** Playback continues from another time, or through other eyes. */
  jumped() {
    this.director.reset();
    this.goal = undefined;
    this.nextLook = 0;
    this.level = undefined;
    this.motion?.cut();
  }

  /** Stays on the place of a moment the viewer chose before looking for more. */
  hold(x: number, y: number, level: number) { if (this.active) this.asked = { x, y, level, until: this.clock + KEEP }; }

  observe(state: GameState, events?: readonly GameEvent[]) {
    if (this.available) this.director.observe(state, this.app.match.side, events, this.app.replay.player ? this.app.replay.speed : 1);
  }

  /** Runs before the scene draws. The viewer's own movement comes after it, and shows up in the next frame. */
  private frame(_time: number, delta: number) {
    const { match, modals, replay, shell } = this.app, { scene, motion } = this, runtime = loadedEngine()?.runtime;
    if (!scene || scene !== match.scene || !motion || !runtime || !this.active || scene.photoMode || modals.active) return;
    if (!scene.paused || !replay.player) this.clock += Math.min(.1, delta / 1000);
    if (this.asked && this.clock > this.asked.until) this.asked = undefined;
    if (!this.goal || this.clock >= this.nextLook) {
      this.nextLook = this.clock + LOOK;
      this.goal = this.asked ? { key: 'asked', reach: 8, ...this.asked } : this.director.shoot(scene.state, match.side, this.clock) ?? undefined;
    }
    const { goal } = this;
    if (!goal) return;
    // Someone who looks into the cavern, or out of it, wants to stay there.
    if (this.level !== undefined && scene.viewLevel !== this.level) { this.yield(); return; }
    const camera = scene.cameras.main, { density } = match, bounds = shell.battlefieldBounds();
    const top = bounds.top * density, bottom = bounds.bottom * density, at = runtime.project(goal.x, goal.y);
    const zoom = shotZoom(goal.reach, { width: camera.width, height: bottom - top }, density, { x: 64, y: 32 });
    // Two levels lie on the same coordinates, but nobody walks through the ground between them.
    if (scene.viewLevel !== goal.level) { scene.setViewLevel(goal.level); motion.cut(); }
    this.level = goal.level;
    const kept = motion.update(camera, { key: goal.key, x: at.x, y: at.y, zoom }, { top, bottom, clampX: x => camera.clampX(x), clampY: y => camera.clampY(y) }, delta);
    if (!kept) this.yield();
  }

  private yield() {
    this.on = false;
    this.app.shell.notice('You have the camera. Choose Director to hand it back.');
  }

  /** The start of the next battle in the recording, or of the first one after the last. */
  get nextBattle() {
    const { replay, reports } = this.app, record = reports.replayRecord, tick = replay.player?.state.tick;
    if (!record?.battles.length || tick === undefined) return undefined;
    const worth = Math.max(...record.battles.map(battleValue)) * .08;
    const battles = record.battles.filter(battle => battleValue(battle) >= worth).sort((a, b) => a.start - b.start);
    return battles.find(battle => battle.start > tick + NEXT_MARGIN) ?? battles[0];
  }

  /** What the bar shows about watching, or null while the player plays. */
  status(): SpectatorStatus | null {
    const { match, online, replay } = this.app, { scene } = match;
    if (!scene || !this.available || scene.photoMode) return null;
    const { state } = scene, live = !replay.player;
    const names = state.players.map((_, side) => factionFor(state, side as Side).name);
    return {
      director: this.active, follow: this.active ? this.focus : null,
      players: names.map((name, side) => ({ id: side as Side, name: names.indexOf(name) === names.lastIndexOf(name) ? name : `${name} ${side + 1}` })),
      view: !live && replay.everyone ? 'everyone' : match.side, canViewEveryone: !live,
      nextBattle: !!this.nextBattle, report: live ? isGameOver(state) : !!this.app.reports.replayRecord,
      ...(live ? { delaySeconds: (online.connection?.connectionInfo?.delayTicks ?? 0) / TICKS_PER_SECOND } : {}),
    };
  }
}
