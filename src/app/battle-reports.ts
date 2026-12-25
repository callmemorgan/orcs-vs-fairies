import { contentAssetUrl } from '../core/content-registry';
import type { Side } from '../core/types';
import { PALETTES } from '../game/Appearance';
import type { OnlineRenderState } from '../online/render-state';
import { Chronicle, type ChronicleData } from '../report/chronicle';
import type { App } from './app';

/** Where a replay should jump to. The place is missing when only the time was chosen. */
export interface ReplayMoment { tick: number; x?: number; y?: number; level?: number }

/** Records the match on screen and shows its report once it is over. */
export class BattleReports {
  private chronicle?: Chronicle;
  /** The finished record that a replay plays through. */
  private recorded?: ChronicleData;
  private dialog?: HTMLDialogElement;

  constructor(private readonly app: App) {}

  /** Follows the match that the launcher opens. A replay brings the record made when it was played or checked. */
  begin({ previous, replay, remote }: { previous?: ChronicleData; replay: boolean; remote?: OnlineRenderState }) {
    this.close();
    const { scene } = this.app.match;
    if (replay) this.recorded = previous;
    else if (scene) this.chronicle = new Chronicle(scene.state, previous, remote?.privateSides);
  }

  close() {
    this.app.camera.reset();
    this.chronicle?.dispose();
    this.chronicle = undefined;
    this.recorded = undefined;
    this.dialog?.close();
  }

  /** An online view arrives in frames instead of steps. */
  observeRemote(frame: OnlineRenderState, afterTick: number) {
    this.chronicle?.observe(frame.observedEvents.filter(event => event.tick > afterTick).map(event => ({ ...event, side: event.side ?? frame.localSide }) as never));
  }

  /** The record so far. It covers every player, so do not show it while the match runs. */
  export(): ChronicleData | undefined { return this.recorded ?? this.chronicle?.export(); }

  /** Moments of a replay. A match in progress has none to give away. */
  get replayRecord() { return this.app.replay.player ? this.recorded : undefined; }

  /** Puts the report on the result card. The card shows first and the report follows when its code has arrived. */
  async show(host: HTMLElement) {
    const { match, online, replay } = this.app, { scene } = match, data = match.isOver || replay.player ? this.export() : undefined;
    if (!scene || !data) return;
    if (data.samples.length < 2 && !host.closest('dialog')) return;
    host.replaceChildren();
    host.hidden = false;
    host.setAttribute('aria-busy', 'true');
    try {
      const { renderBattleReport } = await import('../ui/BattleReport');
      if (match.scene !== scene) return;
      const palette = PALETTES[this.app.shell.appearance.current.palette], seekable = !!replay.player || !!match.recorder && !match.recorder.failure;
      renderBattleReport(host, {
        data, viewer: match.side, played: scene.state.controllers[match.side] === 'human' || online.render?.role === 'player',
        color: (side: Side) => `#${palette[side % palette.length].toString(16).padStart(6, '0')}`,
        art: id => id.includes(':') ? contentAssetUrl(scene.state, id) : `/assets/selection-${id}.webp`,
        ...(seekable ? { watch: (moment: ReplayMoment) => { this.dialog?.close(); void replay.watchMoment(moment); } } : {}),
      });
    } catch (error) {
      console.error('Could not load the battle report', error);
      host.hidden = true;
    } finally {
      host.removeAttribute('aria-busy');
    }
  }

  /** The same report over a replay. The whole recording is already known there. */
  open() {
    if (!this.replayRecord && !(this.app.camera.available && this.app.match.isOver) || this.app.modals.blocks('report')) return;
    const dialog = this.dialog ??= this.createDialog();
    if (dialog.open) return;
    this.app.modals.set('report', true);
    dialog.showModal();
    void this.show(dialog.querySelector<HTMLElement>('.battle-report')!);
  }

  private createDialog() {
    const dialog = document.createElement('dialog');
    dialog.className = 'report-dialog';
    dialog.setAttribute('aria-labelledby', 'report-dialog-title');
    dialog.innerHTML = '<header><h2 id="report-dialog-title">Battle report</h2><button type="button">Close</button></header><div class="battle-report"></div>';
    dialog.querySelector('button')!.addEventListener('click', () => dialog.close());
    dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
    dialog.addEventListener('close', () => this.app.modals.set('report', false));
    this.app.root.append(dialog);
    return dialog;
  }
}
