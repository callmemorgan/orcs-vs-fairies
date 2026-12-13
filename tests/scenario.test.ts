import { expect, it, vi } from 'vitest';
import { stateHash } from '../src/cli/session';
import { createGame, stepGame } from '../src/core/simulation';
import { advance, parseScenario, prepareTakeover, scenarioUrl, setupScenario } from '../src/qa/scenario';
import { run } from '../scripts/dev/lab';

it('reproduces the headless match at a non-round tick before transferring control', async () => {
  const scenario = parseScenario(new URLSearchParams('faction=automata&opponent=undead&mapSize=small&seed=0&ticks=203'));
  expect(parseScenario(new URL(scenarioUrl(scenario)).searchParams)).toEqual(scenario);
  const expected = createGame('automata', 0, 'undead', { mapSize: 'small', controllers: ['ai', 'ai'] });
  for (let i = 0; i < 203; i++) stepGame(expected, .05);
  const yieldFrame = vi.fn(async () => {});
  const actual = await prepareTakeover(scenario, yieldFrame);
  expect(yieldFrame).toHaveBeenCalledTimes(2);
  expected.controllers[0] = 'human';
  expect(stateHash(actual)).toBe(stateHash(expected));
});

it('stops advancing at match end', () => {
  const state = setupScenario(parseScenario(new URLSearchParams()));
  state.winner = 0;
  advance(state, 100);
  expect(state.tick).toBe(0);
});

it.each(['ticks=-1', 'ticks=54001', 'seed=4294967296', 'seed=', 'faction=constructor', 'mapSize=bad', 'opponent=__proto__'])(
  'rejects invalid scenario parameter %s', query => {
    expect(() => parseScenario(new URLSearchParams(query))).toThrow();
  },
);

it('checks the expected hash and reports a repeatable benchmark', () => {
  const output = vi.spyOn(console, 'log').mockImplementation(() => {});
  try {
    const args = ['bench', '--runs', '2', '--ticks', '10'];
    run(args);
    const result = JSON.parse(output.mock.calls[0][0]);
    expect(result.samplesMs).toHaveLength(2);
    expect(result.tick).toBe(10);
    expect(result.hash).toMatch(/^[a-f0-9]{64}$/);
    run([...args, '--expect', result.hash]);
    expect(() => run([...args, '--expect', '0'.repeat(64)])).toThrow(/mismatch/);
    expect(() => run(['match', '--runs', '2'])).toThrow();
  } finally {
    output.mockRestore();
  }
});
