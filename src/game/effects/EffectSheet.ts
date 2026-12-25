import type Phaser from 'phaser';

export const EFFECT_SHEET = '__ovf_effects';
/** Texels for each world pixel. */
const FINE = 2;
const WIDTH = 1024, HEIGHT = 768;

/** Repeatable random number from 0 to 1, for shapes that must look the same in every match. */
export function noise(a: number, b = 0): number {
  let h = Math.imul(a + 1, 374761393) ^ Math.imul(b + 1, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

type Pen = CanvasRenderingContext2D;
type Stops = readonly (readonly [number, string])[];

function radial(pen: Pen, x: number, y: number, radius: number, stops: Stops): void {
  const fill = pen.createRadialGradient(x, y, 0, x, y, radius);
  for (const [at, color] of stops) fill.addColorStop(at, color);
  pen.fillStyle = fill;
  pen.beginPath();
  pen.arc(x, y, radius, 0, Math.PI * 2);
  pen.fill();
}

function shape(pen: Pen, points: readonly (readonly [number, number])[], fill: string, edge?: string): void {
  pen.beginPath();
  for (const [x, y] of points) pen.lineTo(x, y);
  pen.closePath();
  pen.fillStyle = fill;
  pen.fill();
  if (!edge) return;
  pen.strokeStyle = edge;
  pen.lineWidth = 0.8;
  pen.stroke();
}

/** A squashed ring that is brightest on its line and soft on both sides. */
function ring(pen: Pen, rx: number, width: number, inner: string): void {
  pen.save();
  pen.scale(1, 0.5);
  const fill = pen.createRadialGradient(0, 0, 0, 0, 0, rx);
  fill.addColorStop(0, inner);
  fill.addColorStop(Math.max(0, 1 - width * 2), inner);
  fill.addColorStop(1 - width, '#ffffffff');
  fill.addColorStop(1, '#ffffff00');
  pen.fillStyle = fill;
  pen.beginPath();
  pen.arc(0, 0, rx, 0, Math.PI * 2);
  pen.fill();
  pen.restore();
}

/** Stones, planks and dust that a fallen building leaves behind. White, so that each faction can tint it. */
function rubble(pen: Pen, seed: number): void {
  pen.save();
  pen.scale(1, 0.5);
  radial(pen, 0, 0, 58, [[0, '#1d1a18d0'], [0.55, '#26211d90'], [1, '#26211d00']]);
  pen.restore();
  const pieces = Array.from({ length: 34 }, (_, i) => {
    const angle = noise(seed, i) * Math.PI * 2, out = Math.sqrt(noise(seed, i + 50)) * 46;
    return { x: Math.cos(angle) * out, y: Math.sin(angle) * out * 0.5, i };
  }).sort((a, b) => a.y - b.y);
  for (const { x, y, i } of pieces) {
    const size = 4 + noise(seed, i + 100) * 6, tone = 130 + Math.floor(noise(seed, i + 150) * 90), lift = Math.max(0, 7 - Math.hypot(x, y * 2) * 0.16);
    pen.save();
    pen.translate(x, y - lift);
    if (i % 4 === 0) {
      // A broken plank.
      pen.rotate(noise(seed, i + 200) * 2.4 - 1.2);
      pen.fillStyle = '#0c0a0966';
      pen.fillRect(-size * 1.6, 1, size * 3.2, 3);
      pen.fillStyle = `rgb(${tone * 0.82},${tone * 0.66},${tone * 0.5})`;
      pen.fillRect(-size * 1.6, -1.4, size * 3.2, 3);
    } else {
      shape(pen, [[-size * 0.8, 1.5], [0, size * 0.55], [size * 0.8, 1.5], [size * 0.8, -size * 0.3], [0, -size * 0.75], [-size * 0.8, -size * 0.3]], `rgb(${tone * 0.55},${tone * 0.54},${tone * 0.55})`);
      shape(pen, [[-size * 0.8, -size * 0.3], [0, size * 0.1], [size * 0.8, -size * 0.3], [0, -size * 0.75]], `rgb(${tone},${tone * 0.98},${tone * 0.95})`);
    }
    pen.restore();
  }
}

/** One of six licks of fire that follow each other. */
function flame(pen: Pen, step: number): void {
  const sway = Math.sin(step / 6 * Math.PI * 2);
  for (const [width, height, color, lean] of [[10, 34, '#d8431eb8', 1], [7.4, 27, '#f5862be0', 0.8], [4.6, 18, '#ffd15eff', 0.5], [2.4, 9, '#fff6cfff', 0.2]] as const) {
    const tall = height * (0.86 + 0.14 * Math.cos(step / 6 * Math.PI * 4 + width)), tip = sway * 5 * lean;
    pen.fillStyle = color;
    pen.beginPath();
    pen.moveTo(0, 16);
    pen.bezierCurveTo(-width * 1.25, 15, -width * 1.1, 16 - tall * 0.42, tip * 0.4 - width * 0.35, 16 - tall * 0.6);
    pen.quadraticCurveTo(tip - 1, 16 - tall * 0.82, tip, 16 - tall);
    pen.quadraticCurveTo(tip + 2.5, 16 - tall * 0.7, tip * 0.4 + width * 0.5, 16 - tall * 0.52);
    pen.bezierCurveTo(width * 1.2, 16 - tall * 0.3, width * 1.15, 15, 0, 16);
    pen.fill();
  }
}

/** Every picture: its size in world pixels and how to draw it around its middle. Projectiles point right. */
const PICTURES: Record<string, readonly [number, number, (pen: Pen) => void]> = {
  dot: [64, 64, pen => radial(pen, 0, 0, 31, [[0, '#ffffffff'], [0.18, '#ffffffb0'], [0.5, '#ffffff38'], [1, '#ffffff00']])],
  pool: [128, 64, pen => { pen.scale(1, 0.5); radial(pen, 0, 0, 62, [[0, '#ffffffc0'], [0.4, '#ffffff66'], [1, '#ffffff00']]); }],
  core: [12, 12, pen => radial(pen, 0, 0, 5.5, [[0, '#ffffffff'], [0.55, '#fffffff0'], [1, '#ffffff00']])],
  star: [40, 40, pen => {
    for (const [turn, reach] of [[0, 19], [Math.PI / 2, 19], [Math.PI / 4, 10], [-Math.PI / 4, 10]] as const) {
      pen.save();
      pen.rotate(turn);
      pen.scale(1, 0.12);
      radial(pen, 0, 0, reach, [[0, '#ffffffff'], [0.3, '#ffffffb0'], [1, '#ffffff00']]);
      pen.restore();
    }
    radial(pen, 0, 0, 7, [[0, '#ffffffff'], [1, '#ffffff00']]);
  }],
  streak: [26, 4, pen => { pen.scale(1, 0.13); radial(pen, 0, 0, 12.5, [[0, '#ffffffff'], [0.6, '#ffffffc0'], [1, '#ffffff00']]); }],
  /** A tail that is solid on the right, where the projectile is. */
  trail: [96, 8, pen => {
    const fade = pen.createLinearGradient(-48, 0, 48, 0);
    fade.addColorStop(0, '#ffffff00');
    fade.addColorStop(0.7, '#ffffff70');
    fade.addColorStop(1, '#ffffffff');
    shape(pen, [[-47, 0], [46, -3], [48, 0], [46, 3]], fade as unknown as string);
  }],
  beam: [64, 14, pen => {
    const across = pen.createLinearGradient(0, -7, 0, 7);
    for (const [at, color] of [[0, '#ffffff00'], [0.36, '#ffffff50'], [0.5, '#ffffffff'], [0.64, '#ffffff50'], [1, '#ffffff00']] as const) across.addColorStop(at, color);
    pen.fillStyle = across;
    pen.fillRect(-32, -7, 64, 14);
  }],
  slash: [52, 52, pen => {
    // A crescent that opens to the left and thins out at both ends.
    const fade = pen.createLinearGradient(0, -24, 0, 24);
    fade.addColorStop(0, '#ffffff00');
    fade.addColorStop(0.55, '#ffffffff');
    fade.addColorStop(1, '#ffffff30');
    pen.fillStyle = fade;
    pen.beginPath();
    pen.arc(-4, 0, 24, -1.35, 1.35);
    pen.arc(-13, 0, 25, 1.12, -1.12, true);
    pen.fill();
  }],
  ring: [160, 80, pen => ring(pen, 78, 0.07, '#ffffff10')],
  wave: [160, 80, pen => ring(pen, 78, 0.2, '#ffffff00')],
  runes: [176, 88, pen => {
    pen.scale(1, 0.5);
    pen.strokeStyle = '#ffffff';
    for (const [radius, width] of [[80, 3], [70, 1.6], [44, 1.8]] as const) { pen.lineWidth = width; pen.beginPath(); pen.arc(0, 0, radius, 0, Math.PI * 2); pen.stroke(); }
    pen.lineWidth = 2;
    for (let i = 0; i < 12; i++) {
      pen.save();
      pen.rotate(i * Math.PI / 6);
      pen.beginPath();
      if (i % 2) { pen.moveTo(72, -3); pen.lineTo(78, 3); pen.moveTo(78, -3); pen.lineTo(72, 3); } else { pen.moveTo(44, 0); pen.lineTo(70, 0); pen.moveTo(56, -5); pen.lineTo(62, 0); pen.lineTo(56, 5); }
      pen.stroke();
      pen.restore();
    }
    radial(pen, 0, 0, 84, [[0, '#ffffff50'], [0.7, '#ffffff18'], [1, '#ffffff00']]);
  }],
  column: [48, 96, pen => {
    const up = pen.createLinearGradient(0, 48, 0, -48);
    up.addColorStop(0, '#ffffffc0');
    up.addColorStop(0.35, '#ffffff60');
    up.addColorStop(1, '#ffffff00');
    for (const half of [20, 13, 6]) {
      pen.fillStyle = up;
      pen.beginPath();
      pen.moveTo(-half, -46);
      pen.lineTo(-half * 0.7, 40);
      pen.ellipse(0, 40, half * 0.7, half * 0.3, 0, Math.PI, 0, true);
      pen.lineTo(half, -46);
      pen.fill();
    }
  }],
  plus: [12, 12, pen => { pen.fillStyle = '#ffffff'; pen.fillRect(-1.6, -5, 3.2, 10); pen.fillRect(-5, -1.6, 10, 3.2); }],
  chevron: [14, 12, pen => { pen.strokeStyle = '#ffffff'; pen.lineWidth = 2.6; pen.lineJoin = 'round'; for (const y of [0, 5]) { pen.beginPath(); pen.moveTo(-5, y); pen.lineTo(0, y - 4.5); pen.lineTo(5, y); pen.stroke(); } }],
  splinter: [16, 6, pen => { shape(pen, [[-7, 0.6], [-3, -1.8], [7, -0.6], [5, 1.4], [-2, 2]], '#b98f5f', '#5a3f26'); }],
  stone: [10, 10, pen => { shape(pen, [[-4, 1], [-2, -3.4], [2.6, -3.6], [4.2, 0.4], [1.4, 3.6], [-2.8, 3.2]], '#8f918f', '#45474a'); shape(pen, [[-2, -3.4], [2.6, -3.6], [1, -0.4], [-2.6, -0.2]], '#c2c4c1'); }],
  shard: [12, 6, pen => { shape(pen, [[-5, 1.6], [-1, -2], [5.4, -0.6], [1, 2]], '#c6ccd2', '#4d5560'); }],
  bone: [15, 7, pen => { pen.fillStyle = '#e9e2cb'; pen.strokeStyle = '#6d6350'; pen.lineWidth = 0.7; pen.beginPath(); for (const [x, y, r] of [[-5.4, -1.4, 1.7], [-5.4, 1.4, 1.7], [5.4, -1.4, 1.7], [5.4, 1.4, 1.7]] as const) { pen.moveTo(x + r, y); pen.arc(x, y, r, 0, Math.PI * 2); } pen.fill(); pen.stroke(); pen.fillRect(-5.6, -1.1, 11.2, 2.2); }],
  skull: [11, 11, pen => { pen.fillStyle = '#efe8d2'; pen.beginPath(); pen.arc(0, -0.8, 4.3, 0, Math.PI * 2); pen.fill(); pen.fillRect(-2.4, 2, 4.8, 2.8); pen.fillStyle = '#2b2630'; for (const x of [-1.7, 1.7]) { pen.beginPath(); pen.arc(x, -0.6, 1.25, 0, Math.PI * 2); pen.fill(); } }],
  gear: [14, 14, pen => { pen.fillStyle = '#c9a25c'; pen.strokeStyle = '#57401f'; pen.lineWidth = 0.8; pen.beginPath(); for (let i = 0; i < 16; i++) { const r = i % 2 ? 4 : 6, a = i * Math.PI / 8; for (const d of [-0.12, 0.12]) pen.lineTo(Math.cos(a + d) * r, Math.sin(a + d) * r); } pen.closePath(); pen.moveTo(2, 0); pen.arc(0, 0, 2, 0, Math.PI * 2, true); pen.fill('evenodd'); pen.stroke(); }],
  petal: [12, 8, pen => { pen.fillStyle = '#ffffff'; pen.beginPath(); pen.moveTo(-5, 0); pen.quadraticCurveTo(0, -5, 5, 0); pen.quadraticCurveTo(0, 3, -5, 0); pen.fill(); pen.strokeStyle = '#00000030'; pen.lineWidth = 0.7; pen.beginPath(); pen.moveTo(-4, 0); pen.lineTo(4, -0.4); pen.stroke(); }],
  drop: [10, 6, pen => { pen.scale(1, 0.55); radial(pen, 0, 0, 4.8, [[0, '#ffffffff'], [0.7, '#ffffffd0'], [1, '#ffffff00']]); }],
  bolt: [30, 9, pen => { pen.fillStyle = '#0d0f0eb0'; pen.fillRect(-13, -1.9, 24, 3.8); pen.fillStyle = '#a5794b'; pen.fillRect(-12, -1.1, 22, 2.2); shape(pen, [[8, -3.2], [14.5, 0], [8, 3.2]], '#d9dee2', '#24282a'); shape(pen, [[-14, -3.4], [-7, -1], [-7, 1], [-14, 3.4], [-12, 0]], '#d5552f', '#3b1710'); }],
  arrow: [32, 8, pen => { pen.fillStyle = '#16231cb0'; pen.fillRect(-14, -1.5, 26, 3); pen.fillStyle = '#efe6c2'; pen.fillRect(-13, -0.8, 25, 1.6); shape(pen, [[10, -2.8], [15.5, 0], [10, 2.8], [11.5, 0]], '#aef5df', '#1d4a40'); shape(pen, [[-15, -3], [-8, -0.6], [-8, 0.6], [-15, 3], [-12.5, 0]], '#8ee06f', '#1e4028'); }],
  bonebolt: [30, 8, pen => { pen.fillStyle = '#1b1726b0'; pen.fillRect(-13, -1.7, 25, 3.4); pen.fillStyle = '#ece5cf'; pen.fillRect(-12, -1, 23, 2); shape(pen, [[9, -3], [15, 0], [9, 3], [11, 0]], '#f6f1df', '#3f3850'); shape(pen, [[-14, -3], [-8, 0], [-14, 3], [-12, 0]], '#7f6bb5', '#2a2140'); }],
  harpoon: [38, 10, pen => { pen.fillStyle = '#0e2328b0'; pen.fillRect(-17, -1.8, 32, 3.6); pen.fillStyle = '#cfa477'; pen.fillRect(-16, -1, 30, 2); shape(pen, [[10, -4.4], [18.5, 0], [10, 4.4], [13, 0.9], [13, -0.9]], '#d4ecec', '#1a4248'); shape(pen, [[-18, -1.4], [-14, -1.4], [-14, 1.4], [-18, 1.4]], '#e07f63'); }],
  shell: [18, 18, pen => { radial(pen, 0, 0, 8, [[0, '#5b5650ff'], [0.75, '#26221fff'], [0.98, '#171412ff'], [1, '#17141200']]); radial(pen, -2.4, -2.8, 3, [[0, '#d8cfbfd0'], [1, '#d8cfbf00']]); }],
  scorch0: [128, 64, pen => scorch(pen, 3)],
  scorch1: [128, 64, pen => scorch(pen, 11)],
  scuff0: [48, 24, pen => scuff(pen, 5)],
  scuff1: [48, 24, pen => scuff(pen, 23)],
  ice: [128, 64, pen => { pen.scale(1, 0.5); radial(pen, 0, 0, 60, [[0, '#ffffffa0'], [0.75, '#ffffff70'], [1, '#ffffff00']]); }],
  roots: [128, 64, pen => {
    pen.lineCap = 'round';
    for (let i = 0; i < 11; i++) {
      const angle = i / 11 * Math.PI * 2 + noise(i, 9) * 0.4;
      for (const [width, color] of [[6, '#16240fd0'], [3.4, '#6f8a45']] as const) {
        pen.strokeStyle = color; pen.lineWidth = width; pen.beginPath(); pen.moveTo(0, 0);
        for (let step = 1; step <= 5; step++) { const bend = angle + Math.sin(step * 1.7 + i) * 0.28, out = step * (9 + noise(i, 4) * 2.6); pen.lineTo(Math.cos(bend) * out, Math.sin(bend) * out * 0.5); }
        pen.stroke();
      }
    }
  }],
  rubble0: [128, 80, pen => rubble(pen, 7)],
  rubble1: [128, 80, pen => rubble(pen, 31)],
  bird0: [14, 10, pen => { pen.strokeStyle = '#20282c'; pen.lineWidth = 1.9; pen.lineCap = 'round'; pen.beginPath(); pen.moveTo(-6, -3); pen.quadraticCurveTo(-3, -2.6, 0, 1); pen.quadraticCurveTo(3, -2.6, 6, -3); pen.stroke(); }],
  bird1: [14, 10, pen => { pen.strokeStyle = '#20282c'; pen.lineWidth = 1.9; pen.lineCap = 'round'; pen.beginPath(); pen.moveTo(-5.4, 3); pen.quadraticCurveTo(-3, -1, 0, 0); pen.quadraticCurveTo(3, -1, 5.4, 3); pen.stroke(); }],
  px: [4, 4, pen => { pen.fillStyle = '#ffffff'; pen.fillRect(-2, -2, 4, 4); }],
};
for (let step = 0; step < 6; step++) PICTURES[`flame${step}`] = [32, 40, pen => flame(pen, step)];
for (let step = 0; step < 3; step++) PICTURES[`puff${step}`] = [56, 56, pen => puff(pen, step * 13 + 2)];

/** A lumpy cloud, lit from above. */
function puff(pen: Pen, seed: number): void {
  for (let i = 0; i < 9; i++) {
    const angle = i * 2.4 + seed, out = 3 + noise(seed, i) * 11, radius = 10 + noise(seed, i + 20) * 6, y = Math.sin(angle) * out * 0.85;
    const tone = Math.round(218 - y * 2.8).toString(16).padStart(2, '0'), color = `#${tone}${tone}${tone}`;
    radial(pen, Math.cos(angle) * out, y, radius, [[0, `${color}b8`], [0.55, `${color}70`], [1, `${color}00`]]);
  }
}
function scorch(pen: Pen, seed: number): void {
  pen.scale(1, 0.5);
  for (let i = 0; i < 14; i++) {
    const angle = noise(seed, i) * Math.PI * 2, out = noise(seed, i + 30) * 30;
    radial(pen, Math.cos(angle) * out, Math.sin(angle) * out, 16 + noise(seed, i + 60) * 14, [[0, '#14100c5c'], [0.6, '#17120e34'], [1, '#17120e00']]);
  }
  pen.strokeStyle = '#120e0b26';
  pen.lineCap = 'round';
  for (let i = 0; i < 16; i++) {
    const angle = i / 16 * Math.PI * 2 + noise(seed, i + 90) * 0.3, from = 22 + noise(seed, i + 120) * 8, to = from + 4 + noise(seed, i + 150) * 12;
    pen.lineWidth = 3 + noise(seed, i + 180) * 6;
    pen.beginPath(); pen.moveTo(Math.cos(angle) * from, Math.sin(angle) * from); pen.lineTo(Math.cos(angle) * to, Math.sin(angle) * to); pen.stroke();
  }
}
function scuff(pen: Pen, seed: number): void {
  pen.scale(1, 0.5);
  for (let i = 0; i < 9; i++) {
    const angle = noise(seed, i) * Math.PI * 2, out = noise(seed, i + 30) * 13;
    radial(pen, Math.cos(angle) * out, Math.sin(angle) * out, 5 + noise(seed, i + 60) * 5, [[0, '#4a3b2872'], [0.6, '#4a3b2838'], [1, '#4a3b2800']]);
  }
}

/** World pixels from one side of a picture to the other. */
export const pictureSize = (name: string): readonly [number, number] => [PICTURES[name][0], PICTURES[name][1]];
export const PICTURE_NAMES: readonly string[] = Object.keys(PICTURES);

export interface SheetSpot { name: string; x: number; y: number; width: number; height: number }
/** Places every picture on shelves, tallest first. */
export function layOut(): SheetSpot[] {
  const spots: SheetSpot[] = [];
  let x = 0, y = 0, tall = 0;
  for (const [name, [w, h]] of Object.entries(PICTURES).sort(([, a], [, b]) => b[1] - a[1])) {
    const width = w * FINE, height = h * FINE;
    if (x + width > WIDTH) { x = 0; y += tall + 2; tall = 0; }
    if (y + height > HEIGHT) throw new Error(`The effect sheet has no room for ${name}.`);
    spots.push({ name, x, y, width, height });
    x += width + 2;
    tall = Math.max(tall, height);
  }
  return spots;
}

/** Draws the sheet once for each game. Everything on it is made here, so there is nothing to download. */
export function effectSheet(scene: Phaser.Scene): boolean {
  const { textures } = scene;
  if (typeof textures?.createCanvas !== 'function') return false;
  if (textures.exists(EFFECT_SHEET)) return true;
  const texture = textures.createCanvas(EFFECT_SHEET, WIDTH, HEIGHT);
  if (!texture) return false;
  const pen = texture.getContext();
  for (const { name, x, y, width, height } of layOut()) {
    pen.save();
    pen.translate(x + width / 2, y + height / 2);
    pen.scale(FINE, FINE);
    PICTURES[name][2](pen);
    pen.restore();
    texture.add(name, 0, x, y, width, height);
  }
  texture.refresh();
  return true;
}
/** The painted canvas survives a lost WebGL context, but has to be sent to the graphics card again. */
export function restoreEffectSheet(scene: Phaser.Scene): void {
  if (scene.textures.exists(EFFECT_SHEET)) (scene.textures.get(EFFECT_SHEET) as Phaser.Textures.CanvasTexture).refresh();
}
export const SHEET_SCALE = 1 / FINE;
