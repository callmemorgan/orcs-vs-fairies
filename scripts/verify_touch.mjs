// Plays by touch alone, with real multi-touch events: gather, build, recruit, group, attack and destroy a building.
//   node scripts/verify_touch.mjs http://127.0.0.1:5173 [OUTPUT_DIR]
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';

const { chromium } = await import(process.env.OVF_PLAYWRIGHT_MODULE ?? 'playwright');
const [origin = 'http://127.0.0.1:5173', out = 'work/verify-touch'] = process.argv.slice(2);
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ headless: true });
const evidence = {}, errors = [];

/** A phone or tablet with no mouse, driven through the DevTools protocol. */
async function device(width, height) {
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: true, isMobile: true });
  const page = await context.newPage(), protocol = await context.newCDPSession(page);
  page.setDefaultTimeout(120_000);
  page.on('pageerror', error => errors.push(error.message));
  const wait = ms => page.waitForTimeout(ms);
  const send = (type, points = []) => protocol.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
  const read = () => page.evaluate(() => {
    const { state, selected, paused, camera } = window.rts;
    return {
      selected, paused, camera, tick: state.tick, width: state.width, over: state.winner !== null, resources: state.resources.map(({ kind, x, y, amount }) => ({ kind, x, y, amount })),
      entities: state.entities.filter(entity => entity.hp > 0).map(({ id, side, kind, role, x, y, progress, rally, queue, order, orderQueue, definitionId }) =>
        ({ id, side, kind, role, x, y, progress, rally, queue: queue?.length ?? 0, order: order.type, orders: orderQueue?.length ?? 0, definitionId })),
    };
  });
  const own = async role => (await read()).entities.filter(entity => entity.side === 0 && (!role || entity.role === role));
  const project = ({ x, y }) => ({ x: 1600 + (x - y) * 32, y: 80 + (x + y) * 16 });
  const toScreen = (world, { x, y, width: w, height: h, zoom }) => [(world.x - x - w / 2) * zoom + w / 2, (world.y - y - h / 2) * zoom + h / 2];
  const screen = async at => toScreen(project(at), (await read()).camera);
  const button = name => page.getByRole('button', { name, exact: true });
  async function tap([x, y], ms = 30) { await send('touchStart', [[x, y]]); await wait(ms); await send('touchEnd'); await wait(150); }
  async function drag(from, to, { hold = 0, lift = true, steps = 8 } = {}) {
    await send('touchStart', [from]); await wait(hold || 16);
    for (let step = 1; step <= steps; step++) { await send('touchMove', [[from[0] + (to[0] - from[0]) * step / steps, from[1] + (to[1] - from[1]) * step / steps]]); await wait(16); }
    if (lift) { await send('touchEnd'); await wait(200); }
  }
  async function until(what, test, ms = 90_000) {
    for (const end = Date.now() + ms; Date.now() < end; await wait(250)) { const found = await test(); if (found) return found; }
    await page.screenshot({ path: `${out}/failed.png` });
    throw new Error(`Timed out: ${what}`);
  }
  /** Taps a unit or building until it is the selection, since a unit may walk on meanwhile. */
  const select = entity => until(`select ${entity.role}`, async () => {
    const now = (await read()).entities.find(item => item.id === entity.id), [x, y] = await screen(now);
    await tap([x, y - (now.kind === 'building' ? 14 : 8)]);
    return (await read()).selected.includes(entity.id);
  }, 15_000);
  const shot = name => page.screenshot({ path: `${out}/${name}.png` });
  return { context, page, wait, send, read, own, screen, button, tap, drag, until, select, shot };
}

/** No control smaller than a fingertip, and nothing outside the window. */
const smallTargets = page => page.evaluate(() => [...document.querySelectorAll('.war-hud button, .resource-bar button')].flatMap(node => {
  const box = node.getBoundingClientRect();
  if (!box.width || node.closest('.practice-coach')) return [];
  const small = box.width < 43.5 || box.height < 43.5, outside = !node.closest('.selection-roster,#production-queue,#action-buttons,#specialist-controls') && (box.left < 0 || box.right > innerWidth + .5 || box.top < 0 || box.bottom > innerHeight + .5);
  return small || outside ? [`${node.getAttribute('aria-label') ?? node.textContent} ${Math.round(box.width)}x${Math.round(box.height)} at ${Math.round(box.left)},${Math.round(box.top)}`] : [];
}));

try {
  // A phone, from the start screen to a first squad.
  const phone = await device(844, 390), { page, wait, send, read, own, screen, button, tap, drag, until, select, shot } = phone;
  await page.goto(`${origin}/?seed=4127`);
  assert.equal(await page.evaluate(() => document.documentElement.dataset.input), 'touch');
  await page.locator('#map-size').selectOption('small');
  await shot('phone-menu');
  await page.locator('.begin-match').tap();
  await page.locator('.touch-help[open]').waitFor(); await shot('phone-help');
  assert.equal((await read()).paused, true);
  await page.locator('.touch-help .primary').tap(); await wait(400);
  assert.equal((await read()).paused, false); evidence.helpPausesTheBattle = true;
  await page.locator('.practice-coach h3').tap(); await wait(300); // Fold it, to see the field.

  const workers = await own('worker'), points = await Promise.all(workers.map(screen)), xs = points.map(([x]) => x), ys = points.map(([, y]) => y);
  await drag([Math.min(...xs) - 25, Math.min(...ys) - 35], [Math.max(...xs) + 25, Math.max(...ys) + 12], { hold: 600, lift: false }); await shot('phone-box');
  await send('touchEnd'); await wait(250);
  assert.deepEqual([...(await read()).selected].sort(), workers.map(({ id }) => id).sort()); evidence.holdAndDragSelectsWorkers = true;
  assert.deepEqual(await smallTargets(page), []); evidence.phoneTargets44 = true;
  await shot('phone-workers');

  const keep = (await own('hq'))[0], distance = point => Math.hypot(point.x - keep.x, point.y - keep.y);
  await until('gather', async () => {
    const { resources } = await read();
    for (const deposit of resources.filter(({ kind, amount }) => kind !== 'crystal' && amount > 0).sort((a, b) => distance(a) - distance(b)).slice(0, 8)) {
      const [x, y] = await screen(deposit);
      if (x < 190 && y < 100 || x < 20 || x > 820 || y < 70 || y > 240) continue;
      await tap([x, y - 6]);
      if ((await own('worker')).filter(({ order }) => order === 'gather').length >= 3) return true;
    }
  }, 30_000); evidence.tapGathers = true;

  // The view: one finger pans, two zoom around themselves, and the page stays put.
  let before = (await read()).camera;
  await drag([600, 200], [520, 160]); await wait(900);
  let after = (await read()).camera; assert(after.x > before.x + 60 && after.y > before.y + 20, 'A drag pans');
  before = after;
  const ground = camera => [camera.x + camera.width / 2 + (430 - camera.width / 2) / camera.zoom, camera.y + camera.height / 2 + (180 - camera.height / 2) / camera.zoom];
  await send('touchStart', [[380, 180], [480, 180]]);
  for (let step = 1; step <= 8; step++) { await send('touchMove', [[380 - step * 5, 180], [480 + step * 5, 180]]); await wait(16); }
  await send('touchEnd'); await wait(300);
  after = (await read()).camera; assert(after.zoom > before.zoom * 1.4, 'A pinch zooms');
  assert(Math.hypot(ground(after)[0] - ground(before)[0], ground(after)[1] - ground(before)[1]) < 12, 'The ground between the fingers stays there');
  await send('touchStart', [[340, 180], [520, 180]]);
  for (let step = 1; step <= 8; step++) { await send('touchMove', [[340 + step * 5, 180], [520 - step * 5, 180]]); await wait(16); }
  await send('touchEnd'); await wait(300);
  assert.deepEqual(await page.evaluate(() => [visualViewport.scale, scrollX, scrollY, String(getSelection())]), [1, 0, 0, '']); evidence.panAndPinch = true;

  // A finger the system takes away gives no order.
  const orders = async () => JSON.stringify((await own('worker')).map(({ order }) => order)), ordersBefore = await orders();
  await send('touchStart', [[640, 240]]); await wait(30); await send('touchCancel'); await wait(300);
  assert.equal(await orders(), ordersBefore); evidence.cancelledTouchDoesNothing = true;

  // Hold a command to read about it, without pressing it.
  await page.locator('.touch-only', { hasText: 'Menu' }).tap(); await wait(200); await shot('phone-menu-open');
  await page.locator('.touch-extras button', { hasText: 'Home' }).tap(); await wait(500);
  const barracks = page.locator('#action-buttons button').nth(1), spot = await barracks.boundingBox();
  await send('touchStart', [[spot.x + 30, spot.y + 20]]); await wait(900); await send('touchEnd'); await wait(200);
  assert.match(await page.locator('#command-tooltip').innerText(), /War Foundry/); assert.equal(await page.locator('.touch-task').isVisible(), false);
  await shot('phone-tooltip'); evidence.longPressExplains = true;

  // Build: the outline starts on open ground, follows the finger, and waits for the button.
  await barracks.tap(); await page.locator('.touch-task').waitFor(); await wait(400); await shot('phone-outline');
  await button('Cancel').tap(); await wait(200); assert.equal(await page.locator('.touch-task').isVisible(), false);
  await barracks.tap(); await page.locator('.touch-task').waitFor();
  assert.equal(await page.locator('#command-tooltip').isVisible(), false);
  await until('open ground', async () => {
    if (await button('Confirm the place').getAttribute('aria-disabled') === 'false') return true;
    await tap([300 + Math.random() * 300, 100 + Math.random() * 120]);
  }, 20_000);
  await button('Confirm the place').tap(); await wait(400);
  await until('construction', async () => (await own('barracks')).length === 1, 5000); evidence.outlineAndConfirm = true;

  // Recruit and set a rally point while it goes up.
  await button('Clear the selection').tap(); await wait(150); await select(keep);
  await page.locator('#action-buttons button').first().tap(); await until('worker in production', async () => (await own('hq'))[0].queue > 0, 5000);
  await until('rally point', async () => { await tap([560, 215]); return (await own('hq'))[0].rally; }, 15_000); await shot('phone-recruit'); evidence.recruitAndRally = true;
  const foundry = await until('finished barracks', async () => (await own('barracks')).find(({ progress }) => progress === 1), 180_000);
  await button('Clear the selection').tap(); await wait(150);
  await select(foundry);
  for (let index = 0; index < 2; index++) { await page.locator('#action-buttons button').first().tap(); await wait(250); }
  const army = await until('two recruits', async () => { const troops = (await own()).filter(({ kind, role }) => kind === 'unit' && role !== 'worker'); return troops.length >= 3 && troops; }, 180_000);

  await button('Select your army').tap(); await wait(200); assert.equal((await read()).selected.length, army.length);
  await button('Control groups').tap(); await button('Save group 1').tap(); await wait(200); await shot('phone-groups');
  await button('Clear the selection').tap(); await wait(200); assert.equal((await read()).selected.length, 0);
  await button('Control groups').tap(); await button('Group 1').tap(); await wait(200); assert.equal((await read()).selected.length, army.length); evidence.controlGroups = true;

  // Add lines orders up. A second tap on the button puts it back.
  await button('Add and queue').tap();
  await until('queued orders', async () => { await tap([500, 120]); await tap([560, 170]); return (await own()).some(({ id, orders: queued }) => army.some(unit => unit.id === id) && queued > 0); }, 20_000); await button('Add and queue').tap(); evidence.addQueuesOrders = true;

  // Turned upright the battle waits. Turned back it goes on where it was.
  const held = (await read()).camera, middle = camera => [camera.x + camera.width / 2, camera.y + camera.height / 2];
  await page.setViewportSize({ width: 390, height: 844 }); await wait(700);
  assert(await page.locator('.touch-turn').isVisible()); assert.equal((await read()).paused, true); await shot('phone-upright');
  await page.setViewportSize({ width: 844, height: 390 }); await wait(700);
  const turned = middle((await read()).camera).map((value, axis) => Math.abs(value - middle(held)[axis]));
  assert(turned.every(value => value < 2), `The view keeps its place: ${turned}`);
  await button('Return to battle').tap(); await wait(300); assert.equal((await read()).paused, false); evidence.orientationChange = true;

  // Browsers send no click while another finger rests on the glass. The strip answers all the same.
  await button('Clear the selection').tap(); await wait(200);
  const armyKey = await button('Select your army').boundingBox(), second = [armyKey.x + armyKey.width / 2, armyKey.y + armyKey.height / 2];
  await send('touchStart', [[600, 150]]); await wait(30); await send('touchStart', [[600, 150], second]); await wait(60); await send('touchEnd'); await wait(400);
  assert.equal((await read()).selected.length, army.length); evidence.secondThumbPressesButtons = true;
  await phone.context.close();

  // A tablet, with an army ready to march.
  const tablet = await device(1024, 768);
  await tablet.page.addInitScript(() => localStorage.setItem('orcs-vs-fairies/touch-help/v1', 'seen'));
  await tablet.page.goto(`${origin}/?lab=1&faction=orcs&mapSize=small&seed=11&ticks=7000`);
  await tablet.button('Return to battle').tap(); await tablet.wait(800); await tablet.shot('tablet-battle');
  await tablet.button('Select your army').tap(); await tablet.wait(200);
  assert.deepEqual(await smallTargets(tablet.page), []); evidence.tabletTargets44 = true;
  const enemyBuildings = async () => (await tablet.read()).entities.filter(({ side, kind }) => side === 1 && kind === 'building');
  const standing = (await enemyBuildings()).map(({ id }) => id); assert(standing.length);
  const march = async () => {
    const { width, entities } = await tablet.read(), base = entities.find(({ side, role }) => side === 0 && role === 'hq'), targets = entities.filter(({ side, kind }) => side === 1 && kind === 'building');
    const goal = targets.sort((a, b) => Math.hypot(a.x - base.x, a.y - base.y) - Math.hypot(b.x - base.x, b.y - base.y))[0];
    await tablet.button('Select your army').tap(); await tablet.button('Attack move').first().tap(); await tablet.wait(150);
    const map = await tablet.page.locator('#minimap').boundingBox();
    await tablet.tap([map.x + goal.x / width * map.width, map.y + goal.y / width * map.height], 700); // A slow tap must not turn into the plain move of a long press.
  };
  await march(); await tablet.wait(400);
  assert((await tablet.own()).some(({ order }) => order === 'attackMove')); await tablet.shot('tablet-march'); evidence.attackMoveOnSmallMap = true;
  let marchedAt = Date.now();
  await tablet.until('a destroyed enemy building', async () => {
    const left = (await enemyBuildings()).map(({ id }) => id);
    if (standing.some(id => !left.includes(id))) return true;
    if (Date.now() - marchedAt > 20_000) { marchedAt = Date.now(); await march(); }
  }, 280_000);
  await tablet.shot('tablet-destroyed'); evidence.destroyedABuilding = true;

  // A real mouse takes the page back, and the next finger returns the strip.
  await tablet.page.evaluate(() => dispatchEvent(new PointerEvent('pointermove', { pointerType: 'mouse', movementX: 4, movementY: 1 })));
  assert.equal(await tablet.page.locator('.touch-strip').isVisible(), false);
  await tablet.tap([500, 300]); assert.equal(await tablet.page.locator('.touch-strip').isVisible(), true); evidence.followsTheLastPointer = true;
  await tablet.context.close();
  assert.deepEqual(errors, []);
  await writeFile(`${out}/proof.json`, JSON.stringify(evidence, null, 2));
  console.log(JSON.stringify(evidence));
} finally {
  if (errors.length) console.error(errors);
  await browser.close();
}
