import type Phaser from 'phaser';
import { productionQueueKey } from '../core/content-registry';
import { isGameOver, issueCommand } from '../core/simulation';
import type { Command, GameState, Side } from '../core/types';
import type { MatchRecorder } from '../core/replays';
import { scenarioSessionForState } from '../core/scenarios';
import type GameScene from '../game/GameScene';
import type { ScenarioOverlay } from '../game/ScenarioOverlay';
import type { App } from './app';

/** A new mission waits behind its briefing. Some are lost within seconds of the first tick. */
export const awaitsBriefing = (state: GameState) => state.time === 0 && !!scenarioSessionForState(state);

/** The battle on screen, and the only way for interface parts to give orders in it. */
export class ActiveMatch {
  game?: Phaser.Game;
  scene?: GameScene;
  overlay?: ScenarioOverlay;
  /** Missing in replays, online matches and read-only inspections. */
  recorder?: MatchRecorder;
  /** Canvas pixels for each CSS pixel. */
  density = 1;
  private generation = 0;

  constructor(private readonly app: App) {}

  get state() { return this.scene?.state ?? null; }
  /** The side whose view is on screen. */
  get side(): Side { return this.scene?.viewSide ?? 0; }
  get selected() { return this.scene?.selected ?? []; }
  get isOver() { return !!this.scene && isGameOver(this.scene.state); }
  get isEliminated() { return !!this.scene?.state.eliminated[this.side]; }

  /** Marks everything still loading as out of date, and returns a token for the request that replaces it. */
  supersede(): number { return ++this.generation; }
  get token() { return this.generation; }
  isCurrent(token: number) { return token === this.generation; }

  refreshHud() {
    if (this.scene) this.app.shell.update(this.scene.state, this.scene.selected, this.app.hud);
  }

  /** The scene's own order path, with its sounds and marks. */
  command(command: Command): boolean { return this.scene?.command(command) ?? false; }

  /** Sends an order to the simulation or the server, after checking that this player may give it. */
  dispatch(side: Side, command: Command): boolean {
    const { scene } = this, { online, replay } = this.app;
    if (!scene || scene.readOnly || replay.player || scene.photoMode) return false;
    if (side !== this.side || this.isEliminated || this.isOver) return false;
    return online.connection ? online.connection.dispatch(command) : issueCommand(scene.state, side, command);
  }

  /** Orders for a recruitment building. `expectedQueue` rejects a click on a queue that has just moved on. */
  dispatchProduction(command: Command, expectedQueue?: string): boolean {
    if (!this.scene) return false;
    if (expectedQueue !== undefined) {
      const building = 'id' in command ? this.scene.state.entities.find(entity => entity.id === command.id) : undefined;
      if (!building || productionQueueKey(building) !== expectedQueue) return false;
    }
    const accepted = this.dispatch(this.side, command);
    if (accepted) this.refreshHud();
    return accepted;
  }
}
