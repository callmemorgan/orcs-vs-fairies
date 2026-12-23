// Runs one TypeScript file: node scripts/verify-browser/run-ts.mjs FILE [ARGUMENTS...]
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const [entry, ...args] = process.argv.slice(2);
const directory = await mkdtemp(join(tmpdir(), 'ovf-run-')), outfile = join(directory, 'entry.mjs');
try {
  await build({ entryPoints: [entry], bundle: true, platform: 'node', format: 'esm', loader: { '.svg': 'text' }, outfile, logLevel: 'error' });
  process.argv = [process.execPath, resolve(entry), ...args];
  await import(pathToFileURL(outfile).href);
} finally { await rm(directory, { recursive: true, force: true }); }
