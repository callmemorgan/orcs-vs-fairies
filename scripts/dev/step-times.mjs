// Measures the CPU time of every simulation step, optionally against another checkout of the game.
//
//   node scripts/dev/step-times.mjs --ticks 8000 --repeat 3 --base work/base large-2v2-91 huge-4v4-4127
//
// A match is SIZE-TEAMS-SEED. Both versions play the same match in turns, one step each, in one process, and every
// 250th state must be identical. The time of a step is the shortest of its --repeat runs, because the machine may be
// busy. --slow 10 also names the slowest steps. --profile FILE writes a CPU profile of this version for Chrome's DevTools.
import { build } from 'esbuild';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const options = { ticks: '8000', repeat: '3', out: 'work/step-times' }, matches = [], args = process.argv.slice(2);
while (args.length) { const arg = args.shift(); if (arg.startsWith('--')) options[arg.slice(2)] = args.shift(); else matches.push(arg); }
if (!matches.length) throw new Error('Name at least one match, such as large-2v2-91.');
const FACTIONS = ['orcs', 'fairies', 'dwarves', 'undead', 'tideborn', 'automata'];
const ticks = Number(options.ticks), repeat = Number(options.repeat);

async function load(root, name) {
  const outfile = resolve(options.out, `${name}.mjs`);
  mkdirSync(options.out, { recursive: true });
  await build({
    stdin: { contents: "export { createMatch, stepGame, isGameOver } from './src/core/simulation'; export { stateHash } from './src/cli/session'; export { replayChecksum } from './src/core/replays';", resolveDir: resolve(root), loader: 'ts' },
    bundle: true, platform: 'node', format: 'esm', outfile, logLevel: 'error', minify: false,
  });
  return import(`${pathToFileURL(outfile).href}?${Date.now()}`);
}

function start(game, match) {
  const [size, teams, seed] = match.split('-'), counts = teams.split('v').map(Number);
  let id = 0;
  return game.createMatch({ map: { seed: Number(seed), size }, players: counts.flatMap((count, teamId) => Array.from({ length: count }, () => ({ id, teamId, factionId: FACTIONS[(id++ + Number(seed)) % FACTIONS.length], controller: 'ai' }))) });
}

/** The hash ignores the order of the fog, the checksum of a recording does not. */
const identity = ({ stateHash, replayChecksum }, state) => stateHash(state) + replayChecksum(state);
/** Milliseconds of CPU time of this thread. Linux only brings its count up to date when the whole process is asked. */
function cpuTime() { process.cpuUsage(); const { user, system } = process.threadCpuUsage(); return (user + system) / 1000; }
const at = (sorted, share) => sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * share) - 1)];
function report(label, times) {
  const sorted = [...times].sort((a, b) => a - b), over = limit => sorted.length - sorted.findIndex(ms => ms > limit), f = ms => ms.toFixed(2).padStart(7);
  const count = limit => sorted[sorted.length - 1] > limit ? over(limit) : 0;
  console.log(`  ${label.padEnd(5)} average${f(times.reduce((a, b) => a + b, 0) / times.length)}  p50${f(at(sorted, .5))}  p95${f(at(sorted, .95))}  p99${f(at(sorted, .99))}  99.9%${f(at(sorted, .999))}  longest${f(sorted.at(-1))} ms   over 8/16/25 ms: ${count(8)}/${count(16)}/${count(25)}`);
}

const versions = [{ name: 'new', game: await load('.', 'new') }];
if (options.base) versions.unshift({ name: 'old', game: await load(options.base, 'old') });
let session;
if (options.profile) {
  const { Session } = await import('node:inspector/promises');
  session = new Session(); session.connect(); await session.post('Profiler.enable'); await session.post('Profiler.setSamplingInterval', { interval: 200 }); await session.post('Profiler.start');
}
for (const match of matches) {
  const best = versions.map(() => []);
  let state;
  for (let run = 0; run < repeat; run++) {
    const states = versions.map(({ game }) => start(game, match));
    for (let tick = 0; tick < ticks && !versions[0].game.isGameOver(states[0]); tick++) {
      for (let turn = 0; turn < versions.length; turn++) {
        const v = (turn + tick) % versions.length, before = cpuTime();
        versions[v].game.stepGame(states[v], .05);
        const ms = cpuTime() - before;
        if (!(best[v][tick] < ms)) best[v][tick] = ms;
      }
      if (versions.length > 1 && run === 0 && tick % 250 === 249 && identity(versions[0].game, states[0]) !== identity(versions[1].game, states[1])) throw new Error(`${match} differs by tick ${tick + 1}.`);
    }
    state = states.at(-1);
    if (versions.length > 1 && identity(versions[0].game, states[0]) !== identity(versions[1].game, state)) throw new Error(`${match} ended differently.`);
  }
  console.log(`${match}: ${best[0].length} steps, ${state.entities.length} entities at the end, ${versions.at(-1).game.stateHash(state).slice(0, 12)}`);
  versions.forEach(({ name }, v) => report(name, best[v]));
  if (options.slow) versions.forEach(({ name }, v) => console.log(`  slowest ${name}: ${best[v].map((ms, tick) => [ms, tick + 1]).sort((a, b) => b[0] - a[0]).slice(0, Number(options.slow)).map(([ms, tick]) => `${tick}: ${ms.toFixed(1)}`).join(', ')}`));
}
if (session) { const { profile } = await session.post('Profiler.stop'); writeFileSync(options.profile, JSON.stringify(profile)); }
