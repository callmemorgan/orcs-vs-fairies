import type { FieldStyle } from './ArtRuntime';

const looks = new Map<string, FieldStyle>();
/** Slight color casts: neutral, sunlit, cool, and in shade. */
const LEAF_TINTS = [0xffffff, 0xfff6dc, 0xe9f6ff, 0xe6e9df, 0xfbfff0], STONE_TINTS = [0xffffff, 0xfff4e8, 0xeaf1fa, 0xe9e6e2];
/** Warm casts would turn lying snow yellow. */
const SNOW_TINTS = [0xfafcff, 0xf0f5fc, 0xffffff, 0xe6ecf3];

/** Mirrors, sizes and tints a deposit by its number, so that neighbors do not look cast from one mold. */
export function resourceLook(id: number, kind: string, snowed = false): FieldStyle {
  const key = `${snowed ? 'snowed ' : ''}${kind}${id}`, known = looks.get(key);
  if (known) return known;
  let h = Math.imul(id + 1, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = (h ^ (h >>> 13)) >>> 0;
  const share = (h >>> 8 & 255) / 255, wood = kind === 'wood', tints = snowed ? SNOW_TINTS : wood ? LEAF_TINTS : STONE_TINTS;
  // Trees differ more than rocks, whose size suggests how much is left.
  const look = { flip: (h & 1) === 1, scale: wood ? 0.88 + 0.22 * share : 0.95 + 0.1 * share, tint: tints[(h >>> 16) % tints.length] };
  looks.set(key, look);
  return look;
}
