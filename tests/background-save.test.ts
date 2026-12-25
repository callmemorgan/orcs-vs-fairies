// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from 'vitest';
import { BackgroundSave } from '../src/app/background-save';
import type { AutosaveRequest, AutosaveResult } from '../src/app/autosave.worker';
import { MatchRecorder, ReplayPlayer } from '../src/core/replays';
import { snapshotGame } from '../src/core/saves';
import { createSessionFile, SaveRepository } from '../src/core/session-storage';
import { createMatch, issueCommand, stepGame } from '../src/core/simulation';
import type { GameState } from '../src/core/types';

/** The worker module, run on this thread. Messages are copied as between threads. */
class LocalWorker {
  static scope: { onmessage: ((event: { data: AutosaveRequest }) => void) | null; postMessage: (result: AutosaveResult) => void };
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: Worker['onerror'] = null;
  terminate = vi.fn();
  postMessage(request: AutosaveRequest) {
    const data = structuredClone(request);
    queueMicrotask(() => {
      LocalWorker.scope.postMessage = result => this.onmessage?.({ data: structuredClone(result) } as MessageEvent);
      LocalWorker.scope.onmessage!({ data });
    });
  }
}

const memory = () => {
  const values = new Map<string, string>();
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => void values.set(key, value), removeItem: (key: string) => void values.delete(key) };
};

let state: GameState, recorder: MatchRecorder;
beforeEach(async () => {
  LocalWorker.scope = self as unknown as typeof LocalWorker.scope;
  vi.resetModules();
  await import('../src/app/autosave.worker');
  state = createMatch({ map: { seed: 7, size: 'small' }, players: [0, 1, 2, 3].map(id => ({ id: id as 0, teamId: (id >> 1) as 0, factionId: 'orcs', controller: id ? 'ai' : 'human' })) });
  recorder = new MatchRecorder(state);
  for (let tick = 0; tick < 120; tick++) stepGame(state, .05);
  issueCommand(state, 0, { type: 'move', ids: state.entities.filter(e => e.side === 0 && e.kind === 'unit').map(e => e.id), x: 12, y: 12 });
  for (let tick = 0; tick < 20; tick++) stepGame(state, .05);
});

const save = (background: BackgroundSave) => new Promise<string>((done, failed) =>
  background.save('Autosave', { game: snapshotGame(state), recording: recorder.snapshot() }, { done, failed, unavailable: () => failed(new Error('unavailable')) }));

it('stores the same text as a save on the main thread, though the match goes on', async () => {
  const now = () => new Date(0), direct = new SaveRepository(memory(), now), repository = new SaveRepository(memory());
  direct.save('Autosave', createSessionFile(state, recorder.export()), true);
  const { tick } = state, running = save(new BackgroundSave(repository, () => new LocalWorker()));
  for (let index = 0; index < 5; index++) stepGame(state, .05);
  const kept = JSON.parse(await running);
  const plain = (text: string | null) => text!.replace(/"updatedAt":"[^"]*"/g, '');
  expect(plain(repository.text)).toBe(plain(direct.text));
  expect(repository.load('autosave').state.tick).toBe(tick);
  const player = new ReplayPlayer(recorder.export());
  expect(player.addCheckpoint(kept.save, kept.archive)).toBe(true);
});

it('keeps a save that was made while it worked', async () => {
  const storage = memory(), repository = new SaveRepository(storage), background = new BackgroundSave(repository, () => new LocalWorker());
  await save(background);
  const running = save(background);
  new SaveRepository(storage).save('By hand', createSessionFile(state, recorder.export()));
  await running;
  expect(repository.list().map(slot => slot.name).sort()).toEqual(['Autosave', 'Autosave (previous)', 'By hand']);
  expect(background.busy).toBe(false);
});

it('hands back to the caller when the worker cannot start', async () => {
  const outcome = { done: vi.fn(), failed: vi.fn(), unavailable: vi.fn() };
  const background = new BackgroundSave(new SaveRepository(memory()), () => { throw new Error('blocked'); });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  background.save('Autosave', { game: snapshotGame(state), recording: recorder.snapshot() }, outcome);
  expect(outcome.unavailable).toHaveBeenCalledOnce();
  expect(background.available).toBe(false);
  expect(background.busy).toBe(false);
});

it('reports a save that does not fit', async () => {
  const full = { ...memory(), setItem: () => { throw new Error('quota'); } }, background = new BackgroundSave(new SaveRepository(full), () => new LocalWorker());
  await expect(save(background)).rejects.toThrow(/storage is full/);
});
