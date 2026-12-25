// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { ReplayPlayer, MatchRecorder, replayChecksum } from '../src/core/replays';
import { createGame, isGameOver, stepGame } from '../src/core/simulation';
import type { GameState, Side } from '../src/core/types';
import { Chronicle, type ChronicleData } from '../src/report/chronicle';
import { awards, bestSoldier, keyMoments, metricSeries } from '../src/report/story';
import { axisTop, renderBattleReport } from '../src/ui/BattleReport';

afterEach(() => document.body.replaceChildren());

const match = (seed = 4127) => createGame('automata', seed, 'orcs', { mapSize: 'small', controllers: ['ai', 'ai'] });
const play = (state: GameState, ticks: number) => { for (let index = 0; index < ticks && !isGameOver(state); index++) stepGame(state, .05); };

/** A match written by hand: player 1 is behind until the battle at 100 s, then wins. */
function story(): ChronicleData {
  const player = (army: number, gathered: number, lost: number, destroyed: number) => ({ army, armyUnits: army / 100, workers: 5, buildings: 4, strongholds: 1, gathered, lost, destroyed });
  const samples = Array.from({ length: 41 }, (_, index) => {
    const time = index * 5, late = time > 110;
    return { tick: time * 20, time, players: [player(late ? 900 : 400, time * 10, late ? 200 : 0, late ? 1000 : 0), player(late ? 200 : 900, time * 8, late ? 1000 : 0, late ? 200 : 0)] };
  });
  const soldier = { side: 0 as Side, id: 'orcs-melee', name: 'Grunt', kills: 4, buildings: 1, killValue: 600, damage: 310, born: 10 };
  return {
    players: [{ faction: 'orcs', name: 'Orcs', team: 0 }, { faction: 'fairies', name: 'Fairies', team: 1 }], known: [0, 1],
    startTick: 0, startTime: 0, endTick: 4000, endTime: 200, winningTeam: 0, draw: false, over: true, interval: 5, samples,
    moments: [
      { kind: 'firstBlood', side: 1, by: 0, subject: 'Sprite', tick: 1000, time: 50, x: 5, y: 5, level: 0 },
      { kind: 'townAge', side: 0, tick: 1200, time: 60, x: 1, y: 1, level: 0 },
      { kind: 'strongholdLost', side: 1, by: 0, tick: 4000, time: 200, x: 9, y: 9, level: 0 },
      { kind: 'eliminated', side: 1, by: 0, tick: 4000, time: 200, x: 9, y: 9, level: 0 },
    ],
    battles: [{ start: 2000, end: 2200, startTime: 100, endTime: 110, x: 20, y: 22, level: 0, losses: [2, 10], lostValue: [200, 1000] }],
    tallies: [[{ id: 'orcs-melee', name: 'Grunt', kind: 'unit', role: 'melee', fielded: 9, lost: 2, kills: 10, killValue: 1000 }], [{ id: 'fairies-melee', name: 'Sprite', kind: 'unit', role: 'melee', fielded: 12, lost: 10, kills: 2, killValue: 200 }]],
    living: [{ ...soldier, entity: 7, died: null }], fallen: [{ ...soldier, entity: 9, side: 1, name: 'Sprite', killValue: 200, died: 105 }],
  };
}
const options = (data: ChronicleData, extra = {}) => ({ data, viewer: 0 as Side, played: true, color: () => '#ffffff', art: (id: string) => `/art/${id}`, ...extra });

it('records a match without changing it, and agrees with the recorder', () => {
  const plain = match(), watched = match(), recorder = new MatchRecorder(watched), chronicle = new Chronicle(watched);
  play(plain, 5200);
  play(watched, 5200);
  expect(replayChecksum(watched)).toBe(replayChecksum(plain));
  const data = chronicle.export(), last = data.samples.at(-1)!, sample = recorder.analysis.at(-1)!;
  expect(last.tick).toBe(watched.tick);
  sample.players.forEach((player, side) => {
    expect(last.players[side].gathered).toBeCloseTo(player.gathered, 3);
    const units = data.tallies[side].filter(tally => tally.kind === 'unit');
    expect(units.reduce((sum, tally) => sum + tally.lost, 0)).toBe(player.losses);
    expect(units.reduce((sum, tally) => sum + tally.fielded, 0)).toBe(player.units + player.losses);
  });
  expect(data.moments.some(moment => moment.kind === 'firstBlood')).toBe(true);
  chronicle.dispose();
  recorder.dispose();
});

it('continues across a save, and rebuilds the same record from the replay', () => {
  const state = match(77), recorder = new MatchRecorder(state), whole = new Chronicle(state);
  play(state, 2500);
  const half = whole.export(), resumed = new Chronicle(state, half);
  play(state, 2300);
  const expected = whole.export(), continued = resumed.export();
  expect(continued.tallies).toEqual(expected.tallies);
  expect(continued.samples.at(-1)).toEqual(expected.samples.at(-1));
  expect(continued.moments).toEqual(expected.moments);
  expect(bestSoldier(continued)).toEqual(bestSoldier(expected));

  const player = new ReplayPlayer(recorder.export()), replayed = new Chronicle(player.state);
  player.advance(state.tick);
  expect(replayed.export().tallies).toEqual(expected.tallies);
  expect(replayed.export().moments).toEqual(expected.moments);
});

it('keeps a bounded number of samples in a long match', () => {
  const state = match(), chronicle = new Chronicle(state, undefined, new Set<Side>([0, 1]));
  for (let time = 5; time <= 21_600; time += 5) { state.time = time; state.tick = time * 20; chronicle.observe([]); }
  const { samples, interval } = chronicle.export();
  expect(samples.length).toBeLessThanOrEqual(241);
  expect(interval).toBeGreaterThan(80);
  expect([samples[0].time, samples.at(-1)!.time]).toEqual([0, 21_600]);
});

it('records only the disclosed side of an online view', () => {
  const state = match(), chronicle = new Chronicle(state, undefined, new Set<Side>([0]));
  const enemy = state.entities.find(entity => entity.side === 1 && entity.role === 'worker')!, own = state.entities.find(entity => entity.side === 0 && entity.role === 'worker')!;
  state.tick++; state.time += .05;
  chronicle.observe([{ type: 'attack', side: 0, source: own.id, target: enemy.id, amount: 20, x: 1, y: 1 }]);
  // The server leaves out the dead, so the victim is known only from earlier frames.
  state.entities = state.entities.filter(entity => entity !== enemy);
  state.tick++; state.time += .05;
  chronicle.observe([{ type: 'death', side: 1, source: enemy.id, x: 1, y: 1 }]);
  const data = chronicle.export();
  expect(data.known).toEqual([0]);
  expect(data.tallies[1].every(tally => tally.fielded === 0)).toBe(true);
  expect(data.tallies[0].find(tally => tally.role === 'worker')!.kills).toBe(1);
  expect(awards(data)).toEqual([]);
  const host = document.createElement('div');
  renderBattleReport(host, options({ ...data, samples: [data.samples[0], data.samples[1]] }));
  expect(host.querySelectorAll('.report-player')).toHaveLength(1);
  expect(host.textContent).toContain('only what the server sent you');
});

it('tells the story: the turning point, one defeat and honest awards', () => {
  const data = story(), moments = keyMoments(data);
  expect(moments.map(moment => moment.kind)).toEqual(['firstBlood', 'townAge', 'turningPoint', 'eliminated']);
  expect(moments[2]).toMatchObject({ tick: 2000, title: 'Biggest battle and turning point' });
  expect(moments[2].detail).toContain('After this battle, Orcs had the strongest army');
  expect(awards(data).map(award => [award.title, award.side])).toEqual([['Comeback', 0], ['Best fighter', 0], ['Best economy', 0], ['First to the Town Age', 0]]);
  expect(bestSoldier(data)!.entity).toBe(7);
  expect(bestSoldier(data, 1)!.entity).toBe(9);
  expect(metricSeries(data, 'income', 0).at(-1)).toBeCloseTo(600);
  expect(moments[2].detail).toContain('Lost: 2 by Orcs, 10 by Fairies.');
  // A second or two ahead is no achievement.
  data.moments.push({ kind: 'townAge', side: 1, tick: 1220, time: 61, x: 1, y: 1, level: 0 });
  expect(awards(data).map(award => award.title)).not.toContain('First to the Town Age');
  // Waves of raiders own nothing, so they never come back from behind.
  const raid = story();
  for (const sample of raid.samples) Object.assign(sample.players[0], { gathered: 0, strongholds: 0 });
  expect(awards(raid).map(award => award.title)).not.toContain('Comeback');
  // Equal players share no first place.
  const even = story();
  for (const sample of even.samples) sample.players[1] = { ...sample.players[0] };
  even.moments = [];
  expect(awards(even)).toEqual([]);
});

it('draws a chart that works by pointer, by keyboard and in words', () => {
  const watch = vi.fn(), host = document.createElement('div');
  document.body.append(host);
  renderBattleReport(host, options(story(), { watch }));
  const plot = host.querySelector<HTMLElement>('.report-plot')!, lines = Array.from(host.querySelectorAll('.report-lines polyline'));
  expect(new Set(lines.map(line => line.getAttribute('stroke-dasharray'))).size).toBe(2);
  expect(plot.getAttribute('aria-valuetext')).toBe('3:20. Army: Orcs (you) 900, Fairies 200');
  plot.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true, cancelable: true }));
  expect(plot.getAttribute('aria-valuetext')).toBe('0:00. Army: Orcs (you) 400, Fairies 900');
  plot.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageDown', bubbles: true, cancelable: true }));
  for (let index = 0; index < 4; index++) plot.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
  plot.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  expect(watch).toHaveBeenLastCalledWith({ tick: 400 });
  const rows = host.querySelectorAll<HTMLButtonElement>('button.report-moment');
  expect(rows).toHaveLength(4);
  rows[2].click();
  expect(watch).toHaveBeenLastCalledWith(expect.objectContaining({ tick: 2000, x: 20, y: 22 }));
  Array.from(host.querySelectorAll<HTMLButtonElement>('.report-tabs button')).find(tab => tab.textContent === 'Destroyed')!.click();
  expect(host.querySelector('.report-words table')!.textContent).toContain('1,000');
  expect(host.querySelector('.report-soldier')!.textContent).toContain('4 kills · 1 building destroyed · 310 damage');
  expect(host.querySelector('.report-units table')!.textContent).toContain('Grunt92101,000');
});

it('names no moments as buttons when there is no replay', () => {
  const host = document.createElement('div');
  renderBattleReport(host, options(story()));
  expect(host.querySelector('button.report-moment, button.report-marker, .seekable')).toBeNull();
  expect([3, 7, 120, 1240, 9100].map(axisTop)).toEqual([4, 8, 150, 1500, 10000]);
});

it('seeks from saves made during the match', () => {
  const state = match(), recorder = new MatchRecorder(state);
  play(state, 900);
  const early = recorder.export();
  const save = structuredClone(early), envelope = new ReplayPlayer(early);
  envelope.advance(900);
  play(state, 900);
  const player = new ReplayPlayer(recorder.export());
  const step = vi.spyOn(ReplayPlayer.prototype, 'advance');
  return import('../src/core/saves').then(({ saveGame }) => {
    expect(player.addCheckpoint(saveGame(envelope.state), save)).toBe(true);
    const jump = player.forkForSeek(1000);
    expect(jump.state.tick).toBe(900);
    jump.advance(900);
    expect(jump.finished).toBe(true);
    step.mockRestore();
  });
});
