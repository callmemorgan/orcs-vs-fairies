import { describe, expect, it } from 'vitest';
import { createMatch, stepGame } from '../../src/core/simulation';
import type { Side } from '../../src/core/types';
import type { PlayerObservation } from '../../src/online/protocol';
import { OnlineView } from '../../src/server/views';

describe('online views', () => {
  it('sends the same frames and memory whether or not the ticks between frames compute a complete view', () => {
    const factions = ['orcs', 'fairies', 'undead', 'dwarves'] as const;
    const state = createMatch({ map: { seed: 4127, size: 'small' }, players: factions.map((factionId, id) => ({ id: id as Side, teamId: (id % 2) as Side, factionId, controller: 'ai' as const })) });
    const complete = factions.map((_, side) => new OnlineView(side as Side)), light = factions.map((_, side) => new OnlineView(side as Side));
    const events = { complete: factions.map((): PlayerObservation['events'] => []), light: factions.map((): PlayerObservation['events'] => []) };
    let between = 0;
    for (let i = 0; i < 1600; i++) {
      stepGame(state, 1 / 20);
      const frameTick = state.tick % 4 === 0;
      for (const side of factions.keys()) {
        const expected = complete[side].observe(state); events.complete[side].push(...expected.events);
        if (!frameTick) { const tracked = light[side].track(state); between += tracked.length; events.light[side].push(...tracked); continue; }
        const actual = light[side].observe(state); events.light[side].push(...actual.events);
        const [wanted, sent] = [{ ...expected, events: events.complete[side].splice(0) }, { ...actual, events: events.light[side].splice(0) }].map(frame => JSON.stringify(frame));
        if (sent !== wanted) throw new Error(`Frame ${state.tick} differs for player ${side}.`);
        if (state.tick % 20 === 0) expect(JSON.stringify(light[side].snapshot())).toBe(JSON.stringify(complete[side].snapshot()));
      }
    }
    expect(between).toBeGreaterThan(50);
  }, 60_000);
});
