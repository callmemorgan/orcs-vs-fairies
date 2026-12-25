// Measures the CPU time a battle takes on the browser's main thread, in turns for each address.
//
//   OVF_PLAYWRIGHT_MODULE=/path/to/playwright/index.mjs node scripts/dev/frame-times.mjs \
//     --seconds 20 --rounds 2 --shots work/frames old=http://127.0.0.1:4001 new=http://127.0.0.1:4002 \
//     -- 'huge|/?lab=1&teams=4v4&mapSize=huge&seed=4127&ticks=6000|0|-2' 'fight|/?benchmark=1'
//
// --autosave 30 saves the match every 30 seconds, the shortest interval, so a sample of that length holds a save.
// A scene is name|path|x,y or 0|wheel steps. Without a place the camera goes to the biggest crowd in sight. Serve
// production builds: the development server's modules are slower. The numbers come from Chrome's trace, which gives the
// CPU time of each task, so other programs on the machine disturb them little. "Frame" steps the simulation and draws.
// "Everything" is all work from one frame to the next, with the interface, the layout and the sound.
import { mkdir } from 'node:fs/promises';

const { chromium } = await import(process.env.OVF_PLAYWRIGHT_MODULE ?? 'playwright');
const args = process.argv.slice(2), split = args.indexOf('--', args.findIndex(arg => arg.includes('=http')));
const scenes = args.splice(split).slice(1).map(spec => spec.split('|'));
const options = { seconds: '20', rounds: '2', shots: '', autosave: '' }, sites = [];
while (args.length) { const arg = args.shift(); if (arg.startsWith('--')) options[arg.slice(2)] = args.shift(); else sites.push([arg.slice(0, arg.indexOf('=')), arg.slice(arg.indexOf('=') + 1)]); }
if (!sites.length || !scenes.length) throw new Error('Name an address and a scene; see the top of this file.');
if (options.shots) await mkdir(options.shots, { recursive: true });
const CATEGORIES = ['disabled-by-default-devtools.timeline', 'devtools.timeline', 'toplevel', 'blink.user_timing', 'v8'];

async function trace(cdp, run) {
  const events = [];
  const collect = ({ value }) => { for (const event of value) events.push(event); };
  cdp.on('Tracing.dataCollected', collect);
  await cdp.send('Tracing.start', { transferMode: 'ReportEvents', traceConfig: { includedCategories: CATEGORIES } });
  await run();
  const done = new Promise(resolve => cdp.once('Tracing.tracingComplete', resolve));
  await cdp.send('Tracing.end');
  await done;
  cdp.off('Tracing.dataCollected', collect);
  return events;
}

function read(events) {
  // The page's main thread is the one that runs animation frames.
  const animation = events.filter(event => event.name === 'FireAnimationFrame' && event.ph === 'X');
  const threads = new Map();
  for (const event of animation) threads.set(`${event.pid}:${event.tid}`, (threads.get(`${event.pid}:${event.tid}`) ?? 0) + 1);
  const main = [...threads].sort((a, b) => b[1] - a[1])[0]?.[0];
  const mine = events.filter(event => `${event.pid}:${event.tid}` === main && event.ph === 'X' && event.tdur !== undefined).sort((a, b) => a.ts - b.ts);
  // Tasks are recorded once by the page and once by the thread, one inside the other.
  let end = 0;
  const tasks = mine.filter(event => /RunTask$/.test(event.name) && event.ts >= end && (end = event.ts + event.dur));
  const frames = mine.filter(event => event.name === 'FireAnimationFrame');
  const draws = [], everything = [], timers = mine.filter(event => event.name === 'TimerFire').map(event => event.tdur / 1000);
  let next = 0, sum = 0, inFrame = 0;
  for (const task of tasks) {
    let own = 0;
    while (next < frames.length && frames[next].ts < task.ts + task.dur) own += frames[next++].tdur / 1000;
    if (own) { if (inFrame) { draws.push(inFrame); everything.push(sum); } inFrame = own; sum = 0; }
    sum += task.tdur / 1000;
  }
  const collections = mine.filter(event => /GC/.test(event.name)).map(event => event.tdur / 1000);
  return { draws, everything, timers, collections };
}

const at = (sorted, share) => sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * share) - 1)] ?? NaN;
function line(label, values) {
  const sorted = [...values].sort((a, b) => a - b), f = ms => ms.toFixed(1).padStart(6), over = limit => values.filter(ms => ms > limit).length;
  return `  ${label.padEnd(16)} n${String(values.length).padStart(6)}  average${f(values.reduce((a, b) => a + b, 0) / values.length)}  p50${f(at(sorted, .5))}  p95${f(at(sorted, .95))}  p99${f(at(sorted, .99))}  longest${f(at(sorted, 1))} ms  over 8/16/33: ${over(8)}/${over(16)}/${over(33)}`;
}

const browser = await chromium.launch({ channel: process.env.OVF_BROWSER_CHANNEL ?? 'chrome', args: ['--use-angle=gl-egl', '--ignore-gpu-blocklist', '--enable-gpu'] });
let failed = false;
for (const [name, path, place = '0', wheel = '0'] of scenes) {
  const totals = new Map(sites.map(([site]) => [site, { draws: [], everything: [], timers: [], collections: [] }])), notes = new Map();
  for (let round = 0; round < Number(options.rounds); round++) for (const [site, origin] of round % 2 ? [...sites].reverse() : sites) {
    const context = await browser.newContext({ viewport: { width: 1600, height: 900 } }), page = await context.newPage();
    page.on('pageerror', error => { failed = true; console.error(site, name, error.message); });
    if (options.autosave) await page.addInitScript(seconds => localStorage.setItem('orcs-vs-fairies:autosave:v1', JSON.stringify({ enabled: true, intervalSeconds: seconds })), Number(options.autosave));
    await page.goto(origin + path);
    await page.waitForFunction(() => window.rts?.art?.loaded, null, { timeout: 180_000 });
    await page.waitForTimeout(1500);
    const at = await page.evaluate(place => {
      const { state, viewSide } = window.rts, seen = state.visible[viewSide];
      if (place !== '0') return place.split(',').map(Number);
      const crowd = state.entities.filter(e => e.hp > 0 && e.kind === 'unit' && !e.level && seen.has(Math.floor(e.y) * state.width + Math.floor(e.x)));
      const near = e => crowd.filter(o => Math.hypot(o.x - e.x, o.y - e.y) < 9).length;
      const best = crowd.reduce((a, b) => near(b) > near(a) ? b : a);
      return [best.x, best.y];
    }, place);
    if (!path.includes('benchmark')) {
      // Lab matches open paused.
      const resume = page.getByRole('button', { name: 'Return to battle' });
      if (await resume.isVisible()) await resume.click();
      const map = await page.locator('canvas#minimap, .minimap canvas, canvas.minimap').first().boundingBox(), size = await page.evaluate(() => window.rts.state.width);
      if (map) await page.mouse.click(map.x + at[0] / size * map.width, map.y + at[1] / size * map.height);
      await page.mouse.move(800, 420);
      for (let step = 0; step < Math.abs(Number(wheel)); step++) { await page.mouse.wheel(0, Number(wheel) > 0 ? -100 : 100); await page.waitForTimeout(80); }
    }
    await page.waitForTimeout(1500);
    const tick = await page.evaluate(() => window.rts.state.tick), cdp = await browser.newBrowserCDPSession();
    const result = read(await trace(cdp, () => page.waitForTimeout(Number(options.seconds) * 1000)));
    await cdp.detach();
    for (const [key, values] of Object.entries(result)) for (const value of values) totals.get(site)[key].push(value);
    notes.set(site, await page.evaluate(() => { const { state, art, paused } = window.rts; return `${state.entities.filter(e => e.hp > 0 && e.kind === 'unit').length} units, ${art.renderedUnits} drawn, tick ${state.tick}${paused ? ', PAUSED' : ''}`; }) + ` from ${tick}`);
    if (options.autosave) notes.set(site, `${notes.get(site)}, ${await page.evaluate(() => JSON.parse(localStorage.getItem('orcs-vs-fairies:sessions:v1') ?? '{"slots":[]}').slots.length)} autosaves`);
    if (options.shots && !round) await page.screenshot({ path: `${options.shots}/${name}-${site}.png` });
    await context.close();
  }
  for (const [site, { draws, everything, timers, collections }] of totals) {
    console.log(`${name} ${site}: ${notes.get(site)}`);
    console.log([line('frame', draws), line('everything', everything), line('timers', timers), line('garbage', collections)].join('\n'));
  }
}
await browser.close();
if (failed) process.exitCode = 1;
