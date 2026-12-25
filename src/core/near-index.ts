import type { Entity, GameState } from './types';

/** Tiles along one side of an area. */
const AREA = 8;
const BITS = 32;

/**
 * Which entities stand in which area of the map, as one bit for each entity in the order of `state.entities`.
 * Ties between targets go to the earlier entity, so a search must meet them in that order.
 */
interface NearIndex {
  state: GameState;
  entities: Entity[];
  /** How many of the entities have a bit. New ones are always added at the end. */
  count: number;
  columns: number;
  rows: number;
  words: number;
  areas: Uint32Array;
  areaOf: Int32Array;
  ordinals: Map<number, number>;
}

let active: NearIndex | undefined;
let areas = new Uint32Array(0), areaOf = new Int32Array(0);

const clampTo = (value: number, last: number) => value > 0 ? value < last ? Math.floor(value) : last : 0;

function build(s: GameState): NearIndex {
  // Room for some that appear during the step.
  const { entities } = s, words = Math.ceil((entities.length + BITS) / BITS);
  const columns = Math.ceil(s.width / AREA), rows = Math.ceil(s.height / AREA), size = columns * rows * words;
  if (areas.length < size) areas = new Uint32Array(size); else areas.fill(0, 0, size);
  if (areaOf.length < words * BITS) areaOf = new Int32Array(words * BITS);
  return { state: s, entities, count: 0, columns, rows, words, areas, areaOf, ordinals: new Map() };
}

function addNew(index: NearIndex): void {
  const { entities, columns, rows, words } = index;
  for (; index.count < entities.length; index.count++) {
    const i = index.count, e = entities[i], area = clampTo(e.y / AREA, rows - 1) * columns + clampTo(e.x / AREA, columns - 1);
    index.ordinals.set(e.id, i);
    index.areaOf[i] = area;
    index.areas[area * words + (i >>> 5)] |= 1 << (i & 31);
  }
}

/** Starts to keep track of where entities stand. Until `endNear`, call `noteMoved` after changing a position. */
export function beginNear(s: GameState): void {
  active = build(s);
  addNew(active);
}

export function endNear(): void { active = undefined; }

/** Must follow every change of an entity's position that can happen while entities act. */
export function noteMoved(e: Entity): void {
  if (!active) return;
  const { columns, rows, words, ordinals, entities } = active, i = ordinals.get(e.id);
  if (i === undefined || entities[i] !== e) return;
  const area = clampTo(e.y / AREA, rows - 1) * columns + clampTo(e.x / AREA, columns - 1), before = active.areaOf[i];
  if (area === before) return;
  const word = i >>> 5, bit = 1 << (i & 31);
  active.areas[before * words + word] &= ~bit;
  active.areas[area * words + word] |= bit;
  active.areaOf[i] = area;
}

/**
 * Entities that may stand within `reach` of a point along both axes, in their usual order. Some are farther away or on
 * another level. Outside `beginNear` these are all entities. The result lives in `out` until the next call.
 */
export function entitiesNear(s: GameState, x: number, y: number, reach: number, out: Entity[]): readonly Entity[] {
  if (active?.state !== s) return s.entities;
  if (active.entities !== s.entities || s.entities.length > active.words * BITS) active = build(s);
  if (active.count !== s.entities.length) addNew(active);
  const { entities, columns, rows, words, count } = active;
  const x0 = clampTo((x - reach) / AREA, columns - 1), x1 = clampTo((x + reach) / AREA, columns - 1);
  const y0 = clampTo((y - reach) / AREA, rows - 1), y1 = clampTo((y + reach) / AREA, rows - 1);
  let found = 0;
  for (let word = 0; word * BITS < count; word++) {
    let bits = 0;
    for (let row = y0; row <= y1; row++) {
      for (let at = (row * columns + x0) * words + word, end = (row * columns + x1) * words + word; at <= end; at += words) bits |= active.areas[at];
    }
    for (; bits; bits &= bits - 1) out[found++] = entities[word * BITS + 31 - Math.clz32(bits & -bits)];
  }
  out.length = found;
  return out;
}
