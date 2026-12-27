// Compare the two independent target builds at the same simulation ticks.
// The Wasm module is freestanding. No DOM, renderer, assets or server required.
import { readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { deepEqual, equal } from 'node:assert/strict';
import { Runtime } from '../../blood/web/runtime.mjs';

const executable = process.argv[2] ?? 'work/ovf';
const path = process.argv[3] ?? 'dist-blood/ovf.wasm';
const bytes = await readFile(path);
const module = await WebAssembly.compile(bytes);
deepEqual(WebAssembly.Module.imports(module), []);
const api = new Runtime(await WebAssembly.instantiate(module), 1);
const factions = ['Orcs', 'Fairies', 'Dwarves', 'Undead', 'Tideborn', 'Automata'];
const biomes = ['Classic', 'Marsh', 'Forest', 'Desert', 'Temperate', 'Snow'];
const modes = ['Annihilation', 'Hill', 'Relics', 'Survival', 'Stand', 'Annihilation'];
const seats = (a,b) => [{faction:a,team:0}, {faction:b,team:1}];
let count = 0;
function compare(label, setup, ticks) {
  const options = JSON.stringify(setup);
  const report = JSON.parse(execFileSync(executable, ['--simulate', String(ticks), options], {encoding:'utf8'}));
  api.load(-2, options);
  const actual = api.step(ticks);
  equal(actual, report.checksum, label + ' at tick ' + ticks);
  count++;
}

try {
  for (let i=0; i<6; i++) {
    const pair = seats(factions[i], factions[(i+1)%6]);
    compare(biomes[i], {seats:pair, biome:biomes[i], seed:4127, mode:modes[i], width:36}, 3600);
  }
  compare('Eight armies', {seats:Array.from({length:8},(_,i)=>({faction:factions[i%6], team:i%2})),seed:0xffffffff}, 900);
  const {missions} = JSON.parse(await readFile('blood/data/campaigns.json', 'utf8'));
  for (const mission of missions) {
    const pair = seats(mission.faction, mission.opponent);
    pair[0].control = 'Player';
    pair[1].control = 'External';
    compare(mission.id, {mission, seats:pair, age:3, seed:mission.seed, width:36, resources:mission.resources}, 540);
  }
  console.log(`Native and Wasm matched in ${count} simulations, including every mission.`);
} finally {
  api.close();
}
