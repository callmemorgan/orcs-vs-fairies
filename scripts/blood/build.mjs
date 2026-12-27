// A static distribution. No Node, TypeScript or Phaser code runs the match.
import { execFileSync } from 'node:child_process';
import { cp, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

process.chdir(fileURLToPath(new URL('../..', import.meta.url)));
const dest = 'dist-blood';
await mkdir(join(dest, 'assets'), { recursive: true });
execFileSync(process.env.BLOOD ?? 'blood', [
  'build', '.', '--target', 'wasm32-unknown-unknown', '--emit', 'cdylib',
  process.argv.includes('--dev') ? '--dev' : '--release', '-o', join(dest, 'ovf.wasm'),
], { stdio: 'inherit' });
await cp('blood/web', dest, { recursive: true });
await cp('blood/data', dest, { recursive: true });
const catalog = [];
for (const entry of (await readdir('blood/community', {withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name))) {
  if (!entry.isFile() || !entry.name.endsWith('.json') || catalog.length >= 46) continue;
  const bytes = await readFile(join('blood/community',entry.name));
  if (bytes.length > 524288) throw new Error(entry.name + ' exceeds the community file limit.');
  catalog.push(JSON.parse(bytes));
}
await writeFile(join(dest,'community.json'), JSON.stringify(catalog));
const assets = 'public/assets';
const { atlases } = JSON.parse(await readFile(join(assets, 'manifest.json'), 'utf8'));
const pages = [];
for (const {data} of atlases) {
  const page = await readFile('public' + data);
  const header = Buffer.alloc(4);
  header.writeUInt32LE(page.length);
  pages.push(header, page);
}
await writeFile(join(dest, 'sheets.bin'), Buffer.concat(pages));
for (const file of await readdir(assets)) {
  if (file === 'manifest.json' || /\.(avif|webp)$/.test(file)) await cp(join(assets, file), join(dest, 'assets', file));
}
console.log('Blood browser build ready in dist-blood/');
