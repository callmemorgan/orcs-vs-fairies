import { buildingFor } from './content-registry';
import { length2D } from './geometry';
import { TERRAIN, terrainAt } from './maps';
import { groundTester } from './navigation';
import { levelOf } from './world-map';
import type { GameState, Side, Vec } from './types';

/** Fine enough to see the narrowest lane a unit can enter between two buildings. */
const CELL = .25;
/** Tiles checked on each side of the base. A lane that leaves this window counts as an exit. */
const REACH = 13;
const UNIT_CLEARANCE = .27;
/** Cells of connected ground, about 19 tiles, below which a place is a pocket between buildings. */
const POCKET_CELLS = 300;

/** Recruits must not appear in a sealed gap between buildings, where they would stay for good. */
export function isPocket(state: GameState, at: Vec): boolean {
  const open = groundTester(state, levelOf(at)), seen = new Set<number>(), queue: [number, number][] = [];
  const visit = (column: number, row: number) => {
    const key = row * 4096 + column;
    if (seen.has(key)) return;
    seen.add(key);
    if (open(at.x + column * CELL, at.y + row * CELL)) queue.push([column, row]);
  };
  visit(0, 0);
  for (let head = 0; head < queue.length && queue.length < POCKET_CELLS; head++) {
    const [column, row] = queue[head];
    visit(column + 1, row); visit(column - 1, row); visit(column, row + 1); visit(column, row - 1);
  }
  return queue.length < POCKET_CELLS;
}

/**
 * Tests building sites for the AI. Buildings need only a .4 tile gap, which is too narrow
 * for troops, so a crowded base can wall in its own workers and army for the whole match.
 */
export class BaseLayout {
  private readonly left: number;
  private readonly top: number;
  private readonly columns: number;
  private readonly rows: number;
  private readonly open: Uint8Array;
  private readonly exits: number[] = [];
  /** One list of cells per unit, building or deposit. Reaching any of them keeps it in use. */
  private readonly occupants: number[][] = [];

  constructor(state: GameState, side: Side, center: Vec) {
    const level = levelOf(center);
    const right = Math.min(state.width, Math.floor(center.x) + REACH), bottom = Math.min(state.height, Math.floor(center.y) + REACH);
    this.left = Math.max(0, Math.floor(center.x) - REACH);
    this.top = Math.max(0, Math.floor(center.y) - REACH);
    this.columns = Math.round((right - this.left) / CELL);
    this.rows = Math.round((bottom - this.top) / CELL);
    this.open = new Uint8Array(this.columns * this.rows);
    this.markOpenGround(state, level);
    for (let row = 0; row < this.rows; row++) for (let column = 0; column < this.columns; column++) {
      const cell = row * this.columns + column;
      if (!this.open[cell]) continue;
      const leaves = column === 0 && this.left > 0 || column === this.columns - 1 && right < state.width
        || row === 0 && this.top > 0 || row === this.rows - 1 && bottom < state.height;
      if (leaves) this.exits.push(cell);
    }
    const connected = this.flood(this.open);
    const note = (at: Vec, radius: number) => {
      const cells = this.cellsAround(at, radius).filter(cell => connected[cell]);
      if (cells.length) this.occupants.push(cells);
    };
    for (const entity of state.entities) {
      if (entity.side !== side || entity.hp <= 0 || levelOf(entity) !== level) continue;
      note(entity, entity.kind === 'unit' ? CELL : 2.2);
      if (entity.rally && levelOf(entity.rally) === level) note(entity.rally, CELL);
    }
    for (const node of state.resources) if (node.amount > 0 && levelOf(node) === level) note(node, 1.2);
  }

  /** True when the site can be reached and everything that can leave the base still can. */
  keepsPassage(x: number, y: number, size: number): boolean {
    if (!this.exits.length) return true;
    const open = this.open.slice(), reach = size / 2 + UNIT_CLEARANCE;
    for (const cell of this.cellsAround({ x, y }, reach)) open[cell] = 0;
    const connected = this.flood(open);
    // Builders and later repairs also have to reach the new building itself.
    if (!this.cellsAround({ x, y }, reach + CELL).some(cell => connected[cell])) return false;
    return this.occupants.every(cells => cells.some(cell => connected[cell]) || cells.every(cell => !open[cell]));
  }

  /** The same rules as walkable(), drawn once per obstacle instead of asked once per cell. */
  private markOpenGround(state: GameState, level: number): void {
    const blocks = (x: number, y: number) => !TERRAIN[terrainAt(state, x, y, level)].walkable;
    for (let row = 0; row < this.rows; row++) for (let column = 0; column < this.columns; column++) {
      const x = this.left + (column + .5) * CELL, y = this.top + (row + .5) * CELL, c = UNIT_CLEARANCE;
      const inside = x >= .35 && y >= .35 && x <= state.width - .35 && y <= state.height - .35;
      if (inside && !blocks(x - c, y - c) && !blocks(x + c, y - c) && !blocks(x - c, y + c) && !blocks(x + c, y + c)) this.open[row * this.columns + column] = 1;
    }
    for (const building of state.entities) {
      if (building.kind !== 'building' || building.hp <= 0 || building.gateOpen || levelOf(building) !== level) continue;
      for (const cell of this.cellsAround(building, buildingFor(state, building).size / 2 + UNIT_CLEARANCE)) this.open[cell] = 0;
    }
    for (const node of state.resources) if (node.amount > 0 && levelOf(node) === level) for (const cell of this.cellsAround(node, .7)) {
      const x = this.left + (cell % this.columns + .5) * CELL, y = this.top + (Math.floor(cell / this.columns) + .5) * CELL;
      if (length2D(x - node.x, y - node.y) < .7) this.open[cell] = 0;
    }
  }

  /** Cells whose centers lie within a square of this radius. */
  private cellsAround(at: Vec, radius: number): number[] {
    const cells: number[] = [];
    const from = (value: number) => Math.max(0, Math.ceil(value / CELL - .5)), to = (value: number, count: number) => Math.min(count - 1, Math.floor(value / CELL - .5));
    const first = from(at.x - radius - this.left), last = to(at.x + radius - this.left, this.columns);
    const top = from(at.y - radius - this.top), bottom = to(at.y + radius - this.top, this.rows);
    for (let row = top; row <= bottom; row++) for (let column = first; column <= last; column++) cells.push(row * this.columns + column);
    return cells;
  }

  private flood(open: Uint8Array): Uint8Array {
    const seen = new Uint8Array(open.length), queue: number[] = [];
    const visit = (cell: number) => { if (open[cell] && !seen[cell]) { seen[cell] = 1; queue.push(cell); } };
    this.exits.forEach(visit);
    for (let head = 0; head < queue.length; head++) {
      const cell = queue[head], column = cell % this.columns;
      if (column > 0) visit(cell - 1);
      if (column < this.columns - 1) visit(cell + 1);
      if (cell >= this.columns) visit(cell - this.columns);
      if (cell + this.columns < open.length) visit(cell + this.columns);
    }
    return seen;
  }
}
