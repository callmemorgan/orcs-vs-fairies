// Plays computer matches in several processes and prints each faction's share of wins.
//
//   node scripts/dev/balance.mjs --seeds 5,11 --sizes small,medium --jobs 4 --out work/balance.json
//
// Every ordered pairing of different factions is played on every seed and size. An unfinished game counts as half.
// One map can suit one faction, so a few seeds say little. --from 5000 --games 3 gives every game a map of its own:
// three for each pairing and size, on seeds counted from 5000.
// --pairs orcs:fairies,fairies:orcs limits the pairings. --difficulty hard:easy sets the first and second player.
import { fork } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const FACTIONS = ['orcs', 'fairies', 'dwarves', 'undead', 'tideborn', 'automata'];
const MAX_TICKS = 20 * 60 * 40;

if (process.env.BALANCE_WORKER) {
  const { createGame, isGameOver, stepGame } = await import(process.env.BALANCE_WORKER);
  process.on('message', game => {
    const [first, second] = (game.difficulty ?? 'normal:normal').split(':');
    const state = createGame(game.faction, game.seed, game.opponent, { mapSize: game.size, controllers: ['ai', 'ai'], ai: [{ difficulty: first }, { difficulty: second }] });
    const start = process.cpuUsage();
    while (state.tick < MAX_TICKS && !isGameOver(state)) stepGame(state, .05);
    const { user, system } = process.cpuUsage(start);
    process.send({ ...game, winner: state.winner, seconds: Math.round(state.time), cpuSeconds: (user + system) / 1e6, upgrades: state.players.map(p => p.upgrades) });
  });
  process.send('ready');
} else {
  const options = {};
  for (let i = 2; i < process.argv.length; i += 2) options[process.argv[i].slice(2)] = process.argv[i + 1];
  const seeds = (options.seeds ?? '5').split(',').map(Number), sizes = (options.sizes ?? 'small,medium').split(',');
  const pairs = options.pairs?.split(',').map(pair => pair.split(':')) ?? FACTIONS.flatMap(a => FACTIONS.filter(b => b !== a).map(b => [a, b]));
  const rounds = options.games ? Array(Number(options.games)).fill(0) : seeds;
  const games = rounds.flatMap(seed => sizes.flatMap(size => pairs.map(([faction, opponent]) => ({ seed, size, faction, opponent, difficulty: options.difficulty }))));
  if (options.games) games.forEach((game, index) => { game.seed = Number(options.from ?? 5000) + index; });
  const out = resolve(options.out ?? 'work/balance.json'), bundle = `${out}.bundle.mjs`;
  mkdirSync(dirname(out), { recursive: true });
  // The bundle keeps the rules of this moment, so the source may change while the sample runs.
  const { build } = await import('esbuild');
  await build({ entryPoints: ['src/core/simulation.ts'], bundle: true, platform: 'node', format: 'esm', outfile: bundle, logLevel: 'error' });
  const results = [], started = Date.now();
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(Number(options.jobs ?? 4), games.length) }, () => new Promise((done, fail) => {
    const worker = fork(fileURLToPath(import.meta.url), { env: { ...process.env, BALANCE_WORKER: bundle } });
    worker.on('error', fail);
    worker.on('exit', code => code ? fail(new Error(`A worker stopped with code ${code}.`)) : done());
    worker.on('message', message => {
      if (message !== 'ready') { results.push(message); writeFileSync(out, JSON.stringify(results)); }
      if (next < games.length) worker.send(games[next++]); else worker.disconnect();
    });
  })));
  report(results);
  console.log(`${Math.round((Date.now() - started) / 1000)} s, ${Math.round(results.reduce((sum, r) => sum + r.cpuSeconds, 0))} s of CPU time`);

  function report(played) {
    const share = (faction, size) => {
      const mine = played.filter(g => (g.faction === faction || g.opponent === faction) && (!size || g.size === size));
      const won = mine.reduce((sum, g) => sum + (g.winner === null ? .5 : (g.winner === 0 ? g.faction : g.opponent) === faction ? 1 : 0), 0);
      return mine.length ? `${Math.round(100 * won / mine.length)}% of ${mine.length}` : '-';
    };
    console.log(['faction'.padEnd(10), 'all'.padEnd(12), ...sizes.map(size => size.padEnd(12))].join(''));
    for (const faction of FACTIONS) console.log([faction.padEnd(10), share(faction).padEnd(12), ...sizes.map(size => share(faction, size).padEnd(12))].join(''));
    const lengths = played.map(g => g.seconds).sort((a, b) => a - b);
    console.log(`${played.length} games, first player won ${played.filter(g => g.winner === 0).length}, unfinished ${played.filter(g => g.winner === null).length}, median ${Math.round(lengths[lengths.length >> 1] / 60)} min, longest ${Math.round(lengths.at(-1) / 60)} min`);
  }
}
