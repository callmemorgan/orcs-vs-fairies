// Build the supplied SVG artwork into data-only 80x80 RGBA sprites. This is
// an authoring utility. The game never parses HTML, SVG or JavaScript mods.
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

process.chdir(fileURLToPath(new URL('../..', import.meta.url)));
const compiled = await build({
  entryPoints: ['./src/core/example-mod.ts'], platform:'node', format:'esm',
  loader: {'.svg':'text'}, bundle:true, write:false,
});
const { exampleMod } = await import('data:text/javascript;base64,' + Buffer.from(compiled.outputFiles[0].contents).toString('base64'));
const pack = exampleMod(), faction = pack.factions[0];
function art(id) {
  const png = execFileSync('rsvg-convert',['-w','80','-h','80'],{input:pack.art[id].svg});
  return execFileSync('magick',['png:-','-depth','8','rgba:-'],{input:png}).toString('base64');
}
const tech = faction.research[0];
// Blood assigns the two recruits to distinct slots, each with its own order.
const slots = ['Melee','Spear','Barracks'];
const variants = [...faction.units,...faction.buildings].map((u,i)=>({
  role:slots[i], name:u.name, description:u.description,
  stats:{price:u.cost, hp:u.hp, seconds:u.trainTime ?? u.buildTime, size:u.size,
    damage:u.damage, armor:u.armor, reach:u.range, speed:u.speed, cooldown:u.cooldown, sight:u.sight},
  healing:u.ability === 'heal' ? 35 : 0, art:art(u.id),
}));
const addon = {format:'ovf-blood-faction', version:1, id:pack.id, name:pack.name, base:'Fairies',
  description:faction.description, variants,
  weapons:{ name:tech.name, description:tech.description, seconds:tech.researchTime,
    price:tech.cost, multiplier:tech.effects.damage }};
await writeFile('blood/community/lantern.json', JSON.stringify(addon,null,2)+'\n');
