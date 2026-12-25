import { MIST_DARK, MIST_FINE, MIST_LIGHT, MIST_WIDE } from './TerrainNoise';

/**
 * Layout of terrain-sheet.webp in world pixels, matching scripts/pack_terrain.py. The picture has SHEET_DENSITY
 * texels for each of them. Its sides are deliberately not powers of two, so it gets no mipmaps.
 */
export const SHEET = {
  cell: 72, columns: 8, width: 576, height: 328, centerX: 36, centerY: 48, meanY: 216, meanSize: 12,
  dressY: 230, dressWidth: 48, dressHeight: 32, dressColumns: 12, dressX: 24, dressFoot: 24,
} as const;
export const SHEET_DENSITY = 2;
/** The first cell that festival/ground.avif shows under snow, in one row that ends with the last cell. */
export const SNOWED_FROM = 15, SNOWED_CELLS = 7;
export const SHEET_SLOTS = {
  water: 0, shallows: 1, ice: 2, mud: 3, road: 4, sand: 5, rock: 6, snow: 7, grass: 8, forest: 9,
  grass1: 10, grass2: 11, grass3: 12, road1: 13, road2: 14, stones: 15, thicket: 16,
  thicket1: 17, thicket2: 18, thicket3: 19, stones1: 20, stones2: 21,
} as const;

const vec3 = (rgb: readonly number[]) => `vec3(${rgb.map(v => (v / 255).toFixed(5)).join(',')})`;

/**
 * Draws the ground as a pure function of world position, so any rectangle can be repainted
 * on its own and still match its surroundings exactly. It runs once per terrain change,
 * into the cached ground texture, and never per frame.
 */
export const TERRAIN_FRAGMENT = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying vec2 outTexCoord;
uniform sampler2D uMap;
uniform sampler2D uSheet;
uniform sampler2D uNoise;
uniform sampler2D uDressing;
uniform vec2 uGrid;
uniform vec4 uRect;
uniform vec4 uBounds;
// Half the width of an antialiased edge, in tiles.
uniform float uSoft;
// Snow on grass, roads and rock, from 0 to 1.
uniform float uSnow;
// Boulders and thickets under snow, and 1 once that picture is there.
uniform sampler2D uWinter;
uniform float uWinterReady;
// Color cast of the rock.
uniform vec3 uStone;

vec4 cell(vec2 c) {
  c = clamp(c, vec2(0.0), uGrid - 1.0);
  return floor(texture2D(uMap, vec2((c.x + 0.5) / uGrid.x, 1.0 - (c.y + 0.5) / uGrid.y)) * 255.0 + 0.5);
}
vec2 center(vec2 c) { return vec2((c.x - c.y) * 32.0, (c.x + c.y + 1.0) * 16.0); }
vec3 noise(vec2 m, float repeatTiles) {
  vec2 uv = m / repeatTiles;
  return texture2D(uNoise, vec2(uv.x, 1.0 - uv.y)).rgb;
}
vec4 sheet(float slot, vec2 local) {
  vec2 p = vec2(mod(slot, ${SHEET.columns}.0), floor(slot / ${SHEET.columns}.0)) * ${SHEET.cell}.0 + vec2(${SHEET.centerX}.0, ${SHEET.centerY}.0) + local;
  return texture2D(uSheet, vec2(p.x / ${SHEET.width}.0, 1.0 - p.y / ${SHEET.height}.0));
}
vec4 winter(float slot, vec2 local) {
  vec2 p = vec2((slot - ${SNOWED_FROM}.0) * ${SHEET.cell}.0 + ${SHEET.centerX}.0, ${SHEET.centerY}.0) + local;
  return texture2D(uWinter, vec2(p.x / ${SHEET.cell * SNOWED_CELLS}.0, 1.0 - p.y / ${SHEET.cell}.0));
}
vec3 mean(float slot) {
  return texture2D(uSheet, vec2((slot + 0.5) * ${SHEET.meanSize}.0 / ${SHEET.width}.0, 1.0 - (${SHEET.meanY}.0 + ${SHEET.meanSize / 2}.0) / ${SHEET.height}.0)).rgb;
}
vec4 dressing(float slot, vec2 local) {
  vec2 p = vec2(mod(slot, ${SHEET.dressColumns}.0) * ${SHEET.dressWidth}.0, ${SHEET.dressY}.0 + floor(slot / ${SHEET.dressColumns}.0) * ${SHEET.dressHeight}.0);
  p += clamp(local + vec2(${SHEET.dressX}.0, ${SHEET.dressFoot}.0), vec2(0.5), vec2(${SHEET.dressWidth}.0, ${SHEET.dressHeight}.0) - 0.5);
  return texture2D(uSheet, vec2(p.x / ${SHEET.width}.0, 1.0 - p.y / ${SHEET.height}.0));
}
float same(float a, float b) { return 1.0 - step(0.5, abs(a - b)); }

vec2 toMap(vec2 rel) { return vec2(rel.x / 32.0 + rel.y / 16.0, rel.y / 16.0 - rel.x / 32.0) * 0.5; }

float bit(float bits, float value) { return step(0.5, mod(floor(bits / value), 2.0)); }
vec2 deckAxis(float bits) {
  float axis = mod(bits, 4.0);
  return axis < 0.5 ? vec2(1.0, 0.0) : axis < 1.5 ? vec2(0.0, 1.0) : axis < 2.5 ? vec2(0.7071, 0.7071) : vec2(0.7071, -0.7071);
}
float beam(vec2 p, vec2 to) { return length(p - to * clamp(dot(p, to) / dot(to, to), 0.0, 1.0)) - 0.46; }
float plate(vec2 p, vec2 axis, float side) {
  vec2 q = abs(vec2(dot(p, axis) - side * 0.29, dot(p, vec2(-axis.y, axis.x)))) - vec2(0.33, 0.46);
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0);
}
// Distance in tiles to the nearest bridge deck, negative inside. Joined tiles share one outline.
// Returns the layout of the closest tile as well.
vec2 deck(vec2 m) {
  vec2 found = vec2(9.0, 0.0), home = floor(m);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 at = home + vec2(float(x), float(y));
    vec4 tile = cell(at);
    if (abs(mod(tile.g, 4.0) - 2.0) > 0.5 || at != clamp(at, vec2(0.0), uGrid - 1.0)) continue;
    vec2 p = m - at - 0.5, axis = deckAxis(tile.b);
    float d = length(p) - 0.46;
    if (bit(tile.b, 4.0) > 0.5) d = min(d, beam(p, vec2(1.0, 0.0)));
    if (bit(tile.b, 8.0) > 0.5) d = min(d, beam(p, vec2(0.0, 1.0)));
    if (bit(tile.b, 16.0) > 0.5) d = min(d, beam(p, vec2(1.0, 1.0)));
    if (bit(tile.b, 32.0) > 0.5) d = min(d, beam(p, vec2(1.0, -1.0)));
    if (bit(tile.b, 64.0) > 0.5) d = min(d, plate(p, axis, -1.0));
    if (bit(tile.b, 128.0) > 0.5) d = min(d, plate(p, axis, 1.0));
    if (d < found.x) found = vec2(d, tile.b);
  }
  return found;
}
// Planks lie across the direction of travel, between two raised side beams.
vec3 bridge(vec3 ground, vec2 rel, vec3 grain) {
  float lift = 5.0;
  vec2 m = toMap(rel + vec2(0.0, lift)), top = deck(m), axis = deckAxis(top.y), across = vec2(-axis.y, axis.x);
  float shadow = deck(toMap(rel - vec2(7.0, 4.0))).x;
  ground *= 1.0 - 0.52 * (1.0 - smoothstep(-0.10, 0.12, shadow));
  float board = dot(m, axis) * 6.0, index = floor(board), gap = abs(fract(board) - 0.5);
  float tone = fract(sin(index * 12.9898 + 4.1) * 43758.5453);
  vec3 wood = mix(vec3(0.47, 0.33, 0.21), vec3(0.62, 0.46, 0.30), tone) * (0.88 + grain.g * 0.24);
  float face = min(deck(toMap(rel + vec2(0.0, lift * 0.6))).x, deck(toMap(rel)).x);
  ground = mix(vec3(0.27, 0.18, 0.12) * (0.85 + grain.g * 0.3), ground, smoothstep(-uSoft, uSoft, face));
  if (top.x > uSoft) return ground;
  vec3 planks = wood * mix(1.0, 0.45, smoothstep(0.36, 0.48, gap));
  // The ends stay open: only edges that run along the crossing carry a beam.
  float side = 1.0 - step(0.0, max(deck(m + axis * 0.11).x, deck(m - axis * 0.11).x));
  float rail = side * smoothstep(-0.115, -0.095, top.x), inner = side * smoothstep(-0.19, -0.115, top.x);
  planks *= 1.0 - 0.38 * inner;
  float post = 1.0 - smoothstep(0.07, 0.10, abs(fract(dot(m, axis) * 2.0) - 0.5));
  vec3 beamColor = vec3(0.70, 0.54, 0.36) * (0.92 + grain.r * 0.16) * mix(1.0, 0.62, post);
  vec3 boards = mix(planks, beamColor, rail) * (0.90 + 0.10 * smoothstep(0.0, -0.03, top.x));
  return mix(boards, ground, smoothstep(-uSoft, uSoft, top.x));
}

vec3 mist(vec2 m, vec2 rel) {
  float cloud = noise(m, ${MIST_WIDE}.0).r * 0.65 + noise(m, ${MIST_FINE}.0).g * 0.35;
  // Settle on the canvas background color where the painted area ends.
  vec2 rim = min(rel - uBounds.xy, uBounds.xy + uBounds.zw - rel);
  return mix(${vec3(MIST_DARK)}, ${vec3(MIST_LIGHT)}, cloud * smoothstep(0.0, 260.0, min(rim.x, rim.y)));
}

// Every pixel lies in one map tile. Reading another terrain at that same place
// continues its artwork across the border, ready for blending.
vec3 land(float code, float variant, float motif, vec2 local, vec3 grain) {
  float slot = code;
  if (same(code, 8.0) > 0.5 && variant > 0.5) slot = 9.0 + variant;
  if (same(code, 4.0) > 0.5 && variant > 1.5) slot = 11.0 + variant;
  vec3 plain = mean(code);
  if (same(code, 6.0) > 0.5) return plain * uStone * vec3(0.66, 0.65, 0.60) * (0.72 + grain.r * 0.42);
  if (same(code, 9.0) > 0.5) return mix(plain, sheet(slot, local).rgb, motif) * 0.84;
  // Fade the repeated motif by a different amount in each tile.
  return mix(plain * (0.95 + grain.g * 0.1), sheet(slot, local).rgb, motif);
}

void main() {
  vec2 rel = uRect.xy + vec2(outTexCoord.x, 1.0 - outTexCoord.y) * uRect.zw;
  vec2 m = toMap(rel);
  float edge = min(min(m.x, m.y), min(uGrid.x - m.x, uGrid.y - m.y));
  vec3 haze = mist(m, rel);
  if (edge <= 0.0) { gl_FragColor = vec4(haze, 1.0); return; }

  vec2 home = floor(m), local = rel - center(home);
  vec4 here = cell(home);
  float variant = mod(here.b, 4.0), motif = 0.45 + 0.55 * fract(here.b * 0.137);
  vec2 turned = vec2(mod(floor(here.b / 4.0), 2.0) > 0.5 ? -local.x : local.x, local.y);

  vec3 coarse = noise(m, 26.0), fine = noise(m + 3.7, 6.5), grain = noise(m + 1.3, 2.3);
  vec2 q = m + (coarse.rg - 0.5) * 0.52 + (fine.rg - 0.5) * 0.24 - 0.5;
  vec2 b = floor(q), f = q - b;
  vec4 c0 = cell(b), c1 = cell(b + vec2(1.0, 0.0)), c2 = cell(b + vec2(0.0, 1.0)), c3 = cell(b + vec2(1.0, 1.0));
  vec4 weight = vec4((1.0 - f.x) * (1.0 - f.y), f.x * (1.0 - f.y), (1.0 - f.x) * f.y, f.x * f.y);
  vec4 red = vec4(c0.r, c1.r, c2.r, c3.r), code = mod(red, 16.0), height = floor(red / 16.0);
  vec4 wet = 1.0 - step(1.5, code), deepWater = 1.0 - step(0.5, code);
  float water = dot(weight, wet), deep = dot(weight, deepWater);

  // Land: height blending, where the stronger terrain breaks up along its own grain.
  vec4 total = vec4(
    dot(weight, vec4(1.0, same(code.x, code.y), same(code.x, code.z), same(code.x, code.w))),
    dot(weight, vec4(same(code.y, code.x), 1.0, same(code.y, code.z), same(code.y, code.w))),
    dot(weight, vec4(same(code.z, code.x), same(code.z, code.y), 1.0, same(code.z, code.w))),
    dot(weight, vec4(same(code.w, code.x), same(code.w, code.y), same(code.w, code.z), 1.0)));
  vec4 score = total / max(1.0 - water, 0.001) + (code - 5.0) * 0.022 + (fract(code * 0.37) - 0.5) * (fine.b - 0.5) * 0.7;
  score = mix(score, vec4(-9.0), wet);
  float best = max(max(score.x, score.y), max(score.z, score.w));
  // Same-type corners share a score; weighting by their own share keeps the mix continuous.
  vec4 blend = max(score - best + 0.26, 0.0) * weight / max(total, 0.001);
  vec3 ground = vec3(0.0);
  float sum = dot(blend, vec4(1.0));
  if (sum > 0.0001) {
    if (blend.x > 0.0) ground += blend.x * land(code.x, variant, motif, turned, grain);
    if (blend.y > 0.0) ground += blend.y * land(code.y, variant, motif, turned, grain);
    if (blend.z > 0.0) ground += blend.z * land(code.z, variant, motif, turned, grain);
    if (blend.w > 0.0) ground += blend.w * land(code.w, variant, motif, turned, grain);
    ground /= sum;
  } else ground = mean(5.0);

  // Broad drifts of lush and dry ground keep large fields from looking tiled.
  float drift = noise(m + 11.0, 170.0).b * 0.6 + noise(m, 61.0).r * 0.4;
  float patches = noise(m + 5.0, 33.0).g;
  float grassy = dot(weight, step(7.5, code)), icy = dot(weight, step(1.5, code) - step(2.5, code));
  ground *= mix(vec3(0.93, 0.95, 0.97), vec3(1.06, 1.04, 1.01), drift);
  ground *= mix(vec3(1.0), mix(vec3(0.84, 0.95, 0.84), vec3(1.12, 1.07, 0.88), smoothstep(0.2, 0.8, drift)), grassy);
  ground *= 0.94 + patches * 0.12;

  // Terraces: a lit rim on the far side and a shaded bank facing the viewer.
  float h = dot(weight, height);
  if (max(max(height.x, height.y), max(height.z, height.w)) > 0.5) {
    float dx = mix(height.y - height.x, height.w - height.z, f.y), dy = mix(height.z - height.x, height.w - height.y, f.x);
    float facing = clamp(-(dx + dy), -1.0, 1.0), band = 1.0 - smoothstep(0.04, 0.30, abs(fract(h) - 0.5 + (fine.r - 0.5) * 0.2));
    float bank = band * step(0.02, abs(dx) + abs(dy));
    ground *= 1.0 + h * 0.055;
    ground = mix(ground, ground * vec3(0.56, 0.52, 0.50), bank * (0.3 + 0.55 * max(facing, 0.0)) * step(-0.35, facing));
    ground += vec3(0.13, 0.12, 0.07) * bank * max(-facing, 0.0);
  }

  // Seasonal snow gathers in drifts and leaves bare patches. Sand and shores stay clear.
  vec3 snow = vec3(0.77, 0.84, 0.90) * (0.93 + grain.r * 0.10) * (0.97 + (coarse.g - 0.5) * 0.12);
  if (uSnow > 0.0) {
    float hold = dot(weight, step(7.5, code) + 0.80 * vec4(same(code.x, 4.0), same(code.y, 4.0), same(code.z, 4.0), same(code.w, 4.0))
      + 0.72 * vec4(same(code.x, 3.0), same(code.y, 3.0), same(code.z, 3.0), same(code.w, 3.0)) + 0.9 * vec4(same(code.x, 6.0), same(code.y, 6.0), same(code.z, 6.0), same(code.w, 6.0)));
    float pile = noise(m + 21.0, 37.0).g * 0.46 + coarse.r * 0.30 + fine.b * 0.16 + grain.g * 0.08;
    float lying = smoothstep(0.42, 0.60, pile + (hold - 1.0) * 0.55 + (uSnow - 1.0) * 0.25);
    ground = mix(ground, snow, lying * 0.80 * uSnow);
    // The rest is dusted, more thinly.
    ground = mix(ground, snow, (1.0 - lying) * hold * 0.16 * uSnow);
  }

  // Water: wet bank, broken foam, bright shallows, then darker blue with distance from land.
  float shore = water + (fine.b - 0.5) * 0.16;
  float wetness = smoothstep(0.22, 0.47, shore);
  ground *= mix(vec3(1.0), vec3(0.62, 0.62, 0.60), wetness * (1.0 - icy));
  if (shore > 0.44) {
    float depth = dot(weight, mod(floor(vec4(c0.g, c1.g, c2.g, c3.g) / 4.0), 8.0));
    float deepShare = smoothstep(0.40, 0.58, deep / max(water, 0.001) + (coarse.b - 0.5) * 0.18);
    vec3 pale = mix(mean(1.0), sheet(1.0, turned).rgb, 0.55 * motif) * vec3(0.80, 0.88, 0.90);
    pale = mix(vec3(0.66, 0.68, 0.52), pale, smoothstep(0.46, 0.86, shore));
    vec3 dark = mix(mean(0.0), sheet(0.0, turned).rgb, 0.6 * motif) * mix(vec3(0.82, 0.90, 0.96), vec3(0.46, 0.60, 0.72), smoothstep(1.5, 5.0, depth));
    vec3 sea = mix(pale, dark, deepShare) * (0.93 + drift * 0.14);
    // Thin bright ripples follow a level line of the noise.
    float ripple = 1.0 - smoothstep(0.0, 0.055, abs(noise(m * vec2(1.0, 1.35) + 9.0, 13.0).r - 0.5));
    sea += ripple * mix(0.075, 0.035, deepShare);
    float foam = smoothstep(0.475, 0.525, shore) * (1.0 - smoothstep(0.55, 0.64 + grain.r * 0.08, shore));
    sea = mix(sea, vec3(0.90, 0.96, 0.92), foam * (0.16 + 0.62 * smoothstep(0.30, 0.62, fine.g)));
    ground = mix(ground, sea, smoothstep(0.46, 0.51, shore));
  }

  // Tufts, flowers and stones, back to front. They end at the water line.
  float dry = 1.0 - smoothstep(0.40, 0.48, shore);
  if (dry > 0.0) for (int i = 0; i < 8; i++) {
    vec2 at = home + (i == 0 ? vec2(-1.0, 0.0) : i == 1 ? vec2(0.0, -1.0) : i == 2 ? vec2(1.0, -1.0) : i == 3 ? vec2(-1.0, 1.0)
      : i == 4 ? vec2(0.0) : i == 5 ? vec2(1.0, 0.0) : i == 6 ? vec2(0.0, 1.0) : vec2(1.0));
    vec4 item = floor(texture2D(uDressing, vec2((at.x + 0.5) / uGrid.x, 1.0 - (at.y + 0.5) / uGrid.y)) * 255.0 + 0.5);
    if (item.r < 0.5 || at != clamp(at, vec2(0.0), uGrid - 1.0)) continue;
    vec2 spot = (vec2(mod(item.g, 16.0), floor(item.g / 16.0)) / 15.0 - 0.5) * 0.6;
    vec2 p = (rel - center(at) - vec2((spot.x - spot.y) * 32.0, (spot.x + spot.y) * 16.0)) / (0.72 + 0.26 * fract(item.b * 0.213));
    if (abs(p.x) > 23.0 || p.y < -23.0 || p.y > 7.0) continue;
    if (mod(item.b, 2.0) > 0.5) p.x = -p.x;
    ground *= 1.0 - 0.20 * dry * (1.0 - smoothstep(0.2, 1.0, length((p - vec2(1.0, 0.0)) / vec2(14.0, 6.0))));
    vec4 object = dressing(item.r - 1.0, p) * dry;
    // Take on a little of the ground below, so the details stay behind units and resources.
    vec3 lit = object.rgb * (0.80 + 0.18 * fract(item.b * 0.617));
    lit = mix(lit, snow * object.a, uSnow * 0.42);
    ground = ground * (1.0 - object.a) + mix(lit, ground * object.a, 0.16);
  }

  if (here.g > 31.5) ground = bridge(ground, rel, grain);

  // Boulders and thickets overlap the tiles behind them, back to front.
  for (int i = 0; i < 6; i++) {
    vec2 step_ = i == 0 ? vec2(-1.0, 0.0) : i == 1 ? vec2(0.0, -1.0) : i == 2 ? vec2(0.0) : i == 3 ? vec2(1.0, 0.0) : i == 4 ? vec2(0.0, 1.0) : vec2(1.0);
    vec2 at = home + step_;
    if (at.x < 0.0 || at.y < 0.0 || at.x >= uGrid.x || at.y >= uGrid.y) continue;
    vec4 tile = cell(at);
    float overlay = mod(tile.g, 4.0);
    vec2 p = rel - center(at);
    if (overlay < 0.5 || abs(overlay - 2.0) < 0.5) continue;
    float size = 0.94 + 0.24 * fract(tile.b * 0.213);
    p = vec2(mod(tile.b, 2.0) > 0.5 ? -p.x : p.x, p.y) / size;
    p.x += fract(tile.b * 0.391) * 8.0 - 4.0;
    // Three groups of boulders and four mixtures of trees.
    float kind = fract(tile.b * 0.291), slot = overlay > 1.5 ? 16.0 + floor(kind * 4.0) : kind < 0.2 ? 15.0 : kind < 0.6 ? 20.0 : 21.0;
    vec2 spot = clamp(p, vec2(-35.0, -47.0), vec2(35.0, 23.0));
    vec4 object = sheet(slot, spot);
    if (object.a <= 0.0) continue;
    float shade = (0.80 + 0.30 * fract(tile.b * 0.617)) * (0.90 + patches * 0.2);
    vec3 solid = object.rgb / object.a, hue = overlay < 1.5 ? uStone : vec3(1.0);
    vec3 lit = solid * hue * shade;
    vec4 frosted = uSnow > 0.0 && uWinterReady > 0.5 ? winter(slot, spot) : vec4(0.0);
    if (frosted.a > 0.0) {
      vec3 cold = frosted.rgb / frosted.a;
      // Snow is brighter than any bare rock. It takes neither its color nor all of the shade.
      float white = smoothstep(0.70, 0.92, dot(cold, vec3(0.3, 0.6, 0.1)));
      lit = mix(lit, cold * mix(hue * shade, vec3(0.90 + 0.1 * shade), white), min(1.0, uSnow * 1.4));
    } else {
      // Without that picture, the lit upper sides turn white.
      float top = smoothstep(overlay < 1.5 ? 0.50 : 0.22, overlay < 1.5 ? 0.66 : 0.40, dot(solid, vec3(0.3, 0.6, 0.1)) + (grain.b - 0.5) * 0.14);
      lit = mix(lit, snow * 1.06, top * uSnow * 0.82);
    }
    ground = mix(ground, lit, object.a);
  }

  float clear_ = smoothstep(0.0, 1.0, clamp(edge / 1.15, 0.0, 1.0) * (0.65 + coarse.r * 0.8));
  gl_FragColor = vec4(mix(haze, ground, clear_), 1.0);
}
`;
