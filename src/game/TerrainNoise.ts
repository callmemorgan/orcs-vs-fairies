/** Side of the square noise texture. Power of two, so WebGL can repeat it. */
export const NOISE_SIZE = 128;
/** Color shared by the void, the canvas background and unexplored fog. */
export const MIST_DARK = [15, 27, 32] as const;
export const MIST_LIGHT = [34, 56, 61] as const;
/** Map tiles covered by one repeat of the two cloud octaves. */
export const MIST_WIDE = 150;
export const MIST_FINE = 47;

let cached: Uint8Array | null = null;

function lattice(x: number, y: number, channel: number, period: number): number {
  let h = Math.imul((x % period) + 1, 374761393) ^ Math.imul((y % period) + 1, 668265263) ^ Math.imul(channel + 1, 2147483629);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

function valueNoise(x: number, y: number, channel: number, period: number): number {
  const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const top = lattice(x0, y0, channel, period) * (1 - sx) + lattice(x0 + 1, y0, channel, period) * sx;
  const bottom = lattice(x0, y0 + 1, channel, period) * (1 - sx) + lattice(x0 + 1, y0 + 1, channel, period) * sx;
  return top * (1 - sy) + bottom * sy;
}

/** Three independent seamless noise channels. Each has 16 broad cells per repeat plus one finer octave. */
export function terrainNoise(): Uint8Array {
  if (cached) return cached;
  const out = new Uint8Array(NOISE_SIZE * NOISE_SIZE * 4);
  for (let y = 0; y < NOISE_SIZE; y++) for (let x = 0; x < NOISE_SIZE; x++) {
    const p = (y * NOISE_SIZE + x) * 4;
    for (let c = 0; c < 3; c++) {
      const u = x / NOISE_SIZE, v = y / NOISE_SIZE;
      const n = valueNoise(u * 16, v * 16, c, 16) * 0.72 + valueNoise(u * 32, v * 32, c + 3, 32) * 0.28;
      // Averaging octaves bunches values around the middle; spread them back out.
      out[p + c] = Math.round(255 * Math.min(1, Math.max(0, (n - 0.5) * 1.35 + 0.5)));
    }
    out[p + 3] = 255;
  }
  return cached = out;
}

/** Samples a channel exactly like a repeating, linearly filtered GPU texture. Coordinates count repeats. */
export function sampleNoise(u: number, v: number, channel: number): number {
  const noise = terrainNoise(), mask = NOISE_SIZE - 1;
  const x = u * NOISE_SIZE - 0.5, y = v * NOISE_SIZE - 0.5, x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
  const at = (ix: number, iy: number) => noise[((iy & mask) * NOISE_SIZE + (ix & mask)) * 4 + channel];
  return ((at(x0, y0) * (1 - fx) + at(x0 + 1, y0) * fx) * (1 - fy) + (at(x0, y0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1) * fx) * fy) / 255;
}

/** Cloud brightness from 0 to 1 at a map position. Mirrors mist() in TerrainShader. */
export function mistAt(x: number, y: number): number {
  return sampleNoise(x / MIST_WIDE, y / MIST_WIDE, 0) * 0.65 + sampleNoise(x / MIST_FINE, y / MIST_FINE, 1) * 0.35;
}
