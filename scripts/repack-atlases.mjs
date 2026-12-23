#!/usr/bin/env node
/**
 * Repacks per-unit Phaser sprite atlases into tight per-faction bin-packed AVIF
 * sheets (<= 4096x4096) with transparent gutters, preserving exact frame names,
 * anchors, visualTop, and spriteSourceSize offsets. Start from the PNG pages
 * written by pack_assets.py: an AVIF input would be compressed a second time.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const ASSETS_DIR = path.resolve(process.argv[2] ?? 'public/assets');
const MAX_WIDTH = 4096;
const MAX_HEIGHT = 4096;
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

function encodePngRGBA(width, height, rgba) {
  const stride = width * 4;
  const bpp = 4;
  const filtered = Buffer.allocUnsafe((stride + 1) * height);
  const cand = [
    new Uint8Array(stride),
    new Uint8Array(stride),
    new Uint8Array(stride),
    new Uint8Array(stride),
    new Uint8Array(stride),
  ];
  for (let y = 0; y < height; y++) {
    const src = y * stride;
    const prev = (y - 1) * stride;
    let s0 = 0, s1 = 0, s2 = 0, s3 = 0, s4 = 0;
    for (let x = 0; x < stride; x++) {
      const v = rgba[src + x];
      const a = x >= bpp ? rgba[src + x - bpp] : 0;
      const b = y > 0 ? rgba[prev + x] : 0;
      const c = (x >= bpp && y > 0) ? rgba[prev + x - bpp] : 0;
      const f0 = v;
      const f1 = (v - a) & 0xff;
      const f2 = (v - b) & 0xff;
      const f3 = (v - ((a + b) >>> 1)) & 0xff;
      const f4 = (v - paeth(a, b, c)) & 0xff;
      cand[0][x] = f0; s0 += f0 < 128 ? f0 : 256 - f0;
      cand[1][x] = f1; s1 += f1 < 128 ? f1 : 256 - f1;
      cand[2][x] = f2; s2 += f2 < 128 ? f2 : 256 - f2;
      cand[3][x] = f3; s3 += f3 < 128 ? f3 : 256 - f3;
      cand[4][x] = f4; s4 += f4 < 128 ? f4 : 256 - f4;
    }
    let best = 0, bestScore = s0;
    if (s1 < bestScore) { best = 1; bestScore = s1; }
    if (s2 < bestScore) { best = 2; bestScore = s2; }
    if (s3 < bestScore) { best = 3; bestScore = s3; }
    if (s4 < bestScore) { best = 4; bestScore = s4; }
    const outRow = y * (stride + 1);
    filtered[outRow] = best;
    filtered.set(cand[best], outRow + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0; // deflate
  ihdr[11] = 0; // filter method
  ihdr[12] = 0; // non-interlaced
  const compressed = zlib.deflateSync(filtered, { level: 9 });
  return Buffer.concat([
    PNG_SIG,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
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
function packIntoPages(items, maxW = MAX_WIDTH, maxH = MAX_HEIGHT, gutter = GUTTER) {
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

const manifestPath = path.join(ASSETS_DIR, 'manifest.json');
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

// The Python packers own the encoder settings. Use the project environment
// when it exists, so both tools write identical sheets.
const SCRIPTS = path.dirname(fileURLToPath(import.meta.url));
const PYTHON = process.env.PYTHON
  ?? [path.resolve(SCRIPTS, '../.venv/bin/python')].find(file => fs.existsSync(file)) ?? 'python3';
const TEMP = fs.mkdtempSync(path.join(os.tmpdir(), 'ovf-atlas-'));
process.on('exit', () => fs.rmSync(TEMP, { recursive: true, force: true }));

function convert(from, to) {
  execFileSync(PYTHON, [path.join(SCRIPTS, 'sprite_encoding.py'), from, to], { stdio: ['ignore', 'inherit', 'inherit'] });
}

function decodeImageRGBA(filePath) {
  if (filePath.endsWith('.png')) return decodePngRGBA(fs.readFileSync(filePath));
  const png = path.join(TEMP, 'decoded.png');
  convert(filePath, png);
  return decodePngRGBA(fs.readFileSync(png));
}

function encodeSheet(width, height, rgba, outPath) {
  const png = path.join(TEMP, 'sheet.png');
  fs.writeFileSync(png, encodePngRGBA(width, height, rgba));
  convert(png, outPath);
}

// Index all existing atlas pages and decode each once.
const oldAtlasFiles = new Set(manifest.atlases.flatMap(a => [path.basename(a.image), path.basename(a.data)]));
const oldAtlasData = new Map();
let oldDecodedBytes = 0;
let oldDiskBytes = 0;
for (const atlas of manifest.atlases) {
  const imgPath = path.join(ASSETS_DIR, path.basename(atlas.image));
  const jsonPath = path.join(ASSETS_DIR, path.basename(atlas.data));
  const imgBuf = fs.readFileSync(imgPath);
  const jsonBuf = fs.readFileSync(jsonPath);
  oldDiskBytes += imgBuf.length + jsonBuf.length;
  const decoded = decodeImageRGBA(imgPath);
  oldDecodedBytes += decoded.width * decoded.height * 4;
  oldAtlasData.set(atlas.key, { json: JSON.parse(jsonBuf.toString('utf8')), decoded });
}

// Group actor assets by faction prefix (orc, fairy, dwarf, undead, tideborn, automata).
const byFaction = new Map();
for (const [assetId, asset] of Object.entries(manifest.assets)) {
  if (asset.kind === 'environment') continue;
  // Keep the supplemental pages independent so a later Blender export
  // can replace them without disturbing the six original faction sheets.
  const faction = assetId.startsWith('lantern:') ? 'retinue-lantern'
    : assetId.startsWith('core:') && assetId !== 'core:field-barricade'
    ? `retinue-${assetId.slice(5).split('-')[0]}`
    : /^(world-|economy:|core:field-barricade$)/.test(assetId) ? 'retinue-shared' : assetId.split('-')[0];
  if (!byFaction.has(faction)) byFaction.set(faction, []);
  byFaction.get(faction).push([assetId, asset]);
}

const newAtlases = [];
const newKeys = new Set();
const allVerification = [];
let newDecodedBytes = 0;
let newDiskBytes = 0;
let totalFrames = 0;

for (const [faction, assetEntries] of [...byFaction.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
  const frameItems = [];
  const seenFrameNames = new Set();
  const assetPageSets = new Map();
  for (const [assetId, asset] of assetEntries) {
    assetPageSets.set(assetId, new Set());
    for (const oldPage of asset.pages) {
      const src = oldAtlasData.get(oldPage);
      if (!src) throw new Error(`Missing atlas page ${oldPage} for ${assetId}`);
      for (const [frameName, record] of Object.entries(src.json.frames)) {
        if (!frameName.startsWith(`${assetId}/`)) continue;
        if (seenFrameNames.has(frameName)) throw new Error(`Duplicate frame ${frameName}`);
        seenFrameNames.add(frameName);
        const { x, y, w, h } = record.frame;
        const pixels = cropRGBA(src.decoded.rgba, src.decoded.width, x, y, w, h);
        frameItems.push({ name: frameName, assetId, w, h, record, pixels });
      }
    }
  }
  totalFrames += frameItems.length;
  const supplemental = faction.startsWith('retinue-');
  const pages = packIntoPages(frameItems, supplemental ? 2048 : MAX_WIDTH, supplemental ? 2048 : MAX_HEIGHT, GUTTER);
  for (let p = 0; p < pages.length; p++) {
    const pageKey = `${faction}-${p}`;
    newKeys.add(pageKey);
    const page = pages[p];
    // Round up sheet dimensions to multiples of 4 (<= MAX_WIDTH / MAX_HEIGHT).
    const sheetW = Math.min(MAX_WIDTH, Math.ceil(page.bin.usedW / 4) * 4);
    const sheetH = Math.min(MAX_HEIGHT, Math.ceil(page.bin.usedH / 4) * 4);
    const sheetRgba = new Uint8Array(sheetW * sheetH * 4);
    const framesJson = {};
    for (const { item, x, y } of page.placements) {
      blitRGBA(sheetRgba, sheetW, item.pixels, x, y, item.w, item.h);
      framesJson[item.name] = {
        frame: { x, y, w: item.w, h: item.h },
        rotated: false,
        trimmed: item.record.trimmed,
        spriteSourceSize: item.record.spriteSourceSize,
        sourceSize: item.record.sourceSize,
      };
      assetPageSets.get(item.assetId).add(pageKey);
      allVerification.push({ pageKey, name: item.name, x, y, w: item.w, h: item.h, expected: item.pixels });
    }
    const imagePath = path.join(ASSETS_DIR, `${pageKey}.avif`);
    encodeSheet(sheetW, sheetH, sheetRgba, imagePath);
    const imageBytes = fs.statSync(imagePath).size;
    const atlasJson = {
      frames: framesJson,
      meta: {
        image: `${pageKey}.avif`,
        format: 'RGBA8888',
        size: { w: sheetW, h: sheetH },
        scale: '1',
      },
    };
    const jsonBuf = Buffer.from(JSON.stringify(atlasJson), 'utf8');
    fs.writeFileSync(path.join(ASSETS_DIR, `${pageKey}.json`), jsonBuf);
    newAtlases.push({ key: pageKey, image: `/assets/${pageKey}.avif`, data: `/assets/${pageKey}.json` });
    newDecodedBytes += sheetW * sheetH * 4;
    newDiskBytes += imageBytes + jsonBuf.length;
    const framePx = page.placements.reduce((s, pl) => s + pl.item.w * pl.item.h, 0);
    console.log(
      `Packed ${pageKey}: ${page.placements.length} frames -> ${sheetW}x${sheetH} ` +
      `(${(sheetW * sheetH * 4 / 1048576).toFixed(1)} MiB VRAM, ${(imageBytes / 1048576).toFixed(2)} MiB AVIF, ` +
      `fill=${(framePx / (sheetW * sheetH) * 100).toFixed(1)}%)`
    );
  }
  for (const [assetId, asset] of assetEntries) {
    asset.pages = [...assetPageSets.get(assetId)].sort();
  }
}

// Round-trip alpha verification BEFORE removing old atlases or updating manifest.
const decodedNew = new Map();
for (const atlas of newAtlases) {
  const imgPath = path.join(ASSETS_DIR, path.basename(atlas.image));
  decodedNew.set(atlas.key, decodeImageRGBA(imgPath));
}
let verified = 0;
for (const check of allVerification) {
  const sheet = decodedNew.get(check.pageKey);
  const actual = cropRGBA(sheet.rgba, sheet.width, check.x, check.y, check.w, check.h);
  for (let i = 3; i < actual.length; i += 4) {
    if (Math.abs(actual[i] - check.expected[i]) > ALPHA_TOLERANCE) {
      throw new Error(`Alpha mismatch in ${check.pageKey} frame ${check.name} at pixel ${(i - 3) / 4}`);
    }
  }
  // Verify the 1px outer gutter ring stays clear (prevents linear filter bleed).
  const checkTransparent = (px, py) => {
    if (px < 0 || py < 0 || px >= sheet.width || py >= sheet.height) return;
    if (sheet.rgba[(py * sheet.width + px) * 4 + 3] > ALPHA_TOLERANCE) {
      throw new Error(`Non-transparent gutter pixel at (${px},${py}) beside ${check.name} in ${check.pageKey}`);
    }
  };
  for (let dx = -1; dx <= check.w; dx++) {
    checkTransparent(check.x + dx, check.y - 1);
    checkTransparent(check.x + dx, check.y + check.h);
  }
  for (let dy = 0; dy < check.h; dy++) {
    checkTransparent(check.x - 1, check.y + dy);
    checkTransparent(check.x + check.w, check.y + dy);
  }
  verified++;
}

// All frames verified. Commit manifest and remove obsolete atlas files.
manifest.atlases = newAtlases;
fs.writeFileSync(manifestPath, JSON.stringify(manifest) + '\n');

const newAtlasFiles = new Set(newAtlases.flatMap(a => [path.basename(a.image), path.basename(a.data)]));
let removedFiles = 0;
for (const oldFile of oldAtlasFiles) {
  if (newAtlasFiles.has(oldFile)) continue;
  const p = path.join(ASSETS_DIR, oldFile);
  if (fs.existsSync(p)) { fs.unlinkSync(p); removedFiles++; }
}

console.log(JSON.stringify({
  verifiedFrames: verified,
  totalFrames,
  oldPages: oldAtlasData.size,
  newPages: newAtlases.length,
  oldDecodedMiB: +(oldDecodedBytes / 1048576).toFixed(2),
  newDecodedMiB: +(newDecodedBytes / 1048576).toFixed(2),
  vramReductionFactor: +(oldDecodedBytes / newDecodedBytes).toFixed(2),
  oldDiskMiB: +(oldDiskBytes / 1048576).toFixed(2),
  newDiskMiB: +(newDiskBytes / 1048576).toFixed(2),
  removedFiles,
}, null, 2));
