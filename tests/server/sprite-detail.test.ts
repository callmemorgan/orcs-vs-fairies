import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { createRtsServer } from '../../src/server/server';

it('serves the high-density sprite advertised by the game manifest as WebP', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'ovf-art-'));
  try {
    const server = await createRtsServer({ dataDir, staticDir: 'public', port: 0 });
    try {
      const manifest = JSON.parse(await readFile('public/assets/manifest.json', 'utf8'));
      const path = manifest.assets['orc-melee'].detail[0].image;
      const response = await fetch(server.url + path);
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toBe('image/webp');
      expect(Buffer.from(await response.arrayBuffer())).toEqual(await readFile('public' + path));
    } finally {
      await server.close();
    }
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});
