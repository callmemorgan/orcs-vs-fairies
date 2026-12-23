/**
 * Runs the scripts/verify_*.mjs browser checks and prints which passed.
 *
 *   OVF_PLAYWRIGHT_MODULE=/path/to/playwright/index.mjs npm run verify:browser [-- [--jobs N] [--list] [NAME...]]
 *
 * docs/BROWSER_CHECKS.md lists the prerequisites.
 */
import { execFileSync, spawn } from 'node:child_process';
import { createWriteStream, existsSync } from 'node:fs';
import { mkdir, readFile, readdir, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHECKS, RETIRED } from './checks.mjs';

const root = resolve(fileURLToPath(import.meta.url), '../../..');
process.chdir(root);
const TIMEOUT_MS = Number(process.env.OVF_VERIFY_TIMEOUT_SECONDS ?? 420) * 1000;
const output = resolve(process.env.OVF_VERIFY_OUTPUT ?? 'work/verify-browser');

const args = process.argv.slice(2);
const jobsAt = args.indexOf('--jobs');
const jobs = jobsAt < 0 ? 2 : Number(args.splice(jobsAt, 2)[1]);
if (!Number.isInteger(jobs) || jobs < 1) throw new Error('--jobs needs a positive number.');
if (args.includes('--list')) {
  for (const check of CHECKS) console.log(`${check.name.padEnd(24)}${check.server}`);
  for (const [name, reason] of Object.entries(RETIRED)) console.log(`${name.padEnd(24)}not run: ${reason}`);
  process.exit();
}
const unknown = args.filter(name => !CHECKS.some(check => check.name === name));
if (unknown.length) throw new Error(`Unknown or retired check: ${unknown.join(', ')}. Use --list.`);
const selected = CHECKS.filter(check => !args.length || args.includes(check.name));
const needs = kind => selected.some(check => check.server === kind);

const listed = new Set([...CHECKS.map(check => check.name), ...Object.keys(RETIRED), 'served_build']);
for (const file of await readdir('scripts')) {
  const name = /^verify_(.+)\.mjs$/.exec(file)?.[1];
  if (name && !listed.has(name)) throw new Error(`Add ${file} to scripts/verify-browser/checks.mjs.`);
}

const git = (...parameters) => execFileSync('git', parameters, { encoding: 'utf8' }).trim();
const environment = {
  ...process.env,
  OVF_PLAYWRIGHT_TARGET: process.env.OVF_PLAYWRIGHT_MODULE ?? 'playwright',
  OVF_PLAYWRIGHT_MODULE: join(root, 'scripts/verify-browser/playwright.mjs'),
};

const children = new Set();
function start(command, { env, log }) {
  // Its own process group lets a timeout also stop the browser and servers that a check started.
  const child = spawn(command[0], command.slice(1), { env, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
  child.stdout.pipe(log, { end: false }); child.stderr.pipe(log, { end: false });
  children.add(child); child.once('exit', () => children.delete(child));
  return child;
}
const stop = child => { try { process.kill(-child.pid, 'SIGTERM'); } catch { /* It has already exited. */ } };
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { for (const child of children) stop(child); process.exit(130); });

const freePort = () => new Promise((settle, reject) => {
  const server = createServer().once('error', reject).listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => settle(port)); });
});
async function serve(name, command, env) {
  const port = await freePort(), url = `http://127.0.0.1:${port}`;
  const child = start(command(port), { env: { ...environment, ...env(port) }, log: createWriteStream(join(output, `${name}-server.log`)) });
  for (let attempt = 0; attempt < 200; attempt++) {
    if (child.exitCode !== null) throw new Error(`The ${name} server stopped. See ${output}/${name}-server.log.`);
    if (await fetch(url).then(response => response.ok, () => false)) return url;
    await new Promise(settle => setTimeout(settle, 150));
  }
  throw new Error(`The ${name} server did not answer.`);
}

function execute(command, env, log) {
  return new Promise(settle => {
    const child = start(command, { env, log });
    const timer = setTimeout(() => { log.write(`\nStopped after ${TIMEOUT_MS / 1000} seconds.\n`); stop(child); }, TIMEOUT_MS);
    child.once('error', error => { clearTimeout(timer); log.write(String(error)); settle(false); });
    child.once('exit', code => { clearTimeout(timer); settle(code === 0); });
  });
}

await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
const context = { head: git('rev-parse', 'HEAD') };
const urls = {};
const results = [];
/** The sealed checks compare the build, the fixtures and the drivers with one commit. */
let sealedProblem;
async function prepareSealed() {
  if (git('status', '--porcelain')) return 'commit or remove local changes first';
  const modules = join(output, 'modules');
  const receipt = JSON.parse(execFileSync(process.execPath, ['scripts/world/prepare.mjs', context.head, modules], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }));
  const env = { OVF_PRODUCTION_SOURCE_COMMIT: context.head, OVF_WORLD_MODULES: modules, OVF_WORLD_PREPARATION_SHA256: receipt.preparationSha256 };
  context.sealed = { env, native: (...rest) => [process.execPath, 'scripts/world/run-native.mjs', context.head, modules, receipt.preparationSha256, ...rest] };
}

try {
  if (needs('hosted') || needs('sealed')) {
    if (!existsSync('dist/index.html') || !existsSync('dist-server/rts-server.js')) throw new Error('Run npm run build && npm run build:server first.');
    if (needs('sealed')) sealedProblem = await prepareSealed().catch(error => `the sealed inputs could not be prepared: ${/^\w*Error.*$/m.exec(error.stderr ?? '')?.[0] ?? error.message}`);
    urls.hosted = urls.sealed = await serve('hosted', () => [process.execPath, 'dist-server/rts-server.js'],
      port => ({ RTS_HOST: '127.0.0.1', RTS_PORT: String(port), RTS_DATA_DIR: join(output, 'server-data'), RTS_STATIC_DIR: 'dist', RTS_SPECTATOR_DELAY_SECONDS: '30' }));
  }
  if (needs('source')) urls.source = await serve('source', port => [process.execPath, 'node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], () => ({}));

  const waiting = [...selected];
  const worker = async () => {
    for (let check = waiting.shift(); check; check = waiting.shift()) {
      if (check.server === 'sealed' && sealedProblem) { results.push({ name: check.name, skipped: sealedProblem }); continue; }
      const out = join(output, check.name), url = urls[check.server], startedAt = Date.now();
      await mkdir(out, { recursive: true });
      const plan = { args: url ? [url] : [], env: {}, before: [], ...check.run?.({ ...context, url, out }) };
      const env = { ...environment, ...plan.env }, log = createWriteStream(join(output, `${check.name}.log`));
      let passed = true;
      for (const command of [...plan.before, [process.execPath, `scripts/verify_${check.name}.mjs`, ...plan.args]]) passed = passed && await execute(command, env, log);
      await new Promise(settle => log.end(settle));
      const seconds = Math.round((Date.now() - startedAt) / 1000);
      results.push({ name: check.name, passed, seconds });
      console.log(`${passed ? 'PASS' : 'FAIL'}  ${check.name} (${seconds}s)`);
    }
  };
  await Promise.all(Array.from({ length: jobs }, worker));
} finally { for (const child of children) stop(child); }

const failed = results.filter(result => result.passed === false), skipped = results.filter(result => result.skipped);
console.log(`\n${results.filter(result => result.passed).length} passed, ${failed.length} failed, ${skipped.length} skipped. Logs: ${output}`);
for (const { name } of failed) {
  const lines = (await readFile(join(output, `${name}.log`), 'utf8')).split('\n').filter(line => /Error|Stopped after/.test(line));
  console.log(`FAIL  ${name}: ${(lines[0] ?? 'see its log').trim().slice(0, 220)}`);
}
for (const { name, skipped: reason } of skipped) console.log(`SKIP  ${name}: ${reason}`);
process.exitCode = failed.length ? 1 : 0;
