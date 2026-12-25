import Phaser from 'phaser';
import { entityDefinition } from '../../core/content-registry';
import type { Entity, GameState, Vec } from '../../core/types';
import { BUILDING_LIGHTS } from './BuildingLights';
import { EFFECT_SHEET, SHEET_SCALE, effectSheet, pictureSize } from './EffectSheet';
import type { View } from './Particles';

/** Above the battlefield and the snow, under all magic, the fog and every bar. */
const NIGHT_DEPTH = 99998.7, LIGHT_DEPTH = 99998.75;
/** Lights at once. Buildings beyond that stay dark. */
const MAX_LIGHTS = 220;

/** The color of the light through one day, which starts in the morning. The match's own calendar says dusk from 0.55, night from 0.65 and dawn from 0.9. */
const SKY: readonly (readonly [number, readonly [number, number, number]])[] = [
  [0, [255, 255, 255]], [0.48, [255, 255, 255]], [0.56, [255, 222, 184]], [0.62, [230, 188, 190]], [0.69, [156, 172, 222]], [0.87, [156, 172, 222]], [0.93, [214, 184, 200]], [0.97, [255, 232, 208]], [1, [255, 255, 255]],
];

/** What daylight leaves of every color at this share of the day. Never dark enough to hide a unit. */
export function skyColor(progress: number): number {
  const p = Math.max(0, Math.min(1, progress));
  let i = 1;
  while (i < SKY.length - 1 && SKY[i][0] < p) i++;
  const [from, a] = SKY[i - 1], [to, b] = SKY[i], t = (p - from) / (to - from);
  return a.reduce((color, value, part) => color << 8 | Math.round(value + (b[part] - value) * t), 0);
}
/** How brightly lamps burn: nothing by day, 1 at night. */
export function lampLight(progress: number): number {
  const rise = Math.max(0, Math.min(1, (progress - 0.53) / 0.13)), set = Math.max(0, Math.min(1, (0.97 - progress) / 0.08));
  return Math.min(rise, set);
}

export interface DayLightView {
  state: GameState;
  /** Share of the day that has passed, or undefined where there is no sky or no calendar. */
  progress: number | undefined;
  view: View | null;
  shown: readonly Entity[];
  at: ReadonlyMap<number, { wx: number; wy: number }>;
  project: (x: number, y: number) => Vec;
  /** Calls back for each deposit the player knows of. */
  resources: (each: (resource: { id: number; x: number; y: number; kind: string; amount: number; level?: number }) => void) => void;
}

/** Dusk, night and dawn over the map, with lit windows and glowing crystal. It only draws; the rules of the night are the match's own. */
export class DayLight {
  private night?: Phaser.GameObjects.Image;
  private readonly lights: Phaser.GameObjects.Image[] = [];
  private used = 0;
  private readonly ready: boolean;

  constructor(private readonly scene: Phaser.Scene, private readonly still: boolean) { this.ready = effectSheet(scene) && typeof scene.add?.image === 'function'; }

  draw({ state, progress, view, shown, at, project, resources }: DayLightView, clock: number): void {
    if (!this.ready) return;
    this.used = 0;
    const color = progress === undefined || !view ? 0xffffff : skyColor(progress), lamps = progress === undefined ? 0 : lampLight(progress);
    if (color === 0xffffff || !view) this.night?.setVisible(false);
    else {
      this.night ??= this.scene.add.image(0, 0, EFFECT_SHEET, 'px').setDepth(NIGHT_DEPTH).setBlendMode(Phaser.BlendModes.MULTIPLY);
      const [wide, high] = pictureSize('px');
      // Only the middle of the picture, so that its soft edge stays outside the view.
      this.night.setVisible(true).setTint(color).setPosition((view.left + view.right) / 2, (view.top + view.bottom) / 2)
        .setScale((view.right - view.left) / wide, (view.bottom - view.top) / high);
    }
    if (lamps > 0 && view) {
      const inside = (x: number, y: number) => x >= view.left && x <= view.right && y >= view.top && y <= view.bottom;
      for (const building of shown) {
        if (building.kind !== 'building' || building.hp <= 0 || building.progress < 1) continue;
        const place = at.get(building.id);
        if (!place || !inside(place.wx, place.wy)) continue;
        const definition = entityDefinition(state, building), look = BUILDING_LIGHTS[definition.artId ?? definition.id];
        if (!look) continue;
        const breath = this.still ? 1 : 0.94 + 0.06 * Math.sin(clock * 1.7 + building.id);
        this.light('pool', place.wx, place.wy + 6, look.pool, look.color, 0.42 * lamps * breath);
        for (const [dx, dy, size] of look.spots) this.light('dot', place.wx + dx, place.wy + dy, size, look.color, 0.8 * lamps * breath);
      }
      resources(({ id, x, y, kind, amount, level }) => {
        if (kind !== 'crystal' || amount <= 0 || (level ?? 0) !== 0) return;
        const p = project(x, y);
        if (inside(p.x, p.y)) { this.light('pool', p.x, p.y, 0.75, 0xa06cff, 0.5 * lamps); this.light('dot', p.x, p.y - 16, 0.8, 0xc49aff, 0.45 * lamps * (this.still ? 1 : 0.85 + 0.15 * Math.sin(clock * 0.9 + id))); }
      });
    }
    for (let i = this.used; i < this.lights.length; i++) this.lights[i].setVisible(false);
  }

  dispose(): void {
    this.night?.destroy();
    for (const light of this.lights) light.destroy();
    this.lights.length = 0;
  }

  private light(picture: string, x: number, y: number, size: number, color: number, alpha: number): void {
    if (this.used >= MAX_LIGHTS) return;
    const image = this.lights[this.used] ??= this.scene.add.image(0, 0, EFFECT_SHEET).setDepth(LIGHT_DEPTH).setBlendMode(Phaser.BlendModes.ADD);
    this.used++;
    if (image.frame.name !== picture) image.setFrame(picture);
    image.setVisible(true).setPosition(x, y).setScale(size * SHEET_SCALE).setTint(color).setAlpha(alpha);
  }
}
