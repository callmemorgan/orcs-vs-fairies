#!/usr/bin/env node
/**
 * Packs the actor sprites into the AVIF sheets that the game loads, one sheet
 * for each faction and stage of a match (see sheetOf). Frame names, anchors,
 * visualTop and spriteSourceSize offsets stay the same.
 *
 *   node scripts/repack-atlases.mjs [ASSETS_DIR] [--masters DIR]
 *
 * A sheet whose actors did not change is left alone. New pages come from
 * pack_assets.py as PNG. When a changed actor shares its sheet with others,
 * their pixels come from their AVIF sheet and are compressed a second time,
 * unless --masters names a folder with an earlier lossless export (manifest.json
 * with its PNG pages).
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, promisify } from 'node:util';
import zlib from 'node:zlib';

const { values: options, positionals } = parseArgs({ allowPositionals: true, options: { masters: { type: 'string' } } });
const ASSETS_DIR = path.resolve(positionals[0] ?? 'public/assets');
const MAX_SIZE = 4096;
const MAX_RETINUE_SIZE = 2048;
const PARALLEL_JOBS = Math.min(4, os.availableParallelism());
const GUTTER = 2; // 2px transparent gap between adjacent frames
const ALPHA_TOLERANCE = 20; // out of 255, as in sprite_encoding.py

const PNG_SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

// Precompute IEEE 802.3 CRC32 table for PNG chunks.
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  CRC_TABLE[n] = c >>> 0;
}
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  return (pa <= pb && pa <= pc) ? a : pb <= pc ? b : c;
}

function decodePngRGBA(buf) {
  if (!buf.subarray(0, 8).equals(PNG_SIG)) throw new Error('Invalid PNG signature');
  let offset = 8, width = 0, height = 0, bitDepth = 0, colorType = 0, interlace = 0;
  const idats = [];
  while (offset < buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.subarray(offset + 4, offset + 8).toString('ascii');
    const data = buf.subarray(offset + 8, offset + 8 + length);
    offset += 12 + length;
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
      if (bitDepth !== 8 || colorType !== 6 || interlace !== 0) {
        throw new Error(`Unsupported PNG format: bitDepth=${bitDepth} colorType=${colorType} interlace=${interlace}`);
      }
    } else if (type === 'IDAT') {
      idats.push(data);
    } else if (type === 'IEND') {
      break;
    }
  }
  const raw = zlib.inflateSync(Buffer.concat(idats));
  const stride = width * 4;
  const rgba = new Uint8Array(width * height * 4);
  const bpp = 4;
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    const filter = raw[rowStart];
    const dst = y * stride;
    const prev = (y - 1) * stride;
    for (let x = 0; x < stride; x++) {
      const val = raw[rowStart + 1 + x];
      const a = x >= bpp ? rgba[dst + x - bpp] : 0;
      const b = y > 0 ? rgba[prev + x] : 0;
      const c = (x >= bpp && y > 0) ? rgba[prev + x - bpp] : 0;
      let recon = val;
      if (filter === 1) recon = (val + a) & 0xff;
      else if (filter === 2) recon = (val + b) & 0xff;
      else if (filter === 3) recon = (val + ((a + b) >>> 1)) & 0xff;
      else if (filter === 4) recon = (val + paeth(a, b, c)) & 0xff;
      else if (filter !== 0) throw new Error(`Unknown PNG filter ${filter}`);
      rgba[dst + x] = recon;
    }
  }
  return { width, height, rgba };
}

/** Temporary input for the sheet encoder, so speed matters more than size. */
function encodePngRGBA(width, height, rgba) {
  const stride = width * 4;
  const rows = Buffer.alloc((stride + 1) * height); // Each row starts with 0, the "no filter" type.
  for (let y = 0; y < height; y++) rows.set(rgba.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    PNG_SIG,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(rows, { level: 1 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function cropRGBA(src, srcW, x, y, w, h) {
  const out = new Uint8Array(w * h * 4);
  const rowBytes = w * 4;
  for (let r = 0; r < h; r++) {
    const srcOff = ((y + r) * srcW + x) * 4;
    out.set(src.subarray(srcOff, srcOff + rowBytes), r * rowBytes);
  }
  return out;
}

function blitRGBA(dst, dstW, src, dx, dy, w, h) {
  const rowBytes = w * 4;
  for (let r = 0; r < h; r++) {
    const srcOff = r * rowBytes;
    const dstOff = ((dy + r) * dstW + dx) * 4;
    dst.set(src.subarray(srcOff, srcOff + rowBytes), dstOff);
  }
}

/**
 * Rows of frames sorted by height. Thousands of poses share a few dozen heights,
 * so plain shelves reach 96% fill, well ahead of a general rectangle packer.
 */
class Shelves {
  constructor(maxW, maxH) {
    this.maxW = maxW;
    this.maxH = maxH;
    this.x = this.y = 0;
    this.usedW = this.usedH = 0;
  }
  insert(w, h) {
    const wrap = this.x + w > this.maxW;
    const x = wrap ? 0 : this.x, y = wrap ? this.usedH : this.y;
    if (x + w > this.maxW || y + h > this.maxH) return null;
    this.x = x + w;
    this.y = y;
    this.usedW = Math.max(this.usedW, this.x);
    this.usedH = Math.max(this.usedH, y + h);
    return { x, y };
  }
}

function fillPages(sorted, width, maxH, gutter) {
  const pages = [];
  for (const item of sorted) {
    const pw = item.w + gutter, ph = item.h + gutter;
    let placement = null, page = null;
    for (page of pages) if ((placement = page.bin.insert(pw, ph))) break;
    if (!placement) {
      page = { bin: new Shelves(width, maxH), placements: [] };
      placement = page.bin.insert(pw, ph);
      if (!placement) return null;
      pages.push(page);
    }
    page.placements.push({ item, x: placement.x + Math.floor(gutter / 2), y: placement.y + Math.floor(gutter / 2) });
  }
  return pages;
}

/** Try several sheet widths and keep the fewest pages, then the least texture memory. */
function packIntoPages(items, maxW, maxH, gutter = GUTTER) {
  const sorted = [...items].sort((a, b) => b.h - a.h || b.w - a.w || a.name.localeCompare(b.name));
  let best = null, bestArea = Infinity;
  for (let width = maxW; width >= maxW / 2; width -= 16) {
    const pages = fillPages(sorted, width, maxH, gutter);
    if (!pages) continue;
    const area = pages.reduce((sum, { bin }) => sum + bin.usedW * bin.usedH, 0);
    if (!best || pages.length < best.length || (pages.length === best.length && area < bestArea)) {
      best = pages;
      bestArea = area;
    }
  }
  if (!best) throw new Error(`A frame exceeds ${maxW}x${maxH}`);
  return best;
}

/**
 * Actors that first appear at the same stage of a match share a sheet, so the
 * browser can load and decode the later ones when a player gets there.
 * ArtDemand.ts decides when that is. Each stage keeps its number in the key.
 */
const UNIT_STAGE = { worker: 0, melee: 1, ranged: 1, spear: 1, special: 2, cavalry: 2, siege: 3 };
function sheetOf(assetId, asset) {
  if (assetId.startsWith('lantern:')) return 'retinue-lantern-0';
  if (assetId === 'economy:caravan') return 'retinue-shared-1';
  if (/^(world-|economy:|core:field-barricade$)/.test(assetId)) return 'retinue-shared-0';
  if (assetId.startsWith('core:')) {
    const [faction, ...name] = assetId.slice('core:'.length).split('-');
    const stage = asset.kind === 'building' ? 0 : name.join('-') === 'corpse-wagon' ? 2 : 1;
    return `retinue-${faction}-${stage}`;
  }
  const [faction, role] = assetId.split('-');
  return `${faction}-${asset.kind === 'building' ? 0 : UNIT_STAGE[role] ?? 1}`;
}

// The Python packers own the encoder settings. Use the project environment
// when it exists, so both tools write identical sheets.
const SCRIPTS = path.dirname(fileURLToPath(import.meta.url));
const PYTHON = process.env.PYTHON
  ?? [path.resolve(SCRIPTS, '../.venv/bin/python')].find(file => fs.existsSync(file)) ?? 'python3';
const TEMP = fs.mkdtempSync(path.join(os.tmpdir(), 'ovf-atlas-'));
process.on('exit', () => fs.rmSync(TEMP, { recursive: true, force: true }));
const run = promisify(execFile);
const convert = (from, to) => run(PYTHON, [path.join(SCRIPTS, 'sprite_encoding.py'), from, to]);
const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const mib = bytes => +(bytes / 1048576).toFixed(2);

/** Runs a job for every item, a few at a time, and keeps the order of the results. */
async function inParallel(items, job) {
  const results = [], queue = items.entries();
  await Promise.all(Array.from({ length: PARALLEL_JOBS }, async () => {
    for (const [index, item] of queue) results[index] = await job(item);
  }));
  return results;
}

let decodeCount = 0;
async function decodeSheet(file) {
  if (file.endsWith('.png')) return decodePngRGBA(fs.readFileSync(file));
  const png = path.join(TEMP, `decoded-${decodeCount++}.png`);
  await convert(file, png);
  const decoded = decodePngRGBA(fs.readFileSync(png));
  fs.unlinkSync(png);
  return decoded;
}

/** The pages of one export. Pictures are decoded only when a sheet needs their pixels. */
function openExport(directory) {
  const manifest = readJson(path.join(directory, 'manifest.json'));
  const pages = new Map(manifest.atlases.map(atlas => {
    const image = path.join(directory, path.basename(atlas.image)), data = path.join(directory, path.basename(atlas.data));
    let decoded;
    return [atlas.key, { image, data, json: readJson(data), pixels: () => decoded ??= decodeSheet(image) }];
  }));
  const framesOf = assetId => (manifest.assets[assetId]?.pages ?? []).flatMap(key => {
    const page = pages.get(key);
    if (!page) throw new Error(`Missing atlas page ${key} for ${assetId}`);
    return Object.entries(page.json.frames)
      .filter(([name]) => name.startsWith(`${assetId}/`))
      .map(([name, record]) => ({ name, record, page }));
  });
  return { manifest, pages, framesOf };
}

const sameGeometry = (a, b) => a.frame.w === b.frame.w && a.frame.h === b.frame.h &&
  JSON.stringify([a.spriteSourceSize, a.sourceSize]) === JSON.stringify([b.spriteSourceSize, b.sourceSize]);

async function cropFrame({ record, page }) {
  const { rgba, width } = await page.pixels(), { x, y, w, h } = record.frame;
  return cropRGBA(rgba, width, x, y, w, h);
}

function assertSameAlpha(actual, expected, label) {
  for (let i = 3; i < actual.length; i += 4) {
    if (Math.abs(actual[i] - expected[i]) > ALPHA_TOLERANCE) throw new Error(`Alpha mismatch in ${label} at pixel ${(i - 3) / 4}`);
  }
}

/** Reads one actor, from the lossless masters when they hold the same frames. */
async function readActor(assetId) {
  const current = source.framesOf(assetId);
  if (!current.length) throw new Error(`No frames for ${assetId}`);
  if (new Set(current.map(frame => frame.name)).size !== current.length) throw new Error(`Duplicate frame in ${assetId}`);
  const compressed = current.some(frame => !frame.page.image.endsWith('.png'));
  const originals = new Map(compressed && masters ? masters.framesOf(assetId).map(frame => [frame.name, frame]) : []);
  const lossless = compressed && current.every(({ name, record }) => originals.has(name) && sameGeometry(originals.get(name).record, record));
  if (compressed && !lossless) secondGeneration.push(assetId);
  return Promise.all(current.map(async frame => {
    const pixels = await cropFrame(lossless ? originals.get(frame.name) : frame);
    if (lossless) assertSameAlpha(await cropFrame(frame), pixels, `${frame.name}: the master shows different art`);
    const { w, h } = frame.record.frame;
    return { name: frame.name, w, h, record: frame.record, pixels };
  }));
}

/** Already packed: the sheet holds exactly these actors, and nothing newer replaces them. */
function isCurrent(key, assetIds) {
  const page = source.pages.get(key);
  if (!page || !page.image.endsWith('.avif')) return false;
  const actors = new Set(Object.keys(page.json.frames).map(name => name.split('/')[0]));
  return actors.size === assetIds.length &&
    assetIds.every(id => actors.has(id) && source.manifest.assets[id].pages.join() === key);
}

function composeSheet(key, items) {
  const limit = key.startsWith('retinue-') ? MAX_RETINUE_SIZE : MAX_SIZE;
  const pages = packIntoPages(items, limit, limit);
  if (pages.length > 1) throw new Error(`${key} does not fit ${limit}x${limit}. Move an actor to another stage in sheetOf.`);
  const { bin, placements } = pages[0];
  // Round up sheet dimensions to multiples of 4.
  const width = Math.min(limit, Math.ceil(bin.usedW / 4) * 4), height = Math.min(limit, Math.ceil(bin.usedH / 4) * 4);
  const rgba = new Uint8Array(width * height * 4), frames = {};
  for (const { item, x, y } of placements) {
    blitRGBA(rgba, width, item.pixels, x, y, item.w, item.h);
    const { trimmed, spriteSourceSize, sourceSize } = item.record;
    frames[item.name] = { frame: { x, y, w: item.w, h: item.h }, rotated: false, trimmed, spriteSourceSize, sourceSize };
  }
  const json = { frames, meta: { image: `${key}.avif`, format: 'RGBA8888', size: { w: width, h: height }, scale: '1' } };
  return { key, width, height, rgba, placements, json };
}

/** Encodes a sheet, then checks every frame and its transparent border in the result. */
async function writeSheet({ key, width, height, rgba, placements, json }) {
  const png = path.join(TEMP, `${key}.png`), avif = path.join(TEMP, `${key}.avif`);
  fs.writeFileSync(png, encodePngRGBA(width, height, rgba));
  await convert(png, avif);
  fs.unlinkSync(png);
  fs.writeFileSync(path.join(TEMP, `${key}.json`), JSON.stringify(json));
  const sheet = await decodeSheet(avif);
  for (const { item, x, y } of placements) {
    assertSameAlpha(cropRGBA(sheet.rgba, sheet.width, x, y, item.w, item.h), item.pixels, `${key} frame ${item.name}`);
    // The 1px ring outside a frame stays clear, which prevents linear filter bleed.
    const assertClear = (px, py) => {
      if (px < 0 || py < 0 || px >= sheet.width || py >= sheet.height) return;
      if (sheet.rgba[(py * sheet.width + px) * 4 + 3] > ALPHA_TOLERANCE) {
        throw new Error(`Non-transparent gutter pixel at (${px},${py}) beside ${item.name} in ${key}`);
      }
    };
    for (let dx = -1; dx <= item.w; dx++) { assertClear(x + dx, y - 1); assertClear(x + dx, y + item.h); }
    for (let dy = 0; dy < item.h; dy++) { assertClear(x - 1, y + dy); assertClear(x + item.w, y + dy); }
  }
  console.log(`Packed ${key}: ${placements.length} frames, ${width}x${height}, ` +
    `${mib(width * height * 4)} MiB decoded, ${mib(fs.statSync(avif).size)} MiB AVIF`);
}

const source = openExport(ASSETS_DIR);
const masters = options.masters ? openExport(path.resolve(options.masters)) : null;
const secondGeneration = [];

const actorsBySheet = new Map();
for (const [assetId, asset] of Object.entries(source.manifest.assets)) {
  if (asset.kind === 'environment') continue;
  const key = sheetOf(assetId, asset);
  actorsBySheet.set(key, [...actorsBySheet.get(key) ?? [], assetId]);
}
const sheetKeys = [...actorsBySheet.keys()].sort();
const changedKeys = sheetKeys.filter(key => !isCurrent(key, actorsBySheet.get(key)));

await inParallel(changedKeys, async key => {
  const actors = await Promise.all(actorsBySheet.get(key).map(readActor));
  await writeSheet(composeSheet(key, actors.flat()));
});

// Every sheet passed its checks. Replace the files, then the manifest that names them.
const { manifest } = source;
for (const key of changedKeys) {
  for (const name of [`${key}.avif`, `${key}.json`]) fs.copyFileSync(path.join(TEMP, name), path.join(ASSETS_DIR, name));
  for (const assetId of actorsBySheet.get(key)) manifest.assets[assetId].pages = [key];
}
manifest.atlases = sheetKeys.map(key => ({ key, image: `/assets/${key}.avif`, data: `/assets/${key}.json` }));
fs.writeFileSync(path.join(ASSETS_DIR, 'manifest.json'), JSON.stringify(manifest) + '\n');

const inUse = new Set(sheetKeys.flatMap(key => [`${key}.avif`, `${key}.json`]));
const obsolete = [...source.pages.values()].flatMap(page => [page.image, page.data]).filter(file => !inUse.has(path.basename(file)));
for (const file of obsolete) fs.rmSync(file, { force: true });

if (secondGeneration.length) {
  console.warn(`Compressed a second time, from AVIF: ${secondGeneration.sort().join(', ')}. Use --masters for release art.`);
}
const sizes = sheetKeys.map(key => {
  const { w, h } = readJson(path.join(ASSETS_DIR, `${key}.json`)).meta.size;
  return { decoded: w * h * 4, disk: fs.statSync(path.join(ASSETS_DIR, `${key}.avif`)).size };
});
console.log(JSON.stringify({
  sheets: sheetKeys.length,
  repacked: changedKeys.length,
  unchanged: sheetKeys.length - changedKeys.length,
  removedFiles: obsolete.length,
  decodedMiB: mib(sizes.reduce((sum, size) => sum + size.decoded, 0)),
  avifMiB: mib(sizes.reduce((sum, size) => sum + size.disk, 0)),
}, null, 2));
