import type Phaser from 'phaser';
import { factionFor } from '../core/content-registry';
import { wallPlan } from '../core/simulation';
import { MAX_WALL_SEGMENTS } from '../core/wall-line';
import type { WallPlan } from '../core/wall-line';
import type { GameState, Side, Vec } from '../core/types';

const LINE_COLORS = { free: 0xa6d99a, built: 0xa6d9d4, blocked: 0xe27964 } as const;
/** The plan is remade when the pointer enters another tile, and this often because the battlefield moves on. */
const REFRESH_SECONDS = .25;

/** What the label beside the pointer says about a planned wall. */
export function wallLabel(plan: WallPlan, bank: { wood: number; ore: number; crystal: number }): { text: string; ok: boolean } {
  if (plan.tooLong) return { text: `Too long. One line holds ${MAX_WALL_SEGMENTS} segments.`, ok: false };
  const blocked = plan.blocked ? ` · ${plan.blocked} blocked` : '';
  if (!plan.segments) return { text: plan.blocked ? 'No room here' : 'Already built', ok: false };
  const short = (['wood', 'ore', 'crystal'] as const).filter(kind => bank[kind] < plan.cost[kind]);
  const cost = (['wood', 'ore', 'crystal'] as const).filter(kind => plan.cost[kind]).map(kind => `${plan.cost[kind]} ${kind}`).join(', ');
  const length = `${plan.segments} ${plan.segments === 1 ? 'segment' : 'segments'} · ${cost}`;
  return { text: length + blocked + (short.length ? `\nNot enough ${short.join(' and ')}` : ''), ok: !short.length };
}

/** Draws the wall that a drag would build, one tile at a time, with its length and price beside the pointer. */
export class WallPlacement {
  private label?: Phaser.GameObjects.Text;
  private key = '';
  private planned?: WallPlan;
  private plannedAt = 0;

  constructor(private readonly scene: Phaser.Scene, private readonly depth: number) {}

  /** Whether this building is the wall that lines are made of. A mod may add other kinds, which are placed singly. */
  static handles(state: GameState, side: Side, role: string | null, definitionId?: string): boolean {
    return role === 'wall' && (!definitionId || definitionId === factionFor(state, side).buildings.wall.id);
  }

  /** The line as it would be built now, and what to say about it. */
  look(state: GameState, side: Side, from: Vec, to: Vec): { plan: WallPlan; text: string; ok: boolean } {
    const key = [from, to].map(p => `${Math.floor(p.x)},${Math.floor(p.y)},${p.level ?? 0}`).join(':'), now = this.scene.time.now / 1000;
    if (key !== this.key || !this.planned || now - this.plannedAt > REFRESH_SECONDS || now < this.plannedAt) {
      this.planned = wallPlan(state, side, from, to); this.key = key; this.plannedAt = now;
    }
    return { plan: this.planned, ...wallLabel(this.planned, state.players[side]) };
  }

  /** `at` is the pointer in world pixels. By touch there is none: the bar above the console shows the text, clear of the finger. */
  draw(state: GameState, side: Side, from: Vec, to: Vec, tile: (x: number, y: number, color: number, alpha: number) => void, density: number, at: { x: number; y: number } | null): void {
    const { plan, text, ok } = this.look(state, side, from, to);
    for (const cell of plan.cells) tile(cell.x, cell.y, plan.tooLong ? LINE_COLORS.blocked : LINE_COLORS[cell.state], cell.state === 'built' ? .3 : .55);
    if (!at) { this.label?.setVisible(false); return; }
    const label = this.label ??= this.scene.add.text(0, 0, '', { fontFamily: 'system-ui, sans-serif', fontSize: '14px', color: '#f7eed0', backgroundColor: '#14211fe6', padding: { x: 8, y: 5 }, resolution: density }).setDepth(this.depth);
    if (label.text !== text) label.setText(text);
    const camera = this.scene.cameras.main, scale = density / camera.zoom, gap = 16 * scale;
    // Near the right edge the label moves to the other side of the pointer, so that it stays on the screen.
    const flip = at.x + gap + label.width * scale > camera.worldView.right;
    label.setColor(ok ? '#f7eed0' : '#ffb59d').setScale(scale).setOrigin(flip ? 1 : 0, 1).setPosition(at.x + (flip ? -gap : gap), at.y - gap).setVisible(true);
  }
  hide(): void { this.label?.setVisible(false); this.key = ''; }
}
