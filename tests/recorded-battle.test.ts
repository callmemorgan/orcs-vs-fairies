// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import { readRecordedBattle, recordedOpening } from '../src/core/recorded-battle';
import { earlierRules } from '../src/core/rules-order';
import { MatchRecorder, ReplayPlayer, decodeReplay, type ReplayArchive } from '../src/core/replays';
import { createGame, isGameOver, stepGame } from '../src/core/simulation';
import { SIMULATION_REVISION } from '../src/core/versions';
import { mountRecordedBattle, recordedBattleAnalysis } from '../src/ui/RecordedBattle';

const real = <T>(revision: string, name: string): T => JSON.parse(gunzipSync(readFileSync(`${process.cwd()}/tests/fixtures/rules-revisions/${revision}/${name}.json.gz`)).toString());
const old = (version: number) => decodeReplay(readFileSync(`${process.cwd()}/tests/fixtures/legacy-replay-v${version}.json`, 'utf8'));

describe('recordings from other rules', () => {
  it.each(['4.0.2', '4.1.0', '4.2.0', '4.3.0'].filter(revision => earlierRules(revision)))('describes a match from rules %s', revision => {
    const end = real<{ time: number; tick: number; winner: number }>(revision, 'replay-result'), battle = readRecordedBattle(decodeReplay(real(revision, 'replay')));
    expect(battle).toMatchObject({ revision, mapSize: 'small', seed: 4127, mission: null, playable: true, players: [{ name: 'Ironclad', computer: true }, { side: 1 }] });
    expect(battle.reason).toContain(revision); expect(battle.reason).toContain(SIMULATION_REVISION); expect(battle.seconds).toBeCloseTo(end.time);
    // Recordings from before 4.3.0 do not name the winner. The summary says so, and points to the right side.
    const winner = battle.players[end.winner].name;
    expect(battle.result).toBe(earlierRules(revision, '4.3.0') ? `Not named in the recording. ${winner} had by far the stronger army at the end.` : `Victory for ${winner}`);
    expect(battle.samples.length).toBeGreaterThan(50); expect(battle.technologies[0].name).not.toContain('-');
  });

  it.each([1, 2, 3])('describes the oldest format %i', version => {
    const battle = readRecordedBattle(old(version));
    expect(battle.reason).toContain(`rules ${version}.0.0`); expect(battle.players.length).toBeGreaterThan(1); expect(battle.result.length).toBeGreaterThan(10);
  });

  it('gives one player the opening, whoever commanded the recording', () => {
    const archive = decodeReplay(real('4.1.0', 'replay')) as ReplayArchive;
    expect(archive.initial.state.controllers).toEqual(['ai', 'ai']);
    expect(recordedOpening(archive).controllers).toEqual(['human', 'ai']);
    const online = structuredClone(archive); online.initial.state.controllers = ['external', 'human'];
    expect(recordedOpening(online).controllers).toEqual(['ai', 'human']);
    expect(archive.initial.state.controllers).toEqual(['ai', 'ai']);
  });

  it('states the recorded winner, draw, or that a newer game is needed', () => {
    const archive = decodeReplay(real('4.0.2', 'replay')) as ReplayArchive;
    expect(readRecordedBattle(decodeReplay({ ...archive, result: { winningTeam: 0, draw: false } })).result).toBe('Victory for Ironclad');
    expect(readRecordedBattle(decodeReplay({ ...archive, result: { winningTeam: null, draw: true } })).result).toBe('Draw');
    expect(readRecordedBattle({ ...archive, simulationRevision: '999.0.0' }).reason).toContain('Reload the page');
    for (const result of [null, {}, { winningTeam: 5, draw: false }, { winningTeam: 0, draw: true }, { winningTeam: 0, draw: false, extra: 1 }]) expect(() => decodeReplay({ ...archive, result })).toThrow('Invalid replay result');
  });

  it('records the result of finished matches and checks it on playback', () => {
    const state = createGame('orcs', 3, 'fairies', { mapSize: 'small' }), recorder = new MatchRecorder(state);
    stepGame(state, .05); expect(recorder.export().result).toBeUndefined();
    state.entities.find(entity => entity.side === 1 && entity.role === 'hq')!.hp = 0; stepGame(state, .05);
    expect(isGameOver(state)).toBe(true);
    const archive = recorder.export(); recorder.dispose(); expect(archive.result).toEqual({ winningTeam: 0, draw: false });
    expect(decodeReplay(JSON.stringify(archive)).result).toEqual(archive.result);
    // An empty match ends in no result, so a recording that claims one is refused.
    const idle = createGame('orcs', 3), quiet = new MatchRecorder(idle), claim = { ...quiet.export(), result: { winningTeam: 0, draw: false } }; quiet.dispose();
    expect(() => new ReplayPlayer(claim)).toThrow('result does not match');
  });

  it('shows the facts, statistics and actions', () => {
    const actions = { play: vi.fn(), charts: vi.fn(), close: vi.fn() }, view = mountRecordedBattle(actions), battle = readRecordedBattle(decodeReplay(real('4.1.0', 'replay')));
    expect(view.element.hidden).toBe(true); view.update(battle); expect(view.element.hidden).toBe(false);
    expect(view.element.textContent).toContain('cannot be played back'); expect(view.element.querySelectorAll('tbody tr')).toHaveLength(2); expect(view.element.textContent).not.toContain('(you)');
    view.element.querySelectorAll('button').forEach(button => button.click());
    for (const action of Object.values(actions)) expect(action).toHaveBeenCalledOnce();
    expect(recordedBattleAnalysis(battle).samples.at(-1)!.players[0].army).toBe(battle.samples.at(-1)!.players[0].units);
    view.update(null); expect(view.element.hidden).toBe(true);
  });
});
