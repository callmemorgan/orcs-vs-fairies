// @vitest-environment happy-dom
import { readdirSync, readFileSync } from 'node:fs';
import { transpile, ScriptTarget } from 'typescript';
import { beforeAll, expect, it, vi } from 'vitest';
import { bundlePhaser } from '../scripts/build/phaser-slim';

/** Browser code that names Phaser or a scene, without its types and comments. */
const source = readdirSync('src', { recursive: true }).map(String).filter(path => /^(game|scenarios|qa|main)\b.*\.ts$/.test(path))
  .map(path => transpile(readFileSync(`src/${path}`, 'utf8'), { target: ScriptTarget.ES2022, removeComments: true })).join('\n');
const names = (pattern: RegExp) => [...new Set([...source.matchAll(pattern)].map(match => match[1]))];
let code = '', phaser: unknown;

beforeAll(async () => {
  // Phaser tries out the canvas as it loads, and happy-dom has no 2D context.
  const context = new Proxy({}, { get: () => () => ({ data: [0, 0, 0, 0] }), set: () => true });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as never);
  code = await bundlePhaser();
  phaser = (await import(/* @vite-ignore */ `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`)).default;
});

it('contains every Phaser value the game reads', () => {
  const values = names(/\bPhaser\.((?:\w+\.)*\w+)/g);
  expect(values).toContain('Math.Clamp');
  const read = (path: string) => path.split('.').reduce<any>((value, key) => value?.[key], phaser);
  expect(values.filter(path => read(path) === undefined)).toEqual([]);
});

it('registers every scene.add, scene.make and scene.load method the game calls', () => {
  const calls = names(/\.(?:add|make|load)\??\.(\w+)\(/g).filter(name => !['on', 'once', 'off', 'start', 'existing'].includes(name));
  expect(calls).toEqual(expect.arrayContaining(['image', 'graphics', 'atlas', 'shader']));
  expect(calls.filter(name => !code.includes(`.register("${name}"`))).toEqual([]);
});

it('registers the plugins Phaser gives every scene, and the game needs no others', () => {
  const defaults = readFileSync('node_modules/phaser/src/plugins/DefaultPlugins.js', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const plugins = [...defaults.slice(defaults.indexOf('CoreScene:'), defaults.indexOf('};')).matchAll(/'(\w+)'/g)].map(match => match[1]);
  expect(plugins).toEqual(expect.arrayContaining(['EventEmitter', 'DisplayList', 'InputPlugin', 'Loader']));
  expect(plugins.filter(name => !code.includes(`.register("${name}"`))).toEqual([]);
  expect(names(/\b(?:this|scene)\.(physics|matter|sound)\b/g)).toEqual([]);
});
