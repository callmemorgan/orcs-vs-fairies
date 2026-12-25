import { markServerObservation } from '../core/presentation-observation';
import type { GameState } from '../core/types';

/**
 * A replay as somebody who can see the whole map would see it. The copy shares its units and
 * terrain with the replayed state, which keeps each player's own vision for the simulation.
 */
export class EveryoneView {
  private readonly view = {} as GameState;
  private everything = new Set<number>();

  /** The view after the latest step. It stays the same object, so the battlefield redraws only what changed. */
  of(state: GameState): GameState {
    const { view } = this, fields = view as unknown as Record<string, unknown>;
    for (const key of Object.keys(view)) if (!(key in state)) delete fields[key];
    const tiles = state.width * state.height * (state.world?.levels.length ?? 1);
    if (this.everything.size !== tiles) this.everything = new Set(Array.from({ length: tiles }, (_, tile) => tile));
    const seen = state.players.map(() => this.everything);
    Object.assign(view, state, { visible: seen, explored: seen });
    markServerObservation(view);
    return view;
  }
}
