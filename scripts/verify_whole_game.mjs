// Plays on a phone through the places where separately made parts meet: the start screen's tools, a loaded
// save with its sound, leaving a battle, the report, the replay and its director, and a wall drawn by finger.
//   node scripts/verify_whole_game.mjs http://127.0.0.1:5173 SAVE.json [OUTPUT_DIR]
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';

const { chromium } = await import(process.env.OVF_PLAYWRIGHT_MODULE ?? 'playwright');
const [origin = 'http://127.0.0.1:5173', save, out = 'work/verify-whole-game'] = process.argv.slice(2);
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
const evidence = {}, errors = [];
const HEIGHT = 390;

try {
  const context = await browser.newContext({ viewport: { width: 844, height: HEIGHT }, hasTouch: true, isMobile: true });
  await context.addInitScript(() => localStorage.setItem('orcs-vs-fairies/touch-help/v1', 'seen'));
  const page = await context.newPage(), protocol = await context.newCDPSession(page), wait = ms => page.waitForTimeout(ms);
  page.setDefaultTimeout(60_000);
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  const send = (type, points = []) => protocol.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
  async function drag(from, to) {
    await send('touchStart', [from]); await wait(16);
    for (let step = 1; step <= 8; step++) { await send('touchMove', [from.map((value, axis) => value + (to[axis] - value) * step / 8)]); await wait(16); }
    await send('touchEnd'); await wait(300);
  }
  const button = name => page.getByRole('button', { name, exact: true }), shot = name => page.screenshot({ path: `${out}/${name}.png` });
  const box = selector => page.locator(selector).first().boundingBox();
  const sound = () => page.evaluate(() => { const { state, style, mood, scheduledCues = {} } = window.rts.audio; return { state, style, mood, cues: Object.values(scheduledCues).reduce((sum, count) => sum + count, 0) }; });

  // Every tool of the start screen is on one strip that a finger can pull along.
  await page.goto(origin); await page.locator('[data-session-tool="saves"]').waitFor(); await wait(500);
  const lost = await page.evaluate(height => [...document.querySelectorAll('.session-toolbar button')].filter(node => node.offsetWidth)
    .map(node => ({ name: node.textContent, box: node.getBoundingClientRect() })).filter(({ box: { top, bottom } }, index, all) => top < 0 || bottom > height || all.some(other => other.box !== all[index].box && other.box.left < all[index].box.right - 1 && all[index].box.left < other.box.right - 1)).map(({ name }) => name), 60);
  assert.deepEqual(lost, [], 'Tools outside the strip or on top of each other');
  await drag([700, 25], [150, 25]); await wait(500); await shot('start');
  const saves = await box('[data-session-tool="saves"]'); await send('touchStart', [[saves.x + saves.width / 2, saves.y + saves.height / 2]]); await send('touchEnd');
  await page.getByLabel('Import save JSON', { exact: true }).setInputFiles(save); evidence.startScreenTools = true;

  await button('Import save').tap();
  await page.waitForFunction(() => document.querySelector('.session-notice')?.textContent.includes('Save loaded')); await button('Close session tools').tap();
  await page.waitForFunction(() => window.rts?.audio.style === 'orcs'); evidence.loadedSaveSound = await sound();

  // Leaving asks first, and staying goes on with the battle.
  await page.locator('.touch-only', { hasText: 'Menu' }).tap(); await page.locator('.touch-extras button', { hasText: 'Leave battle' }).tap();
  await page.locator('.touch-leave[open]').waitFor(); assert.equal(await page.evaluate(() => window.rts.paused), true);
  await page.locator('.touch-leave .primary').tap(); await wait(200);
  assert.equal(await page.evaluate(() => window.rts?.paused), false); evidence.leavingAsksFirst = true;

  // The match ends by itself. The report covers what came before the save.
  await page.waitForFunction(() => window.rts.state.winner !== null, null, { timeout: 90_000 }); await page.locator('.overlay-card .report-marker').first().waitFor(); await shot('report');
  const markers = await page.locator('.report-marker').evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().width));
  assert(markers.length > 3 && markers.every(width => width < 26), `Markers keep their size: ${markers}`);
  assert.match(await sound().then(({ mood }) => mood), /victory|defeat/); evidence.reportAfterLoadedSave = markers.length;

  // The replay leaves the middle of the field free, and a jump does not play the sounds of the time between.
  await button('Watch replay').tap(); await page.waitForFunction(() => window.rts?.mode === 'replay' && !window.rts.paused); await wait(500);
  const top = await box('.replay-bar-playback'), bottom = await box('.replay-bar-watch');
  assert(top.y + top.height < HEIGHT * .3 && bottom.y > HEIGHT * .8, 'The bars stay at the edges'); assert(top.x + top.width <= 844 && bottom.x + bottom.width <= 844);
  await page.locator('.replay-bar-director').tap(); const before = await sound(), tick = await page.evaluate(() => window.rts.state.tick);
  await page.locator('.replay-bar-next').tap(); await page.waitForFunction(from => window.rts.state.tick > from + 600 && !window.rts.paused, tick);
  const after = await sound(); assert(after.cues - before.cues < 25, `A jump is quiet: ${after.cues - before.cues} sounds`); evidence.quietJump = after.cues - before.cues;
  await wait(1500); assert.equal(await page.locator('.replay-bar-director').getAttribute('aria-pressed'), 'true'); await shot('replay');
  await button('Exit playback').tap(); await page.locator('.begin-match').waitFor(); evidence.replayOnPhone = true;

  // A wall by finger: one drag, then a second line from its corner by a tap.
  await page.goto(`${origin}/?lab=1&faction=orcs&mapSize=small&seed=42&ticks=5400`); await button('Return to battle').tap(); await wait(500);
  const walls = () => page.evaluate(() => window.rts.state.entities.filter(({ side, role }) => side === 0 && role === 'wall').length), had = await walls();
  const worker = await page.evaluate(() => { const { state, camera: view } = window.rts; return state.entities.filter(({ side, role, hp }) => side === 0 && role === 'worker' && hp > 0)
    .map(({ x, y }) => [(1600 + (x - y) * 32 - view.x - view.width / 2) * view.zoom + view.width / 2, (80 + (x + y) * 16 - 8 - view.y - view.height / 2) * view.zoom + view.height / 2]); });
  for (const point of worker.filter(([x, y]) => x > 200 && x < 800 && y > 70 && y < 250)) {
    await send('touchStart', [point]); await wait(30); await send('touchEnd'); await wait(200);
    if (await page.locator('#action-buttons button', { hasText: 'Stone Wall' }).count()) break;
  }
  await page.locator('#action-buttons button', { hasText: 'Stone Wall' }).tap(); await page.locator('.touch-task').waitFor();
  for (const [from, to] of [[[520, 200], [600, 160]], [[560, 90], [620, 120]], [[300, 230], [380, 200]], [[620, 220], [700, 180]]]) {
    await drag(from, to);
    if (await button('Confirm the place').getAttribute('aria-disabled') === 'false') break;
  }
  await shot('wall'); assert.match(await page.locator('.touch-task-text').innerText(), /segments? · \d+ wood/);
  await button('Build and draw another line').tap(); await wait(300);
  const built = await walls(); assert(built > had, 'The line is ordered'); assert(await page.locator('.touch-task').isVisible(), 'Another line can follow');
  await button('Cancel').tap(); await wait(200); assert.equal(await page.locator('.touch-task').isVisible(), false); evidence.wallByFinger = built - had;

  // The smallest phone still shows the whole menu button when the stores are full.
  await page.setViewportSize({ width: 667, height: 375 }); await wait(400);
  await page.evaluate(() => document.querySelectorAll('.resource b').forEach((node, index) => { if (index < 3) node.textContent = '4321'; }));
  const menu = await page.locator('.touch-only', { hasText: 'Menu' }).boundingBox(); assert(menu.x + menu.width <= 667, `The menu button ends at ${menu.x + menu.width}`); evidence.menuOnSmallPhone = true;

  assert.deepEqual(errors, []);
  await writeFile(`${out}/proof.json`, JSON.stringify(evidence, null, 2)); console.log(JSON.stringify(evidence));
} finally {
  if (errors.length) console.error(errors);
  await browser.close();
}
