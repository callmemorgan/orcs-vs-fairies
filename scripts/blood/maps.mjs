// Compare the actual compiled Blood program with the game's seed contract.
import { execFileSync } from 'node:child_process';
import { deepStrictEqual, equal } from 'node:assert/strict';
import { build } from 'esbuild';

const bundle = await build({
  stdin: { contents: `
    export * from './src/core/maps';
    export * from './src/core/world-map';
    export * from './src/core/last-stand-map';
    export { dailyStand } from './src/core/last-stand-match';
    export { standWave } from './src/core/last-stand';`, resolveDir: process.cwd() },
  bundle: true, write: false, format: 'esm', platform: 'node',
});
const maps = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
const program = process.argv[2] ?? 'work/ovf';
const at = ({ x, y, level = 0 }) => ({ x, y, level });
const normalize = values => values.map(x => x.toLowerCase());
let passed = 0;
function check(seed, size, count, name) {
  const width = maps.MAP_SIZES[size];
  const source = maps.BATTLEFIELD_IDS.includes(name)
    ? maps.generateStandMap(name, seed, count - 1)
    : name === 'classic' ? maps.generateMatchMap(seed, size, count) : maps.generateWorldMap(seed, size, count, name);
  const result = JSON.parse(execFileSync(program, ['--map', seed, width, count, name].map(String), {encoding: 'utf8'}));
  const id = [seed, size, count, name].join('/');
  equal(result.width, source.width, id);
  const expected = source.terrain ?? source.levels.flatMap(l => l.terrain);
  const ground = normalize(result.ground);
  equal(ground.length, expected.length, id);
  for (let i = 0; i < ground.length; i++) if (ground[i] !== expected[i]) {
    equal(ground[i], expected[i], id + ' terrain at ' + i);
  }
  deepStrictEqual(result.height, source.levels?.flatMap(l => l.elevation) ?? Array(ground.length).fill(0), id + ' elevation');
  deepStrictEqual(result.starts, source.starts.map(at), id + ' starts');
  deepStrictEqual(result.passages, source.transitions?.map(t => at(t.from)) ?? [], id + ' passages');
  deepStrictEqual(result.nodes, source.resources.map(r => ({
    pos: at(r), kind: r.kind[0].toUpperCase() + r.kind.slice(1), amount: r.amount, maximum: r.maxAmount,
  })), id + ' resources');
  passed++;
}

for (const seed of [0, 1977, 4127, 0xffffffff]) {
  for (const size of Object.keys(maps.MAP_SIZES)) check(seed, size, 2, 'classic');
  for (let count = 1; count <= 8; count++) check(seed, 'small', count, 'classic');
  for (const biome of maps.BIOMES) {
    check(seed, 'medium', 2, biome);
    check(seed, 'large', 4, biome);
  }
  for (const field of maps.BATTLEFIELD_IDS) {
    check(seed, 'large', 2, field);
    check(seed, 'large', 3, field);
  }
}
console.log(`Matched ${passed} Blood maps against the original terrain, elevation, starts, entrances and deposits.`);

let waves = 0;
for (const seed of [0, 4127, 0xffffffff]) {
  const compiled = execFileSync(program, ['--waves', String(seed)], { encoding: 'utf8' })
    .trim().split('\n').map(line => JSON.parse(line));
  for (const battlefield of maps.BATTLEFIELD_IDS) {
    for (const teams of [[0, 1], [0, 1, 0]]) {
      const rules = { stand: { battlefield }, survival: { defenderTeam: 0 } };
      for (let number = 1; number <= 32; number++) {
        const expected = maps.standWave({ seed, teams, rules }, number);
        const actual = compiled.shift();
        const id = [seed, battlefield, teams.length, number].join('/');
        equal(actual.number, number, id);
        equal(actual.kind.toLowerCase(), expected.kind, id);
        deepStrictEqual(actual.angles, expected.fronts.map(i => maps.standFacings(battlefield, seed)[i]), id);
        deepStrictEqual(normalize(actual.units), expected.units.flatMap(({role, count}) => Array(count).fill(role)), id);
        equal(actual.vigor, expected.vigor, id);
        waves++;
      }
    }
  }
  equal(compiled.length, 0);
}
console.log(`Matched ${waves} Last Stand waves including troop counts, directions and health multipliers.`);

for (let i=0; i<366; i++) {
  const day = new Date(Date.UTC(2024,0,1+i)).toISOString().slice(0,10);
  const s = JSON.parse(execFileSync(program,['--daily',day]));
  const actual = {
    faction:s.seats[0].faction.toLowerCase(), raiders:s.seats[1].faction.toLowerCase(),
    battlefield:s.field.toLowerCase(),seed:s.seed,daily:s.daily,
  };
  deepStrictEqual(actual, maps.dailyStand(day));
}
console.log('Matched 366 daily Last Stand challenges, including leap day.');
