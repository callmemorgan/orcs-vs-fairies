import { stateHash } from '../../src/cli/session';
import { createPerformanceGame } from '../../src/qa/performance';
import { advance, integer, parseScenario, scenarioUrl, setupScenario } from '../../src/qa/scenario';

const usage = `npm run lab -- match [--faction orcs] [--opponent fairies] [--mapSize medium] [--teams 4v4] [--seed 4127] [--biome snow] [--ticks 1200]
npm run lab -- match --stand crossroads|ford|pass [--ally dwarves] plays a Last Stand
npm run lab -- bench [--runs 5] [--ticks 1300]
Add --expect SHA256 to fail on a different final state. Use npm run --silent for JSON.`;

export function run([mode, ...args]: string[]) {
  if (!mode || mode === '--help') return console.log(usage);
  if (mode !== 'match' && mode !== 'bench') throw new Error(usage);
  const allowed = mode === 'bench' ? ['runs'] : ['faction', 'opponent', 'mapSize', 'seed', 'biome', 'teams', 'stand', 'ally'];
  const params = new URLSearchParams();
  for (let i = 0; i < args.length; i += 2) {
    const key = args[i].slice(2);
    if (!args[i].startsWith('--') || ![...allowed, 'ticks', 'expect'].includes(key) ||
        params.has(key) || !args[i + 1] || args[i + 1].startsWith('--')) {
      throw new Error(`Invalid or repeated option: ${args[i]}\n${usage}`);
    }
    params.set(key, args[i + 1]);
  }
  const bench = mode === 'bench';
  if (!params.has('ticks')) params.set('ticks', bench ? '1300' : '1200');
  const scenario = parseScenario(params);
  const runs = bench ? integer('runs', params.get('runs') ?? '5', 50, 1) : 1;
  if (bench && !scenario.ticks) throw new Error('Benchmark requires at least one tick.');
  if (bench) advance(createPerformanceGame(), scenario.ticks);
  const samples: number[] = [];
  let hash: string | undefined;
  for (let i = 0; i < runs; i++) {
    const state = bench ? createPerformanceGame() : setupScenario(scenario);
    const start = performance.now();
    advance(state, scenario.ticks);
    samples.push(performance.now() - start);
    const actual = stateHash(state);
    if (hash && actual !== hash) throw new Error(`Run ${i + 1} diverged: ${actual} vs ${hash}`);
    hash = actual;
    if (i + 1 !== runs) continue;
    const sorted = [...samples].sort((a, b) => a - b);
    const median = (sorted[Math.floor((runs - 1) / 2)] + sorted[Math.floor(runs / 2)]) / 2;
    console.log(JSON.stringify({
      mode, tick: state.tick, hash, medianMs: +median.toFixed(2),
      samplesMs: samples.map(ms => +ms.toFixed(2)),
      ...(bench ? {} : {
        scenario, url: scenarioUrl({ ...scenario, ticks: state.tick }),
        winner: state.winner, draw: state.draw,
        players: state.players.map(({ faction, population, wood, ore, crystal, upgrades }) =>
          ({ faction, population, wood, ore, crystal, upgrades })),
      }),
    }, null, 2));
  }
  if (params.has('expect') && params.get('expect') !== hash) throw new Error('Final state hash mismatch.');
}
