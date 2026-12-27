// Run from a checkout with npm ci and Blood installed. Chrome tests are
// opt-in because they require an external browser and Playwright.
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { equal, ok } from 'node:assert/strict';

process.chdir(fileURLToPath(new URL('../..', import.meta.url)));
const args = new Set(process.argv.slice(2));
const options = {stdio:'inherit'};
const blood = (...args)=>execFileSync(process.env.BLOOD ?? 'blood',args,options);
const run = (name,...args)=>execFileSync(process.execPath,['scripts/blood/'+name+'.mjs',...args],options);
const exe = 'work/ovf';
await mkdir('work',{recursive:true});
blood('check');
blood('lint');
blood('test','--show-output');
if (args.has('--sanitizers')) {
  blood('test','--asan','--show-output');
  blood('test','--ubsan','--show-output');
}
blood('build','--release','-o',exe);
run('build');
run('content','--check');
run('maps',exe);
run('parity',exe);
for (const scene of ['menu','game','stand','editor','campaign','community','analysis']) {
  const path = 'work/blood-'+scene+'.png';
  execFileSync(exe,['--snapshot',scene,path,'1280','768'],options);
  const data = await readFile(path);
  equal(data.subarray(1,4).toString(),'PNG');
  equal(data.readUInt32BE(16),1280);
  equal(data.readUInt32BE(20),768);
  ok(data.length>50000,scene);
}
const out = resolve('work','blood-smoke-'+Date.now());
run('tournament','--exe',exe,'--out',out);
const file = resolve(out,'tournament.json');
const results = JSON.parse(await readFile(file,'utf8'));
equal(results.games.length,2);
for (const match of results.games) {
  equal(match.state,'battle');
  equal(match.seats[match.winner],0);
  ok(match.stats[match.winner].accepted>0);
}
run('network');
run('hosting');
run('seasons');
if (args.has('--browser')) {
  process.env.OVF_TOURNAMENT = file;
  run('browser');
}
await rm(out,{recursive:true});
if (args.has('--ladder')) {
  for (const seed of ['4127','1977']) for (const width of ['36','48','64']) run('ladder',exe,seed,width);
}
console.log('Blood verification passed.');
