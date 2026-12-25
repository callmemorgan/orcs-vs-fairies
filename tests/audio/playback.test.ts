// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AmbiencePlayer, scenery, type Surroundings } from '../../src/audio/ambience-player';
import { EffectsPlayer, MAX_VOICES } from '../../src/audio/effects-player';
import type { EffectId } from '../../src/audio/effects';
import { Mixer } from '../../src/audio/mixer';
import { MusicPlayer } from '../../src/audio/music-player';
import { SoundEngine } from '../../src/audio/sound-engine';
import { SoundBank } from '../../src/audio/sound-bank';
import { DEFAULT_SOUND, SoundSettings } from '../../src/audio/sound-settings';
import { Soundscape } from '../../src/audio/soundscape';
import { fakeContext, instantWorker } from './fake-context';

const desk = () => {
  const fake = fakeContext(), bank = new SoundBank(fake.context, instantWorker), mixer = new Mixer(fake.context, DEFAULT_SOUND), permanent = fake.live.size;
  return { ...fake, bank, mixer, permanent, player: new EffectsPlayer(fake.context, bank, mixer, () => .5) };
};

describe('effects', () => {
  it('keeps a crowd within its limits and gives every node back', async () => {
    const { raw, bank, player, live, end } = desk(), crowd: EffectId[] = ['axe', 'arrow', 'fallen', 'impact', 'cast', 'chop', 'blade', 'collapse', 'bolt'];
    for (const id of crowd) await bank.loadEffect(id);
    const quiet = live.size;
    for (let i = 0; i < 600; i++) { raw.currentTime += .01; player.play(crowd[i % crowd.length], { volume: .4 + (i % 7) / 10, pan: (i % 21) / 10 - 1 }); }
    expect(player.busiest).toBeLessThanOrEqual(MAX_VOICES);
    expect(player.busiest).toBeGreaterThan(MAX_VOICES * .7);
    end();
    expect(player.activeVoices).toBe(0);
    expect(live.size).toBe(quiet);
  });

  it('lets a loud blow replace a faint one and never the other way round', async () => {
    const { raw, bank, player } = desk();
    await bank.loadEffect('axe');
    for (let i = 0; i < 7; i++) { raw.currentTime += .06; expect(player.play('axe', { volume: .5 })).toBe(true); }
    raw.currentTime += .06;
    expect(player.play('axe', { volume: .1 })).toBe(false);
    expect(player.play('axe', { volume: 1 })).toBe(true);
    expect(player.activeVoices).toBe(7);
  });

  it('makes the blows of a crowd quieter and shorter and adds a distant bed, but leaves a duel alone', async () => {
    const { raw, bank, player, sources } = desk();
    for (const id of ['axe', 'thorn', 'throng'] as const) await bank.loadEffect(id);
    const fight = (blows: number, gap: number) => { for (let i = 0; i < blows; i++) { raw.currentTime += gap; if (gap > .2) for (const source of sources) source.onended?.(); player.play(i % 2 ? 'axe' : 'thorn', { volume: .9 }); } };
    fight(10, .5);
    expect(player.played.throng).toBeUndefined();
    expect(sources.every(source => source.stopped === undefined)).toBe(true);
    sources.length = 0;
    fight(120, .025);
    expect(player.played.throng).toBeGreaterThan(1);
    expect(sources.at(-1)!.stopped! - raw.currentTime).toBeLessThan(.5);
    // The crowd is forgotten soon after it is gone.
    player.reset(); sources.length = 0;
    fight(1, 8);
    expect(sources[0].stopped).toBeUndefined();
  });

  it('fades what still sounds when a match closes', async () => {
    const { raw, bank, player, live, end, sources } = desk();
    await bank.loadEffect('collapse');
    const quiet = live.size;
    raw.currentTime = 1;
    expect(player.play('collapse')).toBe(true);
    player.reset();
    expect(player.activeVoices).toBe(0);
    expect(sources[0].stopped).toBeGreaterThan(1);
    end();
    expect(live.size).toBe(quiet);
  });
});

describe('music', () => {
  it('writes ahead, recovers from a stall and leaves no voice behind', async () => {
    const { context, raw, bank, mixer, live, end } = desk(), before = live.size;
    const music = new MusicPlayer(context, bank, 'orcs', 1, mixer.music, mixer.musicRoom);
    await music.prepare('battle');
    await vi.waitFor(() => expect(bank.status.pending).toBe(0));
    const begun: number[] = [];
    music.onBar = (_bar, at) => begun.push(at);
    music.start(.1);
    music.pump('battle');
    expect(begun).toEqual([.1]);
    expect(music.activeVoices).toBeGreaterThan(5);
    raw.currentTime = 60;
    music.pump('battle');
    expect(begun.at(-1)).toBeGreaterThanOrEqual(60);
    expect(begun.length).toBeLessThan(4);
    expect(music.missing).toBe(0);
    end();
    expect(music.activeVoices).toBe(0);
    music.dispose();
    expect(live.size).toBe(before);
  });
});

it('does not start a bar over when the browser refuses a note', async () => {
  const { context, raw, bank, mixer } = desk(), music = new MusicPlayer(context, bank, 'orcs', 1, mixer.music, mixer.musicRoom), begun: number[] = [];
  await music.prepare('battle');
  music.start(.1);
  const { createBufferSource } = raw;
  raw.createBufferSource = () => { throw new Error('No more voices'); };
  expect(() => music.pump('battle')).toThrow();
  raw.createBufferSource = createBufferSource;
  music.onBar = (_bar, at) => begun.push(at);
  raw.currentTime = 2;
  music.pump('battle');
  expect(begun[0]).toBeGreaterThan(1);
  music.dispose();
});

it('makes the opening bars before the sounds of battle', async () => {
  const { context } = desk(), asked: string[] = [], port = instantWorker(), post = port.postMessage;
  port.postMessage = request => { asked.push(request.key); post(request); };
  vi.stubGlobal('Worker', function () { return port; });
  const engine = new SoundEngine(context, DEFAULT_SOUND);
  try {
    engine.setStyle('orcs');
    expect(asked.findIndex(key => key.startsWith('i:'))).toBeLessThan(asked.indexOf('e:chop:0'));
  } finally { engine.dispose(); vi.unstubAllGlobals(); }
});

describe('ambience', () => {
  const meadow: Surroundings = { biome: 'temperate', night: false, weather: 'clear', underground: false, water: 0, closeness: 1 };
  it('follows the biome, the weather and the hour', () => {
    expect(scenery(meadow).beds).toMatchObject({ rain: 0, crickets: 0, cave: 0, water: 0 });
    expect(scenery({ ...meadow, night: true }).calls.map(([sound]) => sound)).toEqual(['owl']);
    expect(scenery({ ...meadow, weather: 'rain' })).toMatchObject({ beds: { rain: .38 }, calls: [] });
    expect(scenery({ ...meadow, water: .4 }).beds.water).toBeGreaterThan(.3);
    expect(scenery({ ...meadow, underground: true, weather: 'rain' }).beds).toMatchObject({ rain: 0, wind: 0, cave: .42 });
  });
  it('fades its loops out when the place is gone', async () => {
    const { context, raw, bank, mixer, player, live } = desk(), ambience = new AmbiencePlayer(context, bank, mixer, player, () => .5), before = live.size;
    ambience.set(meadow);
    ambience.tick();
    await vi.waitFor(() => { ambience.tick(); expect(ambience.activeBeds).toBe(3); });
    ambience.set(undefined);
    raw.currentTime += 5;
    ambience.tick();
    ambience.dispose();
    expect(live.size).toBe(before);
  });
});

describe('soundscape', () => {
  afterEach(() => { vi.unstubAllGlobals(); localStorage.clear(); });
  const press = (type = 'pointerdown') => { const event = new Event(type); Object.defineProperty(event, 'isTrusted', { value: true }); document.dispatchEvent(event); };
  const setup = (settings = new SoundSettings(null)) => {
    const fake = fakeContext('suspended'), engine = { setMood: vi.fn(), setPlace: vi.fn(), setPaused: vi.fn(), setStyle: vi.fn(), apply: vi.fn(), play: vi.fn(() => true), reset: vi.fn(), dispose: vi.fn(), status: {}, mixer: { analyser: { getFloatTimeDomainData() {} } } };
    const opened = vi.fn(function () { return fake.raw; }), load = vi.fn(async () => ({ SoundEngine: vi.fn(function () { return engine; }) as never }));
    vi.stubGlobal('AudioContext', opened);
    const sound = new Soundscape(settings, load);
    sound.install();
    return { ...fake, engine, opened, load, sound, settings };
  };

  it('waits for a gesture and then catches up with the match', async () => {
    const { sound, opened, engine } = setup();
    sound.setStyle('undead'); sound.setMood('battle');
    document.dispatchEvent(new Event('pointerdown'));
    expect(opened).not.toHaveBeenCalled();
    press();
    await vi.waitFor(() => expect(engine.setStyle).toHaveBeenCalledWith('undead'));
    expect(engine.setMood).toHaveBeenCalledWith('battle');
    expect(sound.play('order')).toBe(true);
    sound.dispose();
    expect(engine.dispose).toHaveBeenCalled();
    press();
    expect(opened).toHaveBeenCalledTimes(1);
  });

  it('opens nothing while muted, and opens when sound comes back', async () => {
    const settings = new SoundSettings(null);
    settings.set({ muted: true });
    const { sound, opened, load } = setup(settings);
    press();
    expect(opened).not.toHaveBeenCalled();
    settings.set({ muted: false });
    expect(opened).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(1));
    sound.dispose();
  });

  it('asks again when a browser refuses or ignores the first gesture', async () => {
    const { sound, raw, opened } = setup();
    // The press of a finger does not count in Chrome, and its request never settles.
    raw.resume.mockImplementationOnce(() => new Promise(() => {})).mockRejectedValueOnce(new Error('Gesture blocked'));
    press('pointerdown'); press('pointerup');
    expect(raw.state).toBe('suspended');
    press('click');
    await vi.waitFor(() => expect(raw.state).toBe('running'));
    press('keydown');
    expect(raw.resume).toHaveBeenCalledTimes(3);
    expect(opened).toHaveBeenCalledTimes(1);
    sound.dispose();
  });

  it('sleeps in a hidden tab', async () => {
    const { sound, raw } = setup();
    press();
    await vi.waitFor(() => expect(raw.state).toBe('running'));
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(raw.suspend).toHaveBeenCalledTimes(1);
    hidden.mockReturnValue(false);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(raw.resume).toHaveBeenCalledTimes(2);
    hidden.mockRestore();
    sound.dispose();
  });
});
