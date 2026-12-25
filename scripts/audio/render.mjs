// Renders the game's sound without a loudspeaker and measures it. Start `npm run dev` first, then:
//   OVF_PLAYWRIGHT_MODULE=/path/to/playwright/index.mjs node scripts/audio/render.mjs [levels|balance|effects|FILE.json] [OUTPUT_DIR]
// levels: every style and mood, a crowd, and each place. balance: every part of the score alone. effects: each effect.
// A JSON file holds { "name": SoundSpec } as in lab.ts. With a directory, each rendering is also saved as WAV.
import { mkdir, readFile, writeFile } from 'node:fs/promises';

const { chromium } = await import(process.env.OVF_PLAYWRIGHT_MODULE ?? 'playwright');
const [what = 'levels', out] = process.argv.slice(2), origin = process.env.OVF_ORIGIN ?? 'http://127.0.0.1:5173';
const FACTIONS = ['orcs', 'fairies', 'dwarves', 'undead', 'tideborn', 'automata'], RATE = 48000, PIECE = RATE * 10;
if (out) await mkdir(out, { recursive: true });
const browser = await chromium.launch({ channel: process.env.OVF_BROWSER_CHANNEL ?? 'chrome' }), page = await browser.newPage();
let failed = false;
page.on('pageerror', error => { failed = true; console.error(error.message); });
await page.goto(`${origin}/scripts/audio/lab.html`);
await page.waitForFunction(() => window.soundLab, null, { timeout: 120000 });

const { styles, effects } = await page.evaluate(() => ({ styles: window.soundLab.styles, effects: window.soundLab.effects }));
const place = (biome, change) => ({ seconds: 30, place: { biome, night: false, weather: 'clear', underground: false, water: .05, closeness: 1, ...change } });
const specs = what === 'levels' ? {
  ...Object.fromEntries(FACTIONS.flatMap(style => ['calm', 'tension', 'battle', 'victory', 'defeat'].map(mood => [`${style} ${mood}`, { style, seconds: 40, moods: [[0, mood]] }]))),
  'menu': { style: 'menu', seconds: 60 },
  'crowd of 5 a second': { seconds: 15, battle: 5 }, 'crowd of 40 a second': { seconds: 15, battle: 40 },
  'loudest': { seconds: 20, style: 'fairies', moods: [[0, 'battle']], battle: 120, kinds: ['axe', 'bolt', 'wall', 'fallen', 'cannon', 'impact', 'collapse', 'cast', 'hammer', 'alert', 'age'], levels: { muted: false, music: 1, effects: 1, ambience: 1 }, place: place('snow', { weather: 'wind' }).place },
  ...Object.fromEntries(['temperate', 'forest', 'desert', 'marsh', 'snow'].map(biome => [`${biome} day`, place(biome)])),
  'forest night': place('forest', { night: true }), 'rain by the water': place('temperate', { weather: 'rain', water: .3 }), 'cave': place('temperate', { underground: true }),
} : what === 'balance' ? Object.fromEntries(Object.entries(styles).flatMap(([style, parts]) => ['calm', 'battle'].flatMap(mood => Object.entries(parts).filter(([, mix]) => mix[mood] && !(style === 'menu' && mood === 'battle')).map(([solo]) => [`${style} ${mood} ${solo}`, { style, solo, seconds: 40, seed: 8, moods: [[0, mood]] }]))))
  : what === 'effects' ? Object.fromEntries(effects.map(id => [id, { seconds: 4, effects: [[.1, id]] }]))
  : JSON.parse(await readFile(what, 'utf8'));

console.log('LUFS    peak  voices  load  name');
for (const [name, spec] of Object.entries(specs)) {
  const { loudness, peak, voices, load, missing, dropped } = await page.evaluate(value => window.soundLab.render(value), spec);
  console.log(`${loudness.toFixed(1).padStart(6)}${peak.toFixed(1).padStart(7)}${String(voices).padStart(7)}${`${(load * 100).toFixed(1)}%`.padStart(7)}  ${name}${missing ? `  ${missing} notes missing` : ''}${dropped ? `  ${dropped} dropped` : ''}`);
  if (peak > -1) { failed = true; console.error(`${name} comes too close to clipping.`); }
  if (out) {
    const frames = spec.seconds * RATE, header = Buffer.alloc(44), pieces = [header];
    header.write('RIFF'); header.writeUInt32LE(36 + frames * 4, 4); header.write('WAVEfmt ', 8); header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(2, 22);
    header.writeUInt32LE(RATE, 24); header.writeUInt32LE(RATE * 4, 28); header.writeUInt16LE(4, 32); header.writeUInt16LE(16, 34); header.write('data', 36); header.writeUInt32LE(frames * 4, 40);
    for (let at = 0; at < frames; at += PIECE) pieces.push(Buffer.from(await page.evaluate(([from, count]) => window.soundLab.samples(from, count), [at, PIECE]), 'base64'));
    await writeFile(`${out}/${name.replaceAll(' ', '-')}.wav`, Buffer.concat(pieces));
  }
}
await browser.close();
if (failed) process.exitCode = 1;
