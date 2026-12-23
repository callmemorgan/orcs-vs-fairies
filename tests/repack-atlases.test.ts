import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';

let folder: string;
beforeEach(() => { folder = mkdtempSync(join(tmpdir(), 'ovf-repack-')); });
afterEach(() => rmSync(folder, { recursive: true, force: true }));

const frame = { frame: { x: 1, y: 1, w: 2, h: 2 }, trimmed: true, spriteSourceSize: { x: 0, y: 0, w: 2, h: 2 }, sourceSize: { w: 4, h: 4 } };
function writeExport(actors: string[]) {
  const frames = Object.fromEntries(actors.map(id => [`${id}/idle/0/0`, frame]));
  writeFileSync(join(folder, 'orc-0.avif'), 'not a picture');
  writeFileSync(join(folder, 'orc-0.json'), JSON.stringify({ frames, meta: { size: { w: 4, h: 4 } } }));
  writeFileSync(join(folder, 'manifest.json'), JSON.stringify({
    assets: Object.fromEntries(actors.map(id => [id, { kind: 'unit', pages: ['orc-0'] }])),
    atlases: [{ key: 'orc-0', image: '/assets/orc-0.avif', data: '/assets/orc-0.json' }],
  }));
}
// "false" stands in for Python, so any attempt to decode or encode a picture fails.
const repack = () => execFileSync('node', ['scripts/repack-atlases.mjs', folder], { env: { ...process.env, PYTHON: 'false' }, stdio: 'pipe' }).toString();

it('leaves a sheet alone when its actors did not change', () => {
  writeExport(['orc-worker']);
  expect(JSON.parse(repack())).toMatchObject({ sheets: 1, repacked: 0, unchanged: 1 });
  expect(readFileSync(join(folder, 'orc-0.avif'), 'utf8')).toBe('not a picture');
});

it('keeps the existing files when a sheet needs packing and that fails', () => {
  writeExport(['orc-worker', 'orc-siege']);
  const manifest = readFileSync(join(folder, 'manifest.json'), 'utf8');
  expect(repack).toThrow();
  expect(readFileSync(join(folder, 'manifest.json'), 'utf8')).toBe(manifest);
  expect(readFileSync(join(folder, 'orc-0.avif'), 'utf8')).toBe('not a picture');
});
