/** Export an offline review page. Reuse the real atlases at their original coordinates. */
import { existsSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('../../', import.meta.url));
const path = resolve(root, 'work/model-viewer.html');
const read = name => JSON.parse(readFileSync(resolve(root, 'public/assets', basename(name)), 'utf8'));
const manifest = read('manifest.json');
const names = new Map();
const { outputFiles } = await build({
  stdin: {
    resolveDir: root,
    contents: `
      import { contentFactions, createContentBundle } from './src/core/content-registry';
      import { exampleMod } from './src/core/example-mod';
      import { COSMETICS } from './src/online/cosmetics';
      export { COSMETICS };
      export const factions = contentFactions(createContentBundle([exampleMod()]));
    `,
  },
  bundle: true, write: false, platform: 'node', format: 'esm', loader: { '.svg': 'text' },
});
const { factions, COSMETICS } = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));
for (const faction of Object.values(factions)) {
  for (const def of [...faction.unitDefinitions, ...faction.buildingDefinitions]) {
    const id = def.artId ?? def.id;
    if (!names.has(id)) names.set(id, def.name);
  }
}
for (const item of COSMETICS) names.set(item.id, item.name);
const frames = new Map();
for (const page of manifest.atlases) {
  for (const [name, record] of Object.entries(read(page.data).frames)) {
    const {x,y,w,h} = record.frame, offset = record.spriteSourceSize;
    frames.set(name, [basename(page.image), x,y,w,h,offset.x,offset.y]);
  }
}

const models = [];
const title = id => id.split(/[-:]/).map(part => part[0].toUpperCase() + part.slice(1)).join(' ');
for (const [id, asset] of Object.entries(manifest.assets)) {
  const slug = id.replace(':','-');
  const model = {
    id, kind: asset.kind, name: names.get(id) ?? title(id),
    // The biome scenery is built from Python. Its scenes exist after scenery.py ran with --save.
    scene: asset.biome ? 'work/scenery/scenes/'+id+'.blend' : 'art/blender/scenes/'+asset.kind+'-'+slug+'.blend', anchor: asset.anchor,
    width:asset.width, height:asset.height,
    clips: {},
  };
  if (asset.crop) {
    model.clips.idle = { fps: 1, loop: true, rows: [[[basename(asset.image), ...asset.crop]]] };
  } else if (asset.image) {
    model.clips.idle = { fps: asset.fps ?? 1, loop: true,
      rows: [Array.from({ length: asset.frames ?? 1 }, (_,i) => [
        basename(asset.image), i*asset.width, 0, asset.width, asset.height, 0, 0,
      ])] };
  } else {
    for (const [key,clip] of Object.entries(asset.animations)) {
      model.clips[key] = {fps:clip.fps, loop:clip.loop, rows:Object.values(clip.directions).map(row =>
        row.map(frame => {
          const cell = frames.get(frame);
          if (!cell) throw new Error('Missing sprite '+frame);
          return cell;
        })
      )};
    }
  }
  if (asset.detail) {
    model.detail = asset.detail.map(grid => ({ ...grid, image: 'detail/' + basename(grid.image) }));
    let first = 0;
    for (const clip of Object.values(model.clips)) {
      clip.detailStart = first;
      first += clip.rows[0].length;
    }
  }
  if (id.endsWith('-commander') || id.endsWith('-victory-banner') || id.endsWith('-honor-seal')) {
    model.clips.collection = {fps: 1, loop: false, rows: [[['cosmetic-'+id.replace('core:','')+'.webp',0,0,160,160,0,0]]]};
  }
  models.push(model);
}
for (const key of ['ui-hold','ui-halt']) {
  const w = 128, h = 128;
  models.push({ id:key, name:title(key.slice(3)), kind:'order', scene:'art/models/'+key+'.blend', anchor:[w/2,h/2],width:w,height:h,
    clips:{idle:{fps:1,loop:false,rows:[[[key+'.webp',0,0,w,h,0,0]]]}} });
}
models.sort((a,b) => a.name.localeCompare(b.name));
// Reference renders are optional. A clean checkout can browse the game pages
// directly, then regenerate this index after running the full Blender audit.
for (const model of models) {
  const folder = resolve(root,'work/base-qa/renders');
  let start=1;
  const states = model.kind==='unit' ? ['idle','walk','attack','death']
    : model.kind==='building' ? ['idle','construction','death','open'] : ['idle'];
  for (const state of states) {
    const clip=model.clips[state];
    if (!clip) continue;
    const files=clip.rows.map((row,d)=>row.map((_,i)=>{
      if (model.kind==='unit') return model.id.replace(':','-')+'/'+d+'-'+String(start+i).padStart(4,'0')+'.png';
      return model.id+(start+i>1?'-'+(start+i):'')+'.png';
    }));
    if(files.flat().every(file=>existsSync(resolve(folder,file))))clip.renders=files;
    start+=clip.rows[0].length;
  }
}
const html = readFileSync(new URL('model-viewer.html', import.meta.url),'utf8');
const studios = ['orcs','fairies','dwarves','undead','tideborn','automata','lantern']
  .filter(id=>existsSync(resolve(root,'work/model-gallery/scenes',id+'.blend')));
mkdirSync(dirname(path), { recursive:true });
writeFileSync(path, html
  .replace('/* STUDIOS */[]', JSON.stringify(studios))
  .replace('/* MODEL_INDEX */[]', () => JSON.stringify(models).replaceAll('<','\\u003c')));
console.log('Built', path, 'with', models.length, 'models.');
