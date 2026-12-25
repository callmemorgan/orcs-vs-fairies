// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest';
import type { App } from '../src/app/app';
import { ReplayControl } from '../src/app/replay-control';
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

it('jumps while the battlefield still loads, and redraws in place once it is there', async () => {
  const state = createGame('orcs', 5, 'fairies', { mapSize: 'small', controllers: ['ai', 'ai'] }), recorder = new MatchRecorder(state);
  for (let index = 0; index < 60; index++) stepGame(state, .05);
  const player = new ReplayPlayer(recorder.export()), restart = vi.fn(), setScroll = vi.fn();
  // Before it has loaded, the scene has a camera but nothing to draw with.
  const scene = { state: player.state, paused: true, viewLevel: 0, cameras: { main: { scrollX: 7, scrollY: 9, setScroll } }, restart, setViewLevel: vi.fn() };
  const replay = new ReplayControl({ match: { scene, supersede: () => 1, isCurrent: () => true }, modals: {}, camera: { jumped: vi.fn() } } as unknown as App);
  replay.begin(player);
  await replay.seek(40);
  expect(restart).not.toHaveBeenCalled();
  expect(scene.state.tick).toBe(40);
  replay.ready();
  await replay.seek(20);
  expect(restart).toHaveBeenCalledWith(expect.objectContaining({ tick: 20 }));
  expect(setScroll).toHaveBeenCalledWith(7, 9);
});
