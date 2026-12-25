// @vitest-environment happy-dom
import { expect, it } from 'vitest';
import type { App } from '../src/app/app';
import { SaveControl } from '../src/app/save-control';
import { MatchRecorder, ReplayPlayer } from '../src/core/replays';
import { createSessionFile, decodeSessionFile } from '../src/core/session-storage';
import { createGame, stepGame } from '../src/core/simulation';
import { EveryoneView } from '../src/game/EveryoneView';

it('saves the replayed match, not the view without fog', () => {
  const state = createGame('orcs', 5, 'fairies', { mapSize: 'small', controllers: ['ai', 'ai'] }), recorder = new MatchRecorder(state);
  for (let index = 0; index < 60; index++) stepGame(state, .05);
  const player = new ReplayPlayer(recorder.export());
  player.advance(40);
  const scene = { state: new EveryoneView().of(player.state), readOnly: true };
  // The view has other checksums, so it must not reach the file.
  expect(() => createSessionFile(scene.state, player.exportCurrent())).toThrow();
  const saves = new SaveControl({ match: { scene }, online: {}, replay: { player }, campaign: { snapshot: () => undefined } } as unknown as App);
  const loaded = decodeSessionFile(JSON.stringify(saves.file())).state;
  expect(loaded.tick).toBe(40);
  expect(loaded.visible.map(tiles => tiles.size)).toEqual(player.state.visible.map(tiles => tiles.size));
  expect(loaded.visible[0].size).toBeLessThan(scene.state.visible[0].size);
});
