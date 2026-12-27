// Every ordered pairing, including mirrors, through the native command line.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { ok, equal } from 'node:assert/strict';

const run = promisify(execFile);
const roles = ['Orcs', 'Fairies', 'Dwarves', 'Undead', 'Tideborn', 'Automata'];
const exe = process.argv[2] ?? 'work/ovf';
const seed = Number(process.argv[3] ?? 4127);
const width = Number(process.argv[4] ?? 36);
const battles = roles.flatMap(a => roles.map(b => [a, b]));
const results = new Array(battles.length);
let cursor = 0;
async function play() {
  while (cursor < battles.length) {
    const index = cursor++;
    const pair = battles[index];
    const seats = pair.map((faction, team) => ({faction, team}));
    const { stdout } = await run(exe, ['--simulate', '36000', JSON.stringify({seed, width, seats})]);
    const result = JSON.parse(stdout);
    equal(result.sides.length, 2);
    for (const side of result.sides) {
      ok(side.population >= 0 && side.reserved >= 0 && side.trained > 0);
      ok(side.gathered.wood > 0 && side.gathered.ore > 0);
      ok(Object.values(side.bank).every(x => Number.isFinite(x) && x >= 0));
    }
    results[index] = result;
  }
}
await Promise.all(Array.from({ length: 4 }, play));
for (const {sides, winner, draw, tick, checksum} of results) {
  const label = sides.map(s => s.faction).join(' vs ');
  const name = winner == null ? draw ? 'draw' : 'time limit' : sides[winner].faction;
  console.log(`${label.padEnd(23)} ${name.padEnd(11)} ${tick} ticks  ${checksum}  ${sides.map(s => s.attacks + ' attacks, ' + s.kills + ' kills').join(' / ')}`);
}
const complete = results.filter(r => r.winner !== null || r.draw).length;
console.log(`${complete} of ${results.length} battles finished in 30 simulated minutes on seed ${seed}, width ${width}.`);
ok(complete >= 30, 'Too many unfinished battles');
