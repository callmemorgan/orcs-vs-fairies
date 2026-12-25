import type Phaser from 'phaser';
import type { WaterTile } from '../Ambience';
import type { View } from './Particles';

/** Over the painted ground, under every mark and shadow. */
const DEPTH = -98;

/**
 * Moving light, waves that run up the shore and foam that breathes, drawn over the still water of TerrainShader. It
 * finds the shoreline with the same noise, so that both always agree. It covers only the part of the view with water.
 */
export const WATER_FRAGMENT = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying vec2 outTexCoord;
uniform sampler2D uMap;
uniform sampler2D uNoise;
uniform vec2 uGrid;
uniform vec4 uRect;
uniform float uTime;

vec4 cell(vec2 c) {
  c = clamp(c, vec2(0.0), uGrid - 1.0);
  return floor(texture2D(uMap, vec2((c.x + 0.5) / uGrid.x, 1.0 - (c.y + 0.5) / uGrid.y)) * 255.0 + 0.5);
}
vec3 noise(vec2 m, float repeatTiles) {
  vec2 uv = m / repeatTiles;
  return texture2D(uNoise, vec2(uv.x, 1.0 - uv.y)).rgb;
}
void main() {
  gl_FragColor = vec4(0.0);
  vec2 rel = uRect.xy + vec2(outTexCoord.x, 1.0 - outTexCoord.y) * uRect.zw;
  vec2 m = vec2(rel.x / 32.0 + rel.y / 16.0, rel.y / 16.0 - rel.x / 32.0) * 0.5;
  float edge = min(min(m.x, m.y), min(uGrid.x - m.x, uGrid.y - m.y));
  if (edge <= 0.6) return;
  vec3 coarse = noise(m, 26.0), fine = noise(m + 3.7, 6.5);
  vec2 q = m + (coarse.rg - 0.5) * 0.52 + (fine.rg - 0.5) * 0.24 - 0.5;
  vec2 b = floor(q), f = q - b;
  vec4 c0 = cell(b), c1 = cell(b + vec2(1.0, 0.0)), c2 = cell(b + vec2(0.0, 1.0)), c3 = cell(b + vec2(1.0, 1.0));
  vec4 weight = vec4((1.0 - f.x) * (1.0 - f.y), f.x * (1.0 - f.y), (1.0 - f.x) * f.y, f.x * f.y);
  vec4 code = mod(vec4(c0.r, c1.r, c2.r, c3.r), 16.0);
  float shore = dot(weight, 1.0 - step(1.5, code)) + (fine.b - 0.5) * 0.16;
  if (shore < 0.47) return;
  // Bridges stand in the water. It stays still around them, or waves would cross the planks.
  float open = 1.0 - smoothstep(0.02, 0.5, dot(weight, step(31.5, vec4(c0.g, c1.g, c2.g, c3.g))));
  if (open <= 0.0) return;
  open *= smoothstep(0.6, 1.6, edge);
  float deep = dot(weight, 1.0 - step(0.5, code));

  // Two drifting fields. Bright threads run where they cross.
  float a = noise(m * vec2(1.0, 1.35) + uTime * vec2(0.11, 0.05), 15.0).r, c = noise(m * vec2(1.25, 1.0) - uTime * vec2(0.06, 0.1), 11.0).g;
  float thread = 1.0 - smoothstep(0.0, 0.075, abs(a - c));
  float swell = smoothstep(0.52, 0.85, noise(m + uTime * vec2(0.16, -0.12), 21.0).b);
  float light = thread * mix(0.26, 0.17, deep) * (0.35 + 0.65 * swell) + swell * 0.055;

  // Waves roll toward the bank and break there.
  float bank = 1.0 - smoothstep(0.60, 0.98, shore), roll = fract(shore * 3.4 + uTime * 0.17 + coarse.b * 1.6);
  float crest = smoothstep(0.80, 0.95, roll) * (1.0 - smoothstep(0.95, 1.0, roll)) * smoothstep(0.30, 0.62, fine.r + 0.12);
  float wash = 0.5 + 0.5 * sin(uTime * 1.05 + coarse.r * 14.0);
  float foam = 1.0 - smoothstep(0.0, 0.035 + wash * 0.075, shore - 0.475);
  float white = crest * bank * 0.55 + foam * (0.18 + 0.42 * wash) * smoothstep(0.25, 0.65, fine.g + 0.1);

  float alpha = clamp(light + white, 0.0, 0.85) * open * smoothstep(0.47, 0.49, shore);
  gl_FragColor = vec4(mix(vec3(0.74, 0.95, 0.97), vec3(0.95, 0.99, 0.97), clamp(white * 2.0, 0.0, 1.0)) * alpha, alpha);
}
`;

/** The smallest rectangle around all water in view, with room for the shoreline. */
export function waterInView(tiles: readonly WaterTile[], view: View): View | null {
  let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
  for (const { x, y } of tiles) {
    if (x < view.left - 64 || x > view.right + 64 || y < view.top - 40 || y > view.bottom + 40) continue;
    if (x < left) left = x;
    if (x > right) right = x;
    if (y < top) top = y;
    if (y > bottom) bottom = y;
  }
  if (right < left) return null;
  return { left: Math.max(view.left, left - 72), right: Math.min(view.right, right + 72), top: Math.max(view.top, top - 40), bottom: Math.min(view.bottom, bottom + 40) };
}

export class LivingWater {
  private shader: Phaser.GameObjects.Shader | null = null;
  private failed = false;
  private grid = '';

  constructor(private readonly scene: Phaser.Scene, private readonly ox: number, private readonly oy: number, private readonly textures: readonly [string, string]) {}

  /** `painted` tells whether TerrainPainter supplies the ground, and with it the map this reads. */
  draw(shown: boolean, painted: boolean, tiles: readonly WaterTile[], view: View | null, grid: { width: number; height: number }, clock: number): void {
    const area = shown && painted && !this.failed && view ? waterInView(tiles, view) : null;
    if (!area) { this.shader?.setVisible(false); return; }
    const size = `${grid.width}x${grid.height}`;
    if (size !== this.grid) { this.dispose(); this.grid = size; }
    try {
      this.shader ??= this.create(grid);
      const width = area.right - area.left, height = area.bottom - area.top;
      this.shader.setVisible(true).setPosition(area.left, area.top).setSize(width, height);
      this.shader.setUniform('uRect', [area.left - this.ox, area.top - this.oy, width, height]);
      // Noise repeats, so a long match does not need ever larger numbers.
      this.shader.setUniform('uTime', clock % 3600);
    } catch (error) {
      console.warn('Moving water is unavailable; the water stands still.', error);
      this.failed = true;
      this.dispose();
    }
  }

  /** Also after a lost WebGL context, or when the map texture was made anew. */
  dispose(): void { this.shader?.destroy(); this.shader = null; }

  private create({ width, height }: { width: number; height: number }): Phaser.GameObjects.Shader {
    const shader = this.scene.make.shader({
      key: 'ovf-water', x: 0, y: 0, width: 1, height: 1,
      config: { name: 'OvfWater', fragmentSource: WATER_FRAGMENT, initialUniforms: { uMap: 0, uNoise: 1, uGrid: [width, height], uRect: [0, 0, 1, 1], uTime: 0 } },
    } as Phaser.Types.GameObjects.Shader.ShaderConfig, true).setOrigin(0, 0).setDepth(DEPTH);
    shader.setTextures([...this.textures]);
    return shader;
  }
}
