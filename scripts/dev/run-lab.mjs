// Bundle in memory so every invocation uses current source, even before a build.
import { build } from 'esbuild';
const { outputFiles } = await build({
  entryPoints: ['scripts/dev/lab.ts'],
  bundle: true, platform: 'node', format: 'esm', write: false,
});
const { run } = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));
try {
  run(process.argv.slice(2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
