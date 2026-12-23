import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { brotliCompressSync, brotliDecompressSync, gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { createRtsServer } from '../../src/server/server';

function rawRequest(url: string, options: { method?: string; headers?: Record<string, string> } = {}) {
  return new Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: Buffer }>((resolve, reject) => {
    const req = httpRequest(url, { method: options.method ?? 'GET', headers: options.headers }, res => {
      const chunks: Buffer[] = [];
      res.on('data', chunk => chunks.push(Buffer.from(chunk)));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.end();
  });
}

describe('static asset HTTP delivery', () => {
  it('compresses text/JSON/JS with br or gzip, streams raw AVIF, supports HEAD, ETag 304, and smart Cache-Control', async () => {
    const root = await mkdtemp(join(tmpdir(), 'ovf-static-'));
    const dataDir = join(root, 'data');
    const staticDir = join(root, 'dist');
    try {
      await mkdir(join(staticDir, 'assets'), { recursive: true });
      const html = '<!doctype html><html><body>' + 'a'.repeat(2048) + '</body></html>';
      const hashedJs = 'export const payload = ' + JSON.stringify('x'.repeat(8192)) + ';\n';
      const manifest = JSON.stringify({ schemaVersion: 1, assets: {}, atlases: [], pad: 'm'.repeat(4096) });
      const sheet = await readFile('public/assets/orc-0.avif');
      await writeFile(join(staticDir, 'index.html'), html);
      await writeFile(join(staticDir, 'assets/main-AbCd1234.js'), hashedJs);
      await writeFile(join(staticDir, 'assets/manifest.json'), manifest);
      await writeFile(join(staticDir, 'assets/orc-0.avif'), sheet);

      const server = await createRtsServer({ dataDir, staticDir, port: 0 });
      try {
        // Brotli compression + immutable cache on Vite-hashed JS bundle
        const brRes = await rawRequest(`${server.url}/assets/main-AbCd1234.js`, {
          headers: { 'Accept-Encoding': 'gzip, deflate, br' },
        });
        expect(brRes.status).toBe(200);
        expect(brRes.headers['content-encoding']).toBe('br');
        expect(brRes.headers['vary']).toBe('Accept-Encoding');
        expect(brRes.headers['cache-control']).toBe('public, max-age=31536000, immutable');
        expect(Number(brRes.headers['content-length'])).toBe(brRes.body.length);
        expect(brRes.body.length).toBeLessThan(hashedJs.length / 4);
        expect(brotliDecompressSync(brRes.body).toString('utf8')).toBe(hashedJs);

        // Respects q=0 for br and falls back to gzip
        const gzRes = await rawRequest(`${server.url}/assets/manifest.json`, {
          headers: { 'Accept-Encoding': 'br;q=0, gzip;q=1' },
        });
        expect(gzRes.status).toBe(200);
        expect(gzRes.headers['content-encoding']).toBe('gzip');
        expect(gzRes.headers['cache-control']).toBe('no-cache');
        expect(gzRes.headers['etag']).toBeTruthy();
        expect(gunzipSync(gzRes.body).toString('utf8')).toBe(manifest);

        // ETag conditional request returns 304 Not Modified with empty body
        const notModified = await rawRequest(`${server.url}/assets/manifest.json`, {
          headers: { 'If-None-Match': String(gzRes.headers['etag']), 'Accept-Encoding': 'br' },
        });
        expect(notModified.status).toBe(304);
        expect(notModified.body.length).toBe(0);

        // Binary AVIF atlas is streamed uncompressed with Content-Length. A plain name must be revalidated
        const sheetRes = await rawRequest(`${server.url}/assets/orc-0.avif`, {
          headers: { 'Accept-Encoding': 'br, gzip' },
        });
        expect(sheetRes.status).toBe(200);
        expect(sheetRes.headers['content-type']).toBe('image/avif');
        expect(sheetRes.headers['content-encoding']).toBeUndefined();
        expect(sheetRes.headers['cache-control']).toBe('no-cache');
        expect(Number(sheetRes.headers['content-length'])).toBe(sheet.length);
        expect(sheetRes.body.equals(sheet)).toBe(true);

        // HEAD returns metadata + Content-Length with empty body
        const headRes = await rawRequest(`${server.url}/assets/orc-0.avif`, { method: 'HEAD' });
        expect(headRes.status).toBe(200);
        expect(Number(headRes.headers['content-length'])).toBe(sheet.length);
        expect(headRes.body.length).toBe(0);

        // HTML uses no-cache and supports compression
        const htmlRes = await rawRequest(`${server.url}/`, { headers: { 'Accept-Encoding': 'br' } });
        expect(htmlRes.status).toBe(200);
        expect(htmlRes.headers['cache-control']).toBe('no-cache');
        expect(htmlRes.headers['content-encoding']).toBe('br');
        expect(brotliDecompressSync(htmlRes.body).toString('utf8')).toBe(html);

        // Malformed URI encoding returns 400 cleanly
        const badUri = await rawRequest(`${server.url}/%E0%A4%A`);
        expect(badUri.status).toBe(400);
      } finally {
        await server.close();
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('caches hashed artwork for a year and sends precompressed siblings unless they are stale', async () => {
    const root = await mkdtemp(join(tmpdir(), 'ovf-static-'));
    const assets = join(root, 'dist/assets');
    try {
      await mkdir(join(assets, 'detail'), { recursive: true });
      const source = JSON.stringify({ frames: 'x'.repeat(4096) }), sibling = brotliCompressSync(source + ' ');
      await writeFile(join(assets, 'detail/orc.0a1b2c3d.webp'), 'image');
      for (const name of ['fresh', 'stale']) {
        await writeFile(join(assets, `${name}.0a1b2c3d.json`), source);
        await writeFile(join(assets, `${name}.0a1b2c3d.json.br`), sibling);
      }
      await utimes(join(assets, 'fresh.0a1b2c3d.json'), 1000, 1000);
      await utimes(join(assets, 'fresh.0a1b2c3d.json.br'), 1000, 1000);
      await utimes(join(assets, 'stale.0a1b2c3d.json.br'), 1000, 1000);
      const server = await createRtsServer({ dataDir: join(root, 'data'), staticDir: join(root, 'dist'), port: 0 });
      const get = (path: string, method = 'GET') => rawRequest(server.url + path, { method, headers: { 'Accept-Encoding': 'br' } });
      try {
        expect((await get('/assets/detail/orc.0a1b2c3d.webp')).headers['cache-control']).toBe('public, max-age=31536000, immutable');
        expect((await get('/assets/detail/orc.ffffffff.webp')).status).toBe(404);

        const fresh = await get('/assets/fresh.0a1b2c3d.json');
        expect(fresh.headers['content-encoding']).toBe('br');
        expect(fresh.headers['content-type']).toBe('application/json; charset=utf-8');
        expect(fresh.body.equals(sibling)).toBe(true);
        const head = await get('/assets/fresh.0a1b2c3d.json', 'HEAD');
        expect(Number(head.headers['content-length'])).toBe(sibling.length);
        expect(head.body.length).toBe(0);

        const stale = await get('/assets/stale.0a1b2c3d.json');
        expect(brotliDecompressSync(stale.body).toString('utf8')).toBe(source);
      } finally {
        await server.close();
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
