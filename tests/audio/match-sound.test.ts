// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest';
import { MatchMood } from '../../src/audio/match-mood';
import { DEFAULT_SOUND, SoundSettings, SOUND_STORAGE_KEY } from '../../src/audio/sound-settings';
import type { Soundscape } from '../../src/audio/soundscape';
import { createGame } from '../../src/core/simulation';
import { stateHash } from '../../src/cli/session';
import type { Entity, GameState } from '../../src/core/types';
import GameAudio, { weaponSound, type SoundView } from '../../src/game/GameAudio';
import { soundSettingsDialog } from '../../src/ui/SoundSettings';

const storage = (entries: Record<string, string> = {}) => ({ getItem: (key: string) => entries[key] ?? null, setItem: (key: string, value: string) => { entries[key] = value; }, entries });

it('remembers volumes, keeps an old mute and ignores damage', () => {
  const kept = storage(), settings = new SoundSettings(kept);
  settings.set({ music: .25, muted: true, effects: 7 });
  expect(new SoundSettings(kept).value).toEqual({ ...DEFAULT_SOUND, music: .25, muted: true });
  expect(new SoundSettings(storage({ 'orcs-vs-fairies.audio-muted': 'true' })).value.muted).toBe(true);
  expect(new SoundSettings(storage({ [SOUND_STORAGE_KEY]: '{' })).value).toEqual(DEFAULT_SOUND);
});

it('changes the volumes and the mute from the dialog', () => {
  const settings = new SoundSettings(null), dialog = soundSettingsDialog(document.body, settings);
  dialog.open();
  const element = document.querySelector<HTMLDialogElement>('.sound-settings')!, music = element.querySelector<HTMLInputElement>('[data-sound-level="music"]')!, mute = element.querySelector<HTMLInputElement>('[data-sound-mute]')!;
  settings.set({ muted: true });
  expect(mute.checked).toBe(true);
  music.value = '70';
  music.dispatchEvent(new Event('input'));
  expect(settings.value).toMatchObject({ music: .7, muted: false });
  expect(element.querySelector('output')!.textContent).toBe('70%');
  music.value = '0';
  music.dispatchEvent(new Event('input'));
  expect(music.getAttribute('aria-valuetext')).toBe('Off');
  dialog.dispose();
  expect(document.querySelector('.sound-settings')).toBeNull();
});

it('goes to war quickly, calms down slowly and holds its mood during a pause', () => {
  const mood = new MatchMood();
  expect(mood.update(1)).toBe('calm');
  mood.blow(2);
  expect(mood.update(1.2)).toBe('tension');
  for (let i = 0; i < 20; i++) mood.blow();
  expect(mood.update(1.4)).toBe('battle');
  expect(mood.update(1.4)).toBe('battle');
  expect(mood.update(8)).toBe('battle');
  let time = 8;
  while (mood.update(time += .5) === 'battle' && time < 60);
  expect(mood.mood).toBe('tension');
  expect(time).toBeLessThan(30);
  while (mood.update(time += .5) === 'tension' && time < 90);
  expect(mood.mood).toBe('calm');
  mood.threatened(true);
  expect(mood.update(time + 1)).toBe('tension');
  // A jump back in a replay starts over.
  expect(mood.update(5)).toBe('calm');
});

const listen = (state: GameState, change: Partial<SoundView> = {}) => {
  const played: [string, { volume?: number; pan?: number; far?: boolean } | undefined][] = [], settings = new SoundSettings(null);
  const sound = { settings, install() {}, play: vi.fn((id, placement) => { played.push([id, placement]); return true; }), setMood: vi.fn(), setStyle: vi.fn(), setPlace: vi.fn(), setPaused: vi.fn(), reset: vi.fn() };
  const audio = new GameAudio(sound as unknown as Soundscape);
  const view: SoundView = { state, side: 0, level: 0, paused: false, watching: false, zoom: 1, screen: { left: 0, right: 1000, top: 0, bottom: 600 }, entities: [], project: (x, y) => ({ x, y }), terrainAt: () => 'grass', ...change };
  audio.follow(() => view);
  return { audio, sound, played };
};

it('places sounds by the screen and never touches the match', () => {
  const state = createGame('orcs', 4127, 'fairies'), before = stateHash(state), soldier = state.entities.find(entity => entity.side === 0 && entity.role === 'melee')!, enemy = state.entities.find(entity => entity.side === 1)!;
  const { audio, played, sound } = listen(state, { entities: state.entities });
  expect(sound.setStyle).toHaveBeenCalledWith('orcs');
  const blow = { type: 'attack', side: 0, x: 0, y: 0, source: soldier.id, target: enemy.id } as const;
  audio.event(blow, soldier, undefined, { x: 0, y: 300 });
  audio.event(blow, soldier, undefined, { x: 1000, y: 300 });
  audio.event(blow, soldier, undefined, { x: 2500, y: 300 });
  const [left, right, away] = played.map(([, placement]) => placement!);
  expect([left.pan, right.pan]).toEqual([-1, 1]);
  expect(left.volume).toBeCloseTo(right.volume!);
  expect(away.volume).toBeLessThan(left.volume! * .1);
  expect([left.far, away.far]).toEqual([false, true]);
  audio.play('victory');
  expect(sound.setMood).toHaveBeenLastCalledWith('victory');
  audio.dispose();
  expect(sound.setStyle).toHaveBeenLastCalledWith('menu');
  expect(stateHash(state)).toBe(before);
});

it('gives each faction its own weapons and leaves siege shells to their impact', () => {
  const state = createGame('orcs', 4127, 'automata');
  const of = (side: number, role: string) => state.entities.find(entity => entity.side === side && entity.role === role)!, sound = (source: Entity) => weaponSound(state, source, undefined, .1);
  expect([sound(of(0, 'melee')), sound(of(1, 'melee'))]).toEqual(['axe', 'piston']);
  expect(weaponSound(state, of(0, 'melee'), of(1, 'hq'), .1)).toBe('wall');
  expect(sound({ ...of(0, 'melee'), role: 'ranged', definitionId: undefined })).toBe('bolt');
  expect(sound({ ...of(0, 'melee'), role: 'siege' })).toBeUndefined();
});
