import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import type { Plugin } from 'vite';

const HERE = dirname(fileURLToPath(import.meta.url));
const PHASER_SOURCE = resolve(HERE, '../../node_modules/phaser/src');
const MODULE = '\0phaser-slim';

/** The switches Phaser's own webpack build sets. The game plays sound through Web Audio itself. */
const FEATURES: Record<string, boolean> = {
  CANVAS_RENDERER: true,
  WEBGL_RENDERER: true,
  WEBGL_DEBUG: false,
  FEATURE_SOUND: false,
  PLUGIN_CAMERA3D: false,
  PLUGIN_FBINSTANT: false,
};

/** Bundles phaser-entry.cjs from the sources in the npm package into one ES module. */
export async function bundlePhaser(): Promise<string> {
  const result = await build({
    entryPoints: [resolve(HERE, 'phaser-entry.cjs')],
    bundle: true,
    write: false,
    format: 'esm',
    legalComments: 'none',
    alias: { 'phaser/src': PHASER_SOURCE },
    define: { global: 'globalThis' },
    plugins: [{
      name: 'phaser-features',
      setup({ onLoad }) {
        onLoad({ filter: /[\\/]phaser[\\/]src[\\/].*\.js$/ }, async ({ path }) => ({
          contents: (await readFile(path, 'utf8')).replace(/\btypeof ([A-Z]+_[A-Z0-9]+)\b/g,
            (match, name: string) => name in FEATURES ? String(FEATURES[name]) : match),
        }));
      },
    }],
  });
  return result.outputFiles[0].text;
}

/** Makes `import Phaser from 'phaser'` load the parts this game uses, in development and in production. */
export function slimPhaser(): Plugin {
  return {
    name: 'slim-phaser',
    enforce: 'pre',
    resolveId: id => id === 'phaser' ? MODULE : undefined,
    load: id => id === MODULE ? bundlePhaser() : undefined,
  };
}
