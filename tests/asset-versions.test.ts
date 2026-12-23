import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { HASHED_FILE, lookupModule, precompress, readAssetVersions, rewriteAssetUrls } from '../scripts/build/asset-versions';

describe('asset versions', () => {
  let publicDir: string;
  const write = (path: string, content: string) => writeFile(join(publicDir, 'assets', path), content);
  beforeEach(async () => {
    publicDir = await mkdtemp(join(tmpdir(), 'ovf-assets-'));
    await mkdir(join(publicDir, 'assets/detail'), { recursive: true });
    await write('orc-0.webp', 'image');
    await write('orc-0.json', 'frames');
    await write('detail/orc.webp', 'detail');
    await write('selection-orc.png', 'icon');
    await write('manifest.json', JSON.stringify({
      atlases: [{ key: 'orc-0', image: '/assets/orc-0.webp', data: '/assets/orc-0.json' }],
      assets: { orc: { detail: [{ image: '/assets/detail/orc.webp' }] } },
    }));
  });
  afterEach(() => rm(publicDir, { recursive: true, force: true }));

  it('changes the manifest and the repacked file only', async () => {
    const before = await readAssetVersions(publicDir);
    for (const url of before.urls.values()) expect(url).toMatch(HASHED_FILE);
    expect(JSON.parse(before.manifest).atlases[0]).toEqual({
      key: 'orc-0', image: before.urls.get('/assets/orc-0.webp'), data: before.urls.get('/assets/orc-0.json'),
    });

    await write('orc-0.webp', 'repacked image');
    const after = await readAssetVersions(publicDir);
    const changed = [...after.urls].filter(([url, hashed]) => before.urls.get(url) !== hashed).map(([url]) => url);
    expect(changed.sort()).toEqual(['/assets/manifest.json', '/assets/orc-0.webp']);
  });

  it('keeps files that the manifest names out of the run-time lookup', async () => {
    const { lookup, urls } = await readAssetVersions(publicDir);
    expect(Object.keys(lookup)).toEqual(['selection-orc.png']);
    const { assetUrl } = await import(/* @vite-ignore */ 'data:text/javascript,' + encodeURIComponent(lookupModule(lookup)));
    expect(assetUrl('/assets/selection-orc.png')).toBe(urls.get('/assets/selection-orc.png'));
    expect(assetUrl('/assets/selection-unknown.png')).toBe('/assets/selection-unknown.png');
  });

  it('rejects a manifest that names a missing file', async () => {
    await write('manifest.json', JSON.stringify({ atlases: [{ image: '/assets/gone.webp' }] }));
    await expect(readAssetVersions(publicDir)).rejects.toThrow('/assets/gone.webp');
  });

  it('writes compressed siblings that are never older than their source', async () => {
    const text = 'frames '.repeat(400), names = Array.from({ length: 12 }, (_, index) => join(publicDir, `assets/large-${index}.json`));
    await Promise.all(names.map(name => writeFile(name, text)));
    await precompress(publicDir);
    for (const name of names) {
      const source = await stat(name);
      for (const [extension, decode] of [['.br', brotliDecompressSync], ['.gz', gunzipSync]] as const) {
        expect(decode(await readFile(name + extension)).toString()).toBe(text);
        expect(Math.trunc((await stat(name + extension)).mtimeMs)).toBeGreaterThanOrEqual(Math.trunc(source.mtimeMs));
      }
    }
    await expect(stat(join(publicDir, 'assets/orc-0.json.br'))).rejects.toThrow();
  });

  it('rewrites URLs in literals and templates', () => {
    const urls = new Map([['/assets/a.png', '/assets/a.11111111.png'], ['/assets/b.png', '/assets/b.22222222.png']]);
    const rewrite = (code: string) => rewriteAssetUrls(code, urls);
    expect(rewrite("const x = 'plain';")).toBeNull();
    expect(rewrite("fetch('/assets/a.png')")).toBe("fetch('/assets/a.11111111.png')");
    expect(rewrite('`<img src="/assets/a.png">${y}<img src="/assets/b.png">`'))
      .toBe('`<img src="/assets/a.11111111.png">${y}<img src="/assets/b.22222222.png">`');
    const dynamic = rewrite('list.map(f => `<img src="/assets/portrait-${f.id}.png" alt=""><i>${f.id}</i>`)')!;
    expect(dynamic).toContain('src="${__assetUrl(`/assets/portrait-${f.id}.png`)}" alt=""><i>${f.id}</i>');
    expect(dynamic).toMatch(/^import \{ assetUrl as __assetUrl \} from 'virtual:asset-versions';/);
  });

  it('fails the build for URLs it cannot version', () => {
    expect(() => rewriteAssetUrls("'/assets/gone.png'", new Map())).toThrow('No such file');
    expect(() => rewriteAssetUrls("'/assets/portrait-' + id + '.png'", new Map())).toThrow('template literal');
    expect(() => rewriteAssetUrls('`/assets/${a}-${b}.png`', new Map())).toThrow('one expression');
  });
});
