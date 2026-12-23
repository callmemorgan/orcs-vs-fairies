import type GameScene from '../game/GameScene';
import { awaitsBriefing } from './active-match';
import type { App } from './app';

/** Tracks the open dialogs. A dialog pauses the battle, and closing the last one restores its earlier state. */
export class Modals {
  private readonly open = new Set<string>();
  private pausedScene?: GameScene;
  private wasPaused = false;
  private objectivesVisible = false;

  constructor(private readonly app: App) {}

  get active() { return this.open.size > 0; }
  /** True while the battlefield must not take input. */
  get blocksInput() { return this.active || this.objectivesVisible; }
  isOpen(source: string) { return this.open.has(source); }
  hasOther(source: string) { return this.open.size > (this.open.has(source) ? 1 : 0); }
  /** A panel cannot open in photo mode or over another dialog. */
  blocks(source: string) { return !!this.app.match.scene?.photoMode || this.hasOther(source); }
  /** The battle was already paused before the first dialog opened. */
  get pausedBefore() { return this.wasPaused; }

  set(source: string, visible: boolean) {
    const { match, replay } = this.app, { scene } = match, wasActive = this.active;
    if (visible) this.open.add(source); else this.open.delete(source);
    if (this.active && !wasActive) { this.pausedScene = scene; this.wasPaused = scene?.paused ?? false; }
    if (scene) {
      scene.inputBlocked = this.blocksInput;
      if (this.active) scene.paused = true;
      else if (wasActive) scene.paused = replay.player ? !replay.playing : scene === this.pausedScene ? this.wasPaused : awaitsBriefing(scene.state);
      match.refreshHud();
    }
    if (!this.active) this.pausedScene = undefined;
  }

  /** The objective list takes input without pausing the battle. */
  setObjectives(visible: boolean) {
    this.objectivesVisible = visible;
    if (this.app.match.scene) this.app.match.scene.inputBlocked = this.blocksInput;
  }
}
