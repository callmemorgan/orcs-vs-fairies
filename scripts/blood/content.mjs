// The authored campaign text, script conditions, terrain and music live in
// the existing project. This one-way export keeps Blood independent of Node
// at runtime. Regenerate after an edit to those sources.
import { build } from 'esbuild';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { strict as assert } from 'node:assert';

process.chdir(fileURLToPath(new URL('../..', import.meta.url)));
const compiled = await build({
  stdin: { contents: `
    export * from './src/scenarios/campaigns';
    export * from './src/scenarios/conquest-world';
    export { Composer } from './src/audio/composer';
    export { STYLES } from './src/audio/styles';
  `, resolveDir: process.cwd() },
  bundle: true, write: false, platform: 'node', format: 'esm',
});
const source = await import('data:text/javascript;base64,' + Buffer.from(compiled.outputFiles[0].contents).toString('base64'));

const capital = s => s[0].toUpperCase() + s.slice(1);
const tile = { rock: '#', grass: '.', road: '=', mud: '~', water: 'w', bridge: '+', shallows: 's', forest: 'f', snow: '*', sand: '_' };
function actor({label, side, role, definitionId, hp, x, y, order}) {
  assert(!definitionId || definitionId.endsWith('-commander'));
  assert(!order || ['attackMove', 'hold'].includes(order.type));
  return {
    label, side, role: definitionId ? 'Commander' : capital(role), pos: {x, y}, hp,
    ...(order && { order: {task: capital(order.type), ...(order.x && {pos:{x:order.x,y:order.y}})} }),
  };
}
function condition(c) {
  if (!c) return [];
  if (c.type === 'all' || c.type === 'any') return [...c.conditions.flatMap(condition), {op:c.type, value:c.conditions.length}];
  if (c.type === 'time') return [{op:'time', value:c.seconds}];
  if (c.type === 'variable') {
    assert.equal(c.op, 'gte');
    return [{op:'value', name:c.key, value:c.value}];
  }
  assert(['alive', 'dead', 'at'].includes(c.type));
  return [{op:c.type, name:c.actor, pos:c.point, radius:c.radius}];
}

function scene(s) {
  const {id, title, briefing, successText, failureText, seed, rules, escort, stealth, boss} = s;
  assert.equal(s.map.width, 36);
  assert.equal(s.map.height, 36);
  assert.equal(s.map.resources.length, 0);
  assert(s.map.terrain.every(t => tile[t]));
  const terrain = s.map.terrain.map(t => tile[t]).join('');
  return {
    id, title, briefing, success:successText, failure:failureText,
    faction:capital(s.faction), opponent:capital(s.opponent), seed, terrain,
    fixed:rules.fixedArmy, budget:rules.reinforcementBudget, resources:rules.resources, limit:rules.timeLimit,
    army:s.army.map(actor),
    objectives:s.objectives.map(o => ({text:o.text, success:condition(o.success), failure:condition(o.failure)})),
    events:s.events.map(e => ({
      when:condition(e.when),
      actions:e.actions.map(a => {
        assert(['spawn','message','set'].includes(a.type));
        return {op:a.type, actors:a.actors?.map(actor), name:a.key, value:a.value, speaker:a.speaker, text:a.text};
      }),
    })),
    escort, stealth, boss:boss && {...boss, phases:boss.phases.map(p => ({...p, adds:p.adds.map(actor)}))},
    required:s.requiredActions?.[0]?.ability, mechanic:s.requiredActions?.[0]?.text,
  };
}

async function output(file, body) {
  const path = 'blood/data/' + file;
  if (process.argv.includes('--check')) assert.equal(body === await readFile(path, 'utf8'), true, path + ' needs regeneration');
  else await writeFile(path, body);
}

const missions = Object.values(source.SCENARIOS).map(scene);
const story = Object.values(source.CAMPAIGNS).map(c => ({...c, faction:capital(c.faction)}));
const regions = source.CONQUEST_WORLD.regions.map(r => ({ ...r, owner:capital(r.owner), terrain:tile[r.terrain] }));
const list = items => '[\n' + items.map(item => '  ' + JSON.stringify(item)).join(',\n') + '\n]';
await output('campaigns.json', '{\n"campaigns":' + list(story) + ',\n"missions":' + list(missions) + ',\n"regions":' + list(regions) + '\n}\n');

// Record existing Composer performances as data. Preserve the pitches,
// dynamics, note offsets and durations, including the original endings.
const instruments = [
  ['strings','cello','choir','hum','throat','glasspad'],
  ['brass','horn'], ['flute','hollow'], ['harp','lute','shellharp','marimba'],
  ['musicbox','glass','bell','chime','gong'], ['timpani','wardrum','tom','framedrum'],
  ['rim','clatter','bones','shaker','tick','tock','anvil','swell'],
];
const tracks = [];
for (const [name, style] of Object.entries(source.STYLES)) {
  for (const mood of name === 'menu' ? ['calm'] : ['calm','tension','battle','victory','defeat']) {
    const player = new source.Composer(style, 4127);
    const bars = {calm:32,tension:16,battle:24,victory:style.victory.chords.length,defeat:style.defeat.chords.length}[mood];
    let start = 0;
    const notes = [];
    for (let i = 0; i < bars; i++) {
      const bar = player.next(mood);
      const beat = 60000 / bar.tempo;
      for (const n of bar.notes) {
        const voice = instruments.findIndex(group => group.includes(style.parts[n.part].instrument));
        assert(voice >= 0);
        notes.push([Math.round(start + n.at * beat), Math.round(n.beats * beat), n.midi, Math.round(n.velocity * 1000), voice]);
      }
      start += beat * bar.beats;
    }
    tracks.push({name, mood, length:Math.round(start), notes:notes.sort((a,b) => a[0] - b[0]).flat()});
  }
}
await output('score.json', list(tracks) + '\n');
console.log(`${missions.length} missions, ${story.length} campaigns, ${regions.length} regions, ${tracks.length} music cues.`);
