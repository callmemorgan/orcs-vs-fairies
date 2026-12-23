// Screenshot the running game. Start `npm run dev` first, then:
//   OVF_PLAYWRIGHT_MODULE=/path/to/playwright/index.mjs \
//     node scripts/dev/shots.mjs work/shots 'menu|/' 'battle|/?lab=1&faction=orcs&ticks=7000|2|3'
// Each shot is name|path[|pixel density[|wheel steps]]; positive steps zoom in.
import { mkdir } from 'node:fs/promises';

const { chromium } = await import(process.env.OVF_PLAYWRIGHT_MODULE ?? 'playwright');
const [out, ...shots] = process.argv.slice(2);
if (!shots.length) throw new Error("Usage: shots.mjs OUTPUT_DIR 'name|/path|density|zoom' ...");
const origin = process.env.OVF_ORIGIN ?? 'http://127.0.0.1:5173';
const [width, height] = (process.env.OVF_VIEWPORT ?? '1600x900').split('x').map(Number);

await mkdir(out, { recursive: true });
const browser = await chromium.launch({
  channel: process.env.OVF_BROWSER_CHANNEL ?? 'chrome',
  args: ['--use-angle=gl-egl', '--ignore-gpu-blocklist', '--enable-gpu'],
});
let failed = false;

async function capture(spec) {
  const [name, path, density = '1', zoom = '0'] = spec.split('|');
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: Number(density) });
  const page = await context.newPage();
  page.on('pageerror', error => { failed = true; console.error(name, error.message); });
  await page.goto(origin + path);
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.waitForTimeout(3000);
  // Lab matches open paused.
  const resume = page.getByRole('button', { name: 'Return to battle' });
  if (await resume.isVisible()) await resume.click();
  await page.mouse.move(width / 2, height / 2);
  for (let step = 0; step < Math.abs(Number(zoom)); step++) {
    await page.mouse.wheel(0, Number(zoom) > 0 ? -100 : 100);
    await page.waitForTimeout(80);
  }
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${out}/${name}.png` });
  console.log(`${out}/${name}.png`);
  await context.close();
}

await Promise.all(shots.map(capture));
await browser.close();
if (failed) process.exitCode = 1;
